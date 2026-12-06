-- CreateTable
CREATE TABLE "ProjectWorkspaceCode" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "freelancerId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "revokedAt" DATETIME,
    "submittedAt" DATETIME,
    CONSTRAINT "ProjectWorkspaceCode_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ProjectWorkspaceCode_freelancerId_fkey" FOREIGN KEY ("freelancerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WorkspaceAuthorization" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "codeId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "freelancerId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "accessTokenHash" TEXT NOT NULL,
    "refreshTokenHash" TEXT NOT NULL,
    "accessExpiresAt" DATETIME NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" DATETIME,
    "revokedAt" DATETIME,
    CONSTRAINT "WorkspaceAuthorization_codeId_fkey" FOREIGN KEY ("codeId") REFERENCES "ProjectWorkspaceCode" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkspaceAuthorization_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkspaceAuthorization_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkspaceAuthorization_freelancerId_fkey" FOREIGN KEY ("freelancerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WorkspaceConnection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "authorizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "editorName" TEXT NOT NULL,
    "folderName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "connectedAt" DATETIME,
    "disconnectedAt" DATETIME,
    "lastSyncAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkspaceConnection_authorizationId_fkey" FOREIGN KEY ("authorizationId") REFERENCES "WorkspaceAuthorization" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkspaceConnection_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkspaceConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WorkspaceActivity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "authorizationId" TEXT,
    "action" TEXT NOT NULL,
    "details" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkspaceActivity_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkspaceActivity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkspaceActivity_authorizationId_fkey" FOREIGN KEY ("authorizationId") REFERENCES "WorkspaceAuthorization" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectWorkspaceCode_projectId_key" ON "ProjectWorkspaceCode"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectWorkspaceCode_codeHash_key" ON "ProjectWorkspaceCode"("codeHash");

-- CreateIndex
CREATE INDEX "ProjectWorkspaceCode_freelancerId_expiresAt_idx" ON "ProjectWorkspaceCode"("freelancerId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceAuthorization_accessTokenHash_key" ON "WorkspaceAuthorization"("accessTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceAuthorization_refreshTokenHash_key" ON "WorkspaceAuthorization"("refreshTokenHash");

-- CreateIndex
CREATE INDEX "WorkspaceAuthorization_projectId_freelancerId_revokedAt_expiresAt_idx" ON "WorkspaceAuthorization"("projectId", "freelancerId", "revokedAt", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceConnection_authorizationId_key" ON "WorkspaceConnection"("authorizationId");

-- CreateIndex
CREATE INDEX "WorkspaceConnection_projectId_userId_status_idx" ON "WorkspaceConnection"("projectId", "userId", "status");

-- CreateIndex
CREATE INDEX "WorkspaceActivity_projectId_createdAt_idx" ON "WorkspaceActivity"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "WorkspaceActivity_userId_createdAt_idx" ON "WorkspaceActivity"("userId", "createdAt");
