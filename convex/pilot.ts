import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { homeForSubject, requireMembership, requireSubject, sha256Hex } from "./access";
import { env } from "./_generated/server";
import { revokePasses } from "./cleanup";

export function pilotEnabled(): boolean {
  return (env as any).PILOT_ENABLED === "true";
}

export const branches = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("branches").take(50);
    return rows.map((b) => ({
      slug: b.slug,
      name: b.name,
      address: b.address,
      timezone: b.timezone,
      hasMenuUrl: !!b.menuUrl,
    }));
  },
});

/** Founder-console only (internal). Creates/updates a branch record. */
export const enrollBranch = internalMutation({
  args: {
    slug: v.string(),
    name: v.string(),
    address: v.string(),
    timezone: v.string(),
    menuUrl: v.optional(v.string()),
    publicSourceUrl: v.string(),
    rehearsal: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("branches")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .first();
    if (existing) {
      await ctx.db.patch("branches", existing._id, args);
      return existing._id;
    }
    return ctx.db.insert("branches", args);
  },
});

export const enrollGrant = internalMutation({
  args: {
    slug: v.string(),
    privateE164: v.string(),
    role: v.string(),
    slotStart: v.number(),
    slotEnd: v.number(),
    writtenRef: v.string(),
    allowPrivateCapture: v.boolean(),
    allowTableShare: v.boolean(),
  },
  handler: async (ctx, args) => {
    if (!args.writtenRef.trim()) throw new Error("invalid");
    if (!/^\+1\d{10}$/.test(args.privateE164)) throw new Error("invalid");
    const branch = await ctx.db
      .query("branches")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .first();
    if (!branch) throw new Error("notFound");
    return ctx.db.insert("grants", {
      branch: branch._id,
      privateE164: args.privateE164,
      role: args.role,
      slotStart: args.slotStart,
      slotEnd: args.slotEnd,
      writtenRef: args.writtenRef,
      allowPrivateCapture: args.allowPrivateCapture,
      allowTableShare: args.allowTableShare,
    });
  },
});

export const revokeGrant = internalMutation({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const branch = await ctx.db
      .query("branches")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .first();
    if (!branch) throw new Error("notFound");
    const grants = await ctx.db
      .query("grants")
      .withIndex("by_branch_slotStart", (q) => q.eq("branch", branch._id))
      .collect();
    const now = Date.now();
    for (const g of grants) {
      if (g.revokedAt === undefined) await ctx.db.patch("grants", g._id, { revokedAt: now });
    }
    const checks = await ctx.db
      .query("checks")
      .withIndex("by_branch_created", (q) => q.eq("branch", branch._id))
      .collect();
    for (const c of checks) {
      if (["scheduled", "dialing", "awaitingKey", "interviewing"].includes(c.stage)) {
        await ctx.db.patch("checks", c._id, { stage: "cancelled", stopCode: "revoked", endedAt: now, updatedAt: now });
        const jobs = await ctx.db
          .query("jobs")
          .withIndex("by_check", (q) => q.eq("check", c._id))
          .collect();
        for (const j of jobs) {
          if (!["complete", "partial", "refused", "withdrawn", "cancelled", "failed", "noAnswer", "expired"].includes(j.state)) {
            await ctx.db.patch("jobs", j._id, { state: "cancelled" });
          }
        }
      }
      await revokePasses(ctx, c._id, now);
    }
    return { ok: true as const };
  },
});

/** Create a one-time permit for an operator-owned home. Internal only. */
export const permit = internalMutation({
  args: { home: v.id("homes"), slug: v.string(), operatorSub: v.string() },
  handler: async (ctx, args) => {
    const configured = (env as any).PILOT_OPERATOR_SUB as string | undefined;
    if (!configured || configured !== args.operatorSub) throw new Error("forbidden");
    const home = await ctx.db.get("homes", args.home);
    if (!home || home.ownerSub !== args.operatorSub) throw new Error("forbidden");
    const branch = await ctx.db
      .query("branches")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .first();
    if (!branch) throw new Error("notFound");
    const grant = (
      await ctx.db
        .query("grants")
        .withIndex("by_branch_slotStart", (q) => q.eq("branch", branch._id))
        .collect()
    ).find((g) => g.revokedAt === undefined && g.consumedAt === undefined && g.slotEnd > Date.now());
    if (!grant) throw new Error("notFound");
    const existing = await ctx.db
      .query("permits")
      .withIndex("by_home_grant", (q) => q.eq("home", args.home).eq("grant", grant._id))
      .first();
    if (existing) return existing._id;
    return ctx.db.insert("permits", {
      home: args.home,
      grant: grant._id,
      operatorSub: args.operatorSub,
      expiresAt: grant.slotEnd,
    });
  },
});

export const suppress = internalMutation({
  args: { e164: v.string() },
  handler: async (ctx, args) => {
    const numberHash = await sha256Hex(args.e164);
    const existing = await ctx.db
      .query("suppressions")
      .withIndex("by_numberHash", (q) => q.eq("numberHash", numberHash))
      .first();
    if (!existing) {
      await ctx.db.insert("suppressions", { numberHash, at: Date.now() });
    }
    return { ok: true as const };
  },
});

export const isSuppressed = internalQuery({
  args: { e164: v.string() },
  handler: async (ctx, args) => {
    const numberHash = await sha256Hex(args.e164);
    const row = await ctx.db
      .query("suppressions")
      .withIndex("by_numberHash", (q) => q.eq("numberHash", numberHash))
      .first();
    return !!row;
  },
});

/** Public demo branches for menu planning (no grants → calling blocked). */
export const seedDemo = internalMutation({
  args: {},
  handler: async (ctx) => {
    const demos = [
      {
        slug: "sweetgreen-georgetown",
        name: "Sweetgreen — Wisconsin Ave",
        address: "1044 Wisconsin Ave NW, Washington, DC 20007",
        timezone: "America/New_York",
        menuUrl: "https://www.sweetgreen.com/menu",
        publicSourceUrl: "https://www.sweetgreen.com/menu",
      },
      {
        slug: "chipotle-dupont",
        name: "Chipotle — Dupont Circle",
        address: "1300 Connecticut Ave NW, Washington, DC 20036",
        timezone: "America/New_York",
        menuUrl: "https://www.chipotle.com/menu",
        publicSourceUrl: "https://www.chipotle.com/menu",
      },
    ];
    for (const d of demos) {
      const existing = await ctx.db
        .query("branches")
        .withIndex("by_slug", (q) => q.eq("slug", d.slug))
        .first();
      if (!existing) await ctx.db.insert("branches", d);
    }
    return { ok: true as const };
  },
});

export const myPermit = query({
  args: { home: v.id("homes") },
  handler: async (ctx, args) => {
    const sub = await requireSubject(ctx);
    await requireMembership(ctx, args.home);
    const permits = await ctx.db
      .query("permits")
      .withIndex("by_home_grant", (q) => q.eq("home", args.home))
      .collect();
    const out = [];
    for (const p of permits) {
      if (p.operatorSub !== sub || p.expiresAt <= Date.now()) continue;
      const g = await ctx.db.get("grants", p.grant);
      if (!g || g.revokedAt !== undefined || g.consumedAt !== undefined || g.slotEnd <= Date.now()) continue;
      out.push({ grant: p.grant, expiresAt: p.expiresAt });
    }
    return out;
  },
});

export { homeForSubject };
