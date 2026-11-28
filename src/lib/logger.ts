const IS_TEST = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

export function sanitizeLogValue(value: unknown, maxLen = 200): string {
  return String(value ?? "")
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export const logger = {
  info(scope: string, message: string, meta?: Record<string, unknown>) {
    if (IS_TEST) return;
    const suffix = meta
      ? ` ${Object.entries(meta)
          .map(([k, v]) => `${sanitizeLogValue(k, 40)}=${sanitizeLogValue(v, 160)}`)
          .join(" ")}`
      : "";
    console.info(`[${sanitizeLogValue(scope, 40)}] ${sanitizeLogValue(message, 400)}${suffix}`);
  },

  warn(scope: string, message: string, meta?: Record<string, unknown>) {
    if (IS_TEST) return;
    const suffix = meta
      ? ` ${Object.entries(meta)
          .map(([k, v]) => `${sanitizeLogValue(k, 40)}=${sanitizeLogValue(v, 160)}`)
          .join(" ")}`
      : "";
    console.warn(`[${sanitizeLogValue(scope, 40)}] ${sanitizeLogValue(message, 400)}${suffix}`);
  },

  error(scope: string, message: string, err?: unknown) {
    if (IS_TEST) return;
    const errText =
      err instanceof Error
        ? sanitizeLogValue(err.message, 300)
        : err !== undefined
          ? sanitizeLogValue(err, 300)
          : "";
    console.error(
      `[${sanitizeLogValue(scope, 40)}] ${sanitizeLogValue(message, 400)}${errText ? ` (${errText})` : ""}`
    );
  },
};
