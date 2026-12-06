export function getConfiguredAdminEmails() {
  return new Set(
    (process.env.ADMIN_EMAILS || "")
      .split(",")
      .map(email => email.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isAdminEmail(email) {
  return typeof email === "string" && getConfiguredAdminEmails().has(email.trim().toLowerCase());
}

export function isAdminCleanupEnabled() {
  return process.env.NODE_ENV === "development" &&
    process.env.ADMIN_TEST_CLEANUP_ENABLED === "true";
}
