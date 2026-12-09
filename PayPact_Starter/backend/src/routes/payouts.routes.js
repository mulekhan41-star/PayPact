import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import prisma from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { PLATFORM_FEE_RATE } from "../services/payment-provider.js";

const router = Router();

router.use(requireAuth);
router.use((req, res, next) => {
  if (req.user.role !== "FREELANCER") {
    return res.status(403).json({ message: "Earnings and payout actions are available to freelancers only." });
  }
  next();
});

router.get("/earnings", async (req, res, next) => {
  try {
    const [payments, phasePayments, payouts, pendingMilestoneApproval, pendingPhaseApproval, beneficiaries] = await Promise.all([
      prisma.payment.findMany({
        where: { freelancerId: req.user.userId },
        include: {
          project: { select: { id: true, title: true } },
          milestone: { select: { title: true } },
          payout: true
        },
        orderBy: { createdAt: "desc" }
      }),
      prisma.phasePayment.findMany({
        where: { freelancerId: req.user.userId, status: { in: ["RELEASED", "FAILED"] } },
        include: {
          project: { select: { id: true, title: true } },
          phase: { select: { phaseNumber: true, title: true } }
        },
        orderBy: { createdAt: "desc" }
      }),
      prisma.payout.findMany({
        where: { freelancerId: req.user.userId },
        include: { beneficiary: { select: { bankName: true, accountLastFour: true, ifsc: true } } },
        orderBy: { createdAt: "desc" }
      }),
      prisma.milestone.aggregate({
        where: {
          status: "SUBMITTED",
          project: { freelancerId: req.user.userId }
        },
        _sum: { amount: true }
      }),
      prisma.projectPhase.aggregate({
        where: {
          status: "SUBMITTED",
          project: { freelancerId: req.user.userId }
        },
        _sum: { amount: true }
      }),
      prisma.bankBeneficiary.findMany({
        where: { userId: req.user.userId, isActive: true },
        select: { id: true, bankName: true, accountLastFour: true, ifsc: true, verificationStatus: true, createdAt: true },
        orderBy: { createdAt: "desc" }
      })
    ]);

    const normalizedPhasePayments = phasePayments.map(phasePayment => {
      const platformFee = Number((phasePayment.amount * PLATFORM_FEE_RATE).toFixed(2));
      const netAmount = Number((phasePayment.amount - platformFee).toFixed(2));
      return {
        id: phasePayment.id,
        kind: "PHASE",
        projectId: phasePayment.projectId,
        phaseId: phasePayment.phaseId,
        project: phasePayment.project,
        milestone: { title: `Phase ${phasePayment.phase.phaseNumber}: ${phasePayment.phase.title}` },
        grossAmount: phasePayment.amount,
        platformFee,
        netAmount,
        status: phasePayment.status === "RELEASED" ? "DEMO_RELEASED" : phasePayment.status,
        currency: "INR",
        mode: phasePayment.mode,
        createdAt: phasePayment.releasedAt || phasePayment.createdAt,
        payout: null
      };
    });

    const releasedPhasePayments = normalizedPhasePayments.filter(item => item.status === "DEMO_RELEASED");
    const combinedPayments = [
      ...payments.map(item => ({ ...item, kind: "MILESTONE" })),
      ...normalizedPhasePayments
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const sum = (records, field) => Number(records.reduce((total, record) => total + record[field], 0).toFixed(2));
    res.json({
      mode: process.env.PAYOUT_MODE || "DEMO",
      providerConfiguration: {
        credentialsPresent: Boolean(process.env.RAZORPAYX_KEY_ID && process.env.RAZORPAYX_KEY_SECRET && process.env.RAZORPAYX_ACCOUNT_NUMBER),
        adapterAvailable: false
      },
      totals: {
        totalEarnings: Number((sum(payments, "netAmount") + sum(releasedPhasePayments, "netAmount")).toFixed(2)),
        availableBalance: Number((
          sum(payments.filter(payment => payment.status === "AVAILABLE"), "netAmount") +
          sum(releasedPhasePayments, "netAmount")
        ).toFixed(2)),
        pendingApproval: Number(((pendingMilestoneApproval._sum.amount || 0) + (pendingPhaseApproval._sum.amount || 0)).toFixed(2)),
        withdrawnAmount: sum(payouts.filter(payout => payout.status === "PAID"), "amount")
      },
      payments: combinedPayments,
      payouts,
      beneficiaries
    });
  } catch (error) {
    next(error);
  }
});

router.post("/beneficiaries", async (req, res, next) => {
  try {
    const input = z.object({
      bankName: z.string().trim().min(2).max(100),
      accountLastFour: z.string().regex(/^\d{4}$/),
      ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/)
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Enter a bank name, last four digits only, and a valid IFSC code." });

    const beneficiary = await prisma.bankBeneficiary.create({
      data: { ...input.data, userId: req.user.userId, verificationStatus: "NOT_VERIFIED" },
      select: { id: true, bankName: true, accountLastFour: true, ifsc: true, verificationStatus: true, createdAt: true }
    });
    res.status(201).json({
      beneficiary,
      message: "Masked bank details saved for demo display only. They are not verified or eligible for real payouts."
    });
  } catch (error) {
    next(error);
  }
});

router.post("/request", async (req, res, next) => {
  try {
    const input = z.object({
      paymentId: z.string().min(1),
      beneficiaryId: z.string().min(1),
      confirmDemoMode: z.literal(true)
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Confirm the demo payout mode and provide a payment and masked beneficiary." });

    const result = await prisma.$transaction(async tx => {
      const [payment, beneficiary] = await Promise.all([
        tx.payment.findFirst({
          where: { id: input.data.paymentId, freelancerId: req.user.userId, status: "AVAILABLE" }
        }),
        tx.bankBeneficiary.findFirst({
          where: { id: input.data.beneficiaryId, userId: req.user.userId, isActive: true }
        })
      ]);
      if (!payment || !beneficiary) return null;

      const reserved = await tx.payment.updateMany({
        where: { id: payment.id, freelancerId: req.user.userId, status: "AVAILABLE" },
        data: { status: "PAYOUT_PENDING" }
      });
      if (!reserved.count) return null;

      const payout = await tx.payout.create({
        data: {
          paymentId: payment.id,
          projectId: payment.projectId,
          freelancerId: req.user.userId,
          beneficiaryId: beneficiary.id,
          amount: payment.netAmount,
          status: "NOT_CONFIGURED",
          mode: "DEMO",
          idempotencyKey: randomUUID(),
          message: "Payout provider is not configured. This request is recorded but no transfer was initiated."
        }
      });
      await tx.notification.create({
        data: {
          userId: req.user.userId,
          title: "Demo payout request recorded",
          message: "No bank transfer was initiated. Configure and verify a payout provider before requesting a real withdrawal."
        }
      });
      return payout;
    });

    if (!result) return res.status(409).json({ message: "Payment is unavailable, already requested, or beneficiary is invalid." });
    res.status(201).json({
      payout: result,
      message: "Demo request recorded only. No successful bank transfer is claimed."
    });
  } catch (error) {
    if (error.code === "P2002") return res.status(409).json({ message: "This payment already has a payout request." });
    next(error);
  }
});

export default router;
