import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

const ALLOWED_FIELDS = ["branch", "call", "topics", "dishes", "questions", "sourceExcerpt", "staffQuotes", "gaps"];
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000;

type Snapshot = {
  branch: { name: string; address: string };
  calledAt: number;
  timezone: string;
  topics: string[];
  dishes: Array<{
    label: string;
    excerpt?: string;
    questions: Array<{
      axis: "ingredients" | "equipment";
      text: string;
      state: "staffSaid" | "unresolved" | "conflict";
      quote?: string;
      atMs?: number;
    }>;
  }>;
};

async function buildSnapshot(ctx: any, check: any, branch: any): Promise<Snapshot | null> {
  const evidence = await ctx.db
    .query("evidence")
    .withIndex("by_check_question", (q: any) => q.eq("check", check._id))
    .collect();
  if (!evidence.some((e: any) => e.state === "staffSaid" && e.quote)) return null;
  const turns = await ctx.db
    .query("turns")
    .withIndex("by_check_seq", (q: any) => q.eq("check", check._id))
    .collect();
  const turnBySeq = new Map(turns.map((t: any) => [t.seq, t]));
  const byQuestion = new Map(evidence.map((e: any) => [e.questionId, e]));
  const menuById = new Map(check.menu.map((m: any) => [m.id, m]));
  const dishes = check.chosen.map((itemId: number) => {
    const item: any = menuById.get(itemId);
    const label = item?.label ?? `Dish ${itemId}`;
    const questions = check.questions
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
    const out: any = { label, questions };
    if (item?.snippet) out.excerpt = String(item.snippet).slice(0, 400);
    return out;
  });
  return {
    branch: { name: branch.name, address: branch.address },
    calledAt: check.endedAt,
    timezone: branch.timezone,
    topics: check.targets,
    dishes,
  };
}

export const publish = internalMutation({
  args: {
    checkId: v.id("checks"),
    releaseRef: v.string(),
    approvedFields: v.array(v.string()),
    expiresAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(args.releaseRef)) throw new Error("invalid");
    const now = Date.now();
    const existing = await ctx.db
      .query("releases")
      .withIndex("by_releaseRef", (q: any) => q.eq("releaseRef", args.releaseRef))
      .first();
    if (existing) throw new Error("exists");
    const check = await ctx.db.get("checks", args.checkId);
    if (!check) throw new Error("notFound");
    if (!["complete", "partial"].includes(check.stage) || !check.endedAt) throw new Error("invalid");
    const branch = await ctx.db.get("branches", check.branch);
    if (!branch) throw new Error("notFound");
    // A rehearsal or simulated branch can never be published as public proof.
    if (branch.rehearsal === true) throw new Error("forbidden");
    const grant = check.grant ? await ctx.db.get("grants", check.grant) : null;
    if (!grant || !grant.allowTableShare || grant.revokedAt !== undefined) throw new Error("forbidden");
    if (args.approvedFields.length === 0 || args.approvedFields.some((f) => !ALLOWED_FIELDS.includes(f))) {
      throw new Error("invalid");
    }
    const expiresAt = args.expiresAt ?? now + DEFAULT_TTL_MS;
    if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + MAX_TTL_MS) throw new Error("invalid");
    const snapshot = await buildSnapshot(ctx, check, branch);
    if (!snapshot) throw new Error("noReviewedAnswer");
    await ctx.db.insert("releases", {
      check: check._id,
      releaseRef: args.releaseRef,
      approvedFields: [...new Set(args.approvedFields)],
      snapshot: JSON.stringify(snapshot),
      expiresAt,
    });
    return { ok: true as const, releaseRef: args.releaseRef, expiresAt };
  },
});

export const withdraw = internalMutation({
  args: { releaseRef: v.string() },
  handler: async (ctx, args) => {
    const release = await ctx.db
      .query("releases")
      .withIndex("by_releaseRef", (q: any) => q.eq("releaseRef", args.releaseRef))
      .first();
    if (!release) throw new Error("notFound");
    if (release.revokedAt === undefined) await ctx.db.patch("releases", release._id, { revokedAt: Date.now() });
    return { ok: true as const };
  },
});

export const getActive = internalQuery({
  args: { releaseRef: v.string() },
  handler: async (ctx, args) => {
    if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(args.releaseRef)) return null;
    const release = await ctx.db
      .query("releases")
      .withIndex("by_releaseRef", (q: any) => q.eq("releaseRef", args.releaseRef))
      .first();
    if (!release || release.revokedAt !== undefined || release.expiresAt <= Date.now()) return null;
    let snapshot: unknown;
    try {
      snapshot = JSON.parse(release.snapshot);
    } catch {
      return null;
    }
    return {
      releaseRef: release.releaseRef,
      publishedAt: release._creationTime,
      expiresAt: release.expiresAt,
      approvedFields: release.approvedFields,
      snapshot,
    };
  },
});

/** Public read: revoked, expired and unknown releases all return null. */
export const get = query({
  args: { releaseRef: v.string() },
  handler: async (ctx, args) => {
    if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(args.releaseRef)) return null;
    const release = await ctx.db
      .query("releases")
      .withIndex("by_releaseRef", (q: any) => q.eq("releaseRef", args.releaseRef))
      .first();
    if (!release || release.revokedAt !== undefined || release.expiresAt <= Date.now()) return null;
    try {
      return {
        releaseRef: release.releaseRef,
        publishedAt: release._creationTime,
        expiresAt: release.expiresAt,
        snapshot: JSON.parse(release.snapshot),
      };
    } catch {
      return null;
    }
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db.query("releases").order("desc").take(50);
    const out = [];
    for (const r of rows) {
      if (r.revokedAt !== undefined || r.expiresAt <= now) continue;
      let branchName = "";
      let calledAt = 0;
      try {
        const s = JSON.parse(r.snapshot);
        branchName = s?.branch?.name ?? "";
        calledAt = s?.calledAt ?? 0;
      } catch {
        continue;
      }
      out.push({
        releaseRef: r.releaseRef,
        branchName,
        calledAt,
        publishedAt: r._creationTime,
        expiresAt: r.expiresAt,
      });
      if (out.length >= 10) break;
    }
    return out;
  },
});

/** Registered public branches for guest planning. Rehearsal branches are never listed. */
export const publicBranches = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("branches").take(50);
    return rows
      .filter((b) => b.rehearsal !== true && !!b.menuUrl && !!b.publicSourceUrl && b.menuUrl === b.publicSourceUrl)
      .map((b) => ({
        slug: b.slug,
        name: b.name,
        address: b.address,
        timezone: b.timezone,
        url: b.publicSourceUrl,
      }));
  },
});
