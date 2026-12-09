import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createOtpEmailMessage,
  deliverOtpEmail,
  EmailDeliveryError
} from "../src/lib/email-verification.js";

const emailEnvironmentKeys = [
  "NODE_ENV", "OTP_MODE", "RESEND_API_KEY", "EMAIL_FROM",
  "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"
];
const smtpFallbackEnvironment = {
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: "1",
  SMTP_USER: "smtp-test-user",
  SMTP_PASS: "smtp-test-password"
};

async function withEmailEnvironment(values, callback) {
  const previous = Object.fromEntries(emailEnvironmentKeys.map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
  try {
    await callback();
  } finally {
    for (const key of emailEnvironmentKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("registration OTP email uses PayPact branding and the configured Gmail sender", () => {
  const previousFrom = process.env.SMTP_FROM;
  const previousUser = process.env.SMTP_USER;
  process.env.SMTP_USER = "existing@gmail.com";
  process.env.SMTP_FROM = "existing@gmail.com";

  try {
    const message = createOtpEmailMessage({
      email: "exact-recipient@example.com",
      otp: "012345",
      purpose: "registration",
      expiresInMinutes: 5
    });

    assert.deepEqual(message.from, { name: "PayPact", address: "existing@gmail.com" });
    assert.equal(message.to, "exact-recipient@example.com");
    assert.equal(message.subject, "Verify your PayPact account");
    assert.match(message.html, /Verify your PayPact account/);
    assert.match(message.html, /012345/);
    assert.match(message.html, /expires in <strong>5 minutes<\/strong>/);
    assert.match(message.html, /cid:paypact-logo/);
    assert.match(message.html, /automated security message/);
    assert.match(message.text, /012345/);
    assert.match(message.text, /The PayPact Team/);
    assert.equal(message.attachments[0].cid, "paypact-logo");
  } finally {
    if (previousFrom === undefined) delete process.env.SMTP_FROM;
    else process.env.SMTP_FROM = previousFrom;
    if (previousUser === undefined) delete process.env.SMTP_USER;
    else process.env.SMTP_USER = previousUser;
  }
});

test("password-reset email keeps its reset purpose and caller-provided expiry", () => {
  const message = createOtpEmailMessage({
    email: "reset@example.com",
    otp: "654321",
    purpose: "password-reset",
    expiresInMinutes: 10
  });

  assert.equal(message.subject, "Your PayPact password reset code");
  assert.match(message.html, /Reset your PayPact password/);
  assert.match(message.html, /expires in <strong>10 minutes<\/strong>/);
});

test("production sends the branded OTP through the Resend HTTPS API", async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl;
  let requestOptions;
  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return new Response(JSON.stringify({ id: "email-test-id" }), { status: 200 });
  };

  try {
    await withEmailEnvironment({
      NODE_ENV: "production",
      OTP_MODE: "email",
      RESEND_API_KEY: "test-only-resend-key",
      EMAIL_FROM: "verified-sender@example.test",
      ...smtpFallbackEnvironment
    }, async () => {
      await deliverOtpEmail({
        email: "recipient@example.test",
        otp: "012345",
        purpose: "registration",
        expiresInMinutes: 5
      });
    });

    assert.equal(requestUrl, "https://api.resend.com/emails");
    assert.equal(requestOptions.method, "POST");
    assert.equal(new Headers(requestOptions.headers).get("authorization"), "Bearer test-only-resend-key");
    const body = JSON.parse(requestOptions.body);
    assert.equal(body.from, "PayPact <verified-sender@example.test>");
    assert.deepEqual(body.to, ["recipient@example.test"]);
    assert.equal(body.subject, "Verify your PayPact account");
    assert.match(body.html, /012345/);
    assert.match(body.html, /never share it with anyone/i);
    assert.equal(body.attachments[0].content_id, "paypact-logo");
    assert.equal(JSON.stringify(body).includes("test-only-resend-key"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Resend provider errors are converted to safe delivery errors", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(
    JSON.stringify({ message: "provider detail must not be surfaced" }),
    { status: 401 }
  );

  try {
    await withEmailEnvironment({
      NODE_ENV: "production",
      OTP_MODE: "email",
      RESEND_API_KEY: "test-only-resend-key",
      EMAIL_FROM: "verified-sender@example.test",
      ...smtpFallbackEnvironment
    }, async () => {
      await assert.rejects(
        deliverOtpEmail({
          email: "recipient@example.test",
          otp: "012345",
          purpose: "registration",
          expiresInMinutes: 5
        }),
        error => error instanceof EmailDeliveryError &&
          error.code === "RESEND_API_ERROR" &&
          !error.message.includes("provider detail")
      );
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Resend network timeouts are reported without exposing request data", async () => {
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  AbortSignal.timeout = () => AbortSignal.abort(new DOMException("request timed out", "TimeoutError"));
  globalThis.fetch = async () => {
    throw new DOMException("request timed out", "TimeoutError");
  };

  try {
    await withEmailEnvironment({
      NODE_ENV: "production",
      OTP_MODE: "email",
      RESEND_API_KEY: "test-only-resend-key",
      EMAIL_FROM: "verified-sender@example.test",
      ...smtpFallbackEnvironment
    }, async () => {
      await assert.rejects(
        deliverOtpEmail({
          email: "recipient@example.test",
          otp: "012345",
          purpose: "registration",
          expiresInMinutes: 5
        }),
        error => error instanceof EmailDeliveryError &&
          error.code === "RESEND_TIMEOUT" &&
          !error.message.includes("012345")
      );
    });
  } finally {
    globalThis.fetch = originalFetch;
    AbortSignal.timeout = originalTimeout;
  }
});

test("development OTP mode does not log codes and requires an email transport", async () => {
  const originalInfo = console.info;
  let logged = "";
  console.info = (...values) => { logged += values.join(" "); };

  try {
    await withEmailEnvironment({ NODE_ENV: "development", OTP_MODE: "dev" }, async () => {
      await assert.rejects(
        deliverOtpEmail({
          email: "recipient@example.test",
          otp: "012345",
          purpose: "registration",
          expiresInMinutes: 5
        }),
        error => error instanceof EmailDeliveryError && error.code === "DEV_MODE_EMAIL_REQUIRED"
      );
    });
    assert.equal(logged.includes("012345"), false);
    assert.equal(logged, "");
  } finally {
    console.info = originalInfo;
  }
});
