
import jwt from "jsonwebtoken";

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({
      message: "Authentication token is required."
    });
  }

  try {
    const claims = jwt.verify(token, process.env.JWT_SECRET);
    if (claims.purpose || !claims.userId || !["CLIENT", "FREELANCER"].includes(claims.role)) {
      throw new Error("Invalid session token.");
    }
    req.user = claims;
    next();
  } catch {
    return res.status(401).json({
      message: "Invalid or expired token."
    });
  }
}
