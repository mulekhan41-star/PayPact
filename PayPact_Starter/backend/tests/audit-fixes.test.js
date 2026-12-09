import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import { after, before, test } from "node:test";

const backendDir = process.cwd();
const tempDir = await mkdtemp(join(tmpdir(), "paypact-audit-test-"));
const databaseUrl = `file:${join(tempDir, "audit-test.db")}`;
let server;
let baseUrl;
let output = "";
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

async function request(path, { token, method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {})
    },
    body: body && !(body instanceof FormData) ? JSON.stringify(body) : body
  });
  return { response, data: await response.json().catch(() => ({})) };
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

async function registerUser(role, email, name) {
  const common = {
    name,
    email,
    password: "securepass123",
    role,
    consent: true
  };
  const payload = role === "CLIENT"
    ? {
      ...common,
      companyName: "Audit Client Co",
      businessType: "Technology",
      businessAddress: "100 Audit Road",
      city: "Bengaluru",
      state: "Karnataka",
      country: "India"
    }
    : {
      ...common,
      professionalTitle: "Full-stack Developer",
      skills: ["React", "Node.js"],
      experienceLevel: "Advanced",
      address: "200 Audit Street",
      city: "Bengaluru",
      state: "Karnataka",
      country: "India"
    };
  const start = output.length;
  const reqRes = await request("/api/auth/email-verification/request", { method: "POST", body: payload });
  assert.equal(reqRes.response.status, 200, JSON.stringify(reqRes.data));
  const otp = await waitForOtp(email, start);
  const verRes = await request("/api/auth/email-verification/verify", {
    method: "POST",
    body: { email, otp }
  });
  assert.equal(verRes.response.status, 200, JSON.stringify(verRes.data));
  return verRes.data;
}

function makeThreePhases() {
  return [0, 1, 2].map(index => ({
    title: `Phase ${index + 1}`,
    description: `Detailed phase deliverable scope number ${index + 1}.`,
    amount: [3000, 3000, 4000][index],
    startDate: new Date(Date.UTC(2031, 1, 1 + index * 10)),
    deadline: new Date(Date.UTC(2031, 1, 9 + index * 10, 23, 59, 0)),
    expectedDeliverables: `Deliverable ${index + 1}`,
    acceptanceCriteria: `Acceptance ${index + 1}`,
    referenceFiles: []
  }));
}

before(async () => {
  const migration = spawnSync("npx", ["--no-install", "prisma", "migrate", "deploy"], {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    encoding: "utf8"
  });
  assert.equal(migration.status, 0, migration.stderr || migration.stdout);
  process.env.DATABASE_URL = databaseUrl;
  testPrisma = (await import("../src/lib/prisma.js")).default;
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["src/server.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      JWT_SECRET: "paypact-audit-test-jwt-secret-at-least-32",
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
      if ((await fetch(`${baseUrl}/api/health/ready`)).ok) return;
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

test("client can assign freelancer, reassign resets phase 1, and phase earnings appear in payouts", async () => {
  const client = await registerUser("CLIENT", "audit-client@paypact-test.invalid", "Audit Client");
  const freelancer = await registerUser("FREELANCER", "audit-freelancer@paypact-test.invalid", "Audit Freelancer");

  // Freelancer directory includes profile details and blocks freelancers from browsing
  const forbiddenDir = await request("/api/projects/freelancers", { token: freelancer.token });
  assert.equal(forbiddenDir.response.status, 403);
  const directory = await request("/api/projects/freelancers", { token: client.token });
  assert.equal(directory.response.status, 200);
  const listed = directory.data.freelancers.find(f => f.id === freelancer.user.id);
  assert.equal(listed.professionalTitle, "Full-stack Developer");
  assert.deepEqual(listed.skills, ["React", "Node.js"]);

  // Client creates project with 3 phases
  const created = await request("/api/projects", {
    token: client.token,
    method: "POST",
    body: {
      title: "Audit Assign Workflow",
      description: "Testing client assignment, phase release, and earnings aggregation.",
      budget: 10000,
      deadline: new Date("2031-03-15T00:00:00.000Z"),
      phases: makeThreePhases()
    }
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.data));
  const project = created.data.project;

  // Freelancer cannot assign themselves via client endpoint
  const freelancerAssign = await request(`/api/projects/${project.id}/assign`, {
    token: freelancer.token,
    method: "PATCH",
    body: { freelancerId: freelancer.user.id }
  });
  assert.equal(freelancerAssign.response.status, 403);

  // Client assigns freelancer to OPEN project
  const assigned = await request(`/api/projects/${project.id}/assign`, {
    token: client.token,
    method: "PATCH",
    body: { freelancerId: freelancer.user.id }
  });
  assert.equal(assigned.response.status, 200, JSON.stringify(assigned.data));
  assert.equal(assigned.data.project.status, "IN_PROGRESS");
  assert.equal(assigned.data.project.freelancerId, freelancer.user.id);
  assert.equal(assigned.data.project.phases[0].status, "READY_TO_START");

  // Freelancer can generate workspace code for client-assigned project
  const codeRes = await request(`/api/integrations/workspace/projects/${project.id}/code`, {
    token: freelancer.token,
    method: "POST"
  });
  assert.equal(codeRes.response.status, 201, JSON.stringify(codeRes.data));
  assert.match(codeRes.data.pairingCode, /^PP-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

  // Client reopens before funding/work -> Phase 1 resets back to LOCKED
  const reopened = await request(`/api/projects/${project.id}/reassign`, {
    token: client.token,
    method: "PATCH"
  });
  assert.equal(reopened.response.status, 200, JSON.stringify(reopened.data));
  const afterReopen = await request("/api/projects", { token: client.token });
  const reopenedProject = afterReopen.data.projects.find(p => p.id === project.id);
  assert.equal(reopenedProject.status, "OPEN");
  assert.equal(reopenedProject.phases[0].status, "LOCKED");

  // Re-assign and record demo funding
  await request(`/api/projects/${project.id}/assign`, {
    token: client.token,
    method: "PATCH",
    body: { freelancerId: freelancer.user.id }
  });
  const funded = await request(`/api/projects/${project.id}/fund`, {
    token: client.token,
    method: "POST"
  });
  assert.equal(funded.response.status, 200);

  // Submit Phase 1 and verify pendingApproval reflects it
  const form = new FormData();
  form.set("title", "Phase 1 Delivery");
  form.set("description", "Completed first phase work ready for review.");
  form.set("githubUrl", "https://github.com/paypact-test/repo");
  const sub = await request(`/api/projects/${project.id}/phases/${project.phases[0].id}/submit`, {
    token: freelancer.token,
    method: "POST",
    body: form
  });
  assert.equal(sub.response.status, 201, JSON.stringify(sub.data));

  const pendingEarnings = await request("/api/payouts/earnings", { token: freelancer.token });
  assert.equal(pendingEarnings.response.status, 200);
  assert.equal(pendingEarnings.data.totals.pendingApproval, 3000);

  // Client approves Phase 1 -> earnings totals reflect net amount (3000 - 2% = 2940)
  const approved = await request(
    `/api/projects/${project.id}/phases/${project.phases[0].id}/submissions/${sub.data.submission.id}/review`,
    { token: client.token, method: "PATCH", body: { action: "APPROVE" } }
  );
  assert.equal(approved.response.status, 200, JSON.stringify(approved.data));

  const afterApprovalEarnings = await request("/api/payouts/earnings", { token: freelancer.token });
  assert.equal(afterApprovalEarnings.response.status, 200);
  assert.equal(afterApprovalEarnings.data.totals.totalEarnings, 2940);
  assert.equal(afterApprovalEarnings.data.totals.availableBalance, 2940);
  assert.equal(afterApprovalEarnings.data.totals.pendingApproval, 0);
  assert.equal(afterApprovalEarnings.data.payments.length, 1);
  assert.equal(afterApprovalEarnings.data.payments[0].kind, "PHASE");

  // Reassign is blocked once phase work/funding started
  const blockedReassign = await request(`/api/projects/${project.id}/reassign`, {
    token: client.token,
    method: "PATCH"
  });
  assert.equal(blockedReassign.response.status, 409);
});

test("helmet sets Google-compatible COOP header and login handles mixed-case legacy emails", async () => {
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");

  const bcrypt = (await import("bcryptjs")).default;
  const hash = await bcrypt.hash("legacyPass123", 10);
  await testPrisma.user.create({
    data: {
      name: "Mixed Case Legacy",
      email: "Legacy.User@PayPact-Test.Invalid",
      emailVerified: true,
      passwordHash: hash,
      role: "CLIENT"
    }
  });
  const loginRes = await request("/api/auth/login", {
    method: "POST",
    body: { email: "legacy.user@paypact-test.invalid", password: "legacyPass123" }
  });
  assert.equal(loginRes.response.status, 200, JSON.stringify(loginRes.data));
  assert.ok(loginRes.data.token);
});
