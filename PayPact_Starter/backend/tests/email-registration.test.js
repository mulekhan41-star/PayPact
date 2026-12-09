import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import { after, before, test } from "node:test";
import bcrypt from "bcryptjs";

const backendDir = process.cwd();
const tempDir = await mkdtemp(join(tmpdir(), "paypact-email-test-"));
const databaseUrl = `file:${join(tempDir, "email-test.db")}`;
const testOtp = "012345";
const testOtpHash = await bcrypt.hash(testOtp, 4);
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

async function request(path, { method = "GET", body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  return { response, data: await response.json().catch(() => ({})) };
}

async function startApi(otpMode) {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      JWT_SECRET: "paypact-email-test-jwt-secret-at-least-32",
      OTP_MODE: otpMode,
      NODE_ENV: "test",
      SMTP_HOST: "",
      SMTP_USER: "",
      SMTP_PASS: "",
      PORT: String(port)
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { output += chunk; });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) assert.fail(`Test API exited early.\n${output}`);
    try {
      if ((await fetch(`${url}/api/health/ready`)).ok) return { child, url };
    } catch {}
    await delay(250);
  }
  assert.fail(`Test API did not become ready.\n${output}`);
}

async function stopApi(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise(resolveExit => child.once("exit", resolveExit)),
    delay(5000)
  ]);
}

function registrationData(role, email, phoneNumber = "") {
  const common = {
    name: role === "CLIENT" ? "Client Test" : "Freelancer Test",
    email,
    password: "securepass123",
    phoneNumber,
    role,
    consent: true
  };
  return role === "CLIENT"
    ? {
      ...common,
      companyName: "Example Studio",
      businessType: "Design",
      businessAddress: "1 Market Street",
      city: "San Francisco",
      state: "California",
      country: "United States",
      website: "https://example.com",
      companyDescription: "A test organization"
    }
    : {
      ...common,
      professionalTitle: "Frontend developer",
      skills: ["React", "UI/UX"],
      experienceLevel: "Intermediate",
      address: "2 Main Street",
      city: "Austin",
      state: "Texas",
      country: "United States",
      portfolioUrl: "https://portfolio.example",
      githubUrl: "https://github.com/example",
      linkedinUrl: "https://www.linkedin.com/in/example",
      biography: "A test profile"
    };
}

async function requestRegistration(data) {
  const requested = await request("/api/auth/email-verification/request", {
    method: "POST",
    body: data
  });
  if (requested.response.ok) {
    const user = await testPrisma.user.findUnique({ where: { email: data.email } });
    await testPrisma.emailVerification.update({
      where: { userId: user.id },
      data: { otpHash: testOtpHash }
    });
  }
  return {
    ...requested,
    otp: requested.response.ok ? testOtp : null
  };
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
  const api = await startApi("dev");
  server = api.child;
  baseUrl = api.url;
});

after(async () => {
  await stopApi(server);
  if (testPrisma) await testPrisma.$disconnect();
  await rm(tempDir, { recursive: true, force: true });
});

test("email verification activates both roles and keeps OTPs out of API responses", async () => {
  for (const [role, email, phoneNumber] of [
    ["CLIENT", "client@paypact-test.invalid", "+14155550101"],
    ["FREELANCER", "freelancer@paypact-test.invalid", ""]
  ]) {
    const data = registrationData(role, email, phoneNumber);
    if (role === "CLIENT") {
      data.website = "";
    } else {
      data.portfolioUrl = "";
      data.githubUrl = "";
      data.linkedinUrl = "";
    }
    const pending = await requestRegistration(data);
    assert.equal(pending.response.status, 200, JSON.stringify(pending.data));
    assert.equal(pending.data.otp, undefined);
    assert.equal(JSON.stringify(pending.data).includes(pending.otp), false);

    const pendingUser = await testPrisma.user.findUnique({
      where: { email },
      include: { clientProfile: true, freelancerProfile: true, emailVerification: true }
    });
    assert.equal(pendingUser.emailVerified, false);
    assert.notEqual(pendingUser.emailVerification.otpHash, pending.otp);
    assert.equal(pendingUser.emailVerification.attempts, 0);
    assert.equal(pendingUser.phone, phoneNumber || null);
    assert.equal(pendingUser.phoneVerified, undefined);

    const blockedLogin = await request("/api/auth/login", {
      method: "POST",
      body: { email, password: "securepass123" }
    });
    assert.equal(blockedLogin.response.status, 403);

    const wrongOtp = String((Number(pending.otp) + 1) % 1_000_000).padStart(6, "0");
    const invalid = await request("/api/auth/email-verification/verify", {
      method: "POST",
      body: { email, otp: wrongOtp }
    });
    assert.equal(invalid.response.status, 400);
    assert.equal((await testPrisma.emailVerification.findUnique({ where: { userId: pendingUser.id } })).attempts, 1);

    const verified = await request("/api/auth/email-verification/verify", {
      method: "POST",
      body: { email, otp: pending.otp }
    });
    assert.equal(verified.response.status, 200, JSON.stringify(verified.data));
    assert.equal(verified.data.user.role, role);
    assert.equal(verified.data.user.emailVerified, true);
    assert.ok(verified.data.token);

    const reused = await request("/api/auth/email-verification/verify", {
      method: "POST",
      body: { email, otp: pending.otp }
    });
    assert.equal(reused.response.status, 400);

    const login = await request("/api/auth/login", {
      method: "POST",
      body: { email, password: "securepass123" }
    });
    assert.equal(login.response.status, 200);
    assert.equal(login.data.user.role, role);

    if (role === "CLIENT") {
      const saved = await testPrisma.user.findUnique({ where: { email }, include: { clientProfile: true } });
      assert.equal(saved.clientProfile.companyName, "Example Studio");
      assert.equal(saved.clientProfile.website, null);
      assert.notEqual(saved.passwordHash, "securepass123");
    } else {
      const saved = await testPrisma.user.findUnique({ where: { email }, include: { freelancerProfile: true } });
      assert.deepEqual(JSON.parse(saved.freelancerProfile.skills), ["React", "UI/UX"]);
      assert.equal(saved.freelancerProfile.experienceLevel, "Intermediate");
      assert.equal(saved.freelancerProfile.portfolioUrl, null);
      assert.equal(saved.freelancerProfile.githubUrl, null);
      assert.equal(saved.freelancerProfile.linkedinUrl, null);
    }
  }

  await stopApi(server);
  const api = await startApi("dev");
  server = api.child;
  baseUrl = api.url;
  const duplicate = await request("/api/auth/email-verification/request", {
    method: "POST",
    body: registrationData("CLIENT", "client@paypact-test.invalid", "+14155550199")
  });
  assert.equal(duplicate.response.status, 409);

  const removedPhoneRoute = await request("/api/auth/phone-verification/request", {
    method: "POST",
    body: { phoneNumber: "+14155550109" }
  });
  assert.equal(removedPhoneRoute.response.status, 404);
});

test("email OTP expiry, attempt limit, and resend cooldown are enforced", async () => {
  const expiredEmail = "expired@paypact-test.invalid";
  const expired = await requestRegistration(registrationData("CLIENT", expiredEmail));
  assert.equal(expired.response.status, 200);
  const expiredUser = await testPrisma.user.findUnique({ where: { email: expiredEmail } });
  await testPrisma.emailVerification.update({
    where: { userId: expiredUser.id },
    data: { expiresAt: new Date(Date.now() - 1000) }
  });
  const expiredVerify = await request("/api/auth/email-verification/verify", {
    method: "POST",
    body: { email: expiredEmail, otp: expired.otp }
  });
  assert.equal(expiredVerify.response.status, 400);

  const attemptsEmail = "attempts@paypact-test.invalid";
  const attempts = await requestRegistration(registrationData("FREELANCER", attemptsEmail));
  assert.equal(attempts.response.status, 200);
  const attemptsUser = await testPrisma.user.findUnique({ where: { email: attemptsEmail } });
  const incorrect = String((Number(attempts.otp) + 1) % 1_000_000).padStart(6, "0");
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await request("/api/auth/email-verification/verify", {
      method: "POST",
      body: { email: attemptsEmail, otp: incorrect }
    });
    assert.equal(response.response.status, 400);
  }
  assert.equal((await testPrisma.emailVerification.findUnique({ where: { userId: attemptsUser.id } })).attempts, 5);
  const locked = await request("/api/auth/email-verification/verify", {
    method: "POST",
    body: { email: attemptsEmail, otp: attempts.otp }
  });
  assert.equal(locked.response.status, 400);

  const cooldownEmail = "cooldown@paypact-test.invalid";
  const cooldown = await requestRegistration(registrationData("CLIENT", cooldownEmail));
  assert.equal(cooldown.response.status, 200);
  const resend = await request("/api/auth/email-verification/resend", {
    method: "POST",
    body: { email: cooldownEmail }
  });
  assert.equal(resend.response.status, 200);
  assert.ok(resend.data.resendAfterSeconds > 0 && resend.data.resendAfterSeconds <= 60);

  const cooldownUser = await testPrisma.user.findUnique({ where: { email: cooldownEmail } });
  await testPrisma.emailVerification.update({
    where: { userId: cooldownUser.id },
    data: { createdAt: new Date(Date.now() - 61_000) }
  });
  const resent = await request("/api/auth/email-verification/resend", {
    method: "POST",
    body: { email: cooldownEmail }
  });
  assert.equal(resent.response.status, 200, JSON.stringify(resent.data));
  assert.equal(resent.data.expiresInSeconds, 300);
  const resentRecord = await testPrisma.emailVerification.findUnique({ where: { userId: cooldownUser.id } });
  assert.equal(resentRecord.attempts, 0);
  assert.ok(resentRecord.expiresAt > new Date());
  await testPrisma.emailVerification.update({
    where: { userId: cooldownUser.id },
    data: { otpHash: testOtpHash }
  });
  const resentVerify = await request("/api/auth/email-verification/verify", {
    method: "POST",
    body: { email: cooldownEmail, otp: testOtp }
  });
  assert.equal(resentVerify.response.status, 200, JSON.stringify(resentVerify.data));
});

test("a pending registration can safely update its submitted details before verification", async () => {
  const email = "pending-update@paypact-test.invalid";
  const first = await requestRegistration(registrationData("CLIENT", email));
  assert.equal(first.response.status, 200);
  const user = await testPrisma.user.findUnique({ where: { email } });
  await testPrisma.emailVerification.update({
    where: { userId: user.id },
    data: { createdAt: new Date(Date.now() - 61_000) }
  });

  await stopApi(server);
  const api = await startApi("dev");
  server = api.child;
  baseUrl = api.url;
  const updatedData = registrationData("FREELANCER", email);
  updatedData.name = "Updated Freelancer";
  const updated = await requestRegistration(updatedData);
  assert.equal(updated.response.status, 200, JSON.stringify(updated.data));

  const saved = await testPrisma.user.findUnique({
    where: { email },
    include: { clientProfile: true, freelancerProfile: true }
  });
  assert.equal(saved.name, "Updated Freelancer");
  assert.equal(saved.role, "FREELANCER");
  assert.equal(saved.clientProfile, null);
  assert.equal(saved.freelancerProfile.professionalTitle, "Frontend developer");

  const verified = await request("/api/auth/email-verification/verify", {
    method: "POST",
    body: { email, otp: updated.otp }
  });
  assert.equal(verified.response.status, 200, JSON.stringify(verified.data));
  assert.equal(verified.data.user.role, "FREELANCER");
});

test("email OTP requests remain rate limited per email address", async () => {
  const body = { email: "rate-limited@paypact-test.invalid" };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await request("/api/auth/email-verification/request", {
      method: "POST",
      body
    });
    assert.equal(response.response.status, 400);
  }

  const limited = await request("/api/auth/email-verification/request", {
    method: "POST",
    body
  });
  assert.equal(limited.response.status, 429);
  assert.match(limited.data.message, /too many email verification requests/i);
});

test("local email delivery fails closed without SMTP configuration", async () => {
  await stopApi(server);
  const api = await startApi("email");
  server = api.child;
  baseUrl = api.url;

  const registration = await request("/api/auth/email-verification/request", {
    method: "POST",
    body: registrationData("CLIENT", "smtp-failure@paypact-test.invalid")
  });
  assert.equal(registration.response.status, 503);
  assert.match(registration.data.message, /SMTP_USER and SMTP_PASS/i);
  assert.equal(registration.data.otp, undefined);
  const user = await testPrisma.user.findUnique({
    where: { email: "smtp-failure@paypact-test.invalid" },
    include: { emailVerification: true }
  });
  assert.equal(user.emailVerified, false);
  assert.equal(user.emailVerification, null);
});

test("freelancer directory email is client-only and controlled by the freelancer privacy setting", async () => {
  const clientEmail = "client@paypact-test.invalid";
  const freelancerEmail = "freelancer@paypact-test.invalid";
  const client = await testPrisma.user.findUnique({ where: { email: clientEmail } });
  const freelancer = await testPrisma.user.findUnique({ where: { email: freelancerEmail } });
  const clientLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: clientEmail, password: "securepass123" }
  });
  const freelancerLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: freelancerEmail, password: "securepass123" }
  });
  assert.equal(clientLogin.response.status, 200);
  assert.equal(freelancerLogin.response.status, 200);
  assert.equal(freelancerLogin.data.user.allowClientEmailVisibility, false);

  await testPrisma.project.create({
    data: {
      title: "Directory count fixture",
      description: "A completed project used to check directory counts.",
      budget: 100,
      status: "COMPLETED",
      clientId: client.id,
      freelancerId: freelancer.id
    }
  });

  const unauthenticated = await request("/api/projects/freelancers");
  assert.equal(unauthenticated.response.status, 401);
  const freelancerRequest = await request("/api/projects/freelancers", {
    token: freelancerLogin.data.token
  });
  assert.equal(freelancerRequest.response.status, 403);

  const hidden = await request("/api/projects/freelancers", { token: clientLogin.data.token });
  assert.equal(hidden.response.status, 200);
  const hiddenProfile = hidden.data.freelancers.find(item => item.id === freelancer.id);
  assert.ok(hiddenProfile);
  assert.equal(Object.hasOwn(hiddenProfile, "email"), false);
  assert.equal(hiddenProfile.assignedProjectCount, 1);
  assert.equal(Object.hasOwn(hiddenProfile, "passwordHash"), false);
  assert.equal(Object.hasOwn(hiddenProfile, "token"), false);

  const clientProjectsBeforeOptIn = await request("/api/projects", { token: clientLogin.data.token });
  const projectBeforeOptIn = clientProjectsBeforeOptIn.data.projects.find(item => item.freelancerId === freelancer.id);
  assert.ok(projectBeforeOptIn);
  assert.equal(Object.hasOwn(projectBeforeOptIn.freelancer, "email"), false);
  const freelancerProjects = await request("/api/projects", { token: freelancerLogin.data.token });
  const freelancerProject = freelancerProjects.data.projects.find(item => item.freelancerId === freelancer.id);
  assert.ok(freelancerProject);
  assert.equal(Object.hasOwn(freelancerProject.freelancer, "email"), false);

  const clientCannotSetPrivacy = await request("/api/auth/profile", {
    method: "PATCH",
    token: clientLogin.data.token,
    body: { name: client.name, allowClientEmailVisibility: true }
  });
  assert.equal(clientCannotSetPrivacy.response.status, 403);

  const enabled = await request("/api/auth/profile", {
    method: "PATCH",
    token: freelancerLogin.data.token,
    body: { name: "Directory Privacy Freelancer", allowClientEmailVisibility: true }
  });
  assert.equal(enabled.response.status, 200);
  assert.equal(enabled.data.user.allowClientEmailVisibility, true);
  const updatedFreelancer = await request("/api/auth/me", {
    token: freelancerLogin.data.token
  });
  assert.equal(updatedFreelancer.data.user.allowClientEmailVisibility, true);

  const visible = await request("/api/projects/freelancers?search=Directory%20Privacy%20Freelancer", {
    token: clientLogin.data.token
  });
  assert.equal(visible.response.status, 200);
  assert.equal(visible.data.freelancers.length, 1);
  assert.equal(visible.data.freelancers[0].email, freelancerEmail);
  assert.equal(visible.data.freelancers[0].assignedProjectCount, 1);
  const clientProjectsAfterOptIn = await request("/api/projects", { token: clientLogin.data.token });
  const projectAfterOptIn = clientProjectsAfterOptIn.data.projects.find(item => item.freelancerId === freelancer.id);
  assert.equal(projectAfterOptIn.freelancer.email, freelancerEmail);

  const disabled = await request("/api/auth/profile", {
    method: "PATCH",
    token: freelancerLogin.data.token,
    body: { name: "Directory Privacy Freelancer", allowClientEmailVisibility: false }
  });
  assert.equal(disabled.response.status, 200);
  const hiddenAgain = await request("/api/projects/freelancers", { token: clientLogin.data.token });
  const profileAfterOptOut = hiddenAgain.data.freelancers.find(item => item.id === freelancer.id);
  assert.equal(Object.hasOwn(profileAfterOptOut, "email"), false);
  const clientProjectsAfterOptOut = await request("/api/projects", { token: clientLogin.data.token });
  const projectAfterOptOut = clientProjectsAfterOptOut.data.projects.find(item => item.freelancerId === freelancer.id);
  assert.equal(Object.hasOwn(projectAfterOptOut.freelancer, "email"), false);
});
