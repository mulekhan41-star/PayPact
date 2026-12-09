import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import nodemailer from "nodemailer";
import { Resend } from "resend";

export class EmailDeliveryError extends Error {
  constructor(code) {
    super("Email delivery is temporarily unavailable.");
    this.code = code;
  }
}

const emailDeliveryTimeoutMs = 10_000;

export function generateEmailOtp() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashEmailOtp(otp) {
  return bcrypt.hash(otp, 12);
}

export function verifyEmailOtp(otp, otpHash) {
  return bcrypt.compare(otp, otpHash);
}

const paypactLogo = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
  <rect width="40" height="40" rx="12" fill="#6049d7"/>
  <g transform="translate(8 8)" fill="none" stroke="#e7deff" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8">
    <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"/>
    <path d="m9 12 2 2 4-4"/>
  </g>
</svg>`);

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

export function createOtpEmailMessage({ email, otp, purpose, expiresInMinutes, senderAddress }) {
  const registration = purpose === "registration";
  const subject = registration ? "Verify your PayPact account" : "Your PayPact password reset code";
  const action = registration ? "verify your email address" : "reset your PayPact password";
  const heading = registration ? "Verify your PayPact account" : "Reset your PayPact password";
  const safeOtp = escapeHtml(otp);
  const safeEmail = escapeHtml(email);
  const configuredFrom = senderAddress || process.env.SMTP_FROM || process.env.SMTP_USER || "";
  const fromAddress = configuredFrom.match(/<([^<>]+)>/)?.[1]?.trim() || configuredFrom.trim();
  const text = `Use this six-digit code to ${action}: ${otp}. It expires in ${expiresInMinutes} minutes. If you did not request this, do not share the code and ignore this email.\n\nThe PayPact Team`;
  const html = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading}</title></head>
  <body style="margin:0;padding:0;background:#f2f4f8;font-family:Arial,Helvetica,sans-serif;color:#17233b">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:#f2f4f8;padding:32px 12px">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;border-collapse:separate;border:1px solid #e4e8f0;border-radius:16px;background:#ffffff">
          <tr><td style="padding:30px 32px 10px">
            <table role="presentation" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr>
              <td style="padding-right:11px"><img src="cid:paypact-logo" width="40" height="40" alt="PayPact" style="display:block;border:0"></td>
              <td style="font-size:21px;font-weight:700;letter-spacing:-.6px;color:#19243a">PayPact<span style="color:#8b5cf6">.</span></td>
            </tr></table>
          </td></tr>
          <tr><td style="padding:20px 32px 30px">
            <h1 style="margin:0 0 12px;font-size:25px;line-height:1.3;color:#17233b">${heading}</h1>
            <p style="margin:0 0 22px;font-size:15px;line-height:1.65;color:#647087">Use this one-time code to ${action}:</p>
            <div style="padding:20px 12px;border:1px solid #e7e2fb;border-radius:12px;background:#f8f6ff;text-align:center">
              <span style="font-size:32px;line-height:1.2;font-weight:700;letter-spacing:10px;color:#6049d7">${safeOtp}</span>
            </div>
            <p style="margin:20px 0 0;font-size:14px;line-height:1.6;color:#4c5870">This code expires in <strong>${expiresInMinutes} minutes</strong>. For your security, never share it with anyone.</p>
            <p style="margin:17px 0 0;font-size:13px;line-height:1.6;color:#768197">If you did not request this code, you can safely ignore this email. Your account will remain unchanged.</p>
            <p style="margin:24px 0 0;font-size:14px;line-height:1.6;color:#4c5870">Thanks,<br><strong>The PayPact Team</strong></p>
          </td></tr>
          <tr><td style="padding:16px 32px;border-top:1px solid #edf0f5;font-size:11px;line-height:1.5;color:#8a93a4">This is an automated security message for the PayPact account associated with ${safeEmail}.</td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
  return {
    from: { name: "PayPact", address: fromAddress },
    to: email,
    subject,
    text,
    html,
    attachments: [{
      filename: "paypact-logo.svg",
      content: paypactLogo,
      contentType: "image/svg+xml",
      cid: "paypact-logo"
    }]
  };
}

function createSmtpTransport() {
  const { SMTP_USER, SMTP_PASS, SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_SERVICE } = process.env;
  if (!SMTP_USER || !SMTP_PASS) {
    throw new EmailDeliveryError("SMTP_NOT_CONFIGURED");
  }

  const auth = { user: SMTP_USER, pass: SMTP_PASS };
  if (SMTP_HOST) {
    const port = Number(SMTP_PORT || 587);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new EmailDeliveryError("SMTP_INVALID_CONFIGURATION");
    }
    return nodemailer.createTransport({
      host: SMTP_HOST,
      port,
      secure: SMTP_SECURE === "true",
      auth,
      connectionTimeout: emailDeliveryTimeoutMs,
      greetingTimeout: emailDeliveryTimeoutMs,
      socketTimeout: emailDeliveryTimeoutMs
    });
  }
  return nodemailer.createTransport({
    service: SMTP_SERVICE || "gmail",
    auth,
    connectionTimeout: emailDeliveryTimeoutMs,
    greetingTimeout: emailDeliveryTimeoutMs,
    socketTimeout: emailDeliveryTimeoutMs
  });
}

function getResendSender() {
  const configuredFrom = process.env.EMAIL_FROM?.trim();
  if (!configuredFrom) throw new EmailDeliveryError("EMAIL_FROM_NOT_CONFIGURED");
  return configuredFrom.includes("<") ? configuredFrom : `PayPact <${configuredFrom}>`;
}

async function deliverWithResend({ email, otp, purpose, expiresInMinutes }) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) throw new EmailDeliveryError("RESEND_NOT_CONFIGURED");

  const sender = getResendSender();
  const message = createOtpEmailMessage({ email, otp, purpose, expiresInMinutes, senderAddress: sender });
  const resend = new Resend(apiKey);
  const signal = AbortSignal.timeout(emailDeliveryTimeoutMs);
  let result;
  try {
    result = await resend.emails.send({
      from: sender,
      to: [email],
      subject: message.subject,
      html: message.html,
      text: message.text,
      attachments: message.attachments.map(attachment => ({
        filename: attachment.filename,
        content: attachment.content,
        contentType: attachment.contentType,
        contentId: attachment.cid
      }))
    }, { signal });
  } catch (error) {
    const timedOut = signal.aborted || error?.name === "AbortError" || error?.name === "TimeoutError";
    throw new EmailDeliveryError(timedOut ? "RESEND_TIMEOUT" : "RESEND_NETWORK_ERROR");
  }

  if (signal.aborted) throw new EmailDeliveryError("RESEND_TIMEOUT");
  if (result.error) {
    throw new EmailDeliveryError(result.error.statusCode === null ? "RESEND_NETWORK_ERROR" : "RESEND_API_ERROR");
  }
  if (!result.data?.id) throw new EmailDeliveryError("RESEND_API_ERROR");
}

export async function deliverOtpEmail({ email, otp, purpose, expiresInMinutes }) {
  if (process.env.OTP_MODE === "dev") {
    if (process.env.NODE_ENV === "production") {
      throw new EmailDeliveryError("DEV_MODE_DISABLED_IN_PRODUCTION");
    }
    if (process.env.NODE_ENV === "test") return;
    if (process.env.NODE_ENV !== "development") {
      throw new EmailDeliveryError("DEV_MODE_REQUIRES_DEVELOPMENT");
    }
    throw new EmailDeliveryError("DEV_MODE_EMAIL_REQUIRED");
  }
  if (process.env.OTP_MODE !== "email") {
    throw new EmailDeliveryError("EMAIL_OTP_MODE_NOT_CONFIGURED");
  }

  if (process.env.NODE_ENV === "production") {
    return deliverWithResend({ email, otp, purpose, expiresInMinutes });
  }

  let info;
  try {
    const transporter = createSmtpTransport();
    info = await transporter.sendMail(createOtpEmailMessage({ email, otp, purpose, expiresInMinutes }));
  } catch (error) {
    throw new EmailDeliveryError(error?.code || "SMTP_SEND_FAILED");
  }

  const accepted = Array.isArray(info.accepted) && info.accepted.some(recipient => {
    const address = typeof recipient === "string" ? recipient : recipient?.address;
    return typeof address === "string" && address.toLowerCase() === email.toLowerCase();
  });
  if (!accepted) throw new EmailDeliveryError("SMTP_RECIPIENT_NOT_ACCEPTED");
}
