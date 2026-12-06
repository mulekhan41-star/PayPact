export const PLATFORM_FEE_RATE = 0.02;

export class PaymentProviderError extends Error {
  constructor(message = "The payment provider did not confirm this phase release.") {
    super(message);
    this.name = "PaymentProviderError";
  }
}

export const paymentProvider = {
  mode: "DEMO",

  recordFunding(tx, { projectId, userId, amount }) {
    return tx.paymentTransaction.create({
      data: {
        type: "FUNDING",
        amount,
        status: "DEMO_RECORDED",
        projectId,
        userId
      }
    });
  },

  recordRelease(tx, { projectId, milestoneId, userId, amount }) {
    const fee = Number((amount * PLATFORM_FEE_RATE).toFixed(2));
    return tx.paymentTransaction.create({
      data: {
        type: "RELEASE",
        amount,
        fee,
        status: "DEMO_RELEASED",
        projectId,
        milestoneId,
        userId
      }
    });
  },

  recordPhaseRelease(tx, { projectId, phaseId, userId, amount }) {
    const fee = Number((amount * PLATFORM_FEE_RATE).toFixed(2));
    return tx.paymentTransaction.create({
      data: {
        type: "RELEASE",
        amount,
        fee,
        status: "DEMO_RELEASED",
        projectId,
        userId
      }
    }).then(async transaction => {
      const phasePayment = await tx.phasePayment.findUnique({ where: { phaseId } });
      await tx.phasePayment.update({
        where: { id: phasePayment.id },
        data: {
          status: "RELEASED",
          paymentTransactionId: transaction.id,
          releasedAt: new Date(),
          failureMessage: null
        }
      });
      await tx.paymentLedger.create({
        data: {
          projectId,
          phaseId,
          phasePaymentId: phasePayment.id,
          userId,
          transactionId: transaction.id,
          type: "RELEASE",
          amount,
          fee,
          mode: "DEMO",
          status: "DEMO_RELEASED",
          idempotencyKey: `phase-release:${projectId}:${phaseId}`
        }
      });
      return transaction;
    });
  }
};
