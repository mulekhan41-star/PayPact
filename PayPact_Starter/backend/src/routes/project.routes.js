import { Router } from "express";
import { z } from "zod";
import prisma from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { paymentProvider, PLATFORM_FEE_RATE } from "../services/payment-provider.js";
import { issueProjectWorkspaceCode, revokeProjectWorkspace } from "../services/workspace-access.js";

const router = Router();

function containsSearch(value) {
  return String(process.env.DATABASE_URL || "").startsWith("postgres")
    ? { contains: value, mode: "insensitive" }
    : { contains: value };
}

function parseSkillsJson(skills) {
  try {
    const parsed = JSON.parse(skills || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const milestoneInput = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).optional().default(""),
  amount: z.number().positive().finite(),
  dueDate: z.coerce.date().optional().nullable()
});

const projectPhaseInput = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(10).max(5000),
  amount: z.number().positive().finite(),
  startDate: z.coerce.date(),
  deadline: z.coerce.date(),
  expectedDeliverables: z.string().trim().min(3).max(5000),
  acceptanceCriteria: z.string().trim().min(3).max(5000),
  referenceFiles: z.array(z.url().refine(value => URL.canParse(value) && new URL(value).protocol === "https:")).max(10).optional().default([])
});

function validatePhasePlan(phases, totalBudget, projectDeadline = null) {
  if (!Array.isArray(phases) || phases.length < 3 || phases.length > 50) {
    return "A project must have at least three phases.";
  }
  const totalCents = phases.reduce((sum, phase) => sum + Math.round(phase.amount * 100), 0);
  if (totalCents !== Math.round(totalBudget * 100)) {
    return "The sum of phase amounts must equal the project budget exactly.";
  }
  for (let index = 0; index < phases.length; index += 1) {
    const phase = phases[index];
    if (phase.deadline < phase.startDate) return `Phase ${index + 1} deadline must be on or after its start date.`;
    if (index && phase.startDate < phases[index - 1].deadline) {
      return `Phase ${index + 1} must start after Phase ${index}'s deadline.`;
    }
  }
  if (projectDeadline &&
      phases.at(-1).deadline.toISOString().slice(0, 10) > projectDeadline.toISOString().slice(0, 10)) {
    return "The final phase deadline must be on or before the project deadline.";
  }
  return null;
}

function projectInclude(requesterRole) {
  return {
  phases: {
    orderBy: { phaseNumber: "asc" },
    include: {
      payment: true,
      submissions: {
        orderBy: { submittedAt: "desc" },
        include: {
          attachments: { select: { id: true, originalName: true, mimeType: true, size: true, createdAt: true } },
          revisions: { orderBy: { createdAt: "asc" } },
          freelancer: { select: { id: true, name: true } }
        }
      }
    }
  },
  milestones: {
    orderBy: { createdAt: "asc" },
    include: {
      submissions: {
        orderBy: { submittedAt: "desc" },
        include: {
          attachments: { select: { id: true, originalName: true, mimeType: true, size: true, createdAt: true } },
          freelancer: { select: { id: true, name: true } }
        }
      }
    }
  },
  client: { select: { id: true, name: true, email: true } },
  freelancer: {
    select: {
      id: true,
      name: true,
      bio: true,
      ...(requesterRole === "CLIENT" ? {
        email: true,
        freelancerProfile: { select: { allowClientEmailVisibility: true } }
      } : {})
    }
  },
  transactions: { orderBy: { createdAt: "desc" } },
  paymentLedger: {
    orderBy: { createdAt: "desc" },
    include: {
      phase: { select: { phaseNumber: true, title: true } }
    }
  },
  events: {
    include: { actor: { select: { name: true, role: true } } },
    orderBy: { createdAt: "desc" }
  }
  };
}

function applyFreelancerEmailPrivacy(project) {
  if (!project?.freelancer) return project;
  const { email, freelancerProfile, ...freelancer } = project.freelancer;
  return {
    ...project,
    freelancer: {
      ...freelancer,
      ...(freelancerProfile?.allowClientEmailVisibility ? { email } : {})
    }
  };
}

async function recordEvent(tx, projectId, actorId, message) {
  await tx.projectEvent.create({ data: { projectId, actorId, message } });
}

async function notify(tx, userId, title, message, { type = "GENERAL", projectId = null, phaseId = null } = {}) {
  if (userId) await tx.notification.create({ data: { userId, title, message, type, projectId, phaseId } });
}

router.use(requireAuth);

router.get("/freelancers", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") {
      return res.status(403).json({ message: "Only clients can browse freelancers." });
    }

    const search = String(req.query.search || "").trim();
    const searchFilter = search ? containsSearch(search) : null;
    const freelancers = await prisma.user.findMany({
      where: {
        role: "FREELANCER",
        emailVerified: true,
        ...(searchFilter ? {
          OR: [
            { name: searchFilter },
            { bio: searchFilter },
            { freelancerProfile: { professionalTitle: searchFilter } },
            { freelancerProfile: { skills: searchFilter } }
          ]
        } : {})
      },
      select: {
        id: true,
        name: true,
        email: true,
        bio: true,
        website: true,
        freelancerProfile: {
          select: {
            allowClientEmailVisibility: true,
            professionalTitle: true,
            skills: true,
            experienceLevel: true,
            city: true,
            country: true,
            portfolioUrl: true,
            githubUrl: true
          }
        },
        freelancerProjects: {
          where: { status: { in: ["IN_PROGRESS", "COMPLETED"] } },
          select: { id: true }
        }
      },
      orderBy: { name: "asc" },
      take: 50
    });

    res.json({
      freelancers: freelancers.map(({ email, freelancerProfile, freelancerProjects, ...freelancer }) => ({
        ...freelancer,
        ...(freelancerProfile?.allowClientEmailVisibility ? { email } : {}),
        professionalTitle: freelancerProfile?.professionalTitle || null,
        skills: parseSkillsJson(freelancerProfile?.skills),
        experienceLevel: freelancerProfile?.experienceLevel || null,
        location: [freelancerProfile?.city, freelancerProfile?.country].filter(Boolean).join(", ") || null,
        portfolioUrl: freelancerProfile?.portfolioUrl || freelancer.website || null,
        githubUrl: freelancerProfile?.githubUrl || null,
        assignedProjectCount: freelancerProjects.length
      }))
    });
  } catch (error) {
    next(error);
  }
});

router.get("/available", async (req, res, next) => {
  try {
    if (req.user.role !== "FREELANCER") {
      return res.status(403).json({ message: "Only freelancers can view available projects." });
    }

    const search = String(req.query.search || "").trim();
    const searchFilter = search ? containsSearch(search) : null;
    const projects = await prisma.project.findMany({
      where: {
        status: "OPEN",
        freelancerId: null,
        ...(searchFilter ? {
          OR: [
            { title: searchFilter },
            { description: searchFilter }
          ]
        } : {})
      },
      include: {
        phases: { orderBy: { phaseNumber: "asc" } },
        milestones: { orderBy: { createdAt: "asc" } },
        client: { select: { name: true } }
      },
      orderBy: { createdAt: "desc" }
    });

    res.json({ projects });
  } catch (error) {
    next(error);
  }
});

router.post("/", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") {
      return res.status(403).json({ message: "Only clients can create projects." });
    }

    const schema = z.object({
      title: z.string().trim().min(3).max(160),
      description: z.string().trim().min(10).max(10000),
      budget: z.number().positive().finite(),
      deadline: z.coerce.date(),
      phases: z.array(projectPhaseInput).min(3).max(50)
    });
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ message: "Invalid project details.", issues: result.error.issues });
    }

    const { phases, ...projectInput } = result.data;
    const phaseError = validatePhasePlan(phases, projectInput.budget, projectInput.deadline);
    if (phaseError) return res.status(400).json({ message: phaseError });

    const project = await prisma.$transaction(async tx => {
      const created = await tx.project.create({
        data: {
          ...projectInput,
          clientId: req.user.userId,
          phases: {
            create: phases.map((phase, index) => ({
              ...phase,
              phaseNumber: index + 1,
              referenceFiles: JSON.stringify(phase.referenceFiles),
              status: "LOCKED"
            }))
          }
        },
        include: projectInclude(req.user.role)
      });
      await recordEvent(tx, created.id, req.user.userId, "Project created.");
      return tx.project.findUnique({ where: { id: created.id }, include: projectInclude(req.user.role) });
    });

    res.status(201).json({ project: applyFreelancerEmailPrivacy(project) });
  } catch (error) {
    next(error);
  }
});

router.get("/", async (req, res, next) => {
  try {
    const where = req.user.role === "CLIENT"
      ? { clientId: req.user.userId }
      : { freelancerId: req.user.userId };

    const projects = await prisma.project.findMany({
      where,
      include: projectInclude(req.user.role),
      orderBy: { createdAt: "desc" }
    });

    if (req.user.role === "FREELANCER") {
      const now = new Date();
      const upcoming = projects.flatMap(project => (project.phases || [])
        .filter(phase => phase.deadline > now &&
          phase.deadline.getTime() - now.getTime() <= 24 * 60 * 60 * 1000 &&
          ["READY_TO_START", "IN_PROGRESS"].includes(phase.status))
        .map(phase => ({ project, phase })));
      const phaseIds = upcoming.map(({ phase }) => phase.id);
      if (phaseIds.length) {
        const existing = await prisma.notification.findMany({
          where: {
            userId: req.user.userId,
            phaseId: { in: phaseIds },
            type: "PHASE_DEADLINE_APPROACHING",
            createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) }
          },
          select: { phaseId: true }
        });
        const notifiedPhaseIds = new Set(existing.map(notification => notification.phaseId));
        const reminders = upcoming.filter(({ phase }) => !notifiedPhaseIds.has(phase.id));
        if (reminders.length) {
          await prisma.notification.createMany({
            data: reminders.map(({ project, phase }) => ({
              userId: req.user.userId,
              projectId: project.id,
              phaseId: phase.id,
              type: "PHASE_DEADLINE_APPROACHING",
              title: "Phase deadline approaching",
              message: `Phase ${phase.phaseNumber} — ${phase.title} is due within 24 hours.`
            }))
          });
        }
      }
    }

    res.json({ projects: projects.map(applyFreelancerEmailPrivacy) });
  } catch (error) {
    next(error);
  }
});

router.put("/:id/phases", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") return res.status(403).json({ message: "Only the project client can revise project phases." });
    const parsed = z.object({
      phases: z.array(projectPhaseInput).min(3).max(50)
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid phase details.", issues: parsed.error.issues });
    const outcome = await prisma.$transaction(async tx => {
      const project = await tx.project.findFirst({
        where: { id: req.params.id, clientId: req.user.userId },
        include: { phases: { include: { payment: true, submissions: { select: { id: true }, take: 1 } } } }
      });
      if (!project) return { error: "NOT_FOUND" };
      if (project.status !== "OPEN" || project.freelancerId || project.phases.some(phase =>
        phase.status !== "LOCKED" || phase.payment || phase.submissions.length
      )) return { error: "NOT_EDITABLE" };
      const phaseError = validatePhasePlan(parsed.data.phases, project.budget, project.deadline);
      if (phaseError) return { error: "INVALID_PLAN", message: phaseError };
      const unchanged = await tx.project.updateMany({
        where: { id: project.id, clientId: req.user.userId, status: "OPEN", freelancerId: null },
        data: { updatedAt: new Date() }
      });
      if (!unchanged.count) return { error: "NOT_EDITABLE" };
      await tx.projectPhase.deleteMany({ where: { projectId: project.id } });
      await tx.projectPhase.createMany({
        data: parsed.data.phases.map((phase, index) => ({
          ...phase,
          phaseNumber: index + 1,
          referenceFiles: JSON.stringify(phase.referenceFiles),
          status: "LOCKED",
          projectId: project.id
        }))
      });
      await recordEvent(tx, project.id, req.user.userId, `Revised the project phase plan to ${parsed.data.phases.length} phases before acceptance.`);
      return {
        project: await tx.project.findUnique({
          where: { id: project.id },
          include: projectInclude(req.user.role)
        })
      };
    });
    if (outcome.error === "NOT_FOUND") return res.status(404).json({ message: "Project not found." });
    if (outcome.error === "NOT_EDITABLE") return res.status(409).json({ message: "Phases can only be revised before a freelancer accepts the project or any phase work begins." });
    if (outcome.error === "INVALID_PLAN") return res.status(400).json({ message: outcome.message });
    res.json({
      ...outcome,
      project: applyFreelancerEmailPrivacy(outcome.project)
    });
  } catch (error) {
    next(error);
  }
});

router.post("/:id/phases", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") return res.status(403).json({ message: "Only the project client can configure phases." });
    const parsed = z.object({ phases: z.array(projectPhaseInput).min(1).max(50) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid phase details.", issues: parsed.error.issues });
    const outcome = await prisma.$transaction(async tx => {
      const project = await tx.project.findFirst({
        where: { id: req.params.id, clientId: req.user.userId },
        include: { phases: { orderBy: { phaseNumber: "asc" }, include: { payment: true } } }
      });
      if (!project) return { error: "NOT_FOUND" };
      const existing = project.phases;
      const last = existing.at(-1);
      let expectedRemaining = project.budget;
      let firstStatus = "LOCKED";
      if (project.status === "OPEN" && existing.length === 0) {
        if (parsed.data.phases.length < 3) return { error: "MIN_PHASES" };
      } else if (project.status === "IN_PROGRESS" && existing.length > 0) {
        if (existing.length + parsed.data.phases.length < 3) return { error: "MIN_PHASES" };
        const allPreviousReleased = existing.every(phase =>
          phase.status === "COMPLETED" && phase.payment?.status === "RELEASED"
        );
        if (!allPreviousReleased) return { error: "PHASES_ACTIVE" };
        const released = existing.reduce((sum, phase) => sum + phase.amount, 0);
        expectedRemaining = Number((project.budget - released).toFixed(2));
        if (expectedRemaining <= 0) return { error: "NO_REMAINING_BUDGET" };
        firstStatus = "READY_TO_START";
      } else {
        return { error: "NOT_CONFIGURABLE" };
      }

      const total = parsed.data.phases.reduce((sum, phase) => sum + Math.round(phase.amount * 100), 0);
      if (total !== Math.round(expectedRemaining * 100)) return { error: "BUDGET_MISMATCH", expectedRemaining };
      for (let index = 0; index < parsed.data.phases.length; index += 1) {
        const phase = parsed.data.phases[index];
        const previousDeadline = index ? parsed.data.phases[index - 1].deadline : last?.deadline;
        if (phase.deadline < phase.startDate || (previousDeadline && phase.startDate < previousDeadline) ||
            (project.deadline && phase.deadline.toISOString().slice(0, 10) > project.deadline.toISOString().slice(0, 10))) {
          return { error: "INVALID_ORDER", phaseNumber: existing.length + index + 1 };
        }
      }
      const created = await tx.projectPhase.createMany({
        data: parsed.data.phases.map((phase, index) => ({
          ...phase,
          phaseNumber: existing.length + index + 1,
          referenceFiles: JSON.stringify(phase.referenceFiles),
          status: index === 0 ? firstStatus : "LOCKED",
          projectId: project.id
        }))
      });
      if (project.freelancerId) {
        await tx.notification.create({
          data: {
            userId: project.freelancerId,
            projectId: project.id,
            type: "PHASE_AVAILABLE",
            title: "New project phases available",
            message: `${parsed.data.phases.length} phase${parsed.data.phases.length === 1 ? "" : "s"} were configured for “${project.title}”. ${firstStatus === "READY_TO_START" ? `Phase ${existing.length + 1} is ready to start.` : "The phases will unlock after project acceptance."}`
          }
        });
      }
      await recordEvent(tx, project.id, req.user.userId, `Added ${created.count} phase(s) to this project.`);
      return {
        phases: await tx.projectPhase.findMany({ where: { projectId: project.id }, orderBy: { phaseNumber: "asc" } })
      };
    });
    if (outcome.error === "NOT_FOUND") return res.status(404).json({ message: "Project not found." });
    if (outcome.error === "MIN_PHASES") return res.status(400).json({ message: "An unassigned project must have at least three phases." });
    if (outcome.error === "BUDGET_MISMATCH") return res.status(400).json({ message: `Phase amounts must equal the remaining project budget of ${outcome.expectedRemaining}.` });
    if (outcome.error === "INVALID_ORDER") return res.status(400).json({ message: `Phase ${outcome.phaseNumber} dates overlap or are out of sequence.` });
    if (outcome.error === "NO_REMAINING_BUDGET") return res.status(409).json({ message: "This project has no remaining budget to configure." });
    if (outcome.error === "PHASES_ACTIVE") return res.status(409).json({ message: "Remaining phases can only be configured after every existing phase has a confirmed payment release." });
    if (outcome.error === "NOT_CONFIGURABLE") return res.status(409).json({ message: "Phases can only be added before acceptance or after all configured phases are completed and released." });
    res.status(201).json(outcome);
  } catch (error) {
    next(error);
  }
});

router.post("/:id/milestones", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") {
      return res.status(403).json({ message: "Only clients can add milestones." });
    }
    const input = milestoneInput.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ message: "Invalid milestone details.", issues: input.error.issues });
    }

    const outcome = await prisma.$transaction(async tx => {
      const project = await tx.project.findFirst({
        where: { id: req.params.id, clientId: req.user.userId },
        include: { milestones: true }
      });
      if (!project) return { error: { status: 404, message: "Project not found." } };
      if (project.status !== "OPEN") {
        return { error: { status: 409, message: "Milestones can only be changed before a freelancer accepts the project." } };
      }
      const total = project.milestones.reduce((sum, milestone) => sum + milestone.amount, 0) + input.data.amount;
      if (total > project.budget) {
        return { error: { status: 400, message: "Milestone amounts cannot exceed the project budget." } };
      }
      const created = await tx.milestone.create({
        data: { ...input.data, projectId: project.id }
      });
      await recordEvent(tx, project.id, req.user.userId, `Added milestone: ${created.title}.`);
      return { milestone: created };
    });
    if (outcome.error) return res.status(outcome.error.status).json({ message: outcome.error.message });
    res.status(201).json({ milestone: outcome.milestone });
  } catch (error) {
    next(error);
  }
});

router.patch("/:id/accept", async (req, res, next) => {
  try {
    if (req.user.role !== "FREELANCER") {
      return res.status(403).json({ message: "Only freelancers can accept projects." });
    }

    const result = await prisma.$transaction(async tx => {
      const assigned = await tx.project.updateMany({
        where: { id: req.params.id, status: "OPEN", freelancerId: null },
        data: { freelancerId: req.user.userId, status: "IN_PROGRESS" }
      });
      if (!assigned.count) return null;
      const accepted = await tx.project.findUnique({ where: { id: req.params.id } });
      const firstPhase = await tx.projectPhase.findFirst({
        where: { projectId: accepted.id, phaseNumber: 1 }
      });
      if (firstPhase) {
        await tx.projectPhase.updateMany({
          where: { id: firstPhase.id, projectId: accepted.id, status: "LOCKED" },
          data: { status: "READY_TO_START" }
        });
      }
      const workspace = await issueProjectWorkspaceCode(tx, accepted.id, req.user.userId);
      await recordEvent(tx, accepted.id, req.user.userId, "Freelancer accepted the project.");
      await notify(tx, accepted.clientId, "Freelancer assigned", `A freelancer accepted “${accepted.title}”.`);
      await notify(
        tx,
        req.user.userId,
        "Project accepted",
        `You accepted “${accepted.title}”, which contains ${await tx.projectPhase.count({ where: { projectId: accepted.id } })} payment phases. Phase 1 is ready to start; later phases unlock after approval and demo payment release.`,
        { type: "PROJECT_ACCEPTED", projectId: accepted.id }
      );
      return {
        project: await tx.project.findUnique({
          where: { id: req.params.id },
          include: projectInclude(req.user.role)
        }),
        workspace
      };
    });
    if (!result) return res.status(409).json({ message: "This project is no longer available." });
    res.json({
      project: applyFreelancerEmailPrivacy(result.project),
      workspaceCode: result.workspace.pairingCode,
      workspaceCodeExpiresAt: result.workspace.expiresAt
    });
  } catch (error) {
    next(error);
  }
});

router.patch("/:id/cancel", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") return res.status(403).json({ message: "Only the project client can cancel this project." });
    const result = await prisma.$transaction(async tx => {
      const project = await tx.project.findFirst({ where: { id: req.params.id, clientId: req.user.userId } });
      if (!project) return { error: "NOT_FOUND" };
      if (project.status === "COMPLETED" || project.status === "CANCELLED") return { error: "CONFLICT" };
      await tx.project.update({ where: { id: project.id }, data: { status: "CANCELLED" } });
      await revokeProjectWorkspace(tx, project.id);
      await tx.workspaceActivity.create({
        data: { projectId: project.id, userId: req.user.userId, action: "PROJECT_CANCELLED", details: "Client cancelled the project; workspace access was revoked." }
      });
      await recordEvent(tx, project.id, req.user.userId, "Client cancelled the project and revoked workspace access.");
      await notify(tx, project.freelancerId, "Project cancelled", `Workspace access for “${project.title}” has been revoked.`);
      return { projectId: project.id };
    });
    if (result.error === "NOT_FOUND") return res.status(404).json({ message: "Project not found." });
    if (result.error === "CONFLICT") return res.status(409).json({ message: "Completed or cancelled projects cannot be cancelled again." });
    res.json({ status: "CANCELLED", projectId: result.projectId });
  } catch (error) {
    next(error);
  }
});

router.patch("/:id/assign", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") {
      return res.status(403).json({ message: "Only clients can assign freelancers to projects." });
    }
    const input = z.object({ freelancerId: z.string().trim().min(1) }).safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ message: "Select a valid freelancer to assign." });
    }

    const freelancer = await prisma.user.findFirst({
      where: { id: input.data.freelancerId, role: "FREELANCER", emailVerified: true },
      select: { id: true, name: true }
    });
    if (!freelancer) {
      return res.status(404).json({ message: "Selected freelancer account was not found." });
    }

    const result = await prisma.$transaction(async tx => {
      const existing = await tx.project.findFirst({
        where: { id: req.params.id, clientId: req.user.userId },
        select: { id: true, status: true, freelancerId: true, title: true }
      });
      if (!existing) return { error: "NOT_FOUND" };
      if (existing.status !== "OPEN" || existing.freelancerId) return { error: "CONFLICT" };

      const assigned = await tx.project.updateMany({
        where: { id: existing.id, clientId: req.user.userId, status: "OPEN", freelancerId: null },
        data: { freelancerId: freelancer.id, status: "IN_PROGRESS" }
      });
      if (!assigned.count) return { error: "CONFLICT" };

      const firstPhase = await tx.projectPhase.findFirst({
        where: { projectId: existing.id, phaseNumber: 1 }
      });
      if (firstPhase) {
        await tx.projectPhase.updateMany({
          where: { id: firstPhase.id, projectId: existing.id, status: "LOCKED" },
          data: { status: "READY_TO_START" }
        });
      }
      await recordEvent(tx, existing.id, req.user.userId, `Client assigned ${freelancer.name} to the project.`);
      await notify(
        tx,
        freelancer.id,
        "Assigned to project",
        `You have been assigned to “${existing.title}”. Phase 1 is ready to start, and you can generate your workspace code in Universal Workspace Access.`,
        { type: "PROJECT_ASSIGNED", projectId: existing.id }
      );
      return {
        project: await tx.project.findUnique({
          where: { id: existing.id },
          include: projectInclude(req.user.role)
        })
      };
    });

    if (result.error === "NOT_FOUND") return res.status(404).json({ message: "Project not found." });
    if (result.error === "CONFLICT") return res.status(409).json({ message: "Only an open, unassigned project can be assigned." });
    res.json({ project: applyFreelancerEmailPrivacy(result.project) });
  } catch (error) {
    next(error);
  }
});

router.patch("/:id/reassign", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") return res.status(403).json({ message: "Only the project client can reassign a freelancer." });
    const result = await prisma.$transaction(async tx => {
      const project = await tx.project.findFirst({
        where: { id: req.params.id, clientId: req.user.userId },
        include: {
          milestones: true,
          phases: { include: { payment: true, submissions: { select: { id: true }, take: 1 } } }
        }
      });
      if (!project) return { error: "NOT_FOUND" };
      if (project.status !== "IN_PROGRESS" || !project.freelancerId) return { error: "CONFLICT" };
      const phaseWorkStarted = project.phases.some(phase =>
        !["LOCKED", "READY_TO_START"].includes(phase.status) || phase.payment || phase.submissions.length > 0
      );
      if (project.fundingStatus !== "UNFUNDED" || project.milestones.some(item => item.status !== "PENDING") || phaseWorkStarted) {
        return { error: "WORK_STARTED" };
      }
      const previousFreelancerId = project.freelancerId;
      await revokeProjectWorkspace(tx, project.id);
      await tx.workspaceActivity.create({
        data: { projectId: project.id, userId: req.user.userId, action: "PROJECT_REASSIGNED", details: "Client reopened the project; previous workspace access was revoked." }
      });
      await tx.projectPhase.updateMany({
        where: { projectId: project.id, status: "READY_TO_START" },
        data: { status: "LOCKED" }
      });
      await tx.project.update({
        where: { id: project.id },
        data: { freelancerId: null, status: "OPEN" }
      });
      await recordEvent(tx, project.id, req.user.userId, "Client reopened the project for freelancer reassignment and revoked the previous workspace access.");
      await notify(tx, previousFreelancerId, "Project reassigned", `Your assignment for “${project.title}” ended and its workspace access was revoked.`);
      return { projectId: project.id };
    });
    if (result.error === "NOT_FOUND") return res.status(404).json({ message: "Project not found." });
    if (result.error === "CONFLICT") return res.status(409).json({ message: "Only an assigned, in-progress project can be reassigned." });
    if (result.error === "WORK_STARTED") return res.status(409).json({ message: "A project cannot be reassigned after funding or milestone work starts." });
    res.json({ status: "OPEN", projectId: result.projectId, message: "Project reopened. A new freelancer will receive a new project-specific code when they accept it." });
  } catch (error) {
    next(error);
  }
});

router.post("/:id/fund", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") {
      return res.status(403).json({ message: "Only clients can record project funding." });
    }
    const project = await prisma.project.findFirst({
      where: { id: req.params.id, clientId: req.user.userId },
      include: { milestones: true, phases: true }
    });
    if (!project) return res.status(404).json({ message: "Project not found." });
    if (!project.freelancerId) {
      return res.status(409).json({ message: "A freelancer must accept the project before demo funding can be recorded." });
    }
    if (project.fundingStatus !== "UNFUNDED") {
      return res.status(409).json({ message: "This project already has a funding record." });
    }
    if (!project.milestones.length && !project.phases.length) {
      return res.status(400).json({ message: "Configure at least one project milestone or phase before recording demo funding." });
    }

    const funded = await prisma.$transaction(async tx => {
      const result = await tx.project.updateMany({
        where: {
          id: project.id,
          clientId: req.user.userId,
          status: "IN_PROGRESS",
          fundingStatus: "UNFUNDED"
        },
        data: { fundingStatus: "DEMO_FUNDED" }
      });
      if (!result.count) return false;
      await tx.milestone.updateMany({
        where: { projectId: project.id, paymentStatus: "UNFUNDED" },
        data: { paymentStatus: "DEMO_FUNDED" }
      });
      await tx.phasePayment.updateMany({
        where: { projectId: project.id, status: "NOT_RELEASED" },
        data: { status: "PENDING" }
      });
      await paymentProvider.recordFunding(tx, {
        projectId: project.id,
        userId: req.user.userId,
        amount: project.budget
      });
      await recordEvent(tx, project.id, req.user.userId, "Demo funding was recorded (no money was transferred).");
      await notify(tx, project.freelancerId, "Demo funding recorded", `Demo funding was recorded for “${project.title}”.`);
      return true;
    });
    if (!funded) return res.status(409).json({ message: "This project already has a funding record." });

    const updatedProject = await prisma.project.findUnique({
      where: { id: project.id },
      include: projectInclude(req.user.role)
    });
    res.json({ project: applyFreelancerEmailPrivacy(updatedProject) });
  } catch (error) {
    next(error);
  }
});

router.patch("/:projectId/milestones/:milestoneId/submit", async (req, res, next) => {
  try {
    if (req.user.role !== "FREELANCER") {
      return res.status(403).json({ message: "Only freelancers can submit milestones." });
    }
    const body = z.object({ note: z.string().trim().max(2000).optional().default("") }).safeParse(req.body ?? {});
    if (!body.success) {
      return res.status(400).json({ message: "Invalid submission details." });
    }
    const milestone = await prisma.milestone.findFirst({
      where: {
        id: req.params.milestoneId,
        projectId: req.params.projectId,
        project: { freelancerId: req.user.userId }
      },
      include: { project: true }
    });
    if (!milestone) return res.status(404).json({ message: "Milestone not found." });
    if (!["PENDING", "REVISION_REQUESTED"].includes(milestone.status)) {
      return res.status(409).json({ message: "Only pending or revision-requested milestones can be submitted." });
    }

    const submitted = await prisma.$transaction(async tx => {
      const result = await tx.milestone.updateMany({
        where: {
          id: milestone.id,
          projectId: milestone.projectId,
          status: { in: ["PENDING", "REVISION_REQUESTED"] }
        },
        data: { status: "SUBMITTED", submissionNote: body.data.note || null, revisionNote: null }
      });
      if (!result.count) return false;
      await recordEvent(
        tx,
        milestone.projectId,
        req.user.userId,
        `Submitted milestone: ${milestone.title}.${body.data.note ? ` Note: ${body.data.note}` : ""}`
      );
      await notify(tx, milestone.project.clientId, "Milestone submitted", `${milestone.title} is ready for review.`);
      return true;
    });
    if (!submitted) return res.status(409).json({ message: "Only pending or revision-requested milestones can be submitted." });
    res.json({ milestone: await prisma.milestone.findUnique({ where: { id: milestone.id } }) });
  } catch (error) {
    next(error);
  }
});

router.patch("/:projectId/milestones/:milestoneId/revision", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") {
      return res.status(403).json({ message: "Only clients can request revisions." });
    }
    const body = z.object({ note: z.string().trim().min(3).max(1000) }).safeParse(req.body);
    if (!body.success) {
      return res.status(400).json({ message: "A revision note of at least 3 characters is required." });
    }
    const milestone = await prisma.milestone.findFirst({
      where: {
        id: req.params.milestoneId,
        projectId: req.params.projectId,
        project: { clientId: req.user.userId }
      },
      include: { project: true }
    });
    if (!milestone) return res.status(404).json({ message: "Milestone not found." });
    if (milestone.status !== "SUBMITTED") {
      return res.status(409).json({ message: "Only submitted milestones can be sent for revision." });
    }
    const revised = await prisma.$transaction(async tx => {
      const result = await tx.milestone.updateMany({
        where: { id: milestone.id, projectId: milestone.projectId, status: "SUBMITTED" },
        data: { status: "REVISION_REQUESTED", revisionNote: body.data.note }
      });
      if (!result.count) return false;
      await tx.projectSubmission.updateMany({
        where: { milestoneId: milestone.id, status: "SUBMITTED" },
        data: { status: "REVISION_REQUESTED", reviewedAt: new Date() }
      });
      await recordEvent(tx, milestone.projectId, req.user.userId, `Requested a revision for ${milestone.title}: ${body.data.note}`);
      await notify(tx, milestone.project.freelancerId, "Revision requested", `The client requested changes to ${milestone.title}.`);
      return true;
    });
    if (!revised) return res.status(409).json({ message: "Only submitted milestones can be sent for revision." });
    res.json({ milestone: await prisma.milestone.findUnique({ where: { id: milestone.id } }) });
  } catch (error) {
    next(error);
  }
});

router.patch("/:projectId/milestones/:milestoneId/approve", async (req, res, next) => {
  try {
    if (req.user.role !== "CLIENT") {
      return res.status(403).json({ message: "Only clients can approve milestones." });
    }
    const milestone = await prisma.milestone.findFirst({
      where: {
        id: req.params.milestoneId,
        projectId: req.params.projectId,
        project: { clientId: req.user.userId }
      },
      include: { project: { include: { milestones: true } } }
    });
    if (!milestone) return res.status(404).json({ message: "Milestone not found." });
    if (milestone.status !== "SUBMITTED") {
      return res.status(409).json({ message: "Milestone must be submitted before approval." });
    }
    if (milestone.project.fundingStatus === "UNFUNDED") {
      return res.status(409).json({ message: "Record demo funding before approving and releasing this milestone." });
    }

    const approved = await prisma.$transaction(async tx => {
      const result = await tx.milestone.updateMany({
        where: { id: milestone.id, projectId: milestone.projectId, status: "SUBMITTED" },
        data: { status: "APPROVED", paymentStatus: "RELEASED" }
      });
      if (!result.count) return false;
      await tx.projectSubmission.updateMany({
        where: { milestoneId: milestone.id, status: "SUBMITTED" },
        data: { status: "APPROVED", reviewedAt: new Date() }
      });
      const platformFee = Number((milestone.amount * PLATFORM_FEE_RATE).toFixed(2));
      const netAmount = Number((milestone.amount - platformFee).toFixed(2));
      await tx.payment.create({
        data: {
          projectId: milestone.projectId,
          milestoneId: milestone.id,
          freelancerId: milestone.project.freelancerId,
          grossAmount: milestone.amount,
          platformFee,
          netAmount,
          status: "AVAILABLE"
        }
      });
      await paymentProvider.recordRelease(tx, {
        projectId: milestone.projectId,
        milestoneId: milestone.id,
        userId: req.user.userId,
        amount: milestone.amount
      });
      const remainingMilestones = await tx.milestone.count({
        where: { projectId: milestone.projectId, status: { not: "APPROVED" } }
      });
      const projectComplete = remainingMilestones === 0;
      await tx.project.update({
        where: { id: milestone.projectId },
        data: {
          ...(projectComplete ? { status: "COMPLETED" } : {}),
          fundingStatus: projectComplete ? "FULLY_RELEASED" : "PARTIALLY_RELEASED"
        }
      });
      await recordEvent(tx, milestone.projectId, req.user.userId, `Approved ${milestone.title}; demo release recorded.`);
      await notify(tx, milestone.project.freelancerId, "Milestone approved", `The client approved ${milestone.title}. ${new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(netAmount)} was added to your demo available balance. No money was transferred.`);
      return true;
    });
    if (!approved) return res.status(409).json({ message: "Milestone must be submitted before approval." });
    const updatedProject = await prisma.project.findUnique({
      where: { id: milestone.projectId },
      include: projectInclude(req.user.role)
    });
    res.json({ project: applyFreelancerEmailPrivacy(updatedProject) });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ message: "This milestone already has an earnings record." });
    }
    next(error);
  }
});

export default router;
