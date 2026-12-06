import prisma from "../lib/prisma.js";
import { isAdminCleanupEnabled, isAdminEmail } from "../lib/admin-access.js";

export async function requireAdminCleanup(req, res, next) {
  if (!isAdminCleanupEnabled()) {
    return res.status(404).json({ message: "API endpoint not found." });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: { id: true, email: true, emailVerified: true }
    });
    if (!user || !user.emailVerified) {
      return res.status(403).json({ message: "A verified admin account is required." });
    }
    if (!isAdminEmail(user.email)) {
      return res.status(403).json({ message: "Admin access required." });
    }
    req.adminUser = user;
    next();
  } catch (error) {
    next(error);
  }
}
