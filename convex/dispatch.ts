import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { env } from "./_generated/server";
import { signRequest } from "./signature";
import { businessWindowOpen } from "./jobs";

export const sendCall = internalAction({
  args: { attemptId: v.string() },
  handler: async (ctx, args): Promise<{ ok: boolean; code?: string }> => {
    const info: any = await ctx.runQuery(internal.jobs.getForDispatch, { attemptId: args.attemptId });
    if (!info || info.job.state !== "scheduled" || info.job.workerClaimedAt) {
      return { ok: false, code: "notScheduled" };
    }
    const now = Date.now();
    const { check, branch, grant, permitExpiresAt } = info;
    if (!branch || !grant) return { ok: false, code: "invalid" };
    if (check.stage !== "scheduled") return { ok: false, code: "invalid" };
    if (grant.revokedAt !== null || grant.consumedAt !== null) return { ok: false, code: "invalid" };
    if (now < grant.slotStart || now > grant.slotEnd - 3 * 60 * 1000) return { ok: false, code: "closed" };
    if (!businessWindowOpen(branch, now)) return { ok: false, code: "closed" };
    if (permitExpiresAt === null || permitExpiresAt <= now) return { ok: false, code: "forbidden" };

    try {
      await ctx.runMutation(internal.budget.reserve, { kind: "calls", cents: 20, units: 1 });
    } catch {
      await ctx.runMutation(internal.jobs.markDispatchFailed, { attemptId: args.attemptId, reason: "limit" });
      return { ok: false, code: "limit" };
    }

    const workerUrl = ((env as any).WORKER_URL as string | undefined)?.replace(/\/$/, "");
    const secret = (env as any).WORKER_SHARED_SECRET as string | undefined;
    if (!workerUrl || !secret) {
      await ctx.runMutation(internal.jobs.markDispatchFailed, { attemptId: args.attemptId, reason: "unavailable" });
      return { ok: false, code: "unavailable" };
    }
    const body = JSON.stringify({
      attemptId: args.attemptId,
      questions: check.questions.map((q: any) => ({ id: q.id, text: q.text })),
      slotExpiry: grant.slotEnd,
    });
    const { headers } = await signRequest(secret, {
      method: "POST",
      path: "/calls",
      body,
      nonce: crypto.randomUUID(),
    });
    let res: Response;
    try {
      res = await fetch(`${workerUrl}/calls`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      await ctx.runMutation(internal.jobs.markDispatchFailed, { attemptId: args.attemptId, reason: "unavailable" });
      return { ok: false, code: "unavailable" };
    }
    if (res.status !== 202) {
      const code = res.status === 409 ? "busy" : "unavailable";
      await ctx.runMutation(internal.jobs.markDispatchFailed, { attemptId: args.attemptId, reason: code });
      return { ok: false, code };
    }
    return { ok: true };
  },
});
