import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { homeForSubject, requireMembership, requireSubject } from "./access";
import { buildQuestions, sanitizeLabel, type MenuItem } from "../shared/questions";
import { TERMINAL_STAGES } from "../shared/domain";

const menuItemValidator = v.object({
  id: v.number(),
  label: v.string(),
  snippet: v.string(),
  hints: v.array(v.string()),
});

async function branchBySlug(ctx: any, slug: string) {
  return ctx.db
    .query("branches")
    .withIndex("by_slug", (q: any) => q.eq("slug", slug))
    .first();
}

export const branches = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("branches").take(50);
    const now = Date.now();
    const out = [];
    for (const b of rows) {
      const grants = await ctx.db
        .query("grants")
        .withIndex("by_branch_slotStart", (q: any) => q.eq("branch", b._id))
        .collect();
      const callable = grants.some(
        (g: any) => g.revokedAt === undefined && g.consumedAt === undefined && g.slotEnd > now && g.slotStart <= now,
      );
      out.push({
        slug: b.slug,
        name: b.name,
        address: b.address,
        timezone: b.timezone,
        hasMenuUrl: !!b.menuUrl,
        menuUrl: b.menuUrl ?? null,
        callable,
      });
    }
    return out;
  },
});

export const create = mutation({
  args: { branchSlug: v.string(), requestId: v.string() },
  handler: async (ctx, args) => {
    const sub = await requireSubject(ctx);
    const found = await homeForSubject(ctx, sub);
    if (!found) throw new Error("forbidden");
    const scope = `check-create:${sub}`;
    const existingOp = await ctx.db
      .query("operations")
      .withIndex("by_scope_request", (q: any) => q.eq("scope", scope).eq("requestId", args.requestId))
      .first();
    if (existingOp?.resultId) return existingOp.resultId as Id<"checks">;
    const branch = await branchBySlug(ctx, args.branchSlug);
    if (!branch) throw new Error("notFound");
    const now = Date.now();
    const checkId = await ctx.db.insert("checks", {
      home: found.home._id,
      branch: branch._id,
      creatorSub: sub,
      revision: 1,
      stage: "draft",
      sourceKind: "url",
      menu: [],
      chosen: [],
      targets: [],
      questions: [],
      expiresAt: now + 24 * 60 * 60 * 1000,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("operations", {
      scope,
      requestId: args.requestId,
      resultId: checkId,
      stage: "created",
    });
    return checkId;
  },
});

export const get = query({
  args: { id: v.id("checks") },
  handler: async (ctx, args) => {
    const check = await ctx.db.get("checks", args.id);
    if (!check) throw new Error("notFound");
    const sub = await requireSubject(ctx);
    const member = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q: any) => q.eq("home", check.home).eq("sub", sub))
      .first();
    if (!member) throw new Error("notFound");
    const branch = await ctx.db.get("branches", check.branch);
    const isOwner = member.role === "owner";
    const turns = isOwner
      ? await ctx.db
          .query("turns")
          .withIndex("by_check_seq", (q: any) => q.eq("check", check._id))
          .collect()
      : [];
    const evidenceRows = await ctx.db
      .query("evidence")
      .withIndex("by_check_question", (q: any) => q.eq("check", check._id))
      .collect();
    const evidence = evidenceRows
      .filter((e) => isOwner || e.state === "staffSaid")
      .map((e) => ({
        questionId: e.questionId,
        turnIds: e.turnIds,
        quote: isOwner || e.state === "staffSaid" ? (e.quote ?? null) : null,
        state: e.state,
      }));
    return {
      id: check._id,
      branchSlug: branch?.slug ?? "",
      branchName: branch?.name ?? "",
      branchAddress: branch?.address ?? "",
      timezone: branch?.timezone ?? "America/New_York",
      stage: check.stage,
      revision: check.revision,
      sourceKind: check.sourceKind,
      hasPhoto: !!check.photoId,
      menu: check.menu,
      chosen: check.chosen,
      targets: check.targets,
      questions: check.questions,
      branchMatchedAt: check.branchMatchedAt ?? null,
      branchMatchStatus: check.branchMatchStatus ?? null,
      approvedAt: check.approvedAt ?? null,
      captureConsentAt: check.captureConsentAt ?? null,
      endedAt: check.endedAt ?? null,
      expiresAt: check.expiresAt,
      createdAt: check.createdAt,
      hasAudio: !!check.audioId,
      isOwner,
      turns: turns.map((t) => ({
        seq: t.seq,
        questionId: t.questionId ?? null,
        speaker: t.speaker,
        finalText: t.finalText,
        startMs: t.startMs,
        endMs: t.endMs,
      })),
      evidence,
    };
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    const sub = await requireSubject(ctx);
    const found = await homeForSubject(ctx, sub);
    if (!found) return [];
    const rows = await ctx.db
      .query("checks")
      .withIndex("by_home_created", (q: any) => q.eq("home", found.home._id))
      .order("desc")
      .take(20);
    const out = [];
    for (const c of rows) {
      const branch = await ctx.db.get("branches", c.branch);
      out.push({
        id: c._id,
        stage: c.stage,
        createdAt: c.createdAt,
        branchName: branch?.name ?? "",
        chosen: c.chosen,
        targets: c.targets,
      });
    }
    return out;
  },
});

function assertEditable(check: any, revision: number) {
  if (check.revision !== revision) throw new Error("stale");
  if ((TERMINAL_STAGES as readonly string[]).includes(check.stage)) throw new Error("invalid");
  if (["scheduled", "dialing", "awaitingKey", "interviewing"].includes(check.stage)) {
    throw new Error("invalid");
  }
}

export const select = mutation({
  args: {
    id: v.id("checks"),
    revision: v.number(),
    menu: v.optional(v.array(menuItemValidator)),
    chosen: v.array(v.number()),
    targets: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const sub = await requireSubject(ctx);
    const check = await ctx.db.get("checks", args.id);
    if (!check) throw new Error("notFound");
    const member = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q: any) => q.eq("home", check.home).eq("sub", sub))
      .first();
    if (!member) throw new Error("notFound");
    assertEditable(check, args.revision);
    const menu: MenuItem[] = (args.menu ?? check.menu).map((m) => ({
      ...m,
      label: sanitizeLabel(m.label),
      snippet: m.snippet.slice(0, 160),
      hints: m.hints.slice(0, 8),
    }));
    const ids = new Set(menu.map((m) => m.id));
    if (ids.size !== menu.length) throw new Error("invalid");
    const questions = buildQuestions(menu, args.chosen, args.targets);
    const now = Date.now();
    await ctx.db.patch("checks", check._id, {
      menu,
      chosen: [...new Set(args.chosen)],
      targets: questions[0]!.targets,
      questions,
      revision: check.revision + 1,
      stage: "review",
      approvedAt: undefined,
      grant: undefined,
      updatedAt: now,
    });
    return { revision: check.revision + 1 };
  },
});

export const attachPhoto = mutation({
  args: { id: v.id("checks"), revision: v.number(), photoId: v.id("_storage") },
  handler: async (ctx, args) => {
    const sub = await requireSubject(ctx);
    const check = await ctx.db.get("checks", args.id);
    if (!check) throw new Error("notFound");
    const member = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q: any) => q.eq("home", check.home).eq("sub", sub))
      .first();
    if (!member) throw new Error("notFound");
    assertEditable(check, args.revision);
    await ctx.db.patch("checks", check._id, {
      photoId: args.photoId,
      sourceKind: "photo",
      sourceRef: undefined,
      menu: [],
      chosen: [],
      targets: [],
      questions: [],
      revision: check.revision + 1,
      stage: "draft",
      updatedAt: Date.now(),
    });
    return { revision: check.revision + 1 };
  },
});

export const setUrlSource = mutation({
  args: { id: v.id("checks"), revision: v.number() },
  handler: async (ctx, args) => {
    const sub = await requireSubject(ctx);
    const check = await ctx.db.get("checks", args.id);
    if (!check) throw new Error("notFound");
    const member = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q: any) => q.eq("home", check.home).eq("sub", sub))
      .first();
    if (!member) throw new Error("notFound");
    assertEditable(check, args.revision);
    const branch = await ctx.db.get("branches", check.branch);
    if (!branch?.menuUrl) throw new Error("invalid");
    await ctx.db.patch("checks", check._id, {
      sourceKind: "url",
      sourceRef: branch.menuUrl,
      photoId: undefined,
      menu: [],
      chosen: [],
      targets: [],
      questions: [],
      revision: check.revision + 1,
      stage: "draft",
      updatedAt: Date.now(),
    });
    return { revision: check.revision + 1 };
  },
});

export const cancel = mutation({
  args: { id: v.id("checks") },
  handler: async (ctx, args) => {
    const sub = await requireSubject(ctx);
    const check = await ctx.db.get("checks", args.id);
    if (!check) throw new Error("notFound");
    const member = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q: any) => q.eq("home", check.home).eq("sub", sub))
      .first();
    if (!member) throw new Error("notFound");
    if ((TERMINAL_STAGES as readonly string[]).includes(check.stage)) {
      return { ok: true as const };
    }
    await ctx.db.patch("checks", check._id, {
      stage: "cancelled",
      updatedAt: Date.now(),
    });
    return { ok: true as const };
  },
});

export const deleteCheck = mutation({
  args: { id: v.id("checks") },
  handler: async (ctx, args) => {
    const sub = await requireSubject(ctx);
    const check = await ctx.db.get("checks", args.id);
    if (!check) throw new Error("notFound");
    const member = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q: any) => q.eq("home", check.home).eq("sub", sub))
      .first();
    if (!member) throw new Error("notFound");
    const turns = await ctx.db
      .query("turns")
      .withIndex("by_check_seq", (q: any) => q.eq("check", check._id))
      .collect();
    for (const t of turns) await ctx.db.delete("turns", t._id);
    const ev = await ctx.db
      .query("evidence")
      .withIndex("by_check_question", (q: any) => q.eq("check", check._id))
      .collect();
    for (const e of ev) await ctx.db.delete("evidence", e._id);
    const passes = await ctx.db
      .query("passes")
      .withIndex("by_check", (q: any) => q.eq("check", check._id))
      .collect();
    for (const p of passes) await ctx.db.patch("passes", p._id, { revokedAt: Date.now() });
    if (check.photoId) await ctx.storage.delete(check.photoId);
    if (check.audioId) await ctx.storage.delete(check.audioId);
    await ctx.db.delete("checks", check._id);
    return { ok: true as const };
  },
});

// Re-export for internal callers (jobs/evidence) without circular imports.
export async function loadCheck(ctx: any, id: Id<"checks">) {
  return ctx.db.get("checks", id);
}
