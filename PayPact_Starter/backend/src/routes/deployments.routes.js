import { Router } from "express";
import { z } from "zod";
import prisma from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth);

router.post("/projects/:projectId", async (req, res, next) => {
  try {
    if (req.user.role !== "FREELANCER") return res.status(403).json({ message: "Only the assigned freelancer can request a deployment." });
    const input = z.object({
      provider: z.enum(["VERCEL", "NETLIFY"]),
      technology: z.string().trim().max(80).optional().default("Unknown")
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Choose a supported deployment provider." });

    const project = await prisma.project.findFirst({
      where: { id: req.params.projectId, freelancerId: req.user.userId },
      select: { id: true }
    });
    if (!project) return res.status(404).json({ message: "Assigned project not found." });
    const now = new Date();
    const connectedWorkspace = await prisma.workspaceConnection.findFirst({
      where: {
        projectId: project.id,
        userId: req.user.userId,
        status: "CONNECTED",
        authorization: {
          revokedAt: null,
          expiresAt: { gt: now },
          project: { status: "IN_PROGRESS", freelancerId: req.user.userId },
          code: { revokedAt: null, submittedAt: null, expiresAt: { gt: now } }
        }
      },
      select: { id: true }
    });
    if (!connectedWorkspace) {
      return res.status(409).json({ message: "Import and link this selected project folder with the authorized VS Code extension before configuring deployment." });
    }

    const deployment = await prisma.deployment.create({
      data: {
        projectId: project.id,
        userId: req.user.userId,
        provider: input.data.provider,
        technology: input.data.technology,
        status: "BLOCKED_CONFIGURATION",
        logSummary: "Deployment was not started. An authorized provider adapter and credentials are not configured."
      }
    });
    await prisma.deploymentLog.create({
      data: {
        deploymentId: deployment.id,
        stage: "Preparing project",
        message: "Project metadata linked. File upload and build have not started."
      }
    });
    await prisma.notification.create({
      data: {
        userId: req.user.userId,
        title: "Deployment setup required",
        message: `${input.data.provider} deployment was not started because a provider adapter is unavailable. No files were uploaded.`
      }
    });
    await prisma.deploymentLog.create({
      data: {
        deploymentId: deployment.id,
        stage: "Provider setup",
        message: `${input.data.provider} deployment adapter is not configured. No project files or environment variables were uploaded.`
      }
    });
    res.status(201).json({
      deployment: { ...deployment, logs: await prisma.deploymentLog.findMany({ where: { deploymentId: deployment.id }, orderBy: { createdAt: "asc" } }) },
      message: "Provider setup required. No deployment was attempted."
    });
  } catch (error) {
    next(error);
  }
});

router.get("/projects/:projectId", async (req, res, next) => {
  try {
    if (req.user.role !== "FREELANCER") return res.status(403).json({ message: "Deployments are available to the assigned freelancer." });
    const project = await prisma.project.findFirst({
      where: { id: req.params.projectId, freelancerId: req.user.userId },
      select: { id: true }
    });
    if (!project) return res.status(404).json({ message: "Assigned project not found." });
    const deployments = await prisma.deployment.findMany({
      where: { projectId: project.id, userId: req.user.userId },
      include: { logs: { orderBy: { createdAt: "asc" } } },
      orderBy: { createdAt: "desc" }
    });
    res.json({
      deployments,
      providerConfiguration: {
        vercel: Boolean(process.env.VERCEL_TOKEN),
        netlify: Boolean(process.env.NETLIFY_AUTH_TOKEN),
        automatedDeploymentAvailable: false
      }
    });
  } catch (error) {
    next(error);
  }
});

export default router;
