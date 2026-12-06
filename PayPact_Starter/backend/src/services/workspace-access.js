import { createHash, randomInt, randomUUID } from "node:crypto";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const WORKSPACE_CODE_TTL_MS = 8 * 24 * 60 * 60 * 1000;
export const WORKSPACE_ACCESS_TTL_MS = 15 * 60 * 1000;

export function hashWorkspaceSecret(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function makeWorkspaceCode() {
  const characters = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]);
  return `PP-${characters.slice(0, 4).join("")}-${characters.slice(4).join("")}`;
}

export async function issueProjectWorkspaceCode(tx, projectId, freelancerId) {
  const pairingCode = makeWorkspaceCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + WORKSPACE_CODE_TTL_MS);
  const existing = await tx.projectWorkspaceCode.findUnique({ where: { projectId } });

  if (existing) {
    await tx.workspaceAuthorization.updateMany({
      where: { codeId: existing.id, revokedAt: null },
      data: { revokedAt: now }
    });
    await tx.workspaceConnection.updateMany({
      where: { authorization: { codeId: existing.id }, status: { in: ["PENDING", "CONNECTED"] } },
      data: { status: "REVOKED", disconnectedAt: now }
    });
    await tx.projectWorkspaceCode.update({
      where: { id: existing.id },
      data: {
        freelancerId,
        codeHash: hashWorkspaceSecret(pairingCode),
        createdAt: now,
        expiresAt,
        usedAt: null,
        revokedAt: null,
        submittedAt: null
      }
    });
  } else {
    await tx.projectWorkspaceCode.create({
      data: {
        projectId,
        freelancerId,
        codeHash: hashWorkspaceSecret(pairingCode),
        createdAt: now,
        expiresAt
      }
    });
  }

  await tx.workspaceActivity.create({
    data: {
      projectId,
      userId: freelancerId,
      action: "CODE_GENERATED",
      details: "Eight-day project workspace code issued."
    }
  });
  return { pairingCode, expiresAt };
}

export async function revokeProjectWorkspace(tx, projectId, { markSubmitted = false } = {}) {
  const now = new Date();
  const code = await tx.projectWorkspaceCode.findUnique({ where: { projectId } });
  if (code) {
    await tx.projectWorkspaceCode.update({
      where: { id: code.id },
      data: {
        ...(markSubmitted ? { submittedAt: now } : { revokedAt: now })
      }
    });
    await tx.workspaceAuthorization.updateMany({
      where: { codeId: code.id, revokedAt: null },
      data: { revokedAt: now }
    });
  }
  await tx.workspaceConnection.updateMany({
    where: { projectId, status: { in: ["PENDING", "CONNECTED"] } },
    data: { status: "REVOKED", disconnectedAt: now }
  });
}

export function newWorkspaceTokens() {
  return {
    accessToken: randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", ""),
    refreshToken: randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "")
  };
}

export function workspaceCodeStatus(code, projectStatus, assignedFreelancerId, now = new Date()) {
  if (projectStatus === "COMPLETED") return "PROJECT_COMPLETED";
  if (projectStatus === "CANCELLED") return "REVOKED";
  if (code.submittedAt) return "PROJECT_SUBMITTED";
  if (code.revokedAt || code.freelancerId !== assignedFreelancerId) return "REVOKED";
  if (code.expiresAt <= now) return "EXPIRED";
  if (code.expiresAt.getTime() - now.getTime() <= 24 * 60 * 60 * 1000) return "EXPIRING_SOON";
  return "ACTIVE";
}
