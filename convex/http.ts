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

export default http;
