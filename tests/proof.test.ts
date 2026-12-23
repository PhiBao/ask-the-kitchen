import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";

process.env.WORKOS_CLIENT_ID ??= "client_test_fixture";
const modules = import.meta.glob("../convex/**/*.ts");

async function setup(opts: { rehearsal?: boolean; allowShare?: boolean; withStaffSaid?: boolean } = {}) {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const ids = await t.run(async (ctx: any) => {
    const home = await ctx.db.insert("homes", { ownerSub: "owner_1", createdAt: now, savingAllowed: true });
    await ctx.db.insert("members", { home, sub: "owner_1", role: "owner" });
    const branch = await ctx.db.insert("branches", {
      slug: opts.rehearsal ? "rehearsal-kitchen" : "b1",
      name: opts.rehearsal ? "Technical rehearsal" : "Test Kitchen",
      address: "1044 Wisconsin Ave NW, Washington, DC 20007",
      timezone: "America/New_York",
      menuUrl: "https://example.com/menu",
      publicSourceUrl: "https://example.com/menu",
      ...(opts.rehearsal ? { rehearsal: true } : {}),
    });
    const grant = await ctx.db.insert("grants", {
      branch,
      privateE164: "+12025550101",
      role: "manager",
      slotStart: now - 3_600_000,
      slotEnd: now + 3_600_000,
      writtenRef: "synthetic-ref",
      allowPrivateCapture: true,
      allowTableShare: opts.allowShare !== false,
    });
    const audio = await ctx.storage.store(new Blob([new Uint8Array(64)], { type: "audio/wav" }));
    const check = await ctx.db.insert("checks", {
      home, branch, creatorSub: "owner_1", revision: 4, stage: "complete", sourceKind: "url",
      menu: [{ id: 1, label: "Pad Thai", snippet: "tamarind sauce", hints: ["sauce"] }],
      chosen: [1], targets: ["peanut"],
      questions: [
        { id: "q1-ingredients", item: 1, axis: "ingredients", text: "For Pad Thai, which of peanut are ingredients?", targets: ["peanut"] },
        { id: "q1-equipment", item: 1, axis: "equipment", text: "What equipment for Pad Thai is also used with peanut?", targets: ["peanut"] },
      ],
      branchMatchedAt: now - 600_000, branchMatchStatus: "matched", grant, audioId: audio,
      approvedAt: now - 300_000, endedAt: now - 60_000,
      expiresAt: now + 86_400_000, createdAt: now - 3_600_000, updatedAt: now,
    });
    await ctx.db.insert("turns", { check, seq: 5, questionId: "q1-ingredients", speaker: "staff", finalText: "The sauce contains peanut.", startMs: 9000, endMs: 13000 });
    await ctx.db.insert("turns", { check, seq: 6, questionId: "q1-equipment", speaker: "staff", finalText: "Private aside about the kitchen.", startMs: 27000, endMs: 30000 });
    await ctx.db.insert("evidence", {
      check, questionId: "q1-ingredients", turnIds: [5], quote: "The sauce contains peanut.", state: opts.withStaffSaid === false ? "unresolved" : "staffSaid",
      reviewedBy: "owner_1", reviewedAt: now - 30_000,
    });
    await ctx.db.insert("evidence", {
      check, questionId: "q1-equipment", turnIds: [6], quote: "Private aside about the kitchen.", state: "conflict",
    });
    return { home, branch, grant, check };
  });
  return { t, now, ...ids };
}

const FIELDS = ["branch", "call", "topics", "dishes", "questions", "sourceExcerpt", "staffQuotes", "gaps"];

describe("public proof releases", () => {
  it("publishes only reviewed words and gaps, never audio or unreviewed turns; withdraw hides it", async () => {
    const { t, check } = await setup();
    const res = await t.mutation(internal.proof.publish, { checkId: check, releaseRef: "pad-thai-2026", approvedFields: FIELDS });
    expect(res.ok).toBe(true);
    const list = await t.query(api.proof.list, {});
    expect(list).toHaveLength(1);
    expect(list[0].releaseRef).toBe("pad-thai-2026");
    const got = await t.query(api.proof.get, { releaseRef: "pad-thai-2026" });
    expect(got?.snapshot.branch.name).toBe("Test Kitchen");
    expect(got?.snapshot.dishes[0].excerpt).toBe("tamarind sauce");
    expect(got?.snapshot.dishes[0].questions[0]).toMatchObject({ state: "staffSaid", quote: "The sauce contains peanut." });
    expect(got?.snapshot.dishes[0].questions[1]).toEqual({
      axis: "equipment", text: "What equipment for Pad Thai is also used with peanut?", state: "conflict",
    });
    const raw = JSON.stringify(got);
    expect(raw).not.toContain("Private aside");
    expect(raw).not.toContain("homeId");
    expect(raw).not.toContain(check);
    expect(raw).not.toContain("audio");
    await t.mutation(internal.proof.withdraw, { releaseRef: "pad-thai-2026" });
    expect(await t.query(api.proof.get, { releaseRef: "pad-thai-2026" })).toBeNull();
    expect(await t.query(api.proof.list, {})).toHaveLength(0);
  });

  it("refuses rehearsals, missing sharing permission, unreviewed checks and unknown fields", async () => {
    const rehearsal = await setup({ rehearsal: true });
    await expect(rehearsal.t.mutation(internal.proof.publish, { checkId: rehearsal.check, releaseRef: "rehearsal-1", approvedFields: FIELDS })).rejects.toThrow(/forbidden/);

    const noShare = await setup({ allowShare: false });
    await expect(noShare.t.mutation(internal.proof.publish, { checkId: noShare.check, releaseRef: "no-share", approvedFields: FIELDS })).rejects.toThrow(/forbidden/);

    const noAnswer = await setup({ withStaffSaid: false });
    await expect(noAnswer.t.mutation(internal.proof.publish, { checkId: noAnswer.check, releaseRef: "no-answer", approvedFields: FIELDS })).rejects.toThrow(/noReviewedAnswer/);

    const badFields = await setup();
    await expect(badFields.t.mutation(internal.proof.publish, { checkId: badFields.check, releaseRef: "bad-fields", approvedFields: ["everything"] })).rejects.toThrow(/invalid/);
    await expect(badFields.t.mutation(internal.proof.publish, { checkId: badFields.check, releaseRef: "x", approvedFields: FIELDS })).rejects.toThrow(/invalid/);
  });

  it("expired releases are not served and cleanup marks them revoked", async () => {
    const { t, check } = await setup();
    const now = Date.now();
    await t.mutation(internal.proof.publish, { checkId: check, releaseRef: "short-lived", approvedFields: FIELDS, expiresAt: now + 1000 });
    await t.run(async (ctx: any) => {
      const row = await ctx.db.query("releases").first();
      await ctx.db.patch("releases", row._id, { expiresAt: now - 10 });
    });
    expect(await t.query(api.proof.get, { releaseRef: "short-lived" })).toBeNull();
    await t.mutation(internal.cleanup.sweep, {});
    const row = await t.run(async (ctx: any) => ctx.db.query("releases").first());
    expect(row.revokedAt).toBeTypeOf("number");
  });

  it("lists only registered non-rehearsal branches for guest planning", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx: any) => {
      await ctx.db.insert("branches", { slug: "real", name: "Real Kitchen", address: "1 Real St", timezone: "UTC", menuUrl: "https://example.com/menu", publicSourceUrl: "https://example.com/menu" });
      await ctx.db.insert("branches", { slug: "mismatch", name: "Mismatch", address: "2 Real St", timezone: "UTC", menuUrl: "https://example.com/a", publicSourceUrl: "https://example.com/b" });
      await ctx.db.insert("branches", { slug: "reh", name: "Rehearsal", address: "3 Real St", timezone: "UTC", menuUrl: "https://example.com/menu", publicSourceUrl: "https://example.com/menu", rehearsal: true });
    });
    const rows = await t.query(api.proof.publicBranches, {});
    expect(rows.map((r: any) => r.slug)).toEqual(["real"]);
    expect(rows[0].url).toBe("https://example.com/menu");
  });
});

describe("guest planner limits and exact URL", () => {
  it("loads only non-rehearsal branches with a matching registered URL", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx: any) => {
      const real = await ctx.db.insert("branches", { slug: "real", name: "Real Kitchen", address: "1 Real St", timezone: "UTC", menuUrl: "https://example.com/menu", publicSourceUrl: "https://example.com/menu" });
      await ctx.db.insert("branches", { slug: "reh", name: "Rehearsal", address: "2 Real St", timezone: "UTC", menuUrl: "https://example.com/menu", publicSourceUrl: "https://example.com/menu", rehearsal: true });
      await ctx.db.insert("branches", { slug: "mismatch", name: "Mismatch", address: "3 Real St", timezone: "UTC", menuUrl: "https://example.com/a", publicSourceUrl: "https://example.com/b" });
      return { real };
    });
    expect(await t.query(internal.menus.loadPreviewBranch, { slug: "real" })).toMatchObject({ menuUrl: "https://example.com/menu" });
    expect(await t.query(internal.menus.loadPreviewBranch, { slug: "reh" })).toBeNull();
    expect(await t.query(internal.menus.loadPreviewBranch, { slug: "mismatch" })).toMatchObject({ menuUrl: "https://example.com/a" });
    void ids;
  });

  it("reserves the last 10 shared menu units for live testing against guest planning", async () => {
    const t = convexTest(schema, modules);
    for (let i = 0; i < 90; i++) {
      await t.mutation(internal.budget.reserve, { kind: "menus", cents: 1, units: 1 });
    }
    // Guest planning stops at 90; operator menu reads still use the final 10.
    await expect(t.mutation(internal.budget.reserve, { kind: "menus", cents: 2, units: 1, guest: true })).rejects.toThrow(/limit/);
    for (let i = 0; i < 10; i++) {
      await expect(t.mutation(internal.budget.reserve, { kind: "menus", cents: 2, units: 1 })).resolves.toMatchObject({ ok: true });
    }
    await expect(t.mutation(internal.budget.reserve, { kind: "menus", cents: 2, units: 1 })).rejects.toThrow(/limit/);
    await expect(t.mutation(internal.budget.reserve, { kind: "menus", cents: 2, units: 1, guest: true })).rejects.toThrow(/limit/);
    const counters = await t.query(internal.budget.counters, {});
    expect(counters.menus).toBe(100);
  });

  it("enforces 5 plans per global hour and 8 per IP hash per day even if the global counter is cleared", async () => {
    const t = convexTest(schema, modules);
    for (let i = 0; i < 5; i++) {
      await expect(t.mutation(internal.menus.reserveGuestPreview, { ipHash: "ip-a" })).resolves.toMatchObject({ ok: true });
    }
    await expect(t.mutation(internal.menus.reserveGuestPreview, { ipHash: "ip-a" })).rejects.toThrow(/limit/);
    // Clear the hourly global row between calls to isolate the daily per-IP cap.
    for (let i = 0; i < 3; i++) {
      await t.run(async (ctx: any) => {
        const rows = await ctx.db.query("anonReservations").collect();
        for (const r of rows) if (r.key.startsWith("guest:hour:")) await ctx.db.delete("anonReservations", r._id);
      });
      await expect(t.mutation(internal.menus.reserveGuestPreview, { ipHash: "ip-a" })).resolves.toMatchObject({ ok: true });
    }
    await t.run(async (ctx: any) => {
      const rows = await ctx.db.query("anonReservations").collect();
      for (const r of rows) if (r.key.startsWith("guest:hour:")) await ctx.db.delete("anonReservations", r._id);
    });
    await expect(t.mutation(internal.menus.reserveGuestPreview, { ipHash: "ip-a" })).rejects.toThrow(/limit/);
  });
});
