import { randomUUID } from "node:crypto";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import prisma from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import {
  hashWorkspaceSecret,
  issueProjectWorkspaceCode,
  newWorkspaceTokens,
  WORKSPACE_ACCESS_TTL_MS,
  workspaceCodeStatus
} from "../services/workspace-access.js";

const router = Router();
const pairingAttemptLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many workspace pairing attempts. Try again in 15 minutes." }
});
const safeRelativePath = /(^|\/)(\.env($|\.)|\.git|node_modules|\.next|dist|build|\.turbo|\.vercel|\.netlify)(\/|$)|\.(pem|key|p12|pfx)$/i;
const codeFormat = /^PP-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

function accessToken(req) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return /^[a-f0-9]{64}$/i.test(token) ? token : null;
}

async function findAuthorizedWorkspace(req, tx = prisma) {
  const token = accessToken(req);
  if (!token) return null;
  const authorization = await tx.workspaceAuthorization.findFirst({
    where: { accessTokenHash: hashWorkspaceSecret(token), revokedAt: null },
    include: { code: true, project: true, connection: true }
  });
  if (!authorization) return null;

  const now = new Date();
  const eligible = authorization.expiresAt > now &&
    authorization.code.expiresAt > now &&
    !authorization.code.revokedAt &&
    !authorization.code.submittedAt &&
    authorization.project.status === "IN_PROGRESS" &&
    authorization.project.freelancerId === authorization.freelancerId &&
    authorization.userId === authorization.freelancerId &&
    authorization.code.freelancerId === authorization.freelancerId;
  if (!eligible) {
    await tx.workspaceAuthorization.updateMany({
      where: { id: authorization.id, revokedAt: null },
      data: { revokedAt: now }
    });
    await tx.workspaceConnection.updateMany({
      where: { authorizationId: authorization.id, status: { in: ["PENDING", "CONNECTED"] } },
      data: { status: "REVOKED", disconnectedAt: now }
    });
    return null;
  }
  if (authorization.accessExpiresAt <= now) return null;
  return authorization;
}

function connectionSummary(connection) {
  if (!connection) return null;
  return {
    id: connection.id,
    workspaceId: connection.workspaceId,
    editorName: connection.editorName,
    folderName: connection.folderName,
    status: connection.status,
    connectedAt: connection.connectedAt,
    disconnectedAt: connection.disconnectedAt,
    lastSyncAt: connection.lastSyncAt
  };
}

function projectWorkspaceSummary(project, code, connections) {
  const status = code
    ? workspaceCodeStatus(code, project.status, project.freelancerId)
    : project.status === "COMPLETED" ? "PROJECT_COMPLETED" : "NOT_GENERATED";
  const credentialsUsable = ["ACTIVE", "EXPIRING_SOON"].includes(status);
  const visibleConnections = connections.map(item => ({
    ...item,
    status: credentialsUsable ? item.status : item.status === "CONNECTED" ? "REVOKED" : item.status
  }));
  const activeConnection = visibleConnections.find(item => item.status === "CONNECTED");
  return {
    project: { id: project.id, title: project.title, status: project.status },
    code: code ? {
      status,
      createdAt: code.createdAt,
      expiresAt: code.expiresAt,
      usedAt: code.usedAt,
      canGenerateReplacement: ["EXPIRED", "REVOKED"].includes(status) &&
        project.status === "IN_PROGRESS" && project.freelancerId === code.freelancerId
    } : {
      status,
      createdAt: null,
      expiresAt: null,
      usedAt: null,
      canGenerateReplacement: project.status === "IN_PROGRESS" && Boolean(project.freelancerId)
    },
    connectedEditor: activeConnection?.editorName || null,
    folderName: activeConnection?.folderName || null,
    lastConnectionAt: activeConnection?.connectedAt || null,
    lastSyncAt: activeConnection?.lastSyncAt || null,
    connections: visibleConnections.map(connectionSummary)
  };
}

router.post("/connect", pairingAttemptLimit, requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== "FREELANCER") return res.status(403).json({ message: "Only the assigned freelancer can redeem a project workspace code." });
    const input = z.object({
      pairingCode: z.string().trim().transform(value => value.toUpperCase()).refine(value => codeFormat.test(value)),
      editorName: z.literal("Visual Studio Code").default("Visual Studio Code")
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Enter a valid PayPact project code." });

    const codeHash = hashWorkspaceSecret(input.data.pairingCode);
    const candidate = await prisma.projectWorkspaceCode.findFirst({
      where: {
        codeHash,
        freelancerId: req.user.userId,
        usedAt: null,
        revokedAt: null,
        submittedAt: null,
        expiresAt: { gt: new Date() },
        project: { status: "IN_PROGRESS", freelancerId: { not: null } }
      },
      include: { project: { select: { id: true, title: true, status: true, freelancerId: true } } }
    });
    if (!candidate || candidate.project.freelancerId !== candidate.freelancerId || candidate.freelancerId !== req.user.userId) {
      return res.status(401).json({ message: "This project code is invalid, expired, revoked, or no longer eligible." });
    }

    const tokens = newWorkspaceTokens();
    const now = new Date();
    const accessExpiresAt = new Date(Math.min(now.getTime() + WORKSPACE_ACCESS_TTL_MS, candidate.expiresAt.getTime()));
    const workspaceId = randomUUID();
    const redeemed = await prisma.$transaction(async tx => {
      const consumed = await tx.projectWorkspaceCode.updateMany({
        where: {
          id: candidate.id,
          codeHash,
          freelancerId: candidate.freelancerId,
          usedAt: null,
          revokedAt: null,
          submittedAt: null,
          expiresAt: { gt: now },
          project: { status: "IN_PROGRESS", freelancerId: candidate.freelancerId }
        },
        data: { usedAt: now }
      });
      if (!consumed.count) return null;

      const authorization = await tx.workspaceAuthorization.create({
        data: {
          codeId: candidate.id,
          projectId: candidate.projectId,
          userId: candidate.freelancerId,
          freelancerId: candidate.freelancerId,
          workspaceId,
          accessTokenHash: hashWorkspaceSecret(tokens.accessToken),
          refreshTokenHash: hashWorkspaceSecret(tokens.refreshToken),
          accessExpiresAt,
          expiresAt: candidate.expiresAt
        }
      });
      const connection = await tx.workspaceConnection.create({
        data: {
          authorizationId: authorization.id,
          projectId: candidate.projectId,
          userId: candidate.freelancerId,
          workspaceId,
          editorName: input.data.editorName,
          status: "PENDING"
        }
      });
      await tx.workspaceActivity.create({
        data: { projectId: candidate.projectId, userId: candidate.freelancerId, authorizationId: authorization.id, action: "CODE_REDEEMED", details: input.data.editorName }
      });
      return { authorization, connection };
    });
    if (!redeemed) return res.status(409).json({ message: "This project code has already been used." });
    res.status(201).json({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      accessExpiresAt: redeemed.authorization.accessExpiresAt,
      expiresAt: redeemed.authorization.expiresAt,
      project: candidate.project,
      workspaceId,
      connection: connectionSummary(redeemed.connection)
    });
  } catch (error) {
    next(error);
  }
});

router.post("/refresh", async (req, res, next) => {
  try {
    const input = z.object({ refreshToken: z.string().regex(/^[a-f0-9]{64}$/i) }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Invalid workspace refresh credential." });
    const refreshTokenHash = hashWorkspaceSecret(input.data.refreshToken);
    const tokens = newWorkspaceTokens();
    const now = new Date();
    const result = await prisma.$transaction(async tx => {
      const authorization = await tx.workspaceAuthorization.findFirst({
        where: { refreshTokenHash, revokedAt: null, expiresAt: { gt: now } },
        include: { project: true, code: true, connection: true }
      });
      if (!authorization ||
          authorization.code.expiresAt <= now ||
          authorization.code.revokedAt ||
          authorization.code.submittedAt ||
          authorization.project.status !== "IN_PROGRESS" ||
          authorization.project.freelancerId !== authorization.freelancerId ||
          authorization.code.freelancerId !== authorization.freelancerId ||
          authorization.userId !== authorization.freelancerId) return null;

      const accessExpiresAt = new Date(Math.min(now.getTime() + WORKSPACE_ACCESS_TTL_MS, authorization.expiresAt.getTime()));
      const rotated = await tx.workspaceAuthorization.updateMany({
        where: { id: authorization.id, refreshTokenHash, revokedAt: null, expiresAt: { gt: now } },
        data: {
          accessTokenHash: hashWorkspaceSecret(tokens.accessToken),
          refreshTokenHash: hashWorkspaceSecret(tokens.refreshToken),
          accessExpiresAt,
          lastUsedAt: now
        }
      });
      if (!rotated.count) return null;
      await tx.workspaceActivity.create({
        data: { projectId: authorization.projectId, userId: authorization.userId, authorizationId: authorization.id, action: "TOKEN_REFRESHED" }
      });
      return { expiresAt: authorization.expiresAt, accessExpiresAt };
    });
    if (!result) return res.status(401).json({ message: "Workspace authorization expired, revoked, or no longer eligible. Pair again with a current project code." });
    res.json({ ...tokens, ...result });
  } catch (error) {
    next(error);
  }
});

router.get("/status", requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== "FREELANCER") return res.status(403).json({ message: "Workspace access is available only to freelancers." });
    const projects = await prisma.project.findMany({
      where: { freelancerId: req.user.userId },
      include: {
        workspaceCode: true,
        workspaceConnections: {
          where: { userId: req.user.userId },
          orderBy: { updatedAt: "desc" }
        },
        vscodeConnections: {
          where: { userId: req.user.userId },
          orderBy: { lastSyncAt: "desc" },
          take: 1
        }
      },
      orderBy: { updatedAt: "desc" }
    });
    const legacy = projects.flatMap(project => project.vscodeConnections)[0];
    const workspaces = projects.map(project => projectWorkspaceSummary(project, project.workspaceCode, project.workspaceConnections));
    const currentConnectedWorkspace = legacy && workspaces.some(workspace =>
      workspace.project.id === legacy.projectId &&
      workspace.connectedEditor &&
      ["ACTIVE", "EXPIRING_SOON"].includes(workspace.code.status)
    );
    res.json({
      workspaces,
      connection: legacy ? {
        status: legacy.status === "CONNECTED" && currentConnectedWorkspace ? "CONNECTED" : "DISCONNECTED",
        hostName: legacy.hostName,
        projectName: legacy.projectName,
        projectId: legacy.projectId,
        repositoryUrl: legacy.repositoryUrl,
        technology: legacy.technology,
        buildScript: legacy.buildScript,
        outputDirectory: legacy.outputDirectory,
        dependencyNames: legacy.dependencyNames ? JSON.parse(legacy.dependencyNames) : [],
        fileCount: legacy.fileCount,
        fileList: legacy.fileList ? JSON.parse(legacy.fileList) : [],
        lastSyncAt: legacy.lastSyncAt
      } : { status: "NOT_CONNECTED" }
    });
  } catch (error) {
    next(error);
  }
});

router.post("/projects/:projectId/code", requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== "FREELANCER") return res.status(403).json({ message: "Only the assigned freelancer can issue a workspace code." });
    const result = await prisma.$transaction(async tx => {
      const project = await tx.project.findFirst({
        where: { id: req.params.projectId, freelancerId: req.user.userId, status: "IN_PROGRESS" },
        include: { workspaceCode: true }
      });
      if (!project) return { error: "INELIGIBLE" };
      const currentCodeStatus = project.workspaceCode
        ? workspaceCodeStatus(project.workspaceCode, project.status, project.freelancerId)
        : "NOT_GENERATED";
      if (project.workspaceCode && ["ACTIVE", "EXPIRING_SOON"].includes(currentCodeStatus)) {
        return { error: "ACTIVE", code: project.workspaceCode };
      }
      if (project.workspaceCode && !["EXPIRED", "REVOKED"].includes(currentCodeStatus)) {
        return { error: "INELIGIBLE" };
      }
      const code = await issueProjectWorkspaceCode(tx, project.id, req.user.userId);
      return { code };
    });
    if (result.error === "INELIGIBLE") return res.status(409).json({ message: "A workspace code can only be issued to the assigned freelancer for an active project that has not been submitted or completed." });
    if (result.error === "ACTIVE") {
      return res.status(409).json({
        message: "This project's existing code is still valid. It cannot be recovered because only its hash is stored; use the code shown when it was first issued.",
        codeStatus: workspaceCodeStatus(result.code, "IN_PROGRESS", req.user.userId),
        createdAt: result.code.createdAt,
        expiresAt: result.code.expiresAt
      });
    }
    res.status(201).json({ pairingCode: result.code.pairingCode, createdAt: new Date(), expiresAt: result.code.expiresAt, status: "ACTIVE" });
  } catch (error) {
    next(error);
  }
});

router.get("/projects", async (req, res, next) => {
  try {
    const authorization = await findAuthorizedWorkspace(req);
    if (!authorization) return res.status(401).json({ message: "Project-scoped workspace authorization is invalid or expired." });
    await prisma.workspaceAuthorization.update({ where: { id: authorization.id }, data: { lastUsedAt: new Date() } });
    res.json({
      projects: [{
        id: authorization.project.id,
        title: authorization.project.title,
        status: authorization.project.status,
        workspaceId: authorization.workspaceId,
        connection: connectionSummary(authorization.connection)
      }]
    });
  } catch (error) {
    next(error);
  }
});

router.post("/sync", async (req, res, next) => {
  try {
    const authorization = await findAuthorizedWorkspace(req);
    if (!authorization) return res.status(401).json({ message: "Project-scoped workspace authorization is invalid or expired." });
    const input = z.object({
      projectId: z.string().min(1),
      workspaceId: z.string().uuid(),
      editorName: z.literal("Visual Studio Code"),
      folderName: z.string().trim().min(1).max(160),
      repositoryUrl: z.union([
        z.url().refine(value => new URL(value).hostname === "github.com" || new URL(value).hostname.endsWith(".github.com")),
        z.literal("")
      ]).optional().default(""),
      technology: z.string().trim().max(80).optional().default("Unknown"),
      buildScript: z.string().trim().max(200).optional().default(""),
      outputDirectory: z.string().trim().max(100).optional().default(""),
      dependencyNames: z.array(z.string().trim().min(1).max(100)).max(100).optional().default([]),
      fileList: z.array(z.string().trim().min(1).max(300)).max(500).optional().default([])
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Invalid selected project metadata." });
    if (input.data.projectId !== authorization.projectId ||
        input.data.workspaceId !== authorization.workspaceId ||
        input.data.fileList.some(path => path.startsWith("/") || path.includes("..") || path.includes("\\") || safeRelativePath.test(path))) {
      return res.status(403).json({ message: "Workspace metadata must belong to this authorization and exclude sensitive paths." });
    }
    const now = new Date();
    const updated = await prisma.$transaction(async tx => {
      const connection = await tx.workspaceConnection.updateMany({
        where: { authorizationId: authorization.id, workspaceId: authorization.workspaceId, status: { in: ["PENDING", "CONNECTED"] } },
        data: {
          editorName: input.data.editorName,
          folderName: input.data.folderName,
          status: "CONNECTED",
          connectedAt: now,
          lastSyncAt: now
        }
      });
      if (!connection.count) return null;
      await tx.workspaceActivity.create({
        data: { projectId: authorization.projectId, userId: authorization.userId, authorizationId: authorization.id, action: "WORKSPACE_CONNECTED", details: `${input.data.editorName} • ${input.data.folderName}` }
      });
      const legacy = await tx.vSCodeConnection.upsert({
        where: { userId: authorization.userId },
        create: {
          userId: authorization.userId,
          status: "CONNECTED",
          hostName: input.data.editorName,
          projectName: input.data.folderName,
          projectId: authorization.projectId,
          repositoryUrl: input.data.repositoryUrl || null,
          technology: input.data.technology,
          buildScript: input.data.buildScript || null,
          outputDirectory: input.data.outputDirectory || null,
          dependencyNames: JSON.stringify(input.data.dependencyNames),
          fileCount: input.data.fileList.length,
          fileList: JSON.stringify(input.data.fileList),
          lastSyncAt: now
        },
        update: {
          status: "CONNECTED",
          tokenHash: null,
          hostName: input.data.editorName,
          projectName: input.data.folderName,
          projectId: authorization.projectId,
          repositoryUrl: input.data.repositoryUrl || null,
          technology: input.data.technology,
          buildScript: input.data.buildScript || null,
          outputDirectory: input.data.outputDirectory || null,
          dependencyNames: JSON.stringify(input.data.dependencyNames),
          fileCount: input.data.fileList.length,
          fileList: JSON.stringify(input.data.fileList),
          lastSyncAt: now
        }
      });
      return legacy;
    });
    if (!updated) return res.status(409).json({ message: "Workspace connection was revoked or replaced." });
    res.json({
      connection: {
        status: "CONNECTED",
        hostName: input.data.editorName,
        projectName: input.data.folderName,
        projectId: authorization.projectId,
        lastSyncAt: now,
        fileCount: input.data.fileList.length
      }
    });
  } catch (error) {
    next(error);
  }
});

router.get("/activity/:projectId", requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== "FREELANCER") return res.status(403).json({ message: "Workspace activity is private to the assigned freelancer." });
    const project = await prisma.project.findFirst({ where: { id: req.params.projectId, freelancerId: req.user.userId }, select: { id: true } });
    if (!project) return res.status(404).json({ message: "Assigned project not found." });
    const activities = await prisma.workspaceActivity.findMany({
      where: { projectId: project.id },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, action: true, details: true, createdAt: true }
    });
    res.json({ activities });
  } catch (error) {
    next(error);
  }
});

router.post("/disconnect", async (req, res, next) => {
  try {
    const authorization = await findAuthorizedWorkspace(req);
    if (!authorization) return res.status(401).json({ message: "Workspace authorization is invalid or has already been revoked." });
    await prisma.$transaction(async tx => {
      const now = new Date();
      await tx.workspaceAuthorization.update({
        where: { id: authorization.id },
        data: { revokedAt: now, refreshTokenHash: hashWorkspaceSecret(randomUUID()) }
      });
      await tx.workspaceConnection.updateMany({
        where: { authorizationId: authorization.id },
        data: { status: "REVOKED", disconnectedAt: now }
      });
      await tx.projectWorkspaceCode.updateMany({
        where: { id: authorization.codeId, revokedAt: null },
        data: { revokedAt: now }
      });
      await tx.workspaceActivity.create({
        data: { projectId: authorization.projectId, userId: authorization.userId, authorizationId: authorization.id, action: "ACCESS_REVOKED", details: "Freelancer disconnected this workspace." }
      });
      await tx.vSCodeConnection.updateMany({
        where: { userId: authorization.userId, projectId: authorization.projectId },
        data: { status: "DISCONNECTED", tokenHash: null }
      });
    });
    res.json({ status: "REVOKED" });
  } catch (error) {
    next(error);
  }
});

router.post("/revoke/:projectId", requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== "FREELANCER") return res.status(403).json({ message: "Only the assigned freelancer can revoke workspace access." });
    const project = await prisma.project.findFirst({
      where: { id: req.params.projectId, freelancerId: req.user.userId },
      include: { workspaceCode: true }
    });
    if (!project) return res.status(404).json({ message: "Assigned project not found." });
    await prisma.$transaction(async tx => {
      const now = new Date();
      if (project.workspaceCode) {
        await tx.projectWorkspaceCode.update({ where: { id: project.workspaceCode.id }, data: { revokedAt: now } });
      }
      await tx.workspaceAuthorization.updateMany({
        where: { projectId: project.id, freelancerId: req.user.userId, revokedAt: null },
        data: { revokedAt: now, refreshTokenHash: hashWorkspaceSecret(randomUUID()) }
      });
      await tx.workspaceConnection.updateMany({
        where: { projectId: project.id, userId: req.user.userId },
        data: { status: "REVOKED", disconnectedAt: now }
      });
      await tx.workspaceActivity.create({
        data: { projectId: project.id, userId: req.user.userId, action: "ACCESS_REVOKED", details: "Freelancer revoked all workspace authorizations for this project." }
      });
      await tx.vSCodeConnection.updateMany({
        where: { userId: req.user.userId, projectId: project.id },
        data: { status: "DISCONNECTED", tokenHash: null }
      });
    });
    res.json({ status: "REVOKED" });
  } catch (error) {
    next(error);
  }
});

export default router;
