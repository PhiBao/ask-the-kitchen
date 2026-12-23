import { v } from "convex/values";
import { action, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";

const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

function detectImageMime(bytes: Uint8Array): "image/png" | "image/jpeg" | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  return null;
}

export const loadForCaller = internalQuery({
  args: { id: v.id("checks") },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    const check = await ctx.db.get("checks", args.id);
    if (!check) return null;
    const member = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q) => q.eq("home", check.home).eq("sub", identity.subject))
      .first();
    if (!member) return null;
    return {
      revision: check.revision,
      stage: check.stage,
      sourceKind: check.sourceKind,
      photoId: check.photoId ?? null,
      homeOwner: member.role === "owner",
    };
  },
});

export const loadForProvider = internalQuery({
  args: { id: v.id("checks") },
  handler: async (ctx, args) => {
    const check = await ctx.db.get("checks", args.id);
    if (!check) return null;
    const branch = await ctx.db.get("branches", check.branch);
    if (!branch) return null;
    return {
      revision: check.revision,
      sourceKind: check.sourceKind,
      branch: {
        name: branch.name,
        address: branch.address,
        menuUrl: branch.menuUrl ?? null,
        publicSourceUrl: branch.publicSourceUrl,
        rehearsal: branch.rehearsal === true,
      },
    };
  },
});

export const startAnalyze = internalMutation({
  args: { id: v.id("checks"), revision: v.number() },
  handler: async (ctx, args) => {
    const check = await ctx.db.get("checks", args.id);
    if (!check) throw new Error("notFound");
    if (check.revision !== args.revision) throw new Error("stale");
    await ctx.db.patch("checks", check._id, { stage: "analyzing", updatedAt: Date.now() });
  },
});

export const failAnalyze = internalMutation({
  args: { id: v.id("checks"), revision: v.number() },
  handler: async (ctx, args) => {
    const check = await ctx.db.get("checks", args.id);
    if (!check || check.revision !== args.revision) return;
    await ctx.db.patch("checks", check._id, {
      stage: check.menu.length > 0 ? "review" : check.stage === "analyzing" ? "draft" : check.stage,
      updatedAt: Date.now(),
    });
  },
});

export const commitMatch = internalMutation({
  args: { id: v.id("checks"), revision: v.number(), status: v.string() },
  handler: async (ctx, args) => {
    const check = await ctx.db.get("checks", args.id);
    if (!check || check.revision !== args.revision) return;
    await ctx.db.patch("checks", check._id, {
      branchMatchedAt: Date.now(),
      branchMatchStatus: args.status,
      stage: check.menu.length > 0 ? "review" : "draft",
      updatedAt: Date.now(),
    });
  },
});

export const commitMenu = internalMutation({
  args: {
    id: v.id("checks"),
    revision: v.number(),
    menu: v.array(
      v.object({
        id: v.number(),
        label: v.string(),
        snippet: v.string(),
        hints: v.array(v.string()),
      }),
    ),
    branchMatchStatus: v.string(),
    placeName: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    const check = await ctx.db.get("checks", args.id);
    if (!check || check.revision !== args.revision) return;
    const now = Date.now();
    await ctx.db.patch("checks", check._id, {
      menu: args.menu,
      chosen: [],
      questions: [],
      branchMatchedAt: now,
      branchMatchStatus: args.branchMatchStatus,
      revision: check.revision + 1,
      stage: "review",
      updatedAt: now,
    });
  },
});

export const analyze = action({
  args: { id: v.id("checks"), revision: v.number() },
  handler: async (ctx, args): Promise<{ ok: boolean; code?: string; revision?: number }> => {
    const caller: any = await ctx.runQuery(internal.menus.loadForCaller, { id: args.id });
    if (!caller) return { ok: false, code: "forbidden" };
    if (caller.revision !== args.revision) return { ok: false, code: "stale" };
    if (!["draft", "review"].includes(caller.stage)) return { ok: false, code: "invalid" };

    let imageDataUrl: string | undefined;
    if (caller.sourceKind === "photo") {
      if (!caller.photoId) return { ok: false, code: "invalidImage" };
      const blob = await ctx.storage.get(caller.photoId);
      if (!blob) return { ok: false, code: "invalidImage" };
      if (blob.size > MAX_PHOTO_BYTES) return { ok: false, code: "invalidImage" };
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const mime = detectImageMime(bytes);
      if (!mime) return { ok: false, code: "invalidImage" };
      let bin = "";
      for (const b of bytes) bin += String.fromCharCode(b);
      imageDataUrl = `data:${mime};base64,${btoa(bin)}`;
    }

    try {
      await ctx.runMutation(internal.budget.reserve, { kind: "menus", cents: 2, units: 1 });
    } catch {
      return { ok: false, code: "limit" };
    }
    await ctx.runMutation(internal.menus.startAnalyze, { id: args.id, revision: args.revision });
    let result: { ok: boolean; code?: string };
    try {
      result = await ctx.runAction(internal.providers.runMenu, {
        checkId: args.id,
        revision: args.revision,
        imageDataUrl,
      });
    } catch {
      result = { ok: false, code: "unavailable" };
    }
    if (!result.ok) {
      await ctx.runMutation(internal.menus.failAnalyze, { id: args.id, revision: args.revision });
      return { ok: false, code: result.code ?? "unavailable" };
    }
    return { ok: true, revision: args.revision + 1 };
  },
});
