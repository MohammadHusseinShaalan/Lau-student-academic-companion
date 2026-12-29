import jwt from "jsonwebtoken";
import crypto from "node:crypto";

const generatedSecret = crypto.randomBytes(32).toString("hex");

export function getAuthSecret() {
  const configuredSecret = String(process.env.AUTH_SECRET || "").trim();
  if (configuredSecret) {
    return configuredSecret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET is required in production.");
  }
  return generatedSecret;
}

export function signAuthToken(user) {
  return jwt.sign(
    { email: user.email, role: user.role || "student" },
    getAuthSecret(),
    { subject: String(user.id), expiresIn: "12h" }
  );
}

export function requireAuth(request, response, next) {
  const match = String(request.headers.authorization || "").match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return response.status(401).json({ success: false, message: "Authentication required." });
  }
  try {
    request.user = jwt.verify(match[1], getAuthSecret());
    request.user.email = String(request.user.email || "").trim().toLowerCase();
    return next();
  } catch {
    return response.status(401).json({
      success: false,
      message: "Your session has expired. Please log in again."
    });
  }
}

export function requireAdmin(request, response, next) {
  requireAuth(request, response, () => {
    if (request.user.role !== "admin") {
      return response.status(403).json({ success: false, message: "Administrator access required." });
    }
    return next();
  });
}
