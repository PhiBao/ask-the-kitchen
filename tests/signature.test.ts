import { describe, expect, it } from "vitest";
import { signRequest, verifyRequest } from "../convex/signature";

// Public test vectors shared with worker/tests/test_control.py.
const SECRET = "test-shared-secret-not-a-real-key";
const TS = 1798000000;
const NONCE = "11111111-2222-3333-4444-555555555555";
const BODY = JSON.stringify({ attemptId: "a1", seq: 1 });

describe("request signing", () => {
  it("signs and verifies a request round-trip", async () => {
    const { headers } = await signRequest(SECRET, { method: "POST", path: "/calls", body: BODY, ts: TS, nonce: NONCE });
    const h = new Headers(headers);
    const res = await verifyRequest(SECRET, h, "POST", "/calls", BODY, TS + 5);
    expect(res).toEqual({ ok: true });
  });

  it("rejects a changed body, path, method or stale timestamp", async () => {
    const { headers } = await signRequest(SECRET, { method: "POST", path: "/calls", body: BODY, ts: TS, nonce: NONCE });
    expect(await verifyRequest(SECRET, new Headers(headers), "POST", "/calls", BODY + " ", TS)).toEqual({ ok: false, reason: "badSignature" });
    expect(await verifyRequest(SECRET, new Headers(headers), "POST", "/other", BODY, TS)).toEqual({ ok: false, reason: "badSignature" });
    expect(await verifyRequest(SECRET, new Headers(headers), "GET", "/calls", BODY, TS)).toEqual({ ok: false, reason: "badSignature" });
    expect(await verifyRequest(SECRET, new Headers(headers), "POST", "/calls", BODY, TS + 31)).toEqual({ ok: false, reason: "stale" });
    expect(await verifyRequest(SECRET, new Headers(headers), "POST", "/calls", BODY, TS - 31)).toEqual({ ok: false, reason: "stale" });
  });

  it("rejects missing headers and unconfigured secret", async () => {
    expect(await verifyRequest(SECRET, new Headers(), "POST", "/calls", BODY, TS)).toEqual({ ok: false, reason: "missing" });
    const { headers } = await signRequest(SECRET, { method: "POST", path: "/calls", body: BODY, ts: TS, nonce: NONCE });
    expect(await verifyRequest(undefined, new Headers(headers), "POST", "/calls", BODY, TS)).toEqual({ ok: false, reason: "unconfigured" });
    expect(await verifyRequest("wrong-secret", new Headers(headers), "POST", "/calls", BODY, TS)).toEqual({ ok: false, reason: "badSignature" });
  });
});
