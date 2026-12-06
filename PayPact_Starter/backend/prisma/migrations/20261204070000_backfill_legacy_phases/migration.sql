-- Preserve each historical milestone as its own phase and link existing
-- release transactions without creating replacement payment transactions.
INSERT INTO "ProjectPhase" (
  "id", "projectId", "phaseNumber", "title", "description", "amount",
  "startDate", "deadline", "expectedDeliverables", "acceptanceCriteria",
  "status", "createdAt", "updatedAt"
)
SELECT
  'legacyphase_' || m."id",
  m."projectId",
  ROW_NUMBER() OVER (PARTITION BY m."projectId" ORDER BY m."createdAt", m."id"),
  m."title",
  COALESCE(NULLIF(m."description", ''), m."title"),
  m."amount",
  m."createdAt",
  CASE
    WHEN m."dueDate" >= m."createdAt" THEN m."dueDate"
    ELSE m."createdAt"
  END,
  COALESCE(NULLIF(m."description", ''), m."title"),
  'Historical milestone acceptance criteria preserved from the project record.',
  CASE
    WHEN EXISTS (
      SELECT 1 FROM "PaymentTransaction" t
      WHERE t."milestoneId" = m."id" AND t."type" = 'RELEASE' AND t."status" = 'DEMO_RELEASED'
    ) THEN 'COMPLETED'
    WHEN m."status" = 'SUBMITTED' THEN 'SUBMITTED'
    WHEN m."status" = 'REVISION_REQUESTED' THEN 'REVISION_REQUESTED'
    WHEN m."status" = 'APPROVED' THEN 'APPROVED'
    WHEN p."freelancerId" IS NOT NULL AND ROW_NUMBER() OVER (PARTITION BY m."projectId" ORDER BY m."createdAt", m."id") = 1 THEN 'READY_TO_START'
    ELSE 'LOCKED'
  END,
  m."createdAt",
  CURRENT_TIMESTAMP
FROM "Milestone" m
JOIN "Project" p ON p."id" = m."projectId"
WHERE NOT EXISTS (
  SELECT 1 FROM "ProjectPhase" existing WHERE existing."projectId" = m."projectId"
);

WITH "LegacyRelease" AS (
  SELECT
    t."id" AS "transactionId",
    t."projectId",
    t."milestoneId",
    t."userId",
    t."amount",
    t."fee",
    t."createdAt",
    ROW_NUMBER() OVER (PARTITION BY t."milestoneId" ORDER BY t."createdAt", t."id") AS "releaseNumber"
  FROM "PaymentTransaction" t
  WHERE t."type" = 'RELEASE'
    AND t."status" = 'DEMO_RELEASED'
    AND t."milestoneId" IS NOT NULL
)
INSERT INTO "PhasePayment" (
  "id", "projectId", "phaseId", "freelancerId", "amount", "status", "mode",
  "idempotencyKey", "paymentTransactionId", "createdAt", "updatedAt", "releasedAt"
)
SELECT
  'legacyphasepayment_' || phase."id",
  release."projectId",
  phase."id",
  project."freelancerId",
  release."amount",
  'RELEASED',
  'DEMO',
  'legacy-phase-release:' || phase."id",
  release."transactionId",
  release."createdAt",
  CURRENT_TIMESTAMP,
  release."createdAt"
FROM "LegacyRelease" release
JOIN "ProjectPhase" phase
  ON phase."projectId" = release."projectId"
 AND phase."id" = 'legacyphase_' || release."milestoneId"
JOIN "Project" project ON project."id" = release."projectId"
WHERE release."releaseNumber" = 1
  AND project."freelancerId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "PhasePayment" payment WHERE payment."phaseId" = phase."id");

INSERT INTO "PaymentLedger" (
  "id", "projectId", "phaseId", "phasePaymentId", "userId", "transactionId",
  "type", "amount", "fee", "mode", "status", "idempotencyKey", "createdAt"
)
SELECT
  'legacyphaseledger_' || payment."id",
  payment."projectId",
  payment."phaseId",
  payment."id",
  txRecord."userId",
  txRecord."id",
  'RELEASE',
  txRecord."amount",
  txRecord."fee",
  'DEMO',
  txRecord."status",
  payment."idempotencyKey",
  txRecord."createdAt"
FROM "PhasePayment" payment
JOIN "PaymentTransaction" txRecord ON txRecord."id" = payment."paymentTransactionId"
WHERE payment."id" LIKE 'legacyphasepayment_%'
  AND NOT EXISTS (SELECT 1 FROM "PaymentLedger" ledger WHERE ledger."transactionId" = txRecord."id");

UPDATE "Project"
SET
  "status" = CASE
    WHEN "status" = 'COMPLETED'
      AND COALESCE((
        SELECT SUM("amount") FROM "PaymentTransaction"
        WHERE "projectId" = "Project"."id" AND "type" = 'RELEASE' AND "status" = 'DEMO_RELEASED'
      ), 0) < "budget"
    THEN CASE WHEN "freelancerId" IS NULL THEN 'OPEN' ELSE 'IN_PROGRESS' END
    ELSE "status"
  END,
  "fundingStatus" = CASE
    WHEN COALESCE((
      SELECT SUM("amount") FROM "PaymentTransaction"
      WHERE "projectId" = "Project"."id" AND "type" = 'RELEASE' AND "status" = 'DEMO_RELEASED'
    ), 0) >= "budget" THEN 'FULLY_RELEASED'
    WHEN COALESCE((
      SELECT SUM("amount") FROM "PaymentTransaction"
      WHERE "projectId" = "Project"."id" AND "type" = 'RELEASE' AND "status" = 'DEMO_RELEASED'
    ), 0) > 0 THEN 'PARTIALLY_RELEASED'
    ELSE "fundingStatus"
  END
WHERE EXISTS (SELECT 1 FROM "ProjectPhase" phase WHERE phase."projectId" = "Project"."id");
