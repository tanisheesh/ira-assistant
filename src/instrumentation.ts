import { validateProductionEnv } from "./lib/env";
import { logger } from "./lib/logger";

/**
 * Next.js boot hook: validates the server env once per instance. A production Vercel deployment
 * fails fast on a broken contract; local `next start` (e2e) and dev only log a warning.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;

  const check = validateProductionEnv("web");
  if (check.ok) return;

  const summary = { missing: check.missing.join(", "), invalid: check.invalid.join("; ") };
  if (process.env.VERCEL_ENV === "production") {
    logger.error("IraEnv", "Production env contract violated", summary);
    throw new Error(`Invalid production env: ${[...check.missing, ...check.invalid].join(", ")}`);
  }
  logger.warn("IraEnv", "Server env incomplete (non-production deployment)", summary);
}
