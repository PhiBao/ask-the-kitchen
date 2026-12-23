import * as Sentry from "@sentry/react";

const ALLOWED_TAGS = ["error_code", "stage", "build", "operation"] as const;
const ALLOWED_EXTRA = ["error_code", "stage", "build", "duration_ms"] as const;

export const BUILD_ID = (import.meta.env.VITE_BUILD_ID as string | undefined) ?? "local";

function shortString(value: unknown, max = 80): string | undefined {
  return typeof value === "string" && value.length > 0 ? value.slice(0, max) : undefined;
}

function shortNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : undefined;
}

/**
 * Pure allowlist sanitizer for Sentry events.
 *
 * Sentry's SDK defaults (request URLs, headers, query strings, cookies, user,
 * breadcrumbs, message, stack frames, contexts, tags) are discarded. Only a
 * generic error type, an allowlisted error code/stage/build/coarse duration and
 * a neutral value survive. Never pass raw exception text through.
 */
export function sanitizeSentryEvent(event: any): any {
  if (!event || typeof event !== "object") return null;
  const tags: Record<string, string> = {};
  for (const key of ALLOWED_TAGS) {
    const value = shortString(event.tags?.[key]);
    if (value) tags[key] = value;
  }
  const extra: Record<string, string | number> = {};
  for (const key of ALLOWED_EXTRA) {
    const raw = event.extra?.[key];
    const asString = shortString(raw);
    const asNumber = key === "duration_ms" ? shortNumber(raw) : undefined;
    if (key === "duration_ms" && asNumber !== undefined) extra[key] = asNumber;
    else if (asString) extra[key] = asString;
  }
  const hasException = Array.isArray(event.exception?.values) && event.exception.values.length > 0;
  const clean: any = {
    event_id: shortString(event.event_id, 64),
    timestamp: shortNumber(event.timestamp),
    platform: "javascript",
    level: "error",
    tags,
    extra,
  };
  if (hasException) {
    const first = event.exception.values[0];
    clean.exception = {
      values: [
        {
          type: shortString(first?.type, 80) ?? "ClientError",
          value: extra.error_code ? `error_code=${extra.error_code}` : "client_error",
        },
      ],
    };
  }
  return clean;
}

export function initMonitor(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
  if (!dsn) return;
  Sentry.init({
    dsn,
    release: BUILD_ID,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    beforeBreadcrumb: () => null,
    beforeSend: (event) => {
      // The pass route never sends telemetry, even sanitized.
      if (window.location.pathname.startsWith("/p")) return null;
      return sanitizeSentryEvent(event) as any;
    },
  });
}

export function reportError(errorCode: string, meta: { stage?: string; operation?: string; durationMs?: number } = {}): void {
  if (window.location.pathname.startsWith("/p")) return;
  Sentry.withScope((scope) => {
    scope.setTag("error_code", errorCode);
    if (meta.stage) scope.setTag("stage", meta.stage);
    if (meta.operation) scope.setTag("operation", meta.operation);
    scope.setTag("build", BUILD_ID);
    scope.setExtra("error_code", errorCode);
    if (meta.stage) scope.setExtra("stage", meta.stage);
    scope.setExtra("build", BUILD_ID);
    if (typeof meta.durationMs === "number") scope.setExtra("duration_ms", Math.max(0, Math.round(meta.durationMs)));
    // The sanitizer replaces exception text; the raw message never leaves the browser.
    Sentry.captureException(new Error("client_error"));
  });
}
