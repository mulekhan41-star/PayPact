import "dotenv/config";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import authRoutes from "./routes/auth.routes.js";
import notificationRoutes from "./routes/notification.routes.js";
import projectRoutes from "./routes/project.routes.js";
import submissionRoutes from "./routes/submissions.routes.js";
import vscodeRoutes from "./routes/vscode.routes.js";
import deploymentRoutes from "./routes/deployments.routes.js";
import payoutRoutes from "./routes/payouts.routes.js";
import phaseRoutes from "./routes/phase.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import prisma from "./lib/prisma.js";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 24) {
  throw new Error("Please configure a secure JWT_SECRET in backend/.env");
}
if (!["dev", "email"].includes(process.env.OTP_MODE)) {
  throw new Error("Configure OTP_MODE as dev or email.");
}
if (process.env.NODE_ENV === "production" && process.env.OTP_MODE !== "email") {
  throw new Error("OTP_MODE=dev is not allowed in production.");
}
if (process.env.NODE_ENV === "production" && process.env.OTP_MODE === "email") {
  if (!process.env.RESEND_API_KEY?.trim()) {
    throw new Error("Configure RESEND_API_KEY in the backend environment for production email delivery.");
  }
  if (!process.env.EMAIL_FROM?.trim()) {
    throw new Error("Configure EMAIL_FROM with a sender verified by Resend.");
  }
}
if (process.env.PAYMENT_MODE && process.env.PAYMENT_MODE !== "DEMO") {
  throw new Error("Only PAYMENT_MODE=DEMO is implemented. Do not configure live payments until a verified provider adapter is added.");
}
if (process.env.PAYOUT_MODE && process.env.PAYOUT_MODE !== "DEMO") {
  throw new Error("Only PAYOUT_MODE=DEMO is implemented. Real bank payouts are not enabled.");
}

const app = express();
const currentDir = dirname(fileURLToPath(import.meta.url));
const frontendDist = resolve(currentDir, "../../dist");
const isProduction = process.env.NODE_ENV === "production";
const configuredCorsOrigins = new Set(
  [process.env.CORS_ORIGIN, process.env.CLIENT_URL, ...(isProduction ? [] : ["http://localhost:5173", "http://127.0.0.1:5173"])]
    .flatMap(value => String(value || "").split(","))
    .map(origin => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean)
);

app.disable("x-powered-by");
app.set("trust proxy", Number(process.env.TRUST_PROXY ?? (isProduction ? 1 : 0)));
app.use(helmet({
  contentSecurityPolicy: isProduction ? {
    directives: {
      scriptSrc: ["'self'", "https://accounts.google.com/gsi/client", "https://accounts.google.com/gsi/"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://accounts.google.com/gsi/style"],
      styleSrcAttr: ["'unsafe-inline'"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "blob:", "https://*.googleusercontent.com"],
      connectSrc: ["'self'", "https://accounts.google.com", "https://accounts.google.com/gsi/"],
      frameSrc: ["https://accounts.google.com", "https:"],
      upgradeInsecureRequests: null
    }
  } : false,
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" }
}));
app.use("/api", (req, res, next) => {
  const origin = req.headers.origin;
  if (!origin) return next();
  const normalizedOrigin = origin.replace(/\/+$/, "");
  const requestHostOrigin = `${req.protocol}://${req.get("host")}`;
  if (normalizedOrigin === requestHostOrigin || configuredCorsOrigins.has(normalizedOrigin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization,Content-Type");
    if (req.method === "OPTIONS") return res.status(204).end();
    return next();
  }
  if (req.method === "OPTIONS") return res.status(403).json({ message: "Origin not allowed." });
  return res.status(403).json({ message: "Origin not allowed." });
});
app.use(express.json({ limit: "1mb" }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: "PayPact API", paymentMode: process.env.PAYMENT_MODE || "DEMO" });
});

app.get("/api/health/ready", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    await prisma.emailVerification.findFirst({ select: { id: true } });
    res.json({ status: "ready", database: "connected" });
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error(`Database readiness check failed (${error?.code || "DATABASE_ERROR"}).`);
    }
    res.status(503).json({ status: "not_ready", database: "unavailable" });
  }
});

app.use("/api", apiLimiter);
app.use("/api/auth", authRoutes);
app.use("/api/projects", projectRoutes);
app.use("/api", phaseRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/submissions", submissionRoutes);
app.use("/api/integrations/vscode", vscodeRoutes);
app.use("/api/integrations/workspace", vscodeRoutes);
app.use("/api/deployments", deploymentRoutes);
app.use("/api/payouts", payoutRoutes);
app.use("/api/admin", adminRoutes);

app.use("/api", (req, res) => {
  res.status(404).json({ message: "API endpoint not found." });
});

if (isProduction) {
  app.use(express.static(frontendDist, { index: false, maxAge: "1d" }));
  app.get(/.*/, (req, res, next) => {
    res.sendFile(resolve(frontendDist, "index.html"), error => {
      if (error) next(error);
    });
  });
}

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error(error);
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
    ? error.status
    : 500;
  const message = status === 500 ? "Internal server error." : error.message;
  res.status(status).json({ message });
});

const port = Number(process.env.PORT || 5000);
const server = app.listen(port, () => {
  console.log(`PayPact ${isProduction ? "app" : "API"} running at http://localhost:${port}`);
});
server.on("error", error => {
  console.error(`Unable to start PayPact on port ${port}:`, error.message);
  process.exit(1);
});

async function shutdown() {
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
