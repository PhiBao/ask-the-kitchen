import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  homeForSubject,
  randomToken,
  requireMembership,
  requireOwner,
  requireSubject,
  sha256Hex,
} from "./access";
import { validateTargets } from "../shared/domain";
import { cancelActiveChecksForHome, deleteCheckCompletely, revokePasses } from "./cleanup";

const consentArgs = {
  adultConfirm: v.boolean(),
  collectionOptIn: v.boolean(),
  sharingConsent: v.boolean(),
};

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    const found = await homeForSubject(ctx, identity.subject);
    if (!found) return null;
    const sets = await ctx.db
      .query("sets")
      .withIndex("by_home", (q) => q.eq("home", found.home._id))
      .collect();
    const members = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q) => q.eq("home", found.home._id))
      .collect();
    const checks = await ctx.db
      .query("checks")
      .withIndex("by_home_created", (q) => q.eq("home", found.home._id))
      .order("desc")
      .take(20);
    const pending = await ctx.db
      .query("requests")
      .withIndex("by_home_sub", (q) => q.eq("home", found.home._id))
      .collect();
    return {
      homeId: found.home._id,
      role: found.membership.role,
      savingAllowed: found.home.savingAllowed,
      sets: sets.map((s) => ({ slot: s.slot, targets: s.targets, revision: s.revision })),
      memberCount: members.length,
      members: members.map((m) => ({ sub: m.sub, role: m.role, isYou: m.sub === identity.subject })),
      pendingRequests: found.membership.role === "owner" ? pending.filter((r) => r.expiresAt > Date.now()).map((r) => r.sub) : [],
      checks: checks.map((c) => ({
        id: c._id,
        stage: c.stage,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        branch: c.branch,
      })),
    };
  },
});

export const create = mutation({
  args: consentArgs,
  handler: async (ctx, args) => {
    const sub = await requireSubject(ctx);
    if (!args.adultConfirm || !args.collectionOptIn || !args.sharingConsent) {
      throw new Error("consentRequired");
    }
    const existing = await homeForSubject(ctx, sub);
    if (existing) return existing.home._id;
    const now = Date.now();
    const homeId = await ctx.db.insert("homes", {
      ownerSub: sub,
      createdAt: now,
      savingAllowed: args.collectionOptIn,
    });
    await ctx.db.insert("members", { home: homeId, sub, role: "owner" });
    return homeId;
  },
});

export const invite = mutation({
  args: { home: v.id("homes") },
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.home);
    const token = randomToken(16);
    const tokenHash = await sha256Hex(token);
    await ctx.db.insert("invites", {
      home: args.home,
      tokenHash,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });
    return { token };
  },
});

export const join = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const sub = await requireSubject(ctx);
    const tokenHash = await sha256Hex(args.token);
    const invite = await ctx.db
      .query("invites")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .first();
    if (!invite || invite.usedAt !== undefined || invite.expiresAt <= Date.now()) {
      throw new Error("invalid");
    }
    const existingMember = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q) => q.eq("home", invite.home).eq("sub", sub))
      .first();
    if (existingMember) {
      await ctx.db.patch("invites", invite._id, { usedAt: Date.now() });
      return { pending: false as const, member: true as const };
    }
    const existingRequest = await ctx.db
      .query("requests")
      .withIndex("by_home_sub", (q) => q.eq("home", invite.home).eq("sub", sub))
      .first();
    if (!existingRequest) {
      await ctx.db.insert("requests", {
        home: invite.home,
        sub,
        expiresAt: Date.now() + 15 * 60 * 1000,
      });
    }
    // Single-use: once a person has requested access, the same link cannot be used again.
    await ctx.db.patch("invites", invite._id, { usedAt: Date.now() });
    return { pending: true as const };
  },
});

export const approve = mutation({
  args: { home: v.id("homes"), sub: v.string() },
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.home);
    const request = await ctx.db
      .query("requests")
      .withIndex("by_home_sub", (q) => q.eq("home", args.home).eq("sub", args.sub))
      .first();
    if (!request || request.expiresAt <= Date.now()) throw new Error("notFound");
    const already = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q) => q.eq("home", args.home).eq("sub", args.sub))
      .first();
    if (!already) {
      await ctx.db.insert("members", { home: args.home, sub: args.sub, role: "editor" });
    }
    await ctx.db.delete("requests", request._id);
    return { ok: true as const };
  },
});

export const remove = mutation({
  args: { home: v.id("homes"), sub: v.string() },
  handler: async (ctx, args) => {
    const { sub: caller } = await requireOwner(ctx, args.home);
    if (args.sub === caller) throw new Error("invalid");
    const target = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q) => q.eq("home", args.home).eq("sub", args.sub))
      .first();
    if (!target) throw new Error("notFound");
    if (target.role === "owner") {
      const owners = (await ctx.db
        .query("members")
        .withIndex("by_home_sub", (q) => q.eq("home", args.home))
        .collect()).filter((m) => m.role === "owner");
      if (owners.length <= 1) throw new Error("invalid");
    }
    await ctx.db.delete("members", target._id);
    await cancelActiveChecksForHome(ctx, args.home);
    const homeChecks = await ctx.db
      .query("checks")
      .withIndex("by_home_created", (q) => q.eq("home", args.home))
      .collect();
    for (const c of homeChecks) await revokePasses(ctx, c._id);
    return { ok: true as const };
  },
});

export const leave = mutation({
  args: { home: v.id("homes") },
  handler: async (ctx, args) => {
    const { sub, membership } = await requireMembership(ctx, args.home);
    if (membership.role === "owner") throw new Error("invalid");
    await ctx.db.delete("members", membership._id);
    return { ok: true as const, sub };
  },
});

export const saveSet = mutation({
  args: {
    home: v.id("homes"),
    slot: v.number(),
    targets: v.array(v.string()),
    sharingConsent: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { home, sub } = await requireMembership(ctx, args.home);
    if (!home.savingAllowed || !args.sharingConsent) throw new Error("consentRequired");
    if (!Number.isInteger(args.slot) || args.slot < 1 || args.slot > 5) {
      throw new Error("invalid");
    }
    const targets = validateTargets(args.targets);
    const existing = (
      await ctx.db
        .query("sets")
        .withIndex("by_home", (q) => q.eq("home", args.home))
        .collect()
    ).find((s) => s.slot === args.slot);
    if (existing) {
      await ctx.db.patch("sets", existing._id, {
        targets,
        consentedAt: Date.now(),
        revision: existing.revision + 1,
      });
      return { revision: existing.revision + 1, sub };
    }
    await ctx.db.insert("sets", {
      home: args.home,
      slot: args.slot,
      targets,
      consentedAt: Date.now(),
      revision: 1,
    });
    return { revision: 1, sub };
  },
});

export const deleteSet = mutation({
  args: { home: v.id("homes"), slot: v.number() },
  handler: async (ctx, args) => {
    await requireMembership(ctx, args.home);
    const existing = (
      await ctx.db
        .query("sets")
        .withIndex("by_home", (q) => q.eq("home", args.home))
        .collect()
    ).find((s) => s.slot === args.slot);
    if (existing) await ctx.db.delete("sets", existing._id);
    return { ok: true as const };
  },
});

export const deleteHome = mutation({
  args: { home: v.id("homes") },
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.home);
    const now = Date.now();
    await cancelActiveChecksForHome(ctx, args.home, now);
    const checks = await ctx.db
      .query("checks")
      .withIndex("by_home_created", (q) => q.eq("home", args.home))
      .collect();
    for (const c of checks) await deleteCheckCompletely(ctx, c);
    const jobsLeft = await ctx.db.query("jobs").take(2000);
    for (const j of jobsLeft) {
      if (!checks.some((c) => c._id === j.check)) {
        const orphanCheck = await ctx.db.get("checks", j.check);
        if (!orphanCheck) {
          const events = await ctx.db
            .query("events")
            .withIndex("by_attempt_seq", (q) => q.eq("attemptId", j.attemptId))
            .collect();
          for (const e of events) await ctx.db.delete("events", e._id);
          await ctx.db.delete("jobs", j._id);
        }
      }
    }
    const members = await ctx.db
      .query("members")
      .withIndex("by_home_sub", (q) => q.eq("home", args.home))
      .collect();
    for (const m of members) await ctx.db.delete("members", m._id);
    const sets = await ctx.db
      .query("sets")
      .withIndex("by_home", (q) => q.eq("home", args.home))
      .collect();
    for (const s2 of sets) await ctx.db.delete("sets", s2._id);
    const reqs = await ctx.db
      .query("requests")
      .withIndex("by_home_sub", (q) => q.eq("home", args.home))
      .collect();
    for (const r of reqs) await ctx.db.delete("requests", r._id);
    const invites = await ctx.db.query("invites").collect();
    for (const i2 of invites.filter((x) => x.home === args.home)) {
      await ctx.db.delete("invites", i2._id);
    }
    const permits = await ctx.db.query("permits").collect();
    for (const p2 of permits.filter((x) => x.home === args.home)) {
      await ctx.db.delete("permits", p2._id);
    }
    await ctx.db.delete("homes", args.home);
    return { ok: true as const };
  },
});
