import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { extname, resolve } from "node:path";
import { Router } from "express";
import multer from "multer";
import yauzl from "yauzl";
import { z } from "zod";
import prisma from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { paymentProvider, PaymentProviderError, PLATFORM_FEE_RATE } from "../services/payment-provider.js";
import { revokeProjectWorkspace } from "../services/workspace-access.js";

const router = Router();
const storageDir = resolve(process.env.FILE_STORAGE_PATH || "./private_uploads");
const allowedTypes = new Map([
  [".png", new Set(["image/png"])],
  [".jpg", new Set(["image/jpeg"])],
  [".jpeg", new Set(["image/jpeg"])],
  [".webp", new Set(["image/webp"])],
  [".pdf", new Set(["application/pdf"])],
  [".zip", new Set(["application/zip", "application/x-zip-compressed", "application/octet-stream"])]
]);
const excludedArchivePath = /(^|\/)(\.env($|\.)|\.git|node_modules|\.next|dist|build|\.vercel|\.netlify)(\/|$)|\.(pem|key|p12|pfx)$/i;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 5, fields: 8, fieldSize: 12000 },
  fileFilter(req, file, done) {
    const extension = extname(file.originalname).toLowerCase();
    if (!allowedTypes.get(extension)?.has(file.mimetype)) {
      return done(new Error("Only PNG, JPG, WEBP, PDF and safe ZIP files are accepted."));
    }
    done(null, true);
  }
});

function isSafeHttpsUrl(value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !isIP(hostname) &&
    hostname !== "localhost" &&
    !hostname.endsWith(".localhost") &&
    !hostname.endsWith(".local");
}

const optionalUrl = z.union([z.url().refine(isSafeHttpsUrl), z.literal("")])
  .optional()
  .transform(value => value || null);
const submitSchema = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(10).max(5000),
  githubUrl: z.union([
    z.url().refine(value => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password &&
        ["github.com", "www.github.com"].includes(url.hostname) &&
        url.pathname.split("/").filter(Boolean).length >= 2;
    }),
    z.literal("")
  ]).optional().transform(value => value || null),
  liveUrl: optionalUrl,
  demoUrl: optionalUrl,
  notes: z.string().trim().max(5000).optional().default("")
});
const phaseInclude = {
  payment: true,
  submissions: {
    orderBy: { submittedAt: "desc" },
    include: {
      attachments: { select: { id: true, originalName: true, mimeType: true, size: true, createdAt: true } },
      revisions: { orderBy: { createdAt: "asc" }, include: { reviewer: { select: { name: true, role: true } } } },
      freelancer: { select: { id: true, name: true } }
    }
  }
};

function uploadFiles(req, res, next) {
  upload.array("attachments", 5)(req, res, error => {
    if (!error) return next();
    return res.status(400).json({ message: error.message || "Unable to process phase attachments." });
  });
}

async function recordPhasePaymentFailure(tx, { projectId, phaseId, phaseNumber, title, amount, freelancerId, clientId, projectTitle }, actorId) {
  const payment = await tx.phasePayment.update({
    where: { phaseId },
    data: {
      status: "FAILED",
      failureMessage: "The payment provider did not confirm this phase release."
    }
  });
  const fee = Number((amount * PLATFORM_FEE_RATE).toFixed(2));
  await tx.paymentLedger.create({
    data: {
      projectId,
      phaseId,
      phasePaymentId: payment.id,
      userId: actorId,
      type: "FAILED",
      amount,
      fee,
      mode: paymentProvider.mode,
      status: "FAILED",
      idempotencyKey: `phase-release-failed:${projectId}:${phaseId}:${randomUUID()}`
    }
  });
  for (const userId of new Set([clientId, freelancerId])) {
    await tx.notification.create({
      data: {
        userId,
        projectId,
        phaseId,
        type: "PAYMENT_FAILED",
        title: "Phase payment release needs a retry",
        message: `The payment provider did not confirm the release for ${title} in “${projectTitle}”. The phase remains approved but locked until a retry succeeds. No transfer is reported.`
      }
    });
  }
  await tx.projectEvent.create({
    data: { projectId, actorId, message: `Payment provider did not confirm the release for Phase ${phaseNumber}; the phase payment was marked FAILED and can be retried.` }
  });
}

function validateImage(file) {
  const data = file.buffer;
  if (file.mimetype === "image/png") return data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (file.mimetype === "image/jpeg") return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (file.mimetype === "image/webp") return data.length >= 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP";
  if (file.mimetype === "application/pdf") return data.length >= 5 && data.subarray(0, 5).toString("ascii") === "%PDF-";
  return true;
}

function validateZip(buffer) {
  if (!buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) &&
      !buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x05, 0x06]))) {
    return Promise.reject(new Error("The source archive is not a valid ZIP file."));
  }
  return new Promise((resolveZip, rejectZip) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, zip) => {
      if (error || !zip) return rejectZip(new Error("The source archive could not be inspected safely."));
      let entries = 0;
      let uncompressedBytes = 0;
      let settled = false;
      const rejectArchive = message => {
        if (settled) return;
        settled = true;
        zip.close();
        rejectZip(new Error(message));
      };
      zip.on("error", () => rejectArchive("The source archive could not be inspected safely."));
      zip.on("entry", entry => {
        entries += 1;
        uncompressedBytes += entry.uncompressedSize;
        const normalized = entry.fileName.replace(/\/+$/, "");
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (entries > 5000 || uncompressedBytes > 100 * 1024 * 1024 ||
            entry.uncompressedSize > 25 * 1024 * 1024 ||
            entry.fileName.includes("\\") || entry.fileName.startsWith("/") ||
            /^[a-z]:/i.test(entry.fileName) ||
            normalized.split("/").some(part => part === "..") ||
            excludedArchivePath.test(normalized) || mode === 0o120000) {
          return rejectArchive("ZIP files must exclude secrets, private keys, dependencies, build output, symlinks, and unsafe paths.");
        }
        zip.readEntry();
      });
      zip.on("end", () => {
        if (settled) return;
        settled = true;
        resolveZip();
      });
      zip.readEntry();
    });
  });
}

function phaseStatus(phase) {
  if (phase.payment?.status === "RELEASED" && phase.status === "APPROVED") return "COMPLETED";
  return phase.status;
}

router.get("/projects/:projectId/phases", requireAuth, async (req, res, next) => {
  try {
    const project = await prisma.project.findFirst({
      where: {
        id: req.params.projectId,
        OR: [{ clientId: req.user.userId }, { freelancerId: req.user.userId }]
      },
      include: { phases: { orderBy: { phaseNumber: "asc" }, include: phaseInclude } }
    });
    if (!project) return res.status(404).json({ message: "Project not found." });

    if (req.user.role === "FREELANCER") {
      const now = new Date();
      const approaching = project.phases.filter(phase =>
        phase.deadline > now && phase.deadline.getTime() - now.getTime() <= 24 * 60 * 60 * 1000 &&
        ["READY_TO_START", "IN_PROGRESS"].includes(phase.status)
      );
      for (const phase of approaching) {
        const existing = await prisma.notification.findFirst({
          where: {
            userId: req.user.userId,
            projectId: project.id,
            phaseId: phase.id,
            type: "PHASE_DEADLINE_APPROACHING",
            createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) }
          }
        });
        if (!existing) {
          await prisma.notification.create({
            data: {
              userId: req.user.userId,
              projectId: project.id,
              phaseId: phase.id,
              type: "PHASE_DEADLINE_APPROACHING",
              title: "Phase deadline approaching",
              message: `Phase ${phase.phaseNumber} — ${phase.title} is due within 24 hours.`
            }
          });
        }
      }
    }
    res.json({
      project: {
        id: project.id,
        title: project.title,
        budget: project.budget,
        status: project.status,
        clientId: project.clientId,
        freelancerId: project.freelancerId
      },
      phases: project.phases.map(phase => ({
        ...phase,
        status: phaseStatus(phase),
        referenceFiles: phase.referenceFiles ? JSON.parse(phase.referenceFiles) : []
      }))
    });
  } catch (error) {
    next(error);
  }
});

router.post("/projects/:projectId/phases/:phaseId/submit", requireAuth, uploadFiles, async (req, res, next) => {
  const storedPaths = [];
  try {
    if (req.user.role !== "FREELANCER") return res.status(403).json({ message: "Only the assigned freelancer can submit phase work." });
    const parsed = submitSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid phase submission.", issues: parsed.error.issues });

    const phase = await prisma.projectPhase.findFirst({
      where: {
        id: req.params.phaseId,
        projectId: req.params.projectId,
        project: { freelancerId: req.user.userId, status: "IN_PROGRESS" }
      },
      include: { payment: true, project: true }
    });
    if (!phase) return res.status(404).json({ message: "Assigned project phase not found." });
    if (!["READY_TO_START", "IN_PROGRESS", "REVISION_REQUESTED"].includes(phase.status)) {
      return res.status(409).json({ message: "This phase is locked or already awaiting review." });
    }
    if (phase.phaseNumber > 1) {
      const previous = await prisma.projectPhase.findFirst({
        where: { projectId: phase.projectId, phaseNumber: phase.phaseNumber - 1 },
        include: { payment: true }
      });
      if (!previous || previous.status !== "COMPLETED" || previous.payment?.status !== "RELEASED") {
        return res.status(409).json({ message: "The previous phase must be approved and its payment release confirmed before this phase can start." });
      }
    }
    for (const file of req.files || []) {
      if (!validateImage(file)) return res.status(400).json({ message: `The attachment “${file.originalname}” is not a valid file.` });
      if (file.mimetype.includes("zip") || file.mimetype === "application/octet-stream") {
        try {
          await validateZip(file.buffer);
        } catch (error) {
          return res.status(400).json({ message: error.message });
        }
      }
    }
    await mkdir(storageDir, { recursive: true });
    const attachments = [];
    for (const file of req.files || []) {
      const extension = extname(file.originalname).toLowerCase();
      const storageName = `${randomUUID()}${extension}`;
      const fullPath = resolve(storageDir, storageName);
      await writeFile(fullPath, file.buffer, { flag: "wx", mode: 0o600 });
      storedPaths.push(fullPath);
      attachments.push({
        originalName: file.originalname.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 240),
        storageName,
        mimeType: file.mimetype,
        size: file.size
      });
    }

    const result = await prisma.$transaction(async tx => {
      const current = await tx.projectPhase.updateMany({
        where: {
          id: phase.id,
          projectId: phase.projectId,
          status: { in: ["READY_TO_START", "IN_PROGRESS", "REVISION_REQUESTED"] }
        },
        data: { status: "SUBMITTED" }
      });
      if (!current.count) return null;
      const previousSubmission = await tx.phaseSubmission.findFirst({
        where: { projectId: phase.projectId, phaseId: phase.id, status: { in: ["REVISION_REQUESTED", "REJECTED"] } },
        orderBy: { submittedAt: "desc" }
      });
      const submission = await tx.phaseSubmission.create({
        data: {
          ...parsed.data,
          projectId: phase.projectId,
          phaseId: phase.id,
          freelancerId: req.user.userId,
          previousSubmissionId: previousSubmission?.id || null,
          attachments: { create: attachments }
        },
        include: phaseInclude.submissions.include ? {
          attachments: true,
          revisions: true,
          freelancer: { select: { id: true, name: true } }
        } : undefined
      });
      await tx.projectEvent.create({
        data: { projectId: phase.projectId, actorId: req.user.userId, message: `Submitted work for Phase ${phase.phaseNumber}: ${phase.title}.` }
      });
      const laterPhases = await tx.projectPhase.count({
        where: { projectId: phase.projectId, phaseNumber: { gt: phase.phaseNumber } }
      });
      if (!laterPhases) await revokeProjectWorkspace(tx, phase.projectId, { markSubmitted: true });
      await tx.notification.create({
        data: {
          userId: phase.project.clientId,
          projectId: phase.projectId,
          phaseId: phase.id,
          type: "PHASE_SUBMITTED",
          title: "Phase work submitted",
          message: `Phase ${phase.phaseNumber} — ${phase.title} is ready for review.`
        }
      });
      return submission;
    });
    if (!result) {
      await Promise.all(storedPaths.map(filePath => unlink(filePath).catch(() => {})));
      return res.status(409).json({ message: "This phase was already submitted for review." });
    }
    res.status(201).json({ submission: result });
  } catch (error) {
    await Promise.all(storedPaths.map(filePath => unlink(filePath).catch(() => {})));
    next(error);
  }
});

router.patch("/projects/:projectId/phases/:phaseId/submissions/:submissionId/review", requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") return res.status(403).json({ message: "Only the project client can review phase submissions." });
    const input = z.object({
      action: z.enum(["APPROVE", "REVISION", "REJECT"]),
      note: z.string().trim().max(2000).optional().default("")
    }).safeParse(req.body);
    if (!input.success || (input.data.action !== "APPROVE" && input.data.note.length < 3)) {
      return res.status(400).json({ message: "A feedback note of at least 3 characters is required for a revision or rejection." });
    }

    const submission = await prisma.phaseSubmission.findFirst({
      where: {
        id: req.params.submissionId,
        phaseId: req.params.phaseId,
        projectId: req.params.projectId,
        project: { clientId: req.user.userId }
      },
      include: { phase: { include: { payment: true } }, project: true }
    });
    if (!submission) return res.status(404).json({ message: "Phase submission not found." });
    if (submission.status !== "SUBMITTED" || submission.phase.status !== "SUBMITTED") {
      return res.status(409).json({ message: "Only the current submission for a phase can be reviewed." });
    }
    if (input.data.action === "APPROVE" && submission.project.fundingStatus === "UNFUNDED") {
      return res.status(409).json({ message: "Record demo project funding before approving a phase release." });
    }

    const result = await prisma.$transaction(async tx => {
      const currentPayment = input.data.action === "APPROVE"
        ? await tx.phasePayment.findUnique({ where: { phaseId: submission.phaseId } })
        : null;
      if (currentPayment?.status === "RELEASED") return { error: "ALREADY_RELEASED" };
      const now = new Date();
      const current = await tx.phaseSubmission.updateMany({
        where: { id: submission.id, projectId: submission.projectId, phaseId: submission.phaseId, status: "SUBMITTED" },
        data: {
          status: input.data.action === "APPROVE" ? "APPROVED" : input.data.action === "REVISION" ? "REVISION_REQUESTED" : "REJECTED",
          reviewedAt: now
        }
      });
      const phaseStatus = input.data.action === "APPROVE" ? "APPROVED" : "REVISION_REQUESTED";
      const phaseUpdated = await tx.projectPhase.updateMany({
        where: { id: submission.phaseId, projectId: submission.projectId, status: "SUBMITTED" },
        data: { status: phaseStatus }
      });
      if (!current.count || !phaseUpdated.count) return null;

      if (input.data.action !== "APPROVE") {
        await tx.projectWorkspaceCode.updateMany({
          where: { projectId: submission.projectId, submittedAt: { not: null } },
          data: { submittedAt: null, revokedAt: now }
        });
        await tx.phaseSubmissionRevision.create({
          data: {
            submissionId: submission.id,
            reviewerId: req.user.userId,
            action: input.data.action,
            note: input.data.note
          }
        });
        await tx.notification.create({
          data: {
            userId: submission.freelancerId,
            projectId: submission.projectId,
            phaseId: submission.phaseId,
            type: input.data.action === "REVISION" ? "REVISION_REQUESTED" : "SUBMISSION_REJECTED",
            title: input.data.action === "REVISION" ? "Phase revision requested" : "Phase submission rejected",
            message: `Phase ${submission.phase.phaseNumber} — ${submission.phase.title}: ${input.data.note}`
          }
        });
        await tx.projectEvent.create({
          data: { projectId: submission.projectId, actorId: req.user.userId, message: `${input.data.action === "REVISION" ? "Requested a revision for" : "Rejected"} Phase ${submission.phase.phaseNumber}: ${input.data.note}` }
        });
        return { status: phaseStatus };
      }

      const existingPayment = currentPayment;
      if (existingPayment?.status === "RELEASED") return { error: "ALREADY_RELEASED" };
      const phasePayment = existingPayment || await tx.phasePayment.create({
        data: {
          projectId: submission.projectId,
          phaseId: submission.phaseId,
          freelancerId: submission.freelancerId,
          amount: submission.phase.amount,
          status: "PENDING",
          mode: paymentProvider.mode,
          idempotencyKey: `phase-release:${submission.projectId}:${submission.phaseId}`
        }
      });
      if (phasePayment.amount !== submission.phase.amount || phasePayment.projectId !== submission.projectId) {
        throw new Error("Phase payment amount does not match the authorized phase allocation.");
      }
      const platformFee = Number((submission.phase.amount * PLATFORM_FEE_RATE).toFixed(2));
      try {
        await paymentProvider.recordPhaseRelease(tx, {
          projectId: submission.projectId,
          phaseId: submission.phaseId,
          userId: req.user.userId,
          amount: submission.phase.amount
        });
      } catch (error) {
        if (!(error instanceof PaymentProviderError)) throw error;
        await recordPhasePaymentFailure(tx, {
          projectId: submission.projectId,
          phaseId: submission.phaseId,
          phaseNumber: submission.phase.phaseNumber,
          title: submission.phase.title,
          amount: submission.phase.amount,
          freelancerId: submission.freelancerId,
          clientId: submission.project.clientId,
          projectTitle: submission.project.title
        }, req.user.userId);
        return {
          status: "PAYMENT_FAILED",
          message: "The phase was approved, but its payment release was not confirmed. Retry the release before the next phase can start."
        };
      }
      await tx.projectPhase.update({
        where: { id: submission.phaseId },
        data: { status: "COMPLETED" }
      });

      const phases = await tx.projectPhase.findMany({
        where: { projectId: submission.projectId },
        include: { payment: true },
        orderBy: { phaseNumber: "asc" }
      });
      const releasedTotal = phases.reduce((sum, phase) =>
        sum + (phase.id === submission.phaseId || phase.payment?.status === "RELEASED" ? phase.amount : 0), 0);
      const allComplete = phases.every(phase =>
        phase.id === submission.phaseId ||
        (phase.status === "COMPLETED" && phase.payment?.status === "RELEASED")
      );
      const nextPhase = phases.find(phase => phase.phaseNumber === submission.phase.phaseNumber + 1);
      if (nextPhase) {
        await tx.projectPhase.updateMany({
          where: { id: nextPhase.id, projectId: submission.projectId, status: "LOCKED" },
          data: { status: "READY_TO_START" }
        });
        await tx.notification.create({
          data: {
            userId: submission.freelancerId,
            projectId: submission.projectId,
            phaseId: nextPhase.id,
            type: "PHASE_AVAILABLE",
            title: "Next phase is ready",
            message: `Phase ${nextPhase.phaseNumber} — ${nextPhase.title} is unlocked after Phase ${submission.phase.phaseNumber}'s demo release.`
          }
        });
      }
      const totalReleased = Number(releasedTotal.toFixed(2));
      await tx.project.update({
        where: { id: submission.projectId },
        data: {
          fundingStatus: totalReleased >= submission.project.budget ? "FULLY_RELEASED" : "PARTIALLY_RELEASED",
          ...(allComplete ? { status: "COMPLETED" } : {})
        }
      });
      const net = Number((submission.phase.amount - platformFee).toFixed(2));
      await tx.notification.create({
        data: {
          userId: submission.freelancerId,
          projectId: submission.projectId,
          phaseId: submission.phaseId,
          type: "PAYMENT_RELEASED",
          title: "Phase approved and demo payment released",
          message: `${submission.phase.title}: ${new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(net)} net demo earnings recorded. No real money was transferred.`
        }
      });
      await tx.notification.create({
        data: {
          userId: submission.project.clientId,
          projectId: submission.projectId,
          phaseId: submission.phaseId,
          type: "PHASE_APPROVED",
          title: "Phase approved",
          message: `${submission.phase.title} was approved. Its ${new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(submission.phase.amount)} demo release was recorded once.`
        }
      });
      if (allComplete) {
        await revokeProjectWorkspace(tx, submission.projectId);
        await tx.notification.create({
          data: {
            userId: submission.project.clientId,
            projectId: submission.projectId,
            type: "PROJECT_COMPLETED",
            title: "Project completed",
            message: `All phases of “${submission.project.title}” are approved and have recorded demo releases.`
          }
        });
        await tx.notification.create({
          data: {
            userId: submission.freelancerId,
            projectId: submission.projectId,
            type: "PROJECT_COMPLETED",
            title: "Project completed",
            message: `All phases of “${submission.project.title}” are approved and have recorded demo releases.`
          }
        });
      }
      await tx.projectEvent.create({
        data: { projectId: submission.projectId, actorId: req.user.userId, message: `Approved Phase ${submission.phase.phaseNumber}: ${submission.phase.title}; ${paymentProvider.mode} release recorded.` }
      });
      return {
        status: allComplete ? "PROJECT_COMPLETED" : "PHASE_COMPLETED",
        releasedAmount: totalReleased,
        remainingAmount: Number((submission.project.budget - totalReleased).toFixed(2)),
        payment: { amount: submission.phase.amount, fee: platformFee, netAmount: net, status: "RELEASED", mode: paymentProvider.mode }
      };
    });
    if (!result) return res.status(409).json({ message: "This phase submission was already reviewed." });
    if (result.error === "ALREADY_RELEASED") return res.status(409).json({ message: "This phase payment has already been released." });
    if (result.status === "PAYMENT_FAILED") return res.status(202).json(result);
    res.json(result);
  } catch (error) {
    if (error.code === "P2002") return res.status(409).json({ message: "This phase already has an idempotent payment record." });
    next(error);
  }
});

router.post("/projects/:projectId/phases/:phaseId/payment/retry", requireAuth, async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") return res.status(403).json({ message: "Only the project client can retry a phase payment." });
    const result = await prisma.$transaction(async tx => {
      const phase = await tx.projectPhase.findFirst({
        where: { id: req.params.phaseId, projectId: req.params.projectId, project: { clientId: req.user.userId } },
        include: { payment: true, project: true }
      });
      if (!phase) return { error: "NOT_FOUND" };
      if (phase.status !== "APPROVED" || !phase.payment || phase.payment.status !== "FAILED") return { error: "NOT_RETRYABLE" };
      if (phase.payment.amount !== phase.amount || phase.payment.projectId !== phase.projectId) return { error: "AMOUNT_MISMATCH" };
      await tx.phasePayment.update({
        where: { id: phase.payment.id },
        data: { status: "PENDING", failureMessage: null }
      });
      const fee = Number((phase.amount * PLATFORM_FEE_RATE).toFixed(2));
      try {
        await paymentProvider.recordPhaseRelease(tx, {
          projectId: phase.projectId,
          phaseId: phase.id,
          userId: req.user.userId,
          amount: phase.amount
        });
      } catch (error) {
        if (!(error instanceof PaymentProviderError)) throw error;
        await recordPhasePaymentFailure(tx, {
          projectId: phase.projectId,
          phaseId: phase.id,
          phaseNumber: phase.phaseNumber,
          title: phase.title,
          amount: phase.amount,
          freelancerId: phase.project.freelancerId,
          clientId: phase.project.clientId,
          projectTitle: phase.project.title
        }, req.user.userId);
        return {
          status: "FAILED",
          message: "The payment provider did not confirm the retry. This phase remains approved and the next phase stays locked."
        };
      }
      await tx.projectPhase.update({
        where: { id: phase.id },
        data: { status: "COMPLETED" }
      });
      const phases = await tx.projectPhase.findMany({
        where: { projectId: phase.projectId },
        include: { payment: true },
        orderBy: { phaseNumber: "asc" }
      });
      const releasedTotal = phases.reduce((sum, item) =>
        sum + (item.payment?.status === "RELEASED" ? item.amount : 0), 0);
      const allComplete = phases.every(item =>
        item.status === "COMPLETED" && item.payment?.status === "RELEASED"
      );
      const nextPhase = phases.find(item => item.phaseNumber === phase.phaseNumber + 1);
      if (nextPhase) {
        await tx.projectPhase.updateMany({
          where: { id: nextPhase.id, projectId: phase.projectId, status: "LOCKED" },
          data: { status: "READY_TO_START" }
        });
        await tx.notification.create({
          data: {
            userId: phase.project.freelancerId,
            projectId: phase.projectId,
            phaseId: nextPhase.id,
            type: "PHASE_AVAILABLE",
            title: "Next phase is ready",
            message: `Phase ${nextPhase.phaseNumber} — ${nextPhase.title} is unlocked after the payment retry succeeded.`
          }
        });
      }
      await tx.project.update({
        where: { id: phase.projectId },
        data: {
          fundingStatus: Math.round(releasedTotal * 100) >= Math.round(phase.project.budget * 100) ? "FULLY_RELEASED" : "PARTIALLY_RELEASED",
          ...(allComplete ? { status: "COMPLETED" } : {})
        }
      });
      if (allComplete) {
        await revokeProjectWorkspace(tx, phase.projectId);
        for (const userId of [phase.project.clientId, phase.project.freelancerId]) {
          await tx.notification.create({
            data: {
              userId,
              projectId: phase.projectId,
              type: "PROJECT_COMPLETED",
              title: "Project completed",
              message: `All phases of “${phase.project.title}” are approved and have recorded demo releases.`
            }
          });
        }
      }
      await tx.notification.create({
        data: {
          userId: phase.project.clientId,
          projectId: phase.projectId,
          phaseId: phase.id,
          type: "PAYMENT_RELEASED",
          title: "Phase payment retry succeeded",
          message: `The ${phase.title} release is recorded in the demo ledger. No real money was transferred.`
        }
      });
      await tx.projectEvent.create({
        data: { projectId: phase.projectId, actorId: req.user.userId, message: `Retried Phase ${phase.phaseNumber} payment; ${paymentProvider.mode} release recorded.` }
      });
      await tx.notification.create({
        data: {
          userId: phase.project.freelancerId,
          projectId: phase.projectId,
          phaseId: phase.id,
          type: "PAYMENT_RELEASED",
          title: "Phase payment retry succeeded",
          message: `A ${paymentProvider.mode} payment release retry for ${phase.title} was recorded. No real money was transferred.`
        }
      });
      return { status: "RELEASED", amount: phase.amount, fee, netAmount: phase.amount - fee, mode: paymentProvider.mode };
    });
    if (result.error === "NOT_FOUND") return res.status(404).json({ message: "Project phase not found." });
    if (result.error === "NOT_RETRYABLE") return res.status(409).json({ message: "Only an approved phase payment marked FAILED can be retried." });
    if (result.error === "AMOUNT_MISMATCH") return res.status(409).json({ message: "Phase payment amount no longer matches the configured phase allocation." });
    if (result.status === "FAILED") return res.status(202).json(result);
    res.json(result);
  } catch (error) {
    if (error.code === "P2002") return res.status(409).json({ message: "This phase payment retry has already been recorded." });
    next(error);
  }
});

router.get("/phase-attachments/:attachmentId", requireAuth, async (req, res, next) => {
  try {
    const attachment = await prisma.phaseSubmissionAttachment.findFirst({
      where: {
        id: req.params.attachmentId,
        submission: {
          project: { OR: [{ clientId: req.user.userId }, { freelancerId: req.user.userId }] }
        }
      }
    });
    if (!attachment) return res.status(404).json({ message: "Phase attachment not found." });
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", attachment.mimeType);
    res.setHeader("Content-Disposition", `${attachment.mimeType.startsWith("image/") ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(attachment.originalName)}`);
    res.sendFile(resolve(storageDir, attachment.storageName), error => {
      if (error && !res.headersSent) next(error);
    });
  } catch (error) {
    next(error);
  }
});

export default router;
