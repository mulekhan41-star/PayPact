import "dotenv/config";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import { after, before, test } from "node:test";

const backendDir = process.cwd();
const tempDir = await mkdtemp(join(tmpdir(), "paypact-phase-test-"));
const databaseUrl = `file:${join(tempDir, "phase-test.db")}`;
let server;
let baseUrl;
let output = "";
let legacyFixture;
let testPrisma;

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

async function request(path, { token, method = "GET", body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      ...headers
    },
    body: body && !(body instanceof FormData) ? JSON.stringify(body) : body
  });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

async function waitForOtp(email, start = 0) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const line = output.slice(start).split("\n").findLast(value => value.includes(`${email} -> `));
    const otp = line?.match(/ -> (\d{6})$/)?.[1];
    if (otp) return otp;
    await delay(50);
  }
  assert.fail(`Development OTP was not logged for ${email}.\n${output}`);
}

async function register(role, suffix) {
  const email = `${role.toLowerCase()}-${suffix}@paypact-test.invalid`;
  const registration = {
    name: `${role} ${suffix}`,
    email,
    password: "paypact-test-password123",
    role,
    consent: true,
    professionalTitle: "Frontend developer",
    skills: ["React"],
    experienceLevel: "Beginner",
    address: "1 Test Street",
    city: "Test City",
    state: "Test State",
    country: "United States"
  };
  const outputStart = output.length;
  const requestOtp = await request("/api/auth/email-verification/request", {
    method: "POST",
    body: registration
  });
  assert.equal(requestOtp.response.status, 200, JSON.stringify(requestOtp.data));
  const otp = await waitForOtp(email, outputStart);
  const verifyOtp = await request("/api/auth/email-verification/verify", {
    method: "POST",
    body: { email, otp }
  });
  assert.equal(verifyOtp.response.status, 200, JSON.stringify(verifyOtp.data));
  return verifyOtp.data;
}

async function login(role) {
  const { response, data } = await request("/api/auth/login", {
    method: "POST",
    body: {
      email: `${role.toLowerCase()}@paypact-test.invalid`,
      password: "paypact-test-password"
    }
  });
  assert.equal(response.status, 200, JSON.stringify(data));
  return data;
}

function phasePlan() {
  return [0, 1, 2].map(index => {
    const startDate = new Date(Date.UTC(2031, 0, 1 + index * 10));
    const deadline = new Date(Date.UTC(2031, 0, 9 + index * 10, 23, 59, 0));
    return {
      title: `Phase ${index + 1}`,
      description: `Detailed scope for project phase number ${index + 1}.`,
      amount: [5000, 7000, 8000][index],
      startDate,
      deadline,
      expectedDeliverables: `Deliverable package ${index + 1}`,
      acceptanceCriteria: `Acceptance criteria for phase number ${index + 1}.`,
      referenceFiles: []
    };
  });
}

function legacyRemainingPlan() {
  return [0, 1].map(index => {
    const startDate = new Date(Date.UTC(2031, 0, 11 + index * 10));
    const deadline = new Date(Date.UTC(2031, 0, 19 + index * 10, 23, 59, 0));
    return {
      title: `Legacy remaining phase ${index + 2}`,
      description: `Detailed scope for legacy remaining phase ${index + 2}.`,
      amount: [7000, 8000][index],
      startDate,
      deadline,
      expectedDeliverables: `Legacy deliverable ${index + 2}`,
      acceptanceCriteria: `Legacy acceptance criteria ${index + 2}.`,
      referenceFiles: []
    };
  });
}

async function createProject(clientToken, suffix) {
  const { response, data } = await request("/api/projects", {
    token: clientToken,
    method: "POST",
    body: {
      title: `Phase workflow ${suffix}`,
      description: "A test project exercising project-specific phase workflows.",
      budget: 20000,
      deadline: new Date("2031-02-01T00:00:00.000Z"),
      phases: phasePlan()
    }
  });
  assert.equal(response.status, 201, JSON.stringify(data));
  return data.project;
}

async function submitPhase(token, projectId, phaseId, suffix) {
  const form = new FormData();
  form.set("title", `Completion ${suffix}`);
  form.set("description", "A completed phase submission with detailed work notes.");
  form.set("githubUrl", "https://github.com/paypact-test/workspace");
  form.set("liveUrl", "");
  form.set("demoUrl", "");
  form.set("notes", "No external payment was made.");
  return request(`/api/projects/${projectId}/phases/${phaseId}/submit`, {
    token,
    method: "POST",
    body: form
  });
}

before(async () => {
  const migration = spawnSync("npx", ["--no-install", "prisma", "migrate", "deploy"], {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    encoding: "utf8"
  });
  assert.equal(migration.status, 0, migration.stderr || migration.stdout);
  const seeded = spawnSync(process.execPath, ["tests/seed-legacy.mjs"], {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    encoding: "utf8"
  });
  assert.equal(seeded.status, 0, seeded.stderr || seeded.stdout);
  legacyFixture = JSON.parse(seeded.stdout);
  for (const migrationFile of [
    "20261204070000_backfill_legacy_phases/migration.sql",
    "20261204073000_adjust_legacy_phase_deadlines/migration.sql",
    "20261204074000_fix_legacy_phase_deadlines/migration.sql"
  ]) {
    const dataMigration = spawnSync("npx", [
      "--no-install", "prisma", "db", "execute",
      "--file", `prisma/migrations/${migrationFile}`,
      "--schema", "prisma/schema.prisma"
    ], {
      cwd: backendDir,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      encoding: "utf8"
    });
    assert.equal(dataMigration.status, 0, dataMigration.stderr || dataMigration.stdout);
  }
  process.env.DATABASE_URL = databaseUrl;
  testPrisma = (await import("../src/lib/prisma.js")).default;
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["src/server.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      JWT_SECRET: "paypact-phase-test-jwt-secret-at-least-32",
      OTP_MODE: "dev",
      NODE_ENV: "test",
      PORT: String(port)
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  server.stdout.on("data", chunk => { output += chunk; });
  server.stderr.on("data", chunk => { output += chunk; });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (server.exitCode !== null) assert.fail(`Test API exited early.\n${output}`);
    try {
      const response = await fetch(`${baseUrl}/api/health/ready`);
      if (response.ok) return;
    } catch {}
    await delay(250);
  }
  assert.fail(`Test API did not become ready.\n${output}`);
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([
      new Promise(resolveExit => server.once("exit", resolveExit)),
      delay(5000)
    ]);
  }
  if (testPrisma) await testPrisma.$disconnect();
  await rm(tempDir, { recursive: true, force: true });
});

test("phase workflow is project-scoped, sequential, idempotent and preserves revision history", async () => {
  const client = await login("client-one");
  const freelancer = await login("freelancer-one");
  const otherFreelancer = await login("freelancer-two");
  const otherClient = await login("client-two");
  const registered = await register("FREELANCER", "fresh");
  assert.equal(registered.user.role, "FREELANCER");
  const legacy = legacyFixture;
  const legacyProjects = await request("/api/projects", { token: client.token });
  const migratedLegacy = legacyProjects.data.projects.find(project => project.id === legacy.projectId);
  assert.equal(migratedLegacy.status, "IN_PROGRESS");
  assert.equal(migratedLegacy.fundingStatus, "PARTIALLY_RELEASED");
  assert.equal(migratedLegacy.transactions.filter(transaction => transaction.id === legacy.transactionId).length, 1);
  assert.equal(migratedLegacy.phases[0].payment.paymentTransactionId, legacy.transactionId);
  assert.equal(new Date(migratedLegacy.phases[0].deadline).getTime(), new Date(migratedLegacy.phases[0].startDate).getTime());
  assert.equal(migratedLegacy.paymentLedger.filter(entry => entry.transactionId === legacy.transactionId).length, 1);
  const configuredLegacy = await request(`/api/projects/${legacy.projectId}/phases`, {
    token: client.token,
    method: "POST",
    body: { phases: legacyRemainingPlan() }
  });
  assert.equal(configuredLegacy.response.status, 201, JSON.stringify(configuredLegacy.data));
  assert.equal(configuredLegacy.data.phases.reduce((sum, phase) => sum + phase.amount, 0), 20000);
  assert.equal(configuredLegacy.data.phases.length, 3);

  const projectA = await createProject(client.token, "A");
  const projectB = await createProject(client.token, "B");
  const phaseA = projectA.phases[0];
  const phaseB = projectB.phases[0];

  const underspecified = await request("/api/projects", {
    token: client.token,
    method: "POST",
    body: { title: "Short", description: "A valid long description", budget: 20000, phases: phasePlan().slice(0, 2) }
  });
  assert.equal(underspecified.response.status, 400);

  for (const project of [projectA, projectB]) {
    const accepted = await request(`/api/projects/${project.id}/accept`, {
      token: freelancer.token,
      method: "PATCH"
    });
    assert.equal(accepted.response.status, 200, JSON.stringify(accepted.data));
    const funded = await request(`/api/projects/${project.id}/fund`, {
      token: client.token,
      method: "POST"
    });
    assert.equal(funded.response.status, 200, JSON.stringify(funded.data));
  }

  const scoped = await request(`/api/projects/${projectB.id}/phases`, { token: freelancer.token });
  assert.equal(scoped.response.status, 200);
  assert.deepEqual(scoped.data.phases.map(phase => phase.id), projectB.phases.map(phase => phase.id));
  const crossProjectSubmit = await submitPhase(freelancer.token, projectB.id, phaseA.id, "cross-project");
  assert.equal(crossProjectSubmit.response.status, 404, `${JSON.stringify(crossProjectSubmit.data)}\n${output}`);
  assert.notEqual(phaseA.id, phaseB.id);
  const unauthorizedSubmission = await submitPhase(otherFreelancer.token, projectA.id, phaseA.id, "unauthorized");
  assert.equal(unauthorizedSubmission.response.status, 404);

  const initialA = await request(`/api/projects/${projectA.id}/phases`, { token: freelancer.token });
  assert.equal(initialA.data.phases[0].status, "READY_TO_START");
  assert.equal(initialA.data.phases[1].status, "LOCKED");
  for (let index = 0; index < projectA.phases.length; index += 1) {
    const phase = projectA.phases[index];
    const before = await request(`/api/projects/${projectA.id}/phases`, { token: freelancer.token });
    assert.equal(before.response.status, 200);
    assert.equal(before.data.phases[index].status, "READY_TO_START");
    const submission = await submitPhase(freelancer.token, projectA.id, phase.id, `A-${index + 1}`);
    assert.equal(submission.response.status, 201, JSON.stringify(submission.data));
    const reviewed = await request(`/api/projects/${projectA.id}/phases/${phase.id}/submissions/${submission.data.submission.id}/review`, {
      token: client.token,
      method: "PATCH",
      body: { action: "APPROVE" }
    });
    assert.equal(reviewed.response.status, 200, JSON.stringify(reviewed.data));
    assert.equal(reviewed.data.payment.status, "RELEASED");
    assert.equal(reviewed.data.payment.mode, "DEMO");
    const duplicate = await request(`/api/projects/${projectA.id}/phases/${phase.id}/submissions/${submission.data.submission.id}/review`, {
      token: client.token,
      method: "PATCH",
      body: { action: "APPROVE" }
    });
    assert.equal(duplicate.response.status, 409);
    if (index < projectA.phases.length - 1) {
      const unlocked = await request(`/api/projects/${projectA.id}/phases`, { token: freelancer.token });
      assert.equal(unlocked.data.phases[index + 1].status, "READY_TO_START");
    }
  }

  const completed = await request(`/api/projects/${projectA.id}/phases`, { token: freelancer.token });
  assert.equal(completed.data.phases.every(phase => phase.status === "COMPLETED"), true);
  assert.equal(completed.data.project.status, "COMPLETED");
  assert.equal(completed.data.phases.reduce((sum, phase) => sum + phase.amount, 0), 20000);
  const storedA = await request("/api/projects", { token: client.token });
  const completedProject = storedA.data.projects.find(project => project.id === projectA.id);
  assert.equal(completedProject.paymentLedger.filter(entry => entry.type === "RELEASE").length, 3);
  assert.equal(completedProject.transactions.filter(entry => entry.type === "RELEASE").length, 3);

  const firstBSubmission = await submitPhase(freelancer.token, projectB.id, phaseB.id, "B-first");
  assert.equal(firstBSubmission.response.status, 201);
  const missingFeedback = await request(`/api/projects/${projectB.id}/phases/${phaseB.id}/submissions/${firstBSubmission.data.submission.id}/review`, {
    token: client.token,
    method: "PATCH",
    body: { action: "REVISION" }
  });
  assert.equal(missingFeedback.response.status, 400);
  const revision = await request(`/api/projects/${projectB.id}/phases/${phaseB.id}/submissions/${firstBSubmission.data.submission.id}/review`, {
    token: client.token,
    method: "PATCH",
    body: { action: "REVISION", note: "Please include the missing acceptance detail." }
  });
  assert.equal(revision.response.status, 200);
  const revised = await submitPhase(freelancer.token, projectB.id, phaseB.id, "B-revision");
  assert.equal(revised.response.status, 201);
  assert.equal(revised.data.submission.previousSubmissionId, firstBSubmission.data.submission.id);
  const phaseHistory = await request(`/api/projects/${projectB.id}/phases`, { token: freelancer.token });
  assert.equal(phaseHistory.data.phases[0].submissions.length, 2);

  await testPrisma.$transaction(async tx => {
    await tx.phaseSubmission.update({
      where: { id: revised.data.submission.id },
      data: { status: "APPROVED", reviewedAt: new Date() }
    });
    await tx.projectPhase.update({
      where: { id: phaseB.id },
      data: { status: "APPROVED" }
    });
    await tx.phasePayment.create({
      data: {
        projectId: projectB.id,
        phaseId: phaseB.id,
        freelancerId: freelancer.user.id,
        amount: phaseB.amount,
        status: "FAILED",
        mode: "DEMO",
        idempotencyKey: `phase-release:${projectB.id}:${phaseB.id}`,
        failureMessage: "Simulated provider failure for retry test."
      }
    });
  });
  const retriedPayment = await request(`/api/projects/${projectB.id}/phases/${phaseB.id}/payment/retry`, {
    token: client.token,
    method: "POST"
  });
  assert.equal(retriedPayment.response.status, 200, `${JSON.stringify(retriedPayment.data)}\n${output}`);
  assert.equal(retriedPayment.data.status, "RELEASED");
  assert.equal(retriedPayment.data.mode, "DEMO");
  const retryResult = await request(`/api/projects/${projectB.id}/phases`, { token: freelancer.token });
  assert.equal(retryResult.data.phases[0].status, "COMPLETED");
  assert.equal(retryResult.data.phases[1].status, "READY_TO_START");

  const wrongClientReview = await request(`/api/projects/${projectB.id}/phases/${phaseB.id}/submissions/${revised.data.submission.id}/review`, {
    token: otherClient.token,
    method: "PATCH",
    body: { action: "APPROVE" }
  });
  assert.equal(wrongClientReview.response.status, 404);
});
