
import { Router } from "express";
import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import prisma from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { isAdminCleanupEnabled, isAdminEmail } from "../lib/admin-access.js";
import {
  deliverOtpEmail,
  EmailDeliveryError,
  generateEmailOtp,
  hashEmailOtp,
  verifyEmailOtp
} from "../lib/email-verification.js";

const router = Router();
const passwordResetMessage = "If an account exists, an OTP has been sent";
const googleClient = new OAuth2Client();

function adminUserFields(user) {
  const isAdmin = Boolean(user.emailVerified) && isAdminEmail(user.email);
  return {
    isAdmin,
    adminCleanupEnabled: isAdmin && isAdminCleanupEnabled()
  };
}

async function issueSession(user) {
  const freelancerProfile = user.role === "FREELANCER"
    ? await prisma.freelancerProfile.findUnique({
      where: { userId: user.id },
      select: { allowClientEmailVisibility: true }
    })
    : null;
  const token = jwt.sign(
    { userId: user.id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "2h" }
  );
  return {
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      emailVerified: Boolean(user.emailVerified),
      allowClientEmailVisibility: Boolean(freelancerProfile?.allowClientEmailVisibility),
      ...adminUserFields(user)
    }
  };
}

async function findUserByNormalizedEmail(email, select) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized) return null;
  const exact = await prisma.user.findUnique({
    where: { email: normalized },
    ...(select ? { select } : {})
  });
  if (exact) return exact;
  const matches = await prisma.$queryRaw`SELECT id FROM "User" WHERE lower(email) = ${normalized} LIMIT 1`;
  if (!matches?.[0]?.id) return null;
  return prisma.user.findUnique({
    where: { id: matches[0].id },
    ...(select ? { select } : {})
  });
}

async function verifyGoogleIdentityToken(credential) {
  const audience = String(process.env.GOOGLE_CLIENT_ID || "").trim();
  if (!audience) return null;
  let ticket;
  try {
    ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience
    });
  } catch {
    return null;
  }
  const claims = ticket.getPayload();
  if (
    typeof claims?.email !== "string" ||
    claims.email_verified !== true ||
    typeof claims.sub !== "string" ||
    !claims.sub
  ) {
    return null;
  }
  const fallbackName = typeof claims.given_name === "string" && claims.given_name.trim()
    ? claims.given_name.trim()
    : claims.email.split("@")[0];
  const resolvedName = typeof claims.name === "string" && claims.name.trim()
    ? claims.name.trim()
    : fallbackName;
  return { ...claims, name: resolvedName };
}

function normalizePhone(phone) {
  if (!phone) return undefined;
  const international = phone.trim();
  if (/^\+[1-9]\d{7,14}$/.test(international)) return international;
  const digits = phone.replace(/\D/g, "");
  const national = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(national) ? `+91${national}` : null;
}

function formatRegistrationValidationMessage(zodError) {
  const issue = zodError?.issues?.[0];
  const field = issue?.path?.[0];
  if (["website", "portfolioUrl", "githubUrl", "linkedinUrl"].includes(field)) {
    return "Optional website, portfolio, GitHub, and LinkedIn links must use https://.";
  }
  if (field === "password") {
    return "Password must be 8 to 72 characters and include at least one letter and one number.";
  }
  if (field === "skills") {
    return "Select at least one unique skill.";
  }
  if (field === "phoneNumber" || field === "whatsappNumber") {
    return "Enter phone numbers in valid international format or leave them blank.";
  }
  if (field === "consent") {
    return "Consent is required to create an account.";
  }
  if (field === "email") {
    return "Enter a valid email address.";
  }
  return "Complete all required registration fields with valid values.";
}

const registrationFailureMessage = "An account with this email already exists. Please sign in instead.";
const emailOtpIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many email verification requests. Please try again later." }
});
const emailOtpAddressLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  keyGenerator: req => String(req.body?.email || "").trim().toLowerCase() || "invalid-email",
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many email verification requests. Please try again later." }
});
const emailOtpVerifyIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many email verification attempts. Please try again later." }
});
const emailOtpVerifyAddressLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: req => String(req.body?.email || "").trim().toLowerCase() || "invalid-email",
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many email verification attempts. Please try again later." }
});

const rateLimitOptions = {
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many password recovery attempts. Please try again later." }
};
const identifierLimiterOptions = {
  ...rateLimitOptions,
  keyGenerator: req => {
    return String(req.body?.email || req.body?.identifier || req.body?.resetToken || "unknown")
      .trim().toLowerCase().slice(0, 254);
  },
};
const requestIpLimiter = rateLimit(rateLimitOptions);
const requestIdentifierLimiter = rateLimit(identifierLimiterOptions);
const verifyIpLimiter = rateLimit(rateLimitOptions);
const verifyIdentifierLimiter = rateLimit(identifierLimiterOptions);
const resetIpLimiter = rateLimit(rateLimitOptions);

function emailOtpDeliveryFailure(res, error, operation) {
  const providerCode = error instanceof EmailDeliveryError ? error.code : "EMAIL_DELIVERY_ERROR";
  if (process.env.NODE_ENV !== "production") {
    console.error(`Email verification ${operation} failed (${providerCode}).`);
  }
  const message = {
    DEV_MODE_EMAIL_REQUIRED: "OTP_MODE=dev does not deliver email. Set OTP_MODE=email and configure local SMTP.",
    RESEND_NOT_CONFIGURED: "Email delivery is not configured. Set RESEND_API_KEY in the backend environment.",
    EMAIL_FROM_NOT_CONFIGURED: "Email delivery is not configured. Set EMAIL_FROM to a sender verified with Resend.",
    RESEND_TIMEOUT: "The email provider timed out. Please try again.",
    RESEND_NETWORK_ERROR: "Could not reach the email provider. Please try again.",
    RESEND_API_ERROR: "The email provider could not accept this message. Check the Resend API key and verified sender.",
    SMTP_NOT_CONFIGURED: "Email delivery is not configured. Set SMTP_USER and SMTP_PASS in backend/.env for local SMTP delivery.",
    SMTP_INVALID_CONFIGURATION: "Email server configuration is invalid. Check SMTP_HOST, SMTP_PORT, and SMTP_SECURE.",
    EAUTH: "Email server authentication failed. Check the SMTP credentials in backend/.env.",
    ETIMEDOUT: "Connection to the SMTP email server timed out. Check SMTP_HOST, SMTP_PORT, and network access.",
    ECONNREFUSED: "Could not connect to the SMTP email server. Check SMTP_HOST and SMTP_PORT.",
    ENOTFOUND: "The configured SMTP host could not be resolved. Check SMTP_HOST.",
    ESOCKET: "Could not establish a secure connection to the SMTP server. Check SMTP_PORT and SMTP_SECURE.",
    SMTP_RECIPIENT_NOT_ACCEPTED: "The email provider did not accept this address. Check the email address and try again."
  }[providerCode] || "Email delivery failed. Check the backend email provider settings and try again.";
  return res.status(503).json({
    message
  });
}

const optionalPhone = z.union([
  z.literal(""),
  z.string().regex(/^\+[1-9]\d{7,14}$/)
]).optional().transform(value => value || null);
const optionalUrl = z.preprocess(
  value => typeof value === "string" && !value.trim() ? undefined : typeof value === "string" ? value.trim() : value,
  z.url()
    .refine(value => value.startsWith("https://"), "URL must use HTTPS.")
    .optional()
).transform(value => value || null);
const registrationSchema = z.discriminatedUnion("role", [
  z.object({
    name: z.string().trim().min(2).max(100),
    email: z.email().trim().toLowerCase().max(254),
    password: z.string().min(8).max(72)
      .refine(value => /[A-Za-z]/.test(value) && /\d/.test(value))
      .refine(value => Buffer.byteLength(value, "utf8") <= 72),
    phoneNumber: optionalPhone,
    consent: z.literal(true),
    role: z.literal("CLIENT"),
    companyName: z.string().trim().min(2).max(160),
    businessType: z.string().trim().min(2).max(100),
    businessAddress: z.string().trim().min(5).max(300),
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().min(2).max(100),
    country: z.string().trim().min(2).max(100),
    website: optionalUrl,
    whatsappNumber: optionalPhone,
    companyDescription: z.string().trim().max(2000).optional().default("")
  }),
  z.object({
    name: z.string().trim().min(2).max(100),
    email: z.email().trim().toLowerCase().max(254),
    password: z.string().min(8).max(72)
      .refine(value => /[A-Za-z]/.test(value) && /\d/.test(value))
      .refine(value => Buffer.byteLength(value, "utf8") <= 72),
    phoneNumber: optionalPhone,
    consent: z.literal(true),
    role: z.literal("FREELANCER"),
    professionalTitle: z.string().trim().min(2).max(120),
    skills: z.array(z.string().trim().min(2).max(60))
      .min(1)
      .max(30)
      .refine(skills => new Set(skills).size === skills.length),
    experienceLevel: z.enum(["Beginner", "Intermediate", "Advanced", "Professional"]),
    address: z.string().trim().min(5).max(300),
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().min(2).max(100),
    country: z.string().trim().min(2).max(100),
    portfolioUrl: optionalUrl,
    githubUrl: optionalUrl,
    linkedinUrl: optionalUrl,
    whatsappNumber: optionalPhone,
    biography: z.string().trim().max(2000).optional().default("")
  })
]);

async function issueRegistrationEmailOtp(user) {
  const now = new Date();
  const previous = await prisma.emailVerification.findUnique({ where: { userId: user.id } });
  if (previous && !previous.consumedAt && now.getTime() - previous.createdAt.getTime() < 60_000) {
    return {
      sent: false,
      resendAfterSeconds: Math.ceil((60_000 - (now.getTime() - previous.createdAt.getTime())) / 1000)
    };
  }

  const otp = generateEmailOtp();
  const otpHash = await hashEmailOtp(otp);
  let verification;
  if (previous) {
    const updated = await prisma.emailVerification.updateMany({
      where: { id: previous.id, createdAt: previous.createdAt },
      data: {
        otpHash,
        expiresAt: new Date(now.getTime() + 5 * 60_000),
        attempts: 0,
        verifiedAt: null,
        consumedAt: null,
        createdAt: now
      }
    });
    if (!updated.count) return { sent: false, resendAfterSeconds: 60 };
    verification = { id: previous.id };
  } else {
    verification = await prisma.emailVerification.create({
      data: {
        userId: user.id,
        otpHash,
        expiresAt: new Date(now.getTime() + 5 * 60_000),
        createdAt: now
      },
      select: { id: true }
    });
  }

  try {
    await deliverOtpEmail({
      email: user.email,
      otp,
      purpose: "registration",
      expiresInMinutes: 5
    });
  } catch (error) {
    await prisma.emailVerification.deleteMany({
      where: { id: verification.id, otpHash }
    });
    throw error;
  }
  return { sent: true, resendAfterSeconds: 60 };
}

async function updatePendingRegistration(userId, data) {
  const passwordHash = await bcrypt.hash(data.password, 12);
  const commonUser = {
    name: data.name,
    emailVerified: false,
    passwordHash,
    role: data.role,
    phone: data.phoneNumber,
    bio: data.role === "FREELANCER" ? data.biography || null : data.companyDescription || null,
    website: data.role === "FREELANCER" ? data.portfolioUrl : data.website
  };

  return prisma.$transaction(async tx => {
    const user = await tx.user.update({
      where: { id: userId },
      data: commonUser,
      select: { id: true, email: true, emailVerified: true }
    });

    if (data.role === "CLIENT") {
      await tx.freelancerProfile.deleteMany({ where: { userId } });
      await tx.clientProfile.upsert({
        where: { userId },
        create: {
          userId,
          companyName: data.companyName,
          businessType: data.businessType,
          businessAddress: data.businessAddress,
          city: data.city,
          state: data.state,
          country: data.country,
          website: data.website,
          whatsappNumber: data.whatsappNumber,
          companyDescription: data.companyDescription || null
        },
        update: {
          companyName: data.companyName,
          businessType: data.businessType,
          businessAddress: data.businessAddress,
          city: data.city,
          state: data.state,
          country: data.country,
          website: data.website,
          whatsappNumber: data.whatsappNumber,
          companyDescription: data.companyDescription || null
        }
      });
    } else {
      await tx.clientProfile.deleteMany({ where: { userId } });
      await tx.freelancerProfile.upsert({
        where: { userId },
        create: {
          userId,
          professionalTitle: data.professionalTitle,
          biography: data.biography || null,
          skills: JSON.stringify(data.skills),
          experienceLevel: data.experienceLevel,
          address: data.address,
          city: data.city,
          state: data.state,
          country: data.country,
          portfolioUrl: data.portfolioUrl,
          githubUrl: data.githubUrl,
          linkedinUrl: data.linkedinUrl,
          whatsappNumber: data.whatsappNumber
        },
        update: {
          professionalTitle: data.professionalTitle,
          biography: data.biography || null,
          skills: JSON.stringify(data.skills),
          experienceLevel: data.experienceLevel,
          address: data.address,
          city: data.city,
          state: data.state,
          country: data.country,
          portfolioUrl: data.portfolioUrl,
          githubUrl: data.githubUrl,
          linkedinUrl: data.linkedinUrl,
          whatsappNumber: data.whatsappNumber
        }
      });
    }

    return user;
  });
}

async function createRegisteredUser(data, { emailVerified, googleId } = {}) {
  const passwordHash = await bcrypt.hash(data.password, 12);
  const commonUser = {
    name: data.name,
    email: data.email,
    emailVerified,
    passwordHash,
    role: data.role,
    phone: data.phoneNumber,
    bio: data.role === "FREELANCER" ? data.biography || null : data.companyDescription || null,
    website: data.role === "FREELANCER" ? data.portfolioUrl : data.website,
    ...(googleId ? { googleId, authProvider: "local+google" } : {})
  };
  const select = { id: true, name: true, email: true, emailVerified: true, role: true };

  if (data.role === "CLIENT") {
    return prisma.user.create({
      data: {
        ...commonUser,
        clientProfile: {
          create: {
            companyName: data.companyName,
            businessType: data.businessType,
            businessAddress: data.businessAddress,
            city: data.city,
            state: data.state,
            country: data.country,
            website: data.website,
            whatsappNumber: data.whatsappNumber,
            companyDescription: data.companyDescription || null
          }
        }
      },
      select
    });
  }

  return prisma.user.create({
    data: {
      ...commonUser,
      freelancerProfile: {
        create: {
          professionalTitle: data.professionalTitle,
          biography: data.biography || null,
          skills: JSON.stringify(data.skills),
          experienceLevel: data.experienceLevel,
          address: data.address,
          city: data.city,
          state: data.state,
          country: data.country,
          portfolioUrl: data.portfolioUrl,
          githubUrl: data.githubUrl,
          linkedinUrl: data.linkedinUrl,
          whatsappNumber: data.whatsappNumber
        }
      }
    },
    select
  });
}

function emailOtpCooldownResponse(res, result) {
  return res.json({
    message: "A verification code was recently requested. Please wait before requesting another.",
    resendAfterSeconds: result.resendAfterSeconds
  });
}

router.post("/email-verification/request", emailOtpIpLimiter, emailOtpAddressLimiter, async (req, res, next) => {
  try {
    const result = registrationSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ message: formatRegistrationValidationMessage(result.error) });
    }

    const data = result.data;
    let user = await findUserByNormalizedEmail(data.email, { id: true, email: true, emailVerified: true });
    if (user?.emailVerified) {
      return res.status(409).json({ message: registrationFailureMessage });
    }

    if (user) {
      const previous = await prisma.emailVerification.findUnique({ where: { userId: user.id } });
      if (previous && !previous.consumedAt && Date.now() - previous.createdAt.getTime() < 60_000) {
        return emailOtpCooldownResponse(res, {
          resendAfterSeconds: Math.ceil((60_000 - (Date.now() - previous.createdAt.getTime())) / 1000)
        });
      }
      user = await updatePendingRegistration(user.id, data);
    }

    if (!user) {
      try {
        user = await createRegisteredUser(data, { emailVerified: false });
      } catch (error) {
        if (error?.code === "P2002") {
          return res.status(409).json({ message: registrationFailureMessage });
        }
        throw error;
      }
    }

    let delivery;
    try {
      delivery = await issueRegistrationEmailOtp(user);
    } catch (error) {
      return emailOtpDeliveryFailure(res, error, "send");
    }
    if (!delivery.sent) return emailOtpCooldownResponse(res, delivery);
    return res.json({
      message: "A verification code has been sent to your email address.",
      resendAfterSeconds: delivery.resendAfterSeconds,
      expiresInSeconds: 300
    });
  } catch (error) {
    next(error);
  }
});

router.post("/email-verification/resend", emailOtpIpLimiter, emailOtpAddressLimiter, async (req, res, next) => {
  try {
    const input = z.object({ email: z.email().trim().toLowerCase().max(254) }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Enter a valid email address." });

    const user = await findUserByNormalizedEmail(input.data.email, { id: true, email: true, emailVerified: true });
    if (!user || user.emailVerified) {
      return res.json({
        message: "If an eligible pending registration exists, a verification code has been requested.",
        resendAfterSeconds: 60
      });
    }

    let delivery;
    try {
      delivery = await issueRegistrationEmailOtp(user);
    } catch (error) {
      return emailOtpDeliveryFailure(res, error, "resend");
    }
    if (!delivery.sent) return emailOtpCooldownResponse(res, delivery);
    return res.json({
      message: "A verification code has been sent to your email address.",
      resendAfterSeconds: delivery.resendAfterSeconds,
      expiresInSeconds: 300
    });
  } catch (error) {
    next(error);
  }
});

router.post("/email-verification/verify", emailOtpVerifyIpLimiter, emailOtpVerifyAddressLimiter, async (req, res, next) => {
  try {
    const input = z.object({
      email: z.email().trim().toLowerCase().max(254),
      otp: z.string().regex(/^\d{6}$/)
    }).safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ message: "Enter a valid email address and six-digit code." });
    }

    const user = await findUserByNormalizedEmail(input.data.email, {
      id: true, email: true, emailVerified: true, name: true, role: true
    });
    const record = user
      ? await prisma.emailVerification.findUnique({ where: { userId: user.id } })
      : null;
    const now = new Date();
    if (record && record.attempts >= 5 && !record.consumedAt) {
      return res.status(400).json({ message: "Too many incorrect verification attempts. Request a new code." });
    }
    if (!user || user.emailVerified || !record || record.expiresAt <= now ||
      record.attempts >= 5 || record.verifiedAt || record.consumedAt) {
      return res.status(400).json({ message: "The code is invalid or expired. Request a new one." });
    }

    if (!await verifyEmailOtp(input.data.otp, record.otpHash)) {
      await prisma.emailVerification.updateMany({
        where: {
          id: record.id,
          otpHash: record.otpHash,
          attempts: { lt: 5 },
          verifiedAt: null,
          consumedAt: null
        },
        data: { attempts: { increment: 1 } }
      });
      return res.status(400).json({ message: "The code is invalid or expired. Request a new one." });
    }

    const activatedUser = await prisma.$transaction(async tx => {
      const currentUser = await tx.user.findUnique({
        where: { id: user.id },
        select: { emailVerified: true }
      });
      if (!currentUser || currentUser.emailVerified) return null;

      const consumed = await tx.emailVerification.updateMany({
        where: {
          id: record.id,
          otpHash: record.otpHash,
          attempts: { lt: 5 },
          expiresAt: { gt: now },
          verifiedAt: null,
          consumedAt: null
        },
        data: { verifiedAt: now, consumedAt: now, otpHash: "" }
      });
      if (!consumed.count) return null;

      return tx.user.update({
        where: { id: user.id },
        data: { emailVerified: true },
        select: { id: true, name: true, email: true, role: true, emailVerified: true }
      });
    });
    if (!activatedUser) {
      return res.status(400).json({ message: "The code is invalid or expired. Request a new one." });
    }

    const session = await issueSession(activatedUser);
    return res.json({
      message: "Email verified. Your account is ready.",
      ...session
    });
  } catch (error) {
    next(error);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const schema = z.object({
      email: z.email().trim().toLowerCase(),
      password: z.string().min(1).max(72).refine(value => Buffer.byteLength(value, "utf8") <= 72)
    });

    const result = schema.safeParse(req.body);

    if (!result.success) {
      return res.status(400).json({
        message: "Enter valid login details."
      });
    }

    const user = await findUserByNormalizedEmail(result.data.email);

    if (
      !user ||
      !user.passwordHash ||
      !(await bcrypt.compare(result.data.password, user.passwordHash))
    ) {
      return res.status(401).json({
        message: "Incorrect email or password."
      });
    }
    if (!user.emailVerified) {
      return res.status(403).json({
        message: "Verify your email address before signing in.",
        needsVerification: true,
        email: user.email
      });
    }

    const session = await issueSession(user);

    res.json({
      message: "Login successful",
      ...session
    });
  } catch (error) {
    next(error);
  }
});

router.post("/google", async (req, res, next) => {
  try {
    const input = z.object({
      credential: z.string().min(20).max(10000),
      role: z.enum(["CLIENT", "FREELANCER"]).optional()
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Invalid Google sign-in request." });
    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(503).json({ message: "Google sign-in is not configured." });
    }

    const claims = await verifyGoogleIdentityToken(input.data.credential);
    if (!claims) {
      return res.status(401).json({ message: "Google could not verify this account." });
    }

    const googleEmail = claims.email.trim().toLowerCase();
    let user = await prisma.user.findUnique({ where: { googleId: claims.sub } });
    if (user && user.email.toLowerCase() !== googleEmail) {
      return res.status(401).json({ message: "The verified Google email does not match the linked PayPact account." });
    }

    if (!user) {
      user = await findUserByNormalizedEmail(googleEmail);
      if (user) {
        if (!user.emailVerified) {
          return res.status(403).json({
            message: "An unverified registration exists for this email. Complete email verification before signing in.",
            needsVerification: true,
            email: user.email
          });
        }
        if (user.googleId && user.googleId !== claims.sub) {
          return res.status(409).json({ message: "A different Google account is already linked to this PayPact account." });
        }
        user = await prisma.user.update({
          where: { id: user.id },
          data: { googleId: claims.sub, name: claims.name, authProvider: "local+google" }
        });
      } else {
        return res.json({
          needsRole: true,
          googleProfile: { name: claims.name, email: googleEmail }
        });
      }
    } else if (user.name !== claims.name || user.authProvider !== "local+google") {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { name: claims.name, authProvider: "local+google" }
      });
    }

    const session = await issueSession(user);
    res.json({
      message: "Login successful",
      ...session
    });
  } catch (error) {
    if (error?.code === "P2002") return res.status(409).json({ message: "This Google account is already linked." });
    next(error);
  }
});

router.post("/google/register", async (req, res, next) => {
  try {
    const input = z.object({
      credential: z.string().min(20).max(10000),
      registration: z.record(z.string(), z.unknown())
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Invalid Google registration request." });
    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(503).json({ message: "Google sign-in is not configured." });
    }

    const claims = await verifyGoogleIdentityToken(input.data.credential);
    if (!claims) return res.status(401).json({ message: "Google could not verify this account." });

    const parsedRegistration = registrationSchema.safeParse({
      ...input.data.registration,
      name: claims.name,
      email: claims.email
    });
    if (!parsedRegistration.success) {
      return res.status(400).json({ message: formatRegistrationValidationMessage(parsedRegistration.error) });
    }

    const data = parsedRegistration.data;
    const googleEmail = data.email;
    let user = await prisma.user.findUnique({ where: { googleId: claims.sub } });
    if (user && user.email.toLowerCase() !== googleEmail) {
      return res.status(401).json({ message: "The verified Google email does not match the linked PayPact account." });
    }

    if (!user) {
      user = await findUserByNormalizedEmail(googleEmail);
      if (user) {
        if (!user.emailVerified) {
          return res.status(403).json({ message: "Verify your email address before linking this Google account." });
        }
        if (user.googleId && user.googleId !== claims.sub) {
          return res.status(409).json({ message: "A different Google account is already linked to this PayPact account." });
        }
        user = await prisma.user.update({
          where: { id: user.id },
          data: { googleId: claims.sub, name: claims.name, authProvider: "local+google" }
        });
      } else {
        user = await createRegisteredUser(data, {
          emailVerified: true,
          googleId: claims.sub
        });
      }
    }

    const session = await issueSession(user);
    return res.json({
      message: "Google registration successful",
      ...session
    });
  } catch (error) {
    if (error?.code === "P2002") {
      return res.status(409).json({ message: "An account with this email or Google account already exists." });
    }
    next(error);
  }
});

router.post("/forgot-password/request", requestIpLimiter, requestIdentifierLimiter, async (req, res, next) => {
      try {
        const input = z.object({
          email: z.email().trim().toLowerCase().max(254)
        }).safeParse(req.body);
        if (!input.success) return res.status(400).json({ message: "Enter a valid email address." });

        const user = await findUserByNormalizedEmail(input.data.email);
        if (!user || !user.emailVerified) return res.json({ message: passwordResetMessage });

        const latest = await prisma.passwordResetOtp.findFirst({
          where: { userId: user.id, channel: "email", usedAt: null },
          orderBy: { createdAt: "desc" }
        });
        if (latest && Date.now() - latest.createdAt.getTime() < 30_000) {
          return res.json({ message: passwordResetMessage });
        }

        const otp = String(randomInt(0, 1_000_000)).padStart(6, "0");
        const otpHash = await bcrypt.hash(otp, 12);
        const [, resetRecord] = await prisma.$transaction([
          prisma.passwordResetOtp.updateMany({
            where: { userId: user.id, channel: "email", usedAt: null },
            data: { usedAt: new Date() }
          }),
          prisma.passwordResetOtp.create({
            data: {
              userId: user.id,
              channel: "email",
              otpHash,
              expiresAt: new Date(Date.now() + 10 * 60 * 1000)
            }
          })
        ]);

        try {
          await deliverOtpEmail({
            email: user.email,
            otp,
            purpose: "password-reset",
            expiresInMinutes: 10
          });
        } catch (deliveryError) {
          await prisma.passwordResetOtp.updateMany({
            where: { id: resetRecord.id, usedAt: null },
            data: { usedAt: new Date(), otpHash: "" }
          });
          if (process.env.NODE_ENV !== "production") {
            console.error(`Password recovery email delivery failed (${deliveryError?.code || "EMAIL_DELIVERY_ERROR"}).`);
          }
        }
        res.json({ message: passwordResetMessage });
      } catch (error) {
        next(error);
      }
});

router.post("/forgot-password/verify", verifyIpLimiter, verifyIdentifierLimiter, async (req, res, next) => {
      try {
        const input = z.object({
          email: z.email().trim().toLowerCase().max(254),
          otp: z.string().regex(/^\d{6}$/)
        }).safeParse(req.body);
        if (!input.success) return res.status(400).json({ message: "Enter a valid email address and six-digit code." });
        const user = await findUserByNormalizedEmail(input.data.email);
        const record = user ? await prisma.passwordResetOtp.findFirst({
          where: { userId: user.id, channel: "email", usedAt: null },
          orderBy: { createdAt: "desc" }
        }) : null;
        if (!record || record.expiresAt <= new Date() || record.attempts >= 5) {
          return res.status(400).json({ message: record?.attempts >= 5 ? "Too many incorrect codes. Request a new code." : "The code is invalid or expired." });
        }
        const matches = await bcrypt.compare(input.data.otp, record.otpHash);
        if (!matches) {
          await prisma.passwordResetOtp.updateMany({
            where: { id: record.id, usedAt: null, attempts: { lt: 5 } },
            data: { attempts: { increment: 1 } }
          });
          return res.status(400).json({ message: record.attempts >= 4 ? "Too many incorrect codes. Request a new code." : "The code is invalid or expired." });
        }

        const resetToken = jwt.sign(
          { userId: user.id, otpId: record.id, purpose: "password-reset" },
          process.env.JWT_SECRET,
          { expiresIn: "10m" }
        );
        res.json({ resetToken, expiresInSeconds: 600 });
      } catch (error) {
        next(error);
      }
});

router.post("/forgot-password/reset", resetIpLimiter, async (req, res, next) => {
      try {
        const input = z.object({
          resetToken: z.string().min(20).max(5000),
          newPassword: z.string().min(8).max(72)
            .refine(value => /[A-Za-z]/.test(value) && /\d/.test(value), "Password must include at least one letter and one number.")
            .refine(value => Buffer.byteLength(value, "utf8") <= 72)
        }).safeParse(req.body);
        if (!input.success) return res.status(400).json({ message: "Choose a password with at least 8 characters, one letter and one number." });

        let claims;
        try {
          claims = jwt.verify(input.data.resetToken, process.env.JWT_SECRET);
        } catch {
          return res.status(401).json({ message: "Password reset session is invalid or expired." });
        }
        if (claims.purpose !== "password-reset" || !claims.userId || !claims.otpId) {
          return res.status(401).json({ message: "Password reset session is invalid or expired." });
        }

        const passwordHash = await bcrypt.hash(input.data.newPassword, 12);
        const now = new Date();
        const result = await prisma.$transaction(async tx => {
          const otp = await tx.passwordResetOtp.findFirst({
            where: { id: claims.otpId, userId: claims.userId, usedAt: null, expiresAt: { gt: now } }
          });
          if (!otp) return false;
          const consumed = await tx.passwordResetOtp.updateMany({
            where: { id: otp.id, usedAt: null, expiresAt: { gt: now } },
            data: { usedAt: now }
          });
          if (!consumed.count) return false;
          await tx.user.update({ where: { id: claims.userId }, data: { passwordHash } });
          return true;
        });
        if (!result) return res.status(401).json({ message: "Password reset session is invalid, expired or already used." });
        res.json({ message: "Password reset successful. You can now sign in." });
      } catch (error) {
        next(error);
      }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: {
        id: true,
        name: true,
        email: true,
        emailVerified: true,
        role: true,
        bio: true,
        phone: true,
        website: true,
        freelancerProfile: {
          select: { allowClientEmailVisibility: true }
        }
      }
    });
    if (!user) return res.status(401).json({ message: "Account not found." });
    const { freelancerProfile, ...publicUser } = user;
    res.json({
      user: {
        ...publicUser,
        allowClientEmailVisibility: Boolean(freelancerProfile?.allowClientEmailVisibility),
        ...adminUserFields(publicUser)
      }
    });
  } catch (error) {
    next(error);
  }
});

router.patch("/profile", requireAuth, async (req, res, next) => {
  try {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      bio: z.string().trim().max(1000).nullable().optional(),
      phone: z.string().trim().max(40).nullable().optional(),
      website: z.union([z.url(), z.literal("")]).nullable().optional(),
      allowClientEmailVisibility: z.boolean().optional()
    });
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ message: "Invalid profile details.", issues: result.error.issues });
    }
    if (result.data.allowClientEmailVisibility !== undefined && req.user.role !== "FREELANCER") {
      return res.status(403).json({ message: "Only freelancers can change email visibility." });
    }

    const phone = result.data.phone === undefined
      ? undefined
      : result.data.phone ? normalizePhone(result.data.phone) : null;
    if (result.data.phone && !phone) {
      return res.status(400).json({ message: "Enter a valid phone number in international format." });
    }

    const user = await prisma.$transaction(async tx => {
      const updatedUser = await tx.user.update({
        where: { id: req.user.userId },
        data: {
          name: result.data.name,
          bio: result.data.bio || null,
          ...(phone !== undefined ? { phone } : {}),
          website: result.data.website || null
        },
        select: {
          id: true,
          name: true,
          email: true,
          emailVerified: true,
          role: true,
          bio: true,
          phone: true,
          website: true
        }
      });

      if (result.data.allowClientEmailVisibility !== undefined) {
        await tx.freelancerProfile.upsert({
          where: { userId: req.user.userId },
          create: {
            userId: req.user.userId,
            professionalTitle: "Freelancer",
            skills: "[]",
            experienceLevel: "Intermediate",
            address: "",
            city: "",
            state: "",
            country: "",
            allowClientEmailVisibility: result.data.allowClientEmailVisibility
          },
          update: { allowClientEmailVisibility: result.data.allowClientEmailVisibility }
        });
      }

      const freelancerProfile = updatedUser.role === "FREELANCER"
        ? await tx.freelancerProfile.findUnique({
          where: { userId: req.user.userId },
          select: { allowClientEmailVisibility: true }
        })
        : null;
      return {
        ...updatedUser,
        allowClientEmailVisibility: Boolean(freelancerProfile?.allowClientEmailVisibility)
      };
    });
    res.json({
      user: {
        ...user,
        ...adminUserFields(user)
      }
    });
  } catch (error) {
    next(error);
  }
});

export default router;
