import { v } from "convex/values";
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { randomToken, sha256Hex } from "./access";
import { internal } from "./_generated/api";

const PASS_TTL_MS = 2 * 60 * 60 * 1000;
const PASS_STAGES = ["complete", "partial"];

type PassQuestion = {
  axis: "ingredients" | "equipment";
  text: string;
  state: "staffSaid" | "unresolved" | "conflict";
  quote?: string;
  atMs?: number;
};

async function ownerCheck(ctx: QueryCtx | MutationCtx, checkId: Id<"checks">) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("unauthenticated");
  const check = await ctx.db.get("checks", checkId);
  if (!check) throw new Error("notFound");
  const member = await ctx.db
    .query("members")
    .withIndex("by_home_sub", (q) => q.eq("home", check.home).eq("sub", identity.subject))
    .first();
  if (!member || member.role !== "owner") throw new Error("forbidden");
  return { sub: identity.subject, check };
}

async function projection(ctx: QueryCtx | MutationCtx, check: any) {
  const branch = await ctx.db.get("branches", check.branch);
  if (!branch) throw new Error("notFound");
  const evidence = await ctx.db
    .query("evidence")
    .withIndex("by_check_question", (q) => q.eq("check", check._id))
    .collect();
  const turns = await ctx.db
    .query("turns")
    .withIndex("by_check_seq", (q) => q.eq("check", check._id))
    .collect();
  const turnBySeq = new Map(turns.map((t) => [t.seq, t]));
  const byQuestion = new Map(evidence.map((e) => [e.questionId, e]));
  const menuById = new Map(check.menu.map((m: any) => [m.id, m]));
  const dishes = check.chosen.map((itemId: number) => {
    const item: any = menuById.get(itemId);
    const label = item?.label ?? `Dish ${itemId}`;
    const questions: PassQuestion[] = check.questions
      .filter((q: any) => q.item === itemId)
      .map((q: any) => {
        const ev: any = byQuestion.get(q.id);
        const state = ev?.state === "staffSaid" ? "staffSaid" : ev?.state === "conflict" ? "conflict" : "unresolved";
        if (state === "staffSaid" && ev?.quote) {
          const turn: any = ev.turnIds?.length ? turnBySeq.get(ev.turnIds[0]) : undefined;
          return { axis: q.axis, text: q.text, state, quote: ev.quote, atMs: turn?.startMs };
        }
        return { axis: q.axis, text: q.text, state };
      });
    return { label, questions };
  });
  const endedAt = check.endedAt ?? null;
  return {
    branchName: branch.name,
    branchAddress: branch.address,
    timezone: branch.timezone,
    isRehearsal: branch.rehearsal === true,
    calledAt: endedAt,
    expiresAt: endedAt !== null ? endedAt + PASS_TTL_MS : null,
    topics: check.targets as string[],
    dishes,
  };
}

async function staffSaidCount(ctx: QueryCtx | MutationCtx, checkId: Id<"checks">) {
  const rows = await ctx.db
    .query("evidence")
    .withIndex("by_check_question", (q) => q.eq("check", checkId))
    .collect();
  return rows.filter((e) => e.state === "staffSaid" && !!e.quote).length;
}

function eligibility(check: any, expiresAt: number | null, said: number, now: number): string | null {
  if (!PASS_STAGES.includes(check.stage)) return "notReady";
  if (!check.endedAt) return "notReady";
  if (!check.audioId) return "noAudio";
  if (said < 1) return "noReviewedAnswer";
  if (!expiresAt || expiresAt <= now) return "expired";
  return null;
}

/** Owner-only redacted preview of the exact pass a recipient would read. No token or internal IDs. */
export const preview = query({
  args: { check: v.id("checks") },
  handler: async (ctx, args) => {
    const { check } = await ownerCheck(ctx, args.check);
    const data = await projection(ctx, check);
    const said = await staffSaidCount(ctx, check._id);
    const reason = eligibility(check, data.expiresAt, said, Date.now());
    return {
      ...data,
      ready: reason === null,
      reason,
      hasActiveLink: await hasActivePass(ctx, check._id),
    };
  },
});

async function hasActivePass(ctx: QueryCtx | MutationCtx, checkId: Id<"checks">) {
  const now = Date.now();
  const rows = await ctx.db
    .query("passes")
    .withIndex("by_check", (q) => q.eq("check", checkId))
    .collect();
  return rows.some((p) => p.revokedAt === undefined && p.expiresAt > now);
}

export const status = query({
  args: { check: v.id("checks") },
  handler: async (ctx, args) => {
    const { check } = await ownerCheck(ctx, args.check);
    const now = Date.now();
    const rows = await ctx.db
      .query("passes")
      .withIndex("by_check", (q) => q.eq("check", check._id))
      .collect();
    const active = rows
      .filter((p) => p.revokedAt === undefined && p.expiresAt > now)
      .sort((a, b) => b._creationTime - a._creationTime)[0];
    return {
      active: !!active,
      expiresAt: active?.expiresAt ?? null,
      issuedAt: active?._creationTime ?? null,
    };
  },
});

export const loadForIssue = internalQuery({
  args: { check: v.id("checks") },
  handler: async (ctx, args) => {
    const { check } = await ownerCheck(ctx, args.check);
    const data = await projection(ctx, check);
    const said = await staffSaidCount(ctx, check._id);
    const reason = eligibility(check, data.expiresAt, said, Date.now());
    if (reason !== null || data.expiresAt === null) return { ok: false as const, reason };
    return { ok: true as const, expiresAt: data.expiresAt };
  },
});

export const createPass = internalMutation({
  args: { check: v.id("checks"), tokenHash: v.string() },
  handler: async (ctx, args) => {
    if (!/^[0-9a-f]{64}$/.test(args.tokenHash)) throw new Error("invalid");
    const { check } = await ownerCheck(ctx, args.check);
    const data = await projection(ctx, check);
    const said = await staffSaidCount(ctx, check._id);
    const now = Date.now();
    const reason = eligibility(check, data.expiresAt, said, now);
    if (reason !== null || data.expiresAt === null) throw new Error(reason ?? "invalid");
    // One live link at a time: rotate invalidates every earlier token before inserting the new one.
    const existing = await ctx.db
      .query("passes")
      .withIndex("by_check", (q) => q.eq("check", check._id))
      .collect();
    for (const p of existing) {
      if (p.revokedAt === undefined) await ctx.db.patch("passes", p._id, { revokedAt: now });
    }
    await ctx.db.insert("passes", {
      check: check._id,
      tokenHash: args.tokenHash,
      expiresAt: data.expiresAt,
    });
    return { ok: true as const, expiresAt: data.expiresAt };
  },
});

/** Owner-only action: mints a 32-byte token and persists only its SHA-256 hash. */
export const issue = action({
  args: { check: v.id("checks") },
  handler: async (ctx, args): Promise<{ token: string; expiresAt: number }> => {
    const loaded: any = await ctx.runQuery(internal.passes.loadForIssue, { check: args.check });
    if (!loaded?.ok) throw new Error(loaded?.reason ?? "invalid");
    const token = randomToken(32);
    const tokenHash = await sha256Hex(token);
    await ctx.runMutation(internal.passes.createPass, { check: args.check, tokenHash });
    return { token, expiresAt: loaded.expiresAt };
  },
});

export const revoke = mutation({
  args: { check: v.id("checks") },
  handler: async (ctx, args) => {
    const { check } = await ownerCheck(ctx, args.check);
    const now = Date.now();
    const rows = await ctx.db
      .query("passes")
      .withIndex("by_check", (q) => q.eq("check", check._id))
      .collect();
    let revoked = 0;
    for (const p of rows) {
      if (p.revokedAt === undefined) {
        await ctx.db.patch("passes", p._id, { revokedAt: now });
        revoked += 1;
      }
    }
    return { ok: true as const, revoked };
  },
});

/** Public bearer read. Invalid, expired and revoked all return null. */
export const read = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    if (!/^[A-Za-z0-9_-]{20,128}$/.test(args.token)) return null;
    const tokenHash = await sha256Hex(args.token);
    const pass = await ctx.db
      .query("passes")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .first();
    const now = Date.now();
    if (!pass || pass.revokedAt !== undefined || pass.expiresAt <= now) return null;
    const check = await ctx.db.get("checks", pass.check);
    if (!check || !PASS_STAGES.includes(check.stage)) return null;
    const data = await projection(ctx, check);
    if (data.expiresAt !== pass.expiresAt) return null;
    return data;
  },
});
