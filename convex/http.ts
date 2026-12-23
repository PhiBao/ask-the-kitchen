import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { env } from "./_generated/server";
import { sha256Hex, verifyRequest } from "./signature";

const http = httpRouter();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

const MAX_EVENT_BYTES = 32 * 1024;
const MAX_AUDIO_BYTES = 6 * 1024 * 1024;

async function authenticate(ctx: any, request: Request, body: Uint8Array): Promise<Response | null> {
  const url = new URL(request.url);
  const secret = (env as any).WORKER_SHARED_SECRET as string | undefined;
  const res = await verifyRequest(secret, request.headers, request.method, url.pathname, body);
  if (!res.ok) return json(401, { ok: false, error: res.reason });
  const nonce = request.headers.get("x-atk-nonce") ?? "";
  const fresh: boolean = await ctx.runMutation(internal.jobs.consumeNonce, { nonce });
  if (!fresh) return json(401, { ok: false, error: "replay" });
  return null;
}

http.route({
  path: "/health",
  method: "GET",
  handler: httpAction(async () => json(200, { ok: true, stage: "live" })),
});

http.route({
  path: "/worker/claim",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > MAX_EVENT_BYTES) return json(413, { ok: false, error: "tooLarge" });
    const rejected = await authenticate(ctx, request, raw);
    if (rejected) return rejected;
    let payload: any;
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return json(400, { ok: false, error: "badJson" });
    }
    if (typeof payload?.attemptId !== "string") return json(400, { ok: false, error: "invalid" });
    const result = await ctx.runMutation(internal.jobs.claim, { attemptId: payload.attemptId });
    return json(200, result);
  }),
});

http.route({
  path: "/worker/status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > MAX_EVENT_BYTES) return json(413, { ok: false, error: "tooLarge" });
    const rejected = await authenticate(ctx, request, raw);
    if (rejected) return rejected;
    let payload: any;
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return json(400, { ok: false, error: "badJson" });
    }
    if (typeof payload?.attemptId !== "string") return json(400, { ok: false, error: "invalid" });
    const result = await ctx.runMutation(internal.jobs.status, { attemptId: payload.attemptId });
    return json(200, result);
  }),
});

http.route({
  path: "/worker/event",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > MAX_EVENT_BYTES) return json(413, { ok: false, error: "tooLarge" });
    const rejected = await authenticate(ctx, request, raw);
    if (rejected) return rejected;
    let payload: any;
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return json(400, { ok: false, error: "badJson" });
    }
    if (
      typeof payload?.attemptId !== "string" ||
      !Number.isInteger(payload?.seq) ||
      payload.seq < 1 ||
      typeof payload?.kind !== "string"
    ) {
      return json(400, { ok: false, error: "invalid" });
    }
    const eventPayload = payload.payload && typeof payload.payload === "object" ? payload.payload : {};
    const digest = await sha256Hex(JSON.stringify(eventPayload));
    const result = await ctx.runMutation(internal.jobs.recordEvent, {
      attemptId: payload.attemptId,
      seq: payload.seq,
      kind: payload.kind,
      payload: eventPayload,
      digest,
    });
    if (!result.ok) {
      const status = result.code === "gap" || result.code === "mismatch" ? 409 : 403;
      return json(status, { ok: false, error: result.code });
    }
    return json(200, result);
  }),
});

http.route({
  pathPrefix: "/worker/audio/",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const attemptId = decodeURIComponent(url.pathname.slice("/worker/audio/".length));
    if (!/^[A-Za-z0-9-]{8,64}$/.test(attemptId)) return json(400, { ok: false, error: "invalid" });
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > MAX_AUDIO_BYTES) return json(413, { ok: false, error: "tooLarge" });
    if (raw.byteLength < 44 || String.fromCharCode(...raw.slice(0, 4)) !== "RIFF" || String.fromCharCode(...raw.slice(8, 12)) !== "WAVE") {
      return json(400, { ok: false, error: "invalidAudio" });
    }
    const rejected = await authenticate(ctx, request, raw);
    if (rejected) return rejected;
    const storageId = await ctx.storage.store(new Blob([raw], { type: "audio/wav" }));
    const result = await ctx.runMutation(internal.jobs.attachAudio, { attemptId, storageId });
    if (!result.ok) return json(403, { ok: false, error: result.code });
    return json(200, { ok: true });
  }),
});


let jwksCache: { key: string; at: number; keys: any[] } = { key: "", at: 0, keys: [] };

function b64urlToBytes(value: string): Uint8Array {
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getJwks(clientId: string): Promise<any[]> {
  const now = Date.now();
  if (jwksCache.key === clientId && now - jwksCache.at < 3_600_000 && jwksCache.keys.length > 0) {
    return jwksCache.keys;
  }
  const res = await fetch(`https://api.workos.com/sso/jwks/${clientId}`, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) return jwksCache.key === clientId ? jwksCache.keys : [];
  const body: any = await res.json();
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  jwksCache = { key: clientId, at: now, keys };
  return keys;
}

async function verifyWorkosJwt(token: string, clientId: string): Promise<string | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0]!)));
    const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1]!)));
    if (header?.alg !== "RS256") return null;
    const keys = await getJwks(clientId);
    const jwk = keys.find((k) => k.kid === header.kid) ?? keys[0];
    if (!jwk) return null;
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      b64urlToBytes(parts[2]!) as unknown as BufferSource,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    if (!valid) return null;
    const now = Math.floor(Date.now() / 1000);
    const issuer = "https://api.workos.com/";
    const issuer2 = `https://api.workos.com/user_management/${clientId}`;
    if (payload?.iss !== issuer && payload?.iss !== issuer2) return null;
    if (typeof payload?.exp !== "number" || payload.exp <= now) return null;
    if (typeof payload?.sub !== "string" || !payload.sub) return null;
    return payload.sub;
  } catch {
    return null;
  }
}

function corsHeaders(origin: string | null, allowed: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  if (origin && allowed && origin === allowed) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type";
    headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
    headers["Vary"] = "Origin";
  }
  return headers;
}

http.route({
  pathPrefix: "/media/",
  method: "OPTIONS",
  handler: httpAction(async (_ctx, request) => {
    const allowed = (env as any).APP_ORIGIN as string | undefined;
    return new Response(null, { status: 204, headers: corsHeaders(request.headers.get("origin"), allowed) });
  }),
});

http.route({
  pathPrefix: "/media/",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const allowed = (env as any).APP_ORIGIN as string | undefined;
    const cors = corsHeaders(request.headers.get("origin"), allowed);
    const url = new URL(request.url);
    const rest = url.pathname.slice("/media/".length).split("/");
    const checkId = rest[0] ?? "";
    const kind = rest[1] ?? "";
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(checkId) || (kind !== "audio" && kind !== "photo")) {
      return json(404, { ok: false, error: "notFound" });
    }
    const auth = request.headers.get("authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return json(401, { ok: false, error: "unauthenticated" });
    const clientId = (env as any).WORKOS_CLIENT_ID as string | undefined;
    if (!clientId) return json(503, { ok: false, error: "unavailable" });
    const sub = await verifyWorkosJwt(auth.slice(7), clientId);
    if (!sub) return json(401, { ok: false, error: "unauthenticated" });
    const meta: any = await ctx.runQuery(internal.evidence.mediaMeta, { checkId: checkId as never });
    if (!meta) return json(404, { ok: false, error: "notFound" });
    const role: string | null = await ctx.runQuery(internal.evidence.memberRole, { home: meta.home, sub });
    if (!role) return json(404, { ok: false, error: "notFound" });
    if (kind === "audio" && role !== "owner") return json(403, { ok: false, error: "forbidden" });
    const storageId = kind === "audio" ? meta.audioId : meta.photoId;
    if (!storageId) return json(404, { ok: false, error: "notFound" });
    const blob = await ctx.storage.get(storageId);
    if (!blob) return json(404, { ok: false, error: "notFound" });
    return new Response(blob, {
      status: 200,
      headers: {
        ...cors,
        "Content-Type": kind === "audio" ? "audio/wav" : (blob.type || "image/jpeg"),
        "Cache-Control": "no-store, private",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }),
});


http.route({
  pathPrefix: "/proof/",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const releaseRef = decodeURIComponent(url.pathname.slice("/proof/".length)).replace(/\/+$/, "");
    if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(releaseRef)) return json(404, { ok: false, error: "notFound" });
    const data: any = await ctx.runQuery(internal.proof.getActive, { releaseRef });
    if (!data) return json(404, { ok: false, error: "notFound" });
    return new Response(JSON.stringify({ ok: true, ...data }), {
      status: 200,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-robots-tag": "noindex, nofollow",
        "x-content-type-options": "nosniff",
      },
    });
  }),
});


async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function previewCors(origin: string | null, allowed: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  if (origin && allowed && origin === allowed) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Headers"] = "Content-Type";
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    headers["Vary"] = "Origin";
  }
  return headers;
}

http.route({
  path: "/preview",
  method: "OPTIONS",
  handler: httpAction(async (_ctx, request) => {
    const allowed = (env as any).APP_ORIGIN as string | undefined;
    return new Response(null, { status: 204, headers: previewCors(request.headers.get("origin"), allowed) });
  }),
});

http.route({
  path: "/preview",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const allowed = (env as any).APP_ORIGIN as string | undefined;
    const origin = request.headers.get("origin");
    if (origin && allowed && origin !== allowed) {
      return new Response(JSON.stringify({ ok: false, code: "forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    const cors = previewCors(origin, allowed);
    const reply = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json", "cache-control": "no-store", ...cors },
      });
    const raw = await request.arrayBuffer();
    if (raw.byteLength > 8 * 1024) return reply(413, { ok: false, code: "tooLarge" });
    let payload: any;
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return reply(400, { ok: false, code: "invalid" });
    }
    if (
      payload?.adultConfirm !== true ||
      typeof payload?.branchSlug !== "string" ||
      typeof payload?.url !== "string"
    ) {
      return reply(400, { ok: false, code: "invalid" });
    }
    const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim()
      || request.headers.get("cf-connecting-ip")
      || "";
    const secret = (env as any).PREVIEW_HMAC_SECRET || (env as any).WORKER_SHARED_SECRET || "guest-preview";
    const day = Math.floor(Date.now() / 86_400_000);
    const ipHash = ip ? await hmacSha256Hex(secret, `${day}:${ip}`) : undefined;
    const result: any = await ctx.runAction(internal.menus.previewGuest, {
      branchSlug: payload.branchSlug,
      url: payload.url,
      adultConfirm: true,
      ipHash,
    });
    return reply(200, result);
  }),
});

export default http;
