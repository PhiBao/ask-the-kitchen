import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { env } from "./_generated/server";
import { sha256Hex } from "./signature";

const TERMINAL_JOB_STATES = ["complete", "partial", "refused", "withdrawn", "cancelled", "failed", "noAnswer", "expired"];

export function businessWindowOpen(branch: { timezone: string }, now: number): boolean {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: branch.timezone,
      hour: "numeric",
      hour12: false,
    }).formatToParts(new Date(now));
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
    return hour >= 9 && hour < 19;
  } catch {
    return false;
  }
}

export const getForDispatch = internalQuery({
  args: { attemptId: v.string() },
  handler: async (ctx, args) => {
    const job = await ctx.db
      .query("jobs")
      .withIndex("by_attemptId", (q) => q.eq("attemptId", args.attemptId))
      .first();
    if (!job) return null;
    const check = await ctx.db.get("checks", job.check);
    if (!check) return null;
    const branch = await ctx.db.get("branches", check.branch);
    const grant = check.grant ? await ctx.db.get("grants", check.grant) : null;
    const permits = await ctx.db
      .query("permits")
      .withIndex("by_home_grant", (q) => q.eq("home", check.home).eq("grant", check.grant as never))
      .collect();
    const permit = permits.find((p) => p.operatorSub === check.creatorSub || p.operatorSub === (env as any).PILOT_OPERATOR_SUB);
    return {
      job: { state: job.state, revision: job.revision, workerClaimedAt: job.workerClaimedAt ?? null },
      check: {
        revision: check.revision,
        stage: check.stage,
        questions: check.questions,
        home: check.home,
        creatorSub: check.creatorSub,
      },
      branch: branch
        ? { name: branch.name, timezone: branch.timezone, address: branch.address }
        : null,
      grant: grant
        ? { slotStart: grant.slotStart, slotEnd: grant.slotEnd, revokedAt: grant.revokedAt ?? null, consumedAt: grant.consumedAt ?? null }
        : null,
      permitExpiresAt: permit?.expiresAt ?? null,
    };
  },
});

export const markDispatchFailed = internalMutation({
  args: { attemptId: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    const job = await ctx.db
      .query("jobs")
      .withIndex("by_attemptId", (q) => q.eq("attemptId", args.attemptId))
      .first();
    if (!job) return;
    const check = await ctx.db.get("checks", job.check);
    if (TERMINAL_JOB_STATES.includes(job.state)) return;
    await ctx.db.patch("jobs", job._id, { state: "failed" });
    if (check && !["cancelled", "withdrawn", "refused"].includes(check.stage)) {
      await ctx.db.patch("checks", check._id, {
        stage: "failed",
        stopCode: args.reason,
        endedAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
  },
});

export const claim = internalMutation({
  args: { attemptId: v.string() },
  handler: async (ctx, args) => {
    const job = await ctx.db
      .query("jobs")
      .withIndex("by_attemptId", (q) => q.eq("attemptId", args.attemptId))
      .first();
    if (!job) return { ok: false as const, code: "notFound" };
    if (job.workerClaimedAt !== undefined || !["scheduled", "dispatching"].includes(job.state)) {
      return { ok: false as const, code: "alreadyClaimed" };
    }
    const check = await ctx.db.get("checks", job.check);
    if (!check || check.stage !== "scheduled" || !check.grant) return { ok: false as const, code: "invalid" };
    const branch = await ctx.db.get("branches", check.branch);
    const grant = await ctx.db.get("grants", check.grant);
    if (!branch || !grant) return { ok: false as const, code: "invalid" };
    const now = Date.now();
    if (grant.revokedAt !== undefined || grant.consumedAt !== undefined) return { ok: false as const, code: "revoked" };
    if (now < grant.slotStart || now > grant.slotEnd - 60 * 1000) return { ok: false as const, code: "closed" };
    if (!businessWindowOpen(branch, now)) return { ok: false as const, code: "closed" };
    const numberHash = await sha256Hex(grant.privateE164);
    const suppressed = await ctx.db
      .query("suppressions")
      .withIndex("by_numberHash", (q) => q.eq("numberHash", numberHash))
      .first();
    if (suppressed) return { ok: false as const, code: "suppressed" };
    const permits = await ctx.db
      .query("permits")
      .withIndex("by_home_grant", (q) => q.eq("home", check.home).eq("grant", check.grant as never))
      .collect();
    const permit = permits.find((p) => p.expiresAt > now && p.operatorSub === check.creatorSub);
    if (!permit) return { ok: false as const, code: "forbidden" };

    await ctx.db.patch("jobs", job._id, {
      workerClaimedAt: now,
      state: "dialing",
      leaseUntil: now + 185_000,
    });
    await ctx.db.patch("grants", grant._id, { consumedAt: now });
    await ctx.db.patch("checks", check._id, {
      stage: "dialing",
      captureConsentAt: undefined,
      stopCode: undefined,
      endedAt: undefined,
      updatedAt: now,
    });
    return {
      ok: true as const,
      destination: grant.privateE164,
      branchName: branch.name,
      role: grant.role,
      questions: check.questions.map((q) => ({ id: q.id, text: q.text })),
      expiresAt: grant.slotEnd,
    };
  },
});

export const recordEvent = internalMutation({
  args: {
    attemptId: v.string(),
    seq: v.number(),
    kind: v.string(),
    payload: v.any(),
    digest: v.string(),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db
      .query("jobs")
      .withIndex("by_attemptId", (q) => q.eq("attemptId", args.attemptId))
      .first();
    if (!job || job.workerClaimedAt === undefined) return { ok: false as const, code: "invalid" };
    const check = await ctx.db.get("checks", job.check);
    if (!check) return { ok: false as const, code: "invalid" };
    const existing = await ctx.db
      .query("events")
      .withIndex("by_attempt_seq", (q) => q.eq("attemptId", args.attemptId).eq("seq", args.seq))
      .first();
    if (existing) {
      return existing.digest === args.digest ? { ok: true as const, duplicate: true } : { ok: false as const, code: "mismatch" };
    }
    if (args.seq !== job.lastSeq + 1) return { ok: false as const, code: "gap" };
    if (TERMINAL_JOB_STATES.includes(job.state) || job.state === "ended") {
      return { ok: false as const, code: "terminal" };
    }
    const now = Date.now();
    const payload = (args.payload ?? {}) as Record<string, any>;
    const kind = args.kind;
    const grant = check.grant ? await ctx.db.get("grants", check.grant) : null;
    let outcomeStage: string | null = null;

    // Grant revocation after consent stops any further staff content.
    if (grant?.revokedAt !== undefined && ["turn", "question"].includes(kind)) {
      return { ok: false as const, code: "revoked" };
    }

    if (kind === "dialing") {
      if (!["dialing", "scheduled", "dispatching"].includes(job.state)) return { ok: false as const, code: "invalid" };
      await ctx.db.patch("checks", check._id, { stage: "dialing", updatedAt: now });
    } else if (kind === "answered") {
      if (job.state !== "dialing") return { ok: false as const, code: "invalid" };
      await ctx.db.patch("jobs", job._id, { state: "awaitingKey" });
      await ctx.db.patch("checks", check._id, { stage: "awaitingKey", updatedAt: now });
    } else if (kind === "consent") {
      if (!["awaitingKey", "dialing"].includes(job.state)) return { ok: false as const, code: "invalid" };
      if (payload.decision === "consented") {
        await ctx.db.patch("jobs", job._id, { state: "interviewing", consentAt: now });
        await ctx.db.patch("checks", check._id, { stage: "interviewing", captureConsentAt: now, updatedAt: now });
      } else {
        const reason = typeof payload.decision === "string" ? payload.decision : "declined";
        await ctx.db.patch("jobs", job._id, { state: "refused" });
        await ctx.db.patch("checks", check._id, { stage: "refused", stopCode: reason, endedAt: now, updatedAt: now });
      }
    } else if (kind === "question") {
      if (job.consentAt === undefined || job.state !== "interviewing") return { ok: false as const, code: "consentRequired" };
    } else if (kind === "turn") {
      if (job.consentAt === undefined || job.state !== "interviewing") return { ok: false as const, code: "consentRequired" };
      const text = typeof payload.text === "string" ? payload.text.slice(0, 2000) : "";
      if (!text.trim()) return { ok: false as const, code: "invalid" };
      await ctx.db.insert("turns", {
        check: check._id,
        seq: args.seq,
        questionId: typeof payload.questionId === "string" ? payload.questionId : undefined,
        speaker: "staff",
        finalText: text,
        startMs: Math.max(0, Math.floor(Number(payload.startMs) || 0)),
        endMs: Math.max(0, Math.floor(Number(payload.endMs) || 0)),
      });
    } else if (kind === "ended") {
      const reason = typeof payload.reason === "string" ? payload.reason : "failed";
      let jobState = "failed";
      let checkStage = "failed";
      if (reason === "complete") {
        jobState = "ended";
        checkStage = check.audioId ? "indexing" : "partial";
      } else if (["declined", "timeout", "wrong_party"].includes(reason)) {
        jobState = "refused";
        checkStage = "refused";
      } else if (reason === "withdrawn") {
        jobState = "withdrawn";
        checkStage = "withdrawn";
        const turns = await ctx.db
          .query("turns")
          .withIndex("by_check_seq", (q) => q.eq("check", check._id))
          .collect();
        for (const t of turns) await ctx.db.delete("turns", t._id);
        if (check.audioId) await ctx.storage.delete(check.audioId);
        if (grant) {
          const hash = await sha256Hex(grant.privateE164);
          const existingSupp = await ctx.db
            .query("suppressions")
            .withIndex("by_numberHash", (q) => q.eq("numberHash", hash))
            .first();
          if (!existingSupp) await ctx.db.insert("suppressions", { numberHash: hash, at: now });
          await ctx.db.patch("grants", grant._id, { revokedAt: now });
        }
        await ctx.db.patch("checks", check._id, { audioId: undefined });
      } else if (reason === "cancelled") {
        jobState = "cancelled";
        checkStage = "cancelled";
      } else if (reason === "noAnswer") {
        jobState = "noAnswer";
        checkStage = "noAnswer";
      }
      outcomeStage = checkStage;
      await ctx.db.patch("jobs", job._id, { state: jobState });
      await ctx.db.patch("checks", check._id, {
        stage: checkStage,
        stopCode: reason,
        endedAt: now,
        updatedAt: now,
      });
    } else {
      return { ok: false as const, code: "invalid" };
    }

    await ctx.db.patch("jobs", job._id, { lastSeq: args.seq, leaseUntil: now + 185_000 });
    await ctx.db.insert("events", {
      attemptId: args.attemptId,
      seq: args.seq,
      kind: args.kind,
      digest: args.digest,
      at: now,
    });
    if (kind === "ended" && outcomeStage === "indexing") {
      await ctx.scheduler.runAfter(0, internal.model.alignEvidenceAction, { checkId: check._id });
    }
    return { ok: true as const };
  },
});

export const attachAudio = internalMutation({
  args: { attemptId: v.string(), storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const job = await ctx.db
      .query("jobs")
      .withIndex("by_attemptId", (q) => q.eq("attemptId", args.attemptId))
      .first();
    if (!job || job.workerClaimedAt === undefined || job.consentAt === undefined) {
      await ctx.storage.delete(args.storageId);
      return { ok: false as const, code: "consentRequired" };
    }
    if (!["interviewing", "audioReceived"].includes(job.state)) {
      await ctx.storage.delete(args.storageId);
      return { ok: false as const, code: "invalid" };
    }
    const check = await ctx.db.get("checks", job.check);
    if (!check || check.audioId) {
      await ctx.storage.delete(args.storageId);
      return { ok: false as const, code: check?.audioId ? "duplicate" : "invalid" };
    }
    const grant = check.grant ? await ctx.db.get("grants", check.grant) : null;
    if (grant?.revokedAt !== undefined) {
      await ctx.storage.delete(args.storageId);
      return { ok: false as const, code: "revoked" };
    }
    await ctx.db.patch("checks", check._id, { audioId: args.storageId, updatedAt: Date.now() });
    await ctx.db.patch("jobs", job._id, { state: "audioReceived", leaseUntil: Date.now() + 60_000 });
    return { ok: true as const };
  },
});

export const status = internalMutation({
  args: { attemptId: v.string() },
  handler: async (ctx, args) => {
    const job = await ctx.db
      .query("jobs")
      .withIndex("by_attemptId", (q) => q.eq("attemptId", args.attemptId))
      .first();
    if (!job) return { ok: false as const, stop: true, reason: "notFound" };
    const check = await ctx.db.get("checks", job.check);
    if (!check) return { ok: false as const, stop: true, reason: "notFound" };
    const grant = check.grant ? await ctx.db.get("grants", check.grant) : null;
    const stopStages = ["cancelled", "withdrawn", "refused", "failed", "noAnswer", "expired", "complete", "partial"];
    const revoked = grant?.revokedAt !== undefined;
    const expired = Date.now() > Math.min(grant?.slotEnd ?? 0, job.leaseUntil);
    const stop = stopStages.includes(check.stage) || revoked || expired || TERMINAL_JOB_STATES.includes(job.state);
    return { ok: true as const, stop, reason: revoked ? "revoked" : expired ? "expired" : check.stage, lastSeq: job.lastSeq };
  },
});

export const watchdog = internalMutation({
  args: { attemptId: v.string() },
  handler: async (ctx, args) => {
    const job = await ctx.db
      .query("jobs")
      .withIndex("by_attemptId", (q) => q.eq("attemptId", args.attemptId))
      .first();
    if (!job || TERMINAL_JOB_STATES.includes(job.state) || job.state === "ended") return;
    const now = Date.now();
    if (now < job.leaseUntil) {
      await ctx.scheduler.runAfter(job.leaseUntil - now + 1000, internal.jobs.watchdog, { attemptId: args.attemptId });
      return;
    }
    const check = await ctx.db.get("checks", job.check);
    if (!check) return;
    if (["cancelled", "withdrawn", "refused", "failed", "noAnswer", "expired", "complete", "partial", "indexing"].includes(check.stage)) {
      await ctx.db.patch("jobs", job._id, { state: "failed" });
      return;
    }
    // Locked job exceeded its lease without a clean terminal event: fail closed.
    await ctx.db.patch("jobs", job._id, { state: check.audioId ? "failed" : "failed" });
    await ctx.db.patch("checks", check._id, {
      stage: check.audioId ? "partial" : "failed",
      stopCode: "watchdog",
      endedAt: now,
      updatedAt: now,
    });
    const passes = await ctx.db
      .query("passes")
      .withIndex("by_check", (q) => q.eq("check", check._id))
      .collect();
    for (const p of passes) {
      if (p.revokedAt === undefined) await ctx.db.patch("passes", p._id, { revokedAt: now });
    }
  },
});

export const consumeNonce = internalMutation({
  args: { nonce: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("nonces")
      .withIndex("by_nonce", (q) => q.eq("nonce", args.nonce))
      .first();
    if (existing && existing.expiresAt > now) return false;
    if (existing) {
      await ctx.db.patch("nonces", existing._id, { expiresAt: now + 120_000 });
    } else {
      await ctx.db.insert("nonces", { nonce: args.nonce, expiresAt: now + 120_000 });
    }
    return true;
  },
});
