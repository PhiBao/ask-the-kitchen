import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

export const LIMITS = {
  calls: 30,
  menus: 100,
  cents: 5000,
  pauseCents: 4000,
} as const;

/** Guest planning may never consume the last 10 menu units reserved for live testing. */
export const RESERVED_LIVE_MENU_SLOTS = 10;

type BudgetKind = keyof typeof LIMITS;

async function getBudget(ctx: { db: any }, key: string) {
  return ctx.db
    .query("budgets")
    .withIndex("by_key", (q: any) => q.eq("key", key))
    .first();
}

/** Atomically reserve units + cents. Throws "limit" before any side effect. */
export const reserve = internalMutation({
  args: {
    kind: v.union(v.literal("calls"), v.literal("menus")),
    cents: v.number(),
    units: v.number(),
    guest: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const periodEnd = now + 30 * 24 * 60 * 60 * 1000;
    const centsDoc = await getBudget(ctx, "cents");
    const kindDoc = await getBudget(ctx, args.kind);
    const cents = centsDoc?.reservedCents ?? 0;
    const count = kindDoc?.count ?? 0;
    const ceiling = args.kind === "menus" && args.guest
      ? LIMITS.menus - RESERVED_LIVE_MENU_SLOTS
      : LIMITS[args.kind];
    if (count + args.units > ceiling) throw new Error("limit");
    if (cents + args.cents > LIMITS.pauseCents) throw new Error("limit");
    if (centsDoc) {
      await ctx.db.patch("budgets", centsDoc._id, { reservedCents: cents + args.cents });
    } else {
      await ctx.db.insert("budgets", { key: "cents", count: 0, reservedCents: args.cents, periodEnd });
    }
    if (kindDoc) {
      await ctx.db.patch("budgets", kindDoc._id, { count: count + args.units });
    } else {
      await ctx.db.insert("budgets", { key: args.kind, count: args.units, reservedCents: args.cents, periodEnd });
    }
    return { ok: true as const };
  },
});

export const counters = internalQuery({
  args: {},
  handler: async (ctx) => {
    const cents = await getBudget(ctx, "cents");
    const calls = await getBudget(ctx, "calls");
    const menus = await getBudget(ctx, "menus");
    return {
      cents: cents?.reservedCents ?? 0,
      calls: calls?.count ?? 0,
      menus: menus?.count ?? 0,
      limits: LIMITS,
    };
  },
});
