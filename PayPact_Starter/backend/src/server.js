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

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: isProduction ? {
    directives: {
      scriptSrc: ["'self'", "https://accounts.google.com/gsi/client"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      styleSrcAttr: ["'unsafe-inline'"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'", "https://accounts.google.com"],
      frameSrc: ["https://accounts.google.com"],
      upgradeInsecureRequests: null
    }
  } : false,
  crossOriginEmbedderPolicy: false
}));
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
