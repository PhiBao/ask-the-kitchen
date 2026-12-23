import { v } from "convex/values";
import { internalMutation, internalQuery, mutation } from "./_generated/server";
import { requireSubject } from "./access";

export const loadForAlignment = internalQuery({
  args: { checkId: v.id("checks") },
  handler: async (ctx, args) => {
    const check = await ctx.db.get("checks", args.checkId);
    if (!check || check.stage !== "indexing" || !check.audioId) return { ok: false as const };
    const turns = await ctx.db
      .query("turns")
      .withIndex("by_check_seq", (q) => q.eq("check", check._id))
      .collect();
    if (turns.length === 0) return { ok: false as const };
    return {
      ok: true as const,
      questions: check.questions.map((q) => ({ id: q.id, text: q.text })),
      turns: turns.map((t) => ({
        seq: t.seq,
        questionId: t.questionId ?? null,
        text: t.finalText,
        usable: t.questionId !== undefined,
      })),
    };
  },
});

export const commitEvidence = internalMutation({
  args: {
    checkId: v.id("checks"),
    results: v.array(
      v.object({
        questionId: v.string(),
        verdict: v.string(),
        turnSeqs: v.array(v.number()),
        quote: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const check = await ctx.db.get("checks", args.checkId);
    if (!check || check.stage !== "indexing" || !check.audioId) return { ok: false as const, code: "expired" };
    const turns = await ctx.db
      .query("turns")
      .withIndex("by_check_seq", (q) => q.eq("check", check._id))
      .collect();
    const bySeq = new Map(turns.map((t) => [t.seq, t]));
    const now = Date.now();
    let stored = 0;
    for (const q of check.questions) {
      const existing = await ctx.db
        .query("evidence")
        .withIndex("by_check_question", (i) => i.eq("check", check._id).eq("questionId", q.id))
        .first();
      if (existing && existing.state === "staffSaid") continue;
      const result = args.results.find((r) => r.questionId === q.id);
      let state = "unresolved";
      let turnIds: number[] = [];
      let quote: string | undefined;
      if (result && result.verdict === "quote" && result.turnSeqs.length === 1 && typeof result.quote === "string") {
        const turn = bySeq.get(result.turnSeqs[0]!);
        if (
          turn &&
          turn.questionId === q.id &&
          turn.finalText === result.quote &&
          result.quote.trim().length > 0
        ) {
          state = "candidate";
          turnIds = [turn.seq];
          quote = turn.finalText;
        }
      } else if (result && result.verdict === "conflict" && result.turnSeqs.length >= 2 && result.turnSeqs.length <= 4) {
        const unique = [...new Set(result.turnSeqs)];
        const valid = unique.every((seq) => {
          const t = bySeq.get(seq);
          return t && t.questionId === q.id;
        });
        if (valid && unique.length === result.turnSeqs.length) {
          state = "conflict";
          turnIds = unique;
        }
      }
      if (existing) {
        await ctx.db.patch("evidence", existing._id, { turnIds, quote, state });
      } else {
        await ctx.db.insert("evidence", {
          check: check._id,
          questionId: q.id,
          turnIds,
          quote,
          state,
          reviewedBy: undefined,
          reviewedAt: undefined,
        });
      }
      stored += 1;
    }
    await ctx.db.patch("checks", check._id, { stage: "reviewAudio", updatedAt: now });
    return { ok: true as const, stored };
  },
});

export const review = mutation({
  args: {
    check: v.id("checks"),
    questionId: v.string(),
    action: v.union(v.literal("confirm"), v.literal("leaveUnresolved")),
  },
  handler: async (ctx, args) => {
    const sub = await requireSubject(ctx);
    const check = await ctx.db.get("checks", args.check);
    if (!check) throw new Error("notFound");
    const member = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q) => q.eq("home", check.home).eq("sub", sub))
      .first();
    if (!member || member.role !== "owner") throw new Error("forbidden");
    if (!["reviewAudio", "complete", "partial"].includes(check.stage)) throw new Error("invalid");
    if (!check.questions.some((q) => q.id === args.questionId)) throw new Error("notFound");
    const existing = await ctx.db
      .query("evidence")
      .withIndex("by_check_question", (q) => q.eq("check", check._id).eq("questionId", args.questionId))
      .first();
    if (!existing) throw new Error("notFound");
    const now = Date.now();
    if (args.action === "confirm") {
      if (existing.state !== "candidate" || !existing.quote || existing.turnIds.length !== 1) {
        throw new Error("invalid");
      }
      await ctx.db.patch("evidence", existing._id, {
        state: "staffSaid",
        reviewedBy: sub,
        reviewedAt: now,
      });
      return { state: "staffSaid" as const };
    }
    if (existing.state === "staffSaid") throw new Error("invalid");
    await ctx.db.patch("evidence", existing._id, {
      state: "unresolved",
      turnIds: [],
      quote: undefined,
      reviewedBy: sub,
      reviewedAt: now,
    });
    return { state: "unresolved" as const };
  },
});

export const mediaMeta = internalQuery({
  args: { checkId: v.id("checks") },
  handler: async (ctx, args) => {
    const check = await ctx.db.get("checks", args.checkId);
    if (!check) return null;
    return {
      home: check.home,
      audioId: check.audioId ?? null,
      photoId: check.photoId ?? null,
    };
  },
});

export const memberRole = internalQuery({
  args: { home: v.id("homes"), sub: v.string() },
  handler: async (ctx, args) => {
    const member = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q) => q.eq("home", args.home).eq("sub", args.sub))
      .first();
    return member?.role ?? null;
  },
});
