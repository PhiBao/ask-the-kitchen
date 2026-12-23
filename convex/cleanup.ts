import { internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const MEDIA_TTL_MS = 24 * 60 * 60 * 1000;
const CHECK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TERMINAL = ["complete", "partial", "refused", "withdrawn", "cancelled", "failed", "noAnswer", "expired"];

export async function deleteStorageSoon(ctx: MutationCtx, storageId: Id<"_storage">, kind: string): Promise<void> {
  try {
    await ctx.storage.delete(storageId);
  } catch {
    const now = Date.now();
    await ctx.db.insert("cleanupQueue", { storageId, kind, attempts: 1, nextAt: now + 60_000 });
  }
}

export async function revokePasses(ctx: MutationCtx, checkId: Id<"checks">, now = Date.now()): Promise<void> {
  const passes = await ctx.db
    .query("passes")
    .withIndex("by_check", (q) => q.eq("check", checkId))
    .collect();
  for (const p of passes) {
    if (p.revokedAt === undefined) await ctx.db.patch("passes", p._id, { revokedAt: now });
  }
}

export async function purgeCheckChildren(ctx: MutationCtx, checkId: Id<"checks">): Promise<void> {
  const turns = await ctx.db
    .query("turns")
    .withIndex("by_check_seq", (q) => q.eq("check", checkId))
    .collect();
  for (const t of turns) await ctx.db.delete("turns", t._id);
  const ev = await ctx.db
    .query("evidence")
    .withIndex("by_check_question", (q) => q.eq("check", checkId))
    .collect();
  for (const e of ev) await ctx.db.delete("evidence", e._id);
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_check", (q) => q.eq("check", checkId))
    .collect();
  for (const j of jobs) {
    const events = await ctx.db
      .query("events")
      .withIndex("by_attempt_seq", (q) => q.eq("attemptId", j.attemptId))
      .collect();
    for (const e of events) await ctx.db.delete("events", e._id);
    await ctx.db.delete("jobs", j._id);
  }
  await revokePasses(ctx, checkId);
  const releases = await ctx.db
    .query("releases")
    .withIndex("by_check", (q) => q.eq("check", checkId))
    .collect();
  for (const r of releases) {
    if (r.revokedAt === undefined) await ctx.db.patch("releases", r._id, { revokedAt: Date.now() });
  }
}

export async function deleteCheckCompletely(ctx: MutationCtx, check: any): Promise<void> {
  await purgeCheckChildren(ctx, check._id);
  if (check.photoId) await deleteStorageSoon(ctx, check.photoId, "photo");
  if (check.audioId) await deleteStorageSoon(ctx, check.audioId, "audio");
  const releases = await ctx.db
    .query("releases")
    .withIndex("by_check", (q) => q.eq("check", check._id))
    .collect();
  for (const r of releases) {
    if (r.excerptAudioId) await deleteStorageSoon(ctx, r.excerptAudioId, "excerpt");
    if (r.revokedAt === undefined) await ctx.db.patch("releases", r._id, { revokedAt: Date.now() });
  }
  const passes = await ctx.db
    .query("passes")
    .withIndex("by_check", (q) => q.eq("check", check._id))
    .collect();
  for (const p of passes) await ctx.db.delete("passes", p._id);
  await ctx.db.delete("checks", check._id);
}

export async function cancelActiveChecksForHome(ctx: MutationCtx, homeId: Id<"homes">, now = Date.now()): Promise<void> {
  const checks = await ctx.db
    .query("checks")
    .withIndex("by_home_created", (q) => q.eq("home", homeId))
    .collect();
  for (const c of checks) {
    if (!TERMINAL.includes(c.stage)) {
      await ctx.db.patch("checks", c._id, {
        stage: "cancelled",
        stopCode: "memberRemoved",
        endedAt: now,
        updatedAt: now,
      });
      const jobs = await ctx.db
        .query("jobs")
        .withIndex("by_check", (q) => q.eq("check", c._id))
        .collect();
      for (const j of jobs) {
        if (!TERMINAL.includes(j.state) && j.state !== "ended") await ctx.db.patch("jobs", j._id, { state: "cancelled" });
      }
      await revokePasses(ctx, c._id, now);
    }
  }
}

export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let expiredDrafts = 0;
    let mediaRemoved = 0;
    let checksDeleted = 0;
    let passesRevoked = 0;
    let queueProcessed = 0;

    // 1) Drafts expire after 24h; checks/turns deleted after 7 days; media removed 24h after call end.
    const due = await ctx.db
      .query("checks")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
      .take(200);
    for (const check of due) {
      if (check.createdAt <= now - CHECK_TTL_MS) {
        await deleteCheckCompletely(ctx, check);
        checksDeleted += 1;
        continue;
      }
      if (!TERMINAL.includes(check.stage)) {
        await ctx.db.patch("checks", check._id, {
          stage: "expired",
          stopCode: "expired",
          endedAt: check.endedAt ?? now,
          updatedAt: now,
        });
        const jobs = await ctx.db
          .query("jobs")
          .withIndex("by_check", (q) => q.eq("check", check._id))
          .collect();
        for (const j of jobs) {
          if (!TERMINAL.includes(j.state) && j.state !== "ended") await ctx.db.patch("jobs", j._id, { state: "expired" });
        }
        expiredDrafts += 1;
      }
      if (check.photoId) {
        await deleteStorageSoon(ctx, check.photoId, "photo");
        await ctx.db.patch("checks", check._id, { photoId: undefined });
        mediaRemoved += 1;
      }
      if (check.audioId && (check.endedAt ?? check.createdAt) <= now - MEDIA_TTL_MS) {
        await deleteStorageSoon(ctx, check.audioId, "audio");
        await ctx.db.patch("checks", check._id, { audioId: undefined });
        mediaRemoved += 1;
      }
      const passes = await ctx.db
        .query("passes")
        .withIndex("by_check", (q) => q.eq("check", check._id))
        .collect();
      for (const p of passes) {
        if (p.revokedAt === undefined && p.expiresAt <= now) {
          await ctx.db.patch("passes", p._id, { revokedAt: now });
          passesRevoked += 1;
        }
      }
    }

    // 1b) Media removal 24h after call end, even when the check expires later.
    const ended = await ctx.db
      .query("checks")
      .withIndex("by_endedAt", (q) => q.lte("endedAt", now - MEDIA_TTL_MS))
      .take(200);
    for (const check of ended) {
      if (check.audioId) {
        await deleteStorageSoon(ctx, check.audioId, "audio");
        await ctx.db.patch("checks", check._id, { audioId: undefined });
        mediaRemoved += 1;
      }
      if (check.photoId) {
        await deleteStorageSoon(ctx, check.photoId, "photo");
        await ctx.db.patch("checks", check._id, { photoId: undefined });
        mediaRemoved += 1;
      }
    }

    // 1c) Expired passes are revoked everywhere regardless of check expiry.
    const expiredPasses = await ctx.db
      .query("passes")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
      .take(200);
    for (const p of expiredPasses) {
      if (p.revokedAt === undefined) {
        await ctx.db.patch("passes", p._id, { revokedAt: now });
        passesRevoked += 1;
      }
    }

    // 2) Retired storage deletion queue with bounded exponential backoff.
    const queued = await ctx.db
      .query("cleanupQueue")
      .withIndex("by_nextAt", (q) => q.lte("nextAt", now))
      .take(25);
    for (const item of queued) {
      try {
        await ctx.storage.delete(item.storageId);
        await ctx.db.delete("cleanupQueue", item._id);
      } catch {
        const attempts = item.attempts + 1;
        const backoff = Math.min(60 * 60 * 1000, 60_000 * Math.pow(2, Math.min(attempts, 6)));
        await ctx.db.patch("cleanupQueue", item._id, { attempts, nextAt: now + backoff });
      }
      queueProcessed += 1;
    }

    // 3) Retired nonces (older than their 2-minute replay window).
    const nonces = await ctx.db.query("nonces").take(200);
    for (const n of nonces) {
      if (n.expiresAt <= now) await ctx.db.delete("nonces", n._id);
    }

    // 4) Old idempotency records.
    const ops = await ctx.db.query("operations").take(200);
    for (const op of ops) {
      if (op._creationTime <= now - CHECK_TTL_MS) await ctx.db.delete("operations", op._id);
    }

    // 5) Expired public releases stop being served; stale guest limits and invites are reaped.
    const releases = await ctx.db.query("releases").order("desc").take(200);
    for (const r of releases) {
      if (r.revokedAt === undefined && r.expiresAt <= now) {
        await ctx.db.patch("releases", r._id, { revokedAt: now });
      }
    }
    const anon = await ctx.db.query("anonReservations").take(200);
    for (const a of anon) {
      if (a.expiresAt <= now) await ctx.db.delete("anonReservations", a._id);
    }
    const reqs = await ctx.db.query("requests").take(200);
    for (const r of reqs) {
      if (r.expiresAt <= now) await ctx.db.delete("requests", r._id);
    }
    const invites = await ctx.db.query("invites").take(200);
    for (const i of invites) {
      if (i.expiresAt <= now) await ctx.db.delete("invites", i._id);
    }

    return { ok: true as const, expiredDrafts, mediaRemoved, checksDeleted, passesRevoked, queueProcessed };
  },
});
