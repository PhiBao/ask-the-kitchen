/** Shared HMAC request signing (Web Crypto, works in Convex default runtime). */

const encoder = new TextEncoder();

export function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(value: string | Uint8Array): Promise<string> {
  const data = typeof value === "string" ? encoder.encode(value) : value;
  const digest = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return toHex(digest);
}

export function signatureMessage(ts: string, nonce: string, method: string, path: string, bodyHashHex: string): string {
  return [ts, nonce, method.toUpperCase(), path, bodyHashHex].join("\n");
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return toHex(sig);
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signRequest(
  secret: string,
  opts: { method: string; path: string; body: string | Uint8Array; ts?: number; nonce: string },
): Promise<{ headers: Record<string, string> }> {
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const bodyHash = await sha256Hex(opts.body);
  const message = signatureMessage(ts, opts.nonce, opts.method, opts.path, bodyHash);
  const signature = await hmacHex(secret, message);
  return {
    headers: {
      "x-atk-time": ts,
      "x-atk-nonce": opts.nonce,
      "x-atk-signature": signature,
    },
  };
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export async function verifyRequest(
  secret: string | undefined,
  headers: Headers,
  method: string,
  path: string,
  body: string | Uint8Array,
  nowSec: number = Math.floor(Date.now() / 1000),
  windowSec = 30,
): Promise<VerifyResult> {
  if (!secret) return { ok: false, reason: "unconfigured" };
  const ts = headers.get("x-atk-time") ?? "";
  const nonce = headers.get("x-atk-nonce") ?? "";
  const signature = headers.get("x-atk-signature") ?? "";
  if (!ts || !nonce || !signature) return { ok: false, reason: "missing" };
  if (!/^\d+$/.test(ts) || !/^[0-9a-fA-F-]{16,64}$/.test(nonce)) return { ok: false, reason: "malformed" };
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > windowSec) return { ok: false, reason: "stale" };
  const bodyHash = await sha256Hex(body);
  const message = signatureMessage(ts, nonce, method, path, bodyHash);
  const expected = await hmacHex(secret, message);
  if (!timingSafeEqualHex(expected, signature.toLowerCase())) return { ok: false, reason: "badSignature" };
  return { ok: true };
}
