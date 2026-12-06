-- CreateTable
CREATE TABLE "ProjectPhase" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "phaseNumber" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "startDate" DATETIME NOT NULL,
    "deadline" DATETIME NOT NULL,
    "expectedDeliverables" TEXT NOT NULL,
    "acceptanceCriteria" TEXT NOT NULL,
    "referenceFiles" TEXT,
    "status" TEXT NOT NULL DEFAULT 'LOCKED',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ProjectPhase_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PhaseSubmission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "phaseId" TEXT NOT NULL,
    "freelancerId" TEXT NOT NULL,
    "previousSubmissionId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "githubUrl" TEXT,
    "liveUrl" TEXT,
    "demoUrl" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "submittedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" DATETIME,
    CONSTRAINT "PhaseSubmission_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PhaseSubmission_phaseId_projectId_fkey" FOREIGN KEY ("phaseId", "projectId") REFERENCES "ProjectPhase" ("id", "projectId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PhaseSubmission_freelancerId_fkey" FOREIGN KEY ("freelancerId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PhaseSubmission_previousSubmissionId_fkey" FOREIGN KEY ("previousSubmissionId") REFERENCES "PhaseSubmission" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PhaseSubmissionRevision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "submissionId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PhaseSubmissionRevision_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "PhaseSubmission" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PhaseSubmissionRevision_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PhaseSubmissionAttachment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "originalName" TEXT NOT NULL,
    "storageName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "submissionId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PhaseSubmissionAttachment_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "PhaseSubmission" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PhasePayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "phaseId" TEXT NOT NULL,
    "freelancerId" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NOT_RELEASED',
    "mode" TEXT NOT NULL DEFAULT 'DEMO',
    "idempotencyKey" TEXT NOT NULL,
    "paymentTransactionId" TEXT,
    "failureMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "releasedAt" DATETIME,
    CONSTRAINT "PhasePayment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PhasePayment_phaseId_projectId_fkey" FOREIGN KEY ("phaseId", "projectId") REFERENCES "ProjectPhase" ("id", "projectId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PhasePayment_freelancerId_fkey" FOREIGN KEY ("freelancerId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PhasePayment_paymentTransactionId_fkey" FOREIGN KEY ("paymentTransactionId") REFERENCES "PaymentTransaction" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PaymentLedger" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "phaseId" TEXT,
    "phasePaymentId" TEXT,
    "userId" TEXT NOT NULL,
    "transactionId" TEXT,
    "type" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "fee" REAL NOT NULL DEFAULT 0,
    "mode" TEXT NOT NULL DEFAULT 'DEMO',
    "status" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentLedger_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PaymentLedger_phaseId_projectId_fkey" FOREIGN KEY ("phaseId", "projectId") REFERENCES "ProjectPhase" ("id", "projectId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PaymentLedger_phasePaymentId_projectId_phaseId_fkey" FOREIGN KEY ("phasePaymentId", "projectId", "phaseId") REFERENCES "PhasePayment" ("id", "projectId", "phaseId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PaymentLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PaymentLedger_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "PaymentTransaction" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Notification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'GENERAL',
    "readAt" DATETIME,
    "userId" TEXT NOT NULL,
    "projectId" TEXT,
    "phaseId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Notification_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Notification_phaseId_projectId_fkey" FOREIGN KEY ("phaseId", "projectId") REFERENCES "ProjectPhase" ("id", "projectId") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Notification" ("createdAt", "id", "message", "readAt", "title", "userId") SELECT "createdAt", "id", "message", "readAt", "title", "userId" FROM "Notification";
DROP TABLE "Notification";
ALTER TABLE "new_Notification" RENAME TO "Notification";
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");
CREATE INDEX "Notification_projectId_phaseId_idx" ON "Notification"("projectId", "phaseId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "ProjectPhase_projectId_status_idx" ON "ProjectPhase"("projectId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectPhase_projectId_phaseNumber_key" ON "ProjectPhase"("projectId", "phaseNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectPhase_id_projectId_key" ON "ProjectPhase"("id", "projectId");

-- CreateIndex
CREATE INDEX "PhaseSubmission_projectId_phaseId_submittedAt_idx" ON "PhaseSubmission"("projectId", "phaseId", "submittedAt");

-- CreateIndex
CREATE INDEX "PhaseSubmission_freelancerId_submittedAt_idx" ON "PhaseSubmission"("freelancerId", "submittedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PhaseSubmission_id_projectId_phaseId_key" ON "PhaseSubmission"("id", "projectId", "phaseId");

-- CreateIndex
CREATE INDEX "PhaseSubmissionRevision_submissionId_createdAt_idx" ON "PhaseSubmissionRevision"("submissionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PhaseSubmissionAttachment_storageName_key" ON "PhaseSubmissionAttachment"("storageName");

-- CreateIndex
CREATE INDEX "PhaseSubmissionAttachment_submissionId_idx" ON "PhaseSubmissionAttachment"("submissionId");

-- CreateIndex
CREATE UNIQUE INDEX "PhasePayment_phaseId_key" ON "PhasePayment"("phaseId");

-- CreateIndex
CREATE UNIQUE INDEX "PhasePayment_idempotencyKey_key" ON "PhasePayment"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "PhasePayment_paymentTransactionId_key" ON "PhasePayment"("paymentTransactionId");

-- CreateIndex
CREATE INDEX "PhasePayment_projectId_status_idx" ON "PhasePayment"("projectId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PhasePayment_id_projectId_phaseId_key" ON "PhasePayment"("id", "projectId", "phaseId");

-- CreateIndex
CREATE UNIQUE INDEX "PhasePayment_phaseId_projectId_key" ON "PhasePayment"("phaseId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentLedger_transactionId_key" ON "PaymentLedger"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentLedger_idempotencyKey_key" ON "PaymentLedger"("idempotencyKey");

-- CreateIndex
CREATE INDEX "PaymentLedger_projectId_phaseId_createdAt_idx" ON "PaymentLedger"("projectId", "phaseId", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentLedger_userId_createdAt_idx" ON "PaymentLedger"("userId", "createdAt");
