import assert from "node:assert/strict";
import { test } from "node:test";
import { createOtpEmailMessage } from "../src/lib/email-verification.js";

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
