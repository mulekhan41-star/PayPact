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
import { paymentProvider, PLATFORM_FEE_RATE } from "../services/payment-provider.js";
import { revokeProjectWorkspace } from "../services/workspace-access.js";

const router = Router();
const storageDir = resolve(process.env.FILE_STORAGE_PATH || "./private_uploads");
const excludedArchivePath = /(^|\/)(\.env($|\.)|\.git|node_modules|\.next|dist|build|\.vercel|\.netlify)(\/|$)|\.(pem|key|p12|pfx)$/i;
const allowedTypes = new Map([
  [".png", new Set(["image/png"])],
  [".jpg", new Set(["image/jpeg"])],
  [".jpeg", new Set(["image/jpeg"])],
  [".webp", new Set(["image/webp"])],
  [".zip", new Set(["application/zip", "application/x-zip-compressed", "application/octet-stream"])]
]);
function isSafeHttpsUrl(value) {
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
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 5, fields: 8, fieldSize: 12000 },
  fileFilter(req, file, done) {
    const extension = extname(file.originalname).toLowerCase();
    if (!allowedTypes.get(extension)?.has(file.mimetype)) {
      return done(new Error("Only PNG, JPG, WEBP screenshots and ZIP source archives are accepted."));
    }
    done(null, true);
  }
});

const optionalUrl = z.union([z.url().refine(isSafeHttpsUrl), z.literal("")])
  .optional()
  .transform(value => value || null);
const submissionSchema = z.object({
  milestoneId: z.string().min(1),
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(10).max(5000),
  liveUrl: optionalUrl,
  githubUrl: z.union([
    z.url().refine(value => {
      const url = new URL(value);
      return url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        (url.hostname === "github.com" || url.hostname === "www.github.com") &&
        url.pathname.split("/").filter(Boolean).length >= 2;
    }),
    z.literal("")
  ]).optional().transform(value => value || null),
  demoUrl: optionalUrl,
  notes: z.string().trim().max(5000).optional().default("")
});
const submissionInclude = {
  attachments: {
    select: { id: true, originalName: true, mimeType: true, size: true, createdAt: true }
  },
  freelancer: { select: { id: true, name: true } }
};

router.use(requireAuth);

function handleUpload(req, res, next) {
  upload.array("attachments", 5)(req, res, error => {
    if (!error) return next();
    return res.status(400).json({ message: error.message || "Unable to process attachments." });
  });
}

function validateImage(file) {
  const data = file.buffer;
  if (file.mimetype === "image/png") {
    return data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (file.mimetype === "image/jpeg") {
    return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  }
  if (file.mimetype === "image/webp") {
    return data.length >= 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP";
  }
  return false;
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
        const name = entry.fileName;
        const normalized = name.replace(/\/+$/, "");
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        entries += 1;
        uncompressedBytes += entry.uncompressedSize;
        if (
          entries > 5000 ||
          uncompressedBytes > 100 * 1024 * 1024 ||
          entry.uncompressedSize > 25 * 1024 * 1024 ||
          name.includes("\\") ||
          name.startsWith("/") ||
          /^[a-z]:/i.test(name) ||
          normalized.split("/").some(part => part === "..") ||
          excludedArchivePath.test(normalized) ||
          mode === 0o120000
        ) {
          return rejectArchive("Source archives must exclude secrets, private keys, dependencies, build output, symlinks, and unsafe paths (maximum 5,000 files / 100 MB unpacked).");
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

router.post("/projects/:projectId", handleUpload, async (req, res, next) => {
  const storedPaths = [];
  try {
    if (req.user.role !== "FREELANCER") {
      return res.status(403).json({ message: "Only the assigned freelancer can submit completed work." });
    }
    const parsed = submissionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid project submission.", issues: parsed.error.issues });
    }
    const { milestoneId, ...details } = parsed.data;
    const project = await prisma.project.findFirst({
      where: { id: req.params.projectId, freelancerId: req.user.userId },
      include: { milestones: { where: { id: milestoneId } } }
    });
    if (!project) return res.status(404).json({ message: "Assigned project not found." });
    const milestone = project.milestones[0];
    if (!milestone) return res.status(404).json({ message: "Milestone not found." });
    if (!["PENDING", "REVISION_REQUESTED"].includes(milestone.status)) {
      return res.status(409).json({ message: "Only pending or revision-requested milestones can be submitted." });
    }
    if (details.liveUrl && details.githubUrl && new URL(details.liveUrl).hostname === new URL(details.githubUrl).hostname) {
      return res.status(400).json({ message: "Use a public live website URL and a separate GitHub repository URL." });
    }
    for (const file of req.files || []) {
      if (file.mimetype.startsWith("image/") && !validateImage(file)) {
        return res.status(400).json({ message: `The screenshot “${file.originalname}” is not a valid image.` });
      }
      if (file.mimetype.includes("zip") || file.mimetype === "application/octet-stream") {
        try {
          await validateZip(file.buffer);
        } catch (error) {
          return res.status(400).json({ message: error.message });
        }
      }
    }

    await mkdir(storageDir, { recursive: true });
    const files = [];
    for (const file of req.files || []) {
      const extension = extname(file.originalname).toLowerCase();
      const storageName = `${randomUUID()}${extension}`;
      const fullPath = resolve(storageDir, storageName);
      await writeFile(fullPath, file.buffer, { flag: "wx", mode: 0o600 });
      storedPaths.push(fullPath);
      files.push({
        originalName: file.originalname.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 240),
        storageName,
        mimeType: file.mimetype,
        size: file.size
      });
    }

    const result = await prisma.$transaction(async tx => {
      const current = await tx.milestone.findFirst({
        where: {
          id: milestone.id,
          projectId: project.id,
          status: { in: ["PENDING", "REVISION_REQUESTED"] }
        }
      });
      if (!current) return null;
      const submission = await tx.projectSubmission.create({
        data: {
          ...details,
          projectId: project.id,
          milestoneId: milestone.id,
          freelancerId: req.user.userId,
          attachments: { create: files }
        },
        include: submissionInclude
      });
      await tx.milestone.update({
        where: { id: milestone.id },
        data: { status: "SUBMITTED", submissionNote: details.notes || null, revisionNote: null }
      });
      const unfinishedMilestones = await tx.milestone.count({
        where: { projectId: project.id, status: { notIn: ["SUBMITTED", "APPROVED"] } }
      });
      if (unfinishedMilestones === 0) {
        await revokeProjectWorkspace(tx, project.id, { markSubmitted: true });
        await tx.workspaceActivity.create({
          data: { projectId: project.id, userId: req.user.userId, action: "PROJECT_SUBMITTED", details: "All project milestones have been submitted." }
        });
      }
      await tx.projectEvent.create({
        data: { projectId: project.id, actorId: req.user.userId, message: `Submitted completed work for ${milestone.title}.` }
      });
      await tx.notification.create({
        data: {
          userId: project.clientId,
          title: "Completed work submitted",
          message: `${submission.title} is ready for preview and review.`
        }
      });
      return submission;
    });
    if (!result) {
      await Promise.all(storedPaths.map(path => unlink(path).catch(() => {})));
      return res.status(409).json({ message: "This milestone has already been submitted for review." });
    }
    res.status(201).json({ submission: result });
  } catch (error) {
    await Promise.all(storedPaths.map(path => unlink(path).catch(() => {})));
    next(error);
  }
});

router.get("/projects/:projectId", async (req, res, next) => {
  try {
    const project = await prisma.project.findFirst({
      where: {
        id: req.params.projectId,
        OR: [{ clientId: req.user.userId }, { freelancerId: req.user.userId }]
      },
      select: { id: true }
    });
    if (!project) return res.status(404).json({ message: "Project not found." });
    const submissions = await prisma.projectSubmission.findMany({
      where: { projectId: project.id },
      include: submissionInclude,
      orderBy: { submittedAt: "desc" }
    });
    res.json({ submissions });
  } catch (error) {
    next(error);
  }
});

router.get("/attachments/:id", async (req, res, next) => {
  try {
    const attachment = await prisma.submissionAttachment.findFirst({
      where: {
        id: req.params.id,
        submission: {
          project: {
            OR: [{ clientId: req.user.userId }, { freelancerId: req.user.userId }]
          }
        }
      },
      include: { submission: { select: { projectId: true } } }
    });
    if (!attachment) return res.status(404).json({ message: "Attachment not found." });
    const fullPath = resolve(storageDir, attachment.storageName);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", attachment.mimeType);
    const disposition = attachment.mimeType.startsWith("image/") ? "inline" : "attachment";
    res.setHeader("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(attachment.originalName)}`);
    res.sendFile(fullPath, error => {
      if (error && !res.headersSent) next(error);
    });
  } catch (error) {
    next(error);
  }
});

router.patch("/:id/review", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") {
      return res.status(403).json({ message: "Only the project client can review a submission." });
    }
    const input = z.object({
      action: z.enum(["APPROVE", "REVISION", "REJECT"]),
      note: z.string().trim().max(2000).optional().default("")
    }).safeParse(req.body);
    if (!input.success || (input.data.action !== "APPROVE" && input.data.note.length < 3)) {
      return res.status(400).json({ message: "Provide a valid review action and a note for revisions or rejection." });
    }
    const submission = await prisma.projectSubmission.findFirst({
      where: { id: req.params.id, project: { clientId: req.user.userId } },
      include: { milestone: true, project: true }
    });
    if (!submission) return res.status(404).json({ message: "Submission not found." });
    if (submission.status !== "SUBMITTED" || submission.milestone.status !== "SUBMITTED") {
      return res.status(409).json({ message: "Only the current submitted milestone work can be reviewed." });
    }
    if (input.data.action === "APPROVE" && submission.project.fundingStatus === "UNFUNDED") {
      return res.status(409).json({ message: "Record demo funding before approving this milestone." });
    }

    const result = await prisma.$transaction(async tx => {
      const current = await tx.projectSubmission.updateMany({
        where: { id: submission.id, status: "SUBMITTED" },
        data: {
          status: input.data.action === "APPROVE" ? "APPROVED" : input.data.action === "REVISION" ? "REVISION_REQUESTED" : "REJECTED",
          reviewedAt: new Date()
        }
      });
      const currentMilestone = await tx.milestone.updateMany({
        where: { id: submission.milestoneId, status: "SUBMITTED" },
        data: {
          status: input.data.action === "APPROVE" ? "APPROVED" : "REVISION_REQUESTED",
          ...(input.data.action === "APPROVE" ? { paymentStatus: "RELEASED" } : { revisionNote: input.data.note })
        }
      });
      if (!current.count || !currentMilestone.count) return null;

      let payment = null;
      if (input.data.action === "APPROVE") {
        const platformFee = Number((submission.milestone.amount * PLATFORM_FEE_RATE).toFixed(2));
        const netAmount = Number((submission.milestone.amount - platformFee).toFixed(2));
        payment = await tx.payment.create({
          data: {
            projectId: submission.projectId,
            milestoneId: submission.milestoneId,
            freelancerId: submission.freelancerId,
            grossAmount: submission.milestone.amount,
            platformFee,
            netAmount,
            status: "AVAILABLE"
          }
        });
        await paymentProvider.recordRelease(tx, {
          projectId: submission.projectId,
          milestoneId: submission.milestoneId,
          userId: req.user.userId,
          amount: submission.milestone.amount
        });
      }

      if (input.data.action === "APPROVE") {
        const remaining = await tx.milestone.count({
          where: { projectId: submission.projectId, status: { not: "APPROVED" } }
        });
        const complete = remaining === 0;
        await tx.project.update({
          where: { id: submission.projectId },
          data: {
            fundingStatus: complete ? "FULLY_RELEASED" : "PARTIALLY_RELEASED",
            ...(complete ? { status: "COMPLETED" } : {})
          }
        });
        if (complete) {
          await revokeProjectWorkspace(tx, submission.projectId);
          await tx.workspaceActivity.create({
            data: { projectId: submission.projectId, userId: req.user.userId, action: "PROJECT_COMPLETED", details: "All submitted milestones were approved." }
          });
        }
      } else {
        await tx.projectWorkspaceCode.updateMany({
          where: { projectId: submission.projectId, submittedAt: { not: null } },
          data: { submittedAt: null, revokedAt: new Date() }
        });
      }
      const actionLabel = input.data.action === "APPROVE" ? "approved" : input.data.action === "REVISION" ? "requested a revision for" : "rejected";
      await tx.projectEvent.create({
        data: {
          projectId: submission.projectId,
          actorId: req.user.userId,
          message: `${actionLabel} ${submission.title}.${input.data.note ? ` Note: ${input.data.note}` : ""}`
        }
      });
      const notificationTitle = input.data.action === "APPROVE" ? "Submission approved" : input.data.action === "REVISION" ? "Revision requested" : "Submission rejected";
      await tx.notification.create({
        data: {
          userId: submission.freelancerId,
          title: notificationTitle,
          message: input.data.action === "APPROVE"
            ? `The approved milestone added ${netAmountFormatted(payment.netAmount)} to your demo available balance. No money was transferred.`
            : `${submission.title}: ${input.data.note}`
        }
      });
      return { payment };
    });
    if (!result) return res.status(409).json({ message: "Submission was already reviewed." });
    res.json({ message: "Submission review saved.", status: input.data.action, payment: result.payment });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ message: "This milestone has already created an earnings record." });
    }
    next(error);
  }
});

function netAmountFormatted(value) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);
}

export default router;
