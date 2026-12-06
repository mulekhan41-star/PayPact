import { Router } from "express";
import { z } from "zod";
import prisma from "../lib/prisma.js";
import { getConfiguredAdminEmails } from "../lib/admin-access.js";
import { requireAuth } from "../middleware/auth.js";
import { requireAdminCleanup } from "../middleware/admin-cleanup.js";

const router = Router();
const confirmationPhrase = "DELETE ALL TEST DATA";
const cleanupRequestSchema = z.object({
  confirmation: z.literal(confirmationPhrase)
}).strict();

function addIds(target, ...values) {
  for (const value of values) {
    if (typeof value === "string" && value) target.add(value);
  }
}

async function deleteDevelopmentTestData() {
  return prisma.$transaction(async tx => {
    const adminEmails = [...getConfiguredAdminEmails()];
    const allUsers = await tx.user.findMany({ select: { id: true, email: true } });
    const configuredAdmins = new Set(adminEmails);
    const users = allUsers.filter(user => !configuredAdmins.has(user.email.trim().toLowerCase()));
    const candidateIds = users.map(user => user.id);
    if (!candidateIds.length) {
      return {
        deletedAccountCount: 0,
        deletedProjectCount: 0,
        preservedAccountCount: 0,
        preservedProjectCount: 0
      };
    }

    const projects = await tx.project.findMany({
      where: {
        OR: [
          { clientId: { in: candidateIds } },
          { freelancerId: { in: candidateIds } }
        ]
      },
      select: { id: true, clientId: true, freelancerId: true }
    });
    const [
      payments,
      payouts,
      transactions,
      ledgerEntries,
      phasePayments
    ] = await Promise.all([
      tx.payment.findMany({
        select: { projectId: true, freelancerId: true, milestone: { select: { projectId: true } } }
      }),
      tx.payout.findMany({
        select: {
          projectId: true,
          freelancerId: true,
          payment: {
            select: { projectId: true, milestone: { select: { projectId: true } } }
          }
        }
      }),
      tx.paymentTransaction.findMany({
        select: { projectId: true, userId: true, milestone: { select: { projectId: true } } }
      }),
      tx.paymentLedger.findMany({
        select: {
          projectId: true,
          userId: true,
          phase: { select: { projectId: true } },
          transaction: { select: { projectId: true } }
        }
      }),
      tx.phasePayment.findMany({
        select: { projectId: true, freelancerId: true, phase: { select: { projectId: true } } }
      })
    ]);

    const financiallyProtectedProjectIds = new Set();
    const financiallyProtectedUserIds = new Set();
    for (const payment of payments) {
      addIds(financiallyProtectedProjectIds, payment.projectId, payment.milestone?.projectId);
      addIds(financiallyProtectedUserIds, payment.freelancerId);
    }
    for (const payout of payouts) {
      addIds(
        financiallyProtectedProjectIds,
        payout.projectId,
        payout.payment.projectId,
        payout.payment.milestone?.projectId
      );
      addIds(financiallyProtectedUserIds, payout.freelancerId);
    }
    for (const transaction of transactions) {
      addIds(financiallyProtectedProjectIds, transaction.projectId, transaction.milestone?.projectId);
      addIds(financiallyProtectedUserIds, transaction.userId);
    }
    for (const entry of ledgerEntries) {
      addIds(
        financiallyProtectedProjectIds,
        entry.projectId,
        entry.phase?.projectId,
        entry.transaction?.projectId
      );
      addIds(financiallyProtectedUserIds, entry.userId);
    }
    for (const payment of phasePayments) {
      addIds(financiallyProtectedProjectIds, payment.projectId, payment.phase.projectId);
      addIds(financiallyProtectedUserIds, payment.freelancerId);
    }

    const candidateIdSet = new Set(candidateIds);
    const projectIdsToDelete = projects
      .filter(project => !financiallyProtectedProjectIds.has(project.id))
      .map(project => project.id);
    const projectsToPreserve = projects.filter(project => financiallyProtectedProjectIds.has(project.id));
    for (const project of projectsToPreserve) {
      if (candidateIdSet.has(project.clientId)) financiallyProtectedUserIds.add(project.clientId);
      if (project.freelancerId && candidateIdSet.has(project.freelancerId)) {
        financiallyProtectedUserIds.add(project.freelancerId);
      }
    }

    const outsideProjectFilter = projectIdsToDelete.length
      ? { projectId: { notIn: projectIdsToDelete } }
      : {};
    const outsidePhaseFilter = projectIdsToDelete.length
      ? { submission: { projectId: { notIn: projectIdsToDelete } } }
      : {};
    const [
      externalEvents,
      externalSubmissions,
      externalPhaseSubmissions,
      externalPhaseReviews,
      externalDeployments
    ] = await Promise.all([
      tx.projectEvent.findMany({
        where: { actorId: { in: candidateIds }, ...outsideProjectFilter },
        select: { actorId: true }
      }),
      tx.projectSubmission.findMany({
        where: { freelancerId: { in: candidateIds }, ...outsideProjectFilter },
        select: { freelancerId: true }
      }),
      tx.phaseSubmission.findMany({
        where: { freelancerId: { in: candidateIds }, ...outsideProjectFilter },
        select: { freelancerId: true }
      }),
      tx.phaseSubmissionRevision.findMany({
        where: { reviewerId: { in: candidateIds }, ...outsidePhaseFilter },
        select: { reviewerId: true }
      }),
      tx.deployment.findMany({
        where: { userId: { in: candidateIds }, ...outsideProjectFilter },
        select: { userId: true }
      })
    ]);
    for (const event of externalEvents) financiallyProtectedUserIds.add(event.actorId);
    for (const submission of externalSubmissions) financiallyProtectedUserIds.add(submission.freelancerId);
    for (const submission of externalPhaseSubmissions) financiallyProtectedUserIds.add(submission.freelancerId);
    for (const review of externalPhaseReviews) financiallyProtectedUserIds.add(review.reviewerId);
    for (const deployment of externalDeployments) financiallyProtectedUserIds.add(deployment.userId);

    const userIdsToDelete = candidateIds.filter(id => !financiallyProtectedUserIds.has(id));
    if (projectIdsToDelete.length) {
      await tx.project.deleteMany({ where: { id: { in: projectIdsToDelete } } });
    }
    const deletedUsers = userIdsToDelete.length
      ? await tx.user.deleteMany({ where: { id: { in: userIdsToDelete } } })
      : { count: 0 };

    return {
      deletedAccountCount: deletedUsers.count,
      deletedProjectCount: projectIdsToDelete.length,
      preservedAccountCount: candidateIds.length - deletedUsers.count,
      preservedProjectCount: projectsToPreserve.length
    };
  });
}

router.post("/test-cleanup", requireAuth, requireAdminCleanup, async (req, res, next) => {
  const parsed = cleanupRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: `Type ${confirmationPhrase} exactly to confirm cleanup.` });
  }

  try {
    const result = await deleteDevelopmentTestData();
    res.json({
      message: "Development test data cleanup completed.",
      ...result
    });
  } catch (error) {
    next(error);
  }
});

export default router;
