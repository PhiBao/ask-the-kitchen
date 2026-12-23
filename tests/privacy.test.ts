import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sanitizeSentryEvent } from "../src/monitor";

const CANARY = "CANARY_TRANSCRIPT_peanut_secret_+15550100";

describe("Sentry payload allowlist", () => {
  it("strips canary content, request data, user, breadcrumbs, message and stack frames", () => {
    const event = {
      event_id: "abc123",
      timestamp: 123.4,
      level: "fatal",
      message: `failed with ${CANARY}`,
      transaction: `/check/${CANARY}`,
      request: { url: `https://example.test/?token=${CANARY}`, data: CANARY, headers: { Authorization: CANARY } },
      user: { email: "someone@example.test", ip_address: "203.0.113.10" },
      server_name: "worker-1",
      breadcrumbs: [{ message: CANARY, data: { body: CANARY } }],
      contexts: { trace: { description: CANARY } },
      tags: { error_code: "stage_failed", stage: "check", build: "abc", transcript: CANARY, phone: CANARY },
      extra: { error_code: "stage_failed", stage: "check", duration_ms: 12.7, transcript: CANARY, url: CANARY },
      exception: { values: [{ type: "Error", value: CANARY, stacktrace: { frames: [{ vars: { secret: CANARY } }] } }] },
    };
    const clean = sanitizeSentryEvent(event);
    expect(clean).toEqual({
      event_id: "abc123",
      timestamp: 123,
      platform: "javascript",
      level: "error",
      tags: { error_code: "stage_failed", stage: "check", build: "abc" },
      extra: { error_code: "stage_failed", stage: "check", duration_ms: 13 },
      exception: { values: [{ type: "Error", value: "error_code=stage_failed" }] },
    });
    expect(JSON.stringify(clean)).not.toContain(CANARY);
    expect(JSON.stringify(clean)).not.toContain("someone@example.test");
    expect(JSON.stringify(clean)).not.toContain("Authorization");
    expect(clean.breadcrumbs).toBeUndefined();
    expect(clean.request).toBeUndefined();
    expect(clean.user).toBeUndefined();
  });

  it("handles missing pieces without inventing fields", () => {
    expect(sanitizeSentryEvent(null)).toBeNull();
    expect(sanitizeSentryEvent({ message: CANARY, extra: { note: CANARY }, tags: { x: CANARY } })).toEqual({
      event_id: undefined,
      timestamp: undefined,
      platform: "javascript",
      level: "error",
      tags: {},
      extra: {},
    });
  });
});

describe("privacy invariants in source", () => {
  it("keeps the pass route free of persisted bearer tokens and telemetry calls", () => {
    const pass = readFileSync("src/Pass.tsx", "utf8");
    expect(pass).not.toMatch(/localStorage|sessionStorage/);
    expect(pass).not.toMatch(/Sentry|captureException|reportError|gtag|analytics/);
    expect(pass).toContain("history.replaceState");
    expect(pass).toContain("addEventListener(\"offline\"");
    expect(pass).toContain("addEventListener(\"popstate\"");
  });

  it("keeps worker error logs and Sentry events content-free", () => {
    const worker = readFileSync("worker/server.py", "utf8");
    expect(worker).toContain("sanitize_sentry_event");
    expect(worker).not.toMatch(/print\(f"atk: run_call failed[^\n]*str\(exc\)/);
    expect(worker).not.toMatch(/send_default_pii=True/);
  });

  it("keeps strict browser headers (no framing, no referrers, no store, no unsafe-eval)", () => {
    const vercel = readFileSync("vercel.json", "utf8");
    expect(vercel).toContain("frame-ancestors 'none'");
    expect(vercel).toContain("Referrer-Policy");
    expect(vercel).toContain("no-store");
    expect(vercel).not.toContain("unsafe-eval");
    expect(vercel).not.toContain("unsafe-inline' 'self'");
  });
});
