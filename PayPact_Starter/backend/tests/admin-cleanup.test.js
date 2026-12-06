import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { isAdminCleanupEnabled } from "../src/lib/admin-access.js";

const backendDir = process.cwd();
const tempDir = await mkdtemp(join(tmpdir(), "paypact-admin-test-"));
const databaseUrl = `file:${join(tempDir, "admin-test.db")}`;
const jwtSecret = "paypact-admin-test-jwt-secret-at-least-32";
const adminEmail = "admin@paypact-test.invalid";
const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
let server;
let baseUrl;
let adminToken;
let ordinaryUserToken;
let seeded = {};

function freePort() {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.once("error", rejectPort);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(error => error ? rejectPort(error) : resolvePort(port));
    });
  });
}

async function request(path, { token, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  return { response, data: await response.json().catch(() => ({})) };
}

async function createUser(email, role = "CLIENT") {
  return prisma.user.create({
    data: {
      name: email.split("@")[0],
      email,
      emailVerified: true,
      passwordHash: "test-only-hash",
      role
    }
  });
}

async function createProject(title, clientId, freelancerId = null) {
  const project = await prisma.project.create({
    data: { title, description: "Test cleanup fixture project", budget: 100, clientId, freelancerId }
  });
  const milestone = await prisma.milestone.create({
    data: { title: "Test milestone", amount: 100, projectId: project.id }
  });
  return { project, milestone };
}

before(async () => {
  const migration = spawnSync("npx", ["--no-install", "prisma", "migrate", "deploy"], {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    encoding: "utf8"
  });
  assert.equal(migration.status, 0, migration.stderr || migration.stdout);

  const admin = await createUser(adminEmail);
  const adminAlias = await createUser("ADMIN@PAYPACT-TEST.INVALID", "FREELANCER");
  const disposable = await createUser("disposable@paypact-test.invalid");
  const protectedClient = await createUser("protected-client@paypact-test.invalid");
  const protectedFreelancer = await createUser("protected-freelancer@paypact-test.invalid", "FREELANCER");
  seeded = { admin, adminAlias, disposable, protectedClient, protectedFreelancer };
  await createProject("Disposable project", disposable.id);
  await createProject("Protected account's test project", protectedClient.id);
  const financialProject = await createProject("Project with a payment", protectedClient.id, protectedFreelancer.id);
  await prisma.payment.create({
    data: {
      projectId: financialProject.project.id,
      milestoneId: financialProject.milestone.id,
      freelancerId: protectedFreelancer.id,
      grossAmount: 100,
      platformFee: 5,
      netAmount: 95
    }
  });

  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["src/server.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      JWT_SECRET: jwtSecret,
      NODE_ENV: "development",
      OTP_MODE: "dev",
      ADMIN_EMAILS: adminEmail,
      ADMIN_TEST_CLEANUP_ENABLED: "true",
      PORT: String(port)
    },
    stdio: "ignore"
  });

  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (server.exitCode !== null) assert.fail("Admin test API exited before becoming available.");
    try {
      if ((await fetch(`${baseUrl}/api/health/ready`)).ok) break;
    } catch {}
    await delay(250);
  }
  assert.equal((await fetch(`${baseUrl}/api/health/ready`)).status, 200);
  adminToken = jwt.sign({ userId: admin.id, role: admin.role }, jwtSecret, { expiresIn: "2h" });
  const freelancerAdminToken = jwt.sign(
    { userId: adminAlias.id, role: adminAlias.role },
    jwtSecret,
    { expiresIn: "2h" }
  );
  ordinaryUserToken = jwt.sign({ userId: disposable.id, role: disposable.role }, jwtSecret, { expiresIn: "2h" });
  const freelancerAdminProfile = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${freelancerAdminToken}` }
  });
  const { user: freelancerAdmin } = await freelancerAdminProfile.json();
  assert.equal(freelancerAdmin.role, "FREELANCER");
  assert.equal(freelancerAdmin.isAdmin, true);
  assert.equal(freelancerAdmin.adminCleanupEnabled, true);
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([
      new Promise(resolveExit => server.once("exit", resolveExit)),
      delay(5000)
    ]);
  }
  await prisma.$disconnect();
  await rm(tempDir, { recursive: true, force: true });
});

test("admin cleanup is enabled only in development with its explicit flag", () => {
  const previousEnvironment = process.env.NODE_ENV;
  const previousFlag = process.env.ADMIN_TEST_CLEANUP_ENABLED;
  try {
    process.env.NODE_ENV = "production";
    process.env.ADMIN_TEST_CLEANUP_ENABLED = "true";
    assert.equal(isAdminCleanupEnabled(), false);
    process.env.NODE_ENV = "development";
    process.env.ADMIN_TEST_CLEANUP_ENABLED = "false";
    assert.equal(isAdminCleanupEnabled(), false);
    process.env.ADMIN_TEST_CLEANUP_ENABLED = "true";
    assert.equal(isAdminCleanupEnabled(), true);
  } finally {
    if (previousEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
    if (previousFlag === undefined) delete process.env.ADMIN_TEST_CLEANUP_ENABLED;
    else process.env.ADMIN_TEST_CLEANUP_ENABLED = previousFlag;
  }
});

test("admin cleanup requires server-side admin authorization and preserves financial records", async () => {
  const unauthenticated = await request("/api/admin/test-cleanup", {
    body: { confirmation: "DELETE ALL TEST DATA" }
  });
  assert.equal(unauthenticated.response.status, 401);

  const ordinary = await request("/api/admin/test-cleanup", {
    token: ordinaryUserToken,
    body: { confirmation: "DELETE ALL TEST DATA" }
  });
  assert.equal(ordinary.response.status, 403);

  const freelancerAdminConfirmation = await request("/api/admin/test-cleanup", {
    token: jwt.sign(
      { userId: seeded.adminAlias.id, role: seeded.adminAlias.role },
      jwtSecret,
      { expiresIn: "2h" }
    ),
    body: { confirmation: "wrong phrase" }
  });
  assert.equal(freelancerAdminConfirmation.response.status, 400);

  const incorrectConfirmation = await request("/api/admin/test-cleanup", {
    token: adminToken,
    body: { confirmation: "delete all test data" }
  });
  assert.equal(incorrectConfirmation.response.status, 400);

  const cleanup = await request("/api/admin/test-cleanup", {
    token: adminToken,
    body: { confirmation: "DELETE ALL TEST DATA" }
  });
  assert.equal(cleanup.response.status, 200, JSON.stringify(cleanup.data));
  assert.equal(cleanup.data.deletedAccountCount, 1);
  assert.equal(cleanup.data.deletedProjectCount, 2);
  assert.equal(cleanup.data.preservedAccountCount, 2);
  assert.equal(cleanup.data.preservedProjectCount, 1);

  assert.ok(await prisma.user.findUnique({ where: { id: seeded.admin.id } }));
  assert.ok(await prisma.user.findUnique({ where: { id: seeded.adminAlias.id } }));
  assert.equal(await prisma.user.findUnique({ where: { id: seeded.disposable.id } }), null);
  assert.ok(await prisma.user.findUnique({ where: { id: seeded.protectedClient.id } }));
  assert.ok(await prisma.user.findUnique({ where: { id: seeded.protectedFreelancer.id } }));
  assert.equal(await prisma.project.count(), 1);
  assert.equal(await prisma.payment.count(), 1);
  assert.equal(await prisma.milestone.count(), 1);

  server.kill("SIGTERM");
  await Promise.race([
    new Promise(resolveExit => server.once("exit", resolveExit)),
    delay(5000)
  ]);
  const disabledPort = await freePort();
  baseUrl = `http://127.0.0.1:${disabledPort}`;
  server = spawn(process.execPath, ["src/server.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      JWT_SECRET: jwtSecret,
      NODE_ENV: "test",
      OTP_MODE: "dev",
      ADMIN_EMAILS: adminEmail,
      ADMIN_TEST_CLEANUP_ENABLED: "true",
      PORT: String(disabledPort)
    },
    stdio: "ignore"
  });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (server.exitCode !== null) assert.fail("Restricted-mode test API exited before becoming available.");
    try {
      if ((await fetch(`${baseUrl}/api/health/ready`)).ok) break;
    } catch {}
    await delay(250);
  }
  const disabled = await request("/api/admin/test-cleanup", {
    token: adminToken,
    body: { confirmation: "DELETE ALL TEST DATA" }
  });
  assert.equal(disabled.response.status, 404);
});
