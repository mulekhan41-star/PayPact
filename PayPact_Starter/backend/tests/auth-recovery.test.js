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
const tempDir = await mkdtemp(join(tmpdir(), "paypact-auth-test-"));
const databaseUrl = `file:${join(tempDir, "auth-test.db")}`;
const jwtSecret = "paypact-auth-test-jwt-secret-at-least-32-chars";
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

async function request(path, { method = "GET", body, host = "127.0.0.1" } = {}) {
  const response = await fetch(`${baseUrl.replace("127.0.0.1", host)}${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  return { response, data: await response.json().catch(() => ({})) };
}

async function registerWithVerifiedEmail({ name, email, role }) {
  const roleProfile = role === "CLIENT"
    ? {
      companyName: "Test Company",
      businessType: "Technology",
      businessAddress: "1 Test Street",
      city: "Test City",
      state: "Test State",
      country: "India"
    }
    : {
      professionalTitle: "Test Freelancer",
      skills: ["React"],
      experienceLevel: "Beginner",
      address: "1 Test Street",
      city: "Test City",
      state: "Test State",
      country: "India"
    };
  const requested = await request("/api/auth/email-verification/request", {
    method: "POST",
    body: {
      name,
      email,
      password: "paypact1234",
      role,
      consent: true,
      ...roleProfile
    }
  });
  assert.equal(requested.response.status, 200, JSON.stringify(requested.data));
  const user = await testPrisma.user.findUnique({ where: { email } });
  await testPrisma.emailVerification.update({
    where: { userId: user.id },
    data: { otpHash: testOtpHash }
  });
  const verified = await request("/api/auth/email-verification/verify", {
    method: "POST",
    body: { email, otp: testOtp }
  });
  assert.equal(verified.response.status, 200, JSON.stringify(verified.data));
  return { response: verified.response, data: verified.data };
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
      JWT_SECRET: jwtSecret,
      GOOGLE_CLIENT_ID: "",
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

test("Google registration fails clearly when the OAuth client is not configured", async () => {
  const result = await request("/api/auth/google/register", {
    method: "POST",
    body: {
      credential: "invalid-token-for-unconfigured-google-client",
      registration: { role: "CLIENT" }
    }
  });
  assert.equal(result.response.status, 503);
  assert.match(result.data.message, /Google sign-in is not configured/i);
  assert.equal(result.data.token, undefined);
});

test("recovery responses avoid account enumeration and reset tokens are single-use", async () => {
  const unknown = await request("/api/auth/forgot-password/request", {
    method: "POST",
    body: { email: "unknown@paypact-test.invalid" }
  });
  assert.equal(unknown.response.status, 200);
  assert.deepEqual(unknown.data, { message: "If an account exists, an OTP has been sent" });

  const invalidEmail = await request("/api/auth/email-verification/request", {
    method: "POST",
    body: {
      name: "Phone Test",
      email: "not-an-email",
      password: "paypact1234",
      role: "CLIENT",
      consent: true
    }
  });
  assert.equal(invalidEmail.response.status, 400);

  const lockedUser = await registerWithVerifiedEmail({
    name: "Locked User",
    email: "locked@paypact-test.invalid",
    role: "CLIENT"
  });
  assert.equal(lockedUser.response.status, 200);
  const firstRequest = await request("/api/auth/forgot-password/request", {
    method: "POST",
    body: { email: "locked@paypact-test.invalid" }
  });
  assert.deepEqual(firstRequest.data, unknown.data);
  const lockedDbUser = await testPrisma.user.findUnique({ where: { email: "locked@paypact-test.invalid" } });
  await testPrisma.passwordResetOtp.updateMany({
    where: { userId: lockedDbUser.id, channel: "email", usedAt: null },
    data: { otpHash: testOtpHash }
  });
  const otp = testOtp;
  const resend = await request("/api/auth/forgot-password/request", {
    method: "POST",
    body: { email: "locked@paypact-test.invalid" }
  });
  assert.deepEqual(resend.data, unknown.data);

  const wrongOtp = String((Number(otp) + 1) % 1_000_000).padStart(6, "0");
  await testPrisma.passwordResetOtp.updateMany({
    where: { userId: lockedUser.data.user.id, channel: "email", usedAt: null },
    data: { attempts: 4 }
  });
  const fifthAttempt = await request("/api/auth/forgot-password/verify", {
    method: "POST",
    body: { email: "locked@paypact-test.invalid", otp: wrongOtp }
  });
  assert.equal(fifthAttempt.response.status, 400);
  assert.match(fifthAttempt.data.message, /too many/i);
  const attempts = await testPrisma.passwordResetOtp.findFirst({
    where: { userId: lockedUser.data.user.id, channel: "email" }
  });
  assert.equal(attempts.attempts, 5);
  const locked = await request("/api/auth/forgot-password/verify", {
    method: "POST",
    body: { email: "locked@paypact-test.invalid", otp }
  });
  assert.equal(locked.response.status, 400);
  assert.match(locked.data.message, /too many/i);

  const resetUser = await registerWithVerifiedEmail({
    name: "Reset User",
    email: "reset@paypact-test.invalid",
    role: "FREELANCER"
  });
  assert.equal(resetUser.response.status, 200);
  await request("/api/auth/forgot-password/request", {
    method: "POST",
    body: { email: "reset@paypact-test.invalid" }
  });
  const resetDbUser = await testPrisma.user.findUnique({ where: { email: "reset@paypact-test.invalid" } });
  await testPrisma.passwordResetOtp.updateMany({
    where: { userId: resetDbUser.id, channel: "email", usedAt: null },
    data: { otpHash: testOtpHash }
  });
  const validOtp = testOtp;
  const verified = await request("/api/auth/forgot-password/verify", {
    method: "POST",
    body: { email: "reset@paypact-test.invalid", otp: validOtp }
  });
  assert.equal(verified.response.status, 200, JSON.stringify(verified.data));
  const weakPassword = await request("/api/auth/forgot-password/reset", {
    method: "POST",
    body: { resetToken: verified.data.resetToken, newPassword: "allletters" }
  });
  assert.equal(weakPassword.response.status, 400);
  const changed = await request("/api/auth/forgot-password/reset", {
    method: "POST",
    body: { resetToken: verified.data.resetToken, newPassword: "updated1234" }
  });
  assert.equal(changed.response.status, 200, JSON.stringify(changed.data));
  const replay = await request("/api/auth/forgot-password/reset", {
    method: "POST",
    body: { resetToken: verified.data.resetToken, newPassword: "another1234" }
  });
  assert.equal(replay.response.status, 401);

  const oldLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "reset@paypact-test.invalid", password: "paypact1234" }
  });
  assert.equal(oldLogin.response.status, 401);
  const newLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "reset@paypact-test.invalid", password: "updated1234" }
  });
  assert.equal(newLogin.response.status, 200);

  const googleNotConfigured = await request("/api/auth/google", {
    method: "POST",
    body: { credential: "a-valid-looking-but-unverified-token" }
  });
  assert.equal(googleNotConfigured.response.status, 503);
});
