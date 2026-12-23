import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import { sha256Hex } from "../convex/signature";

process.env.WORKOS_CLIENT_ID ??= "client_test_fixture";
const modules = import.meta.glob("../convex/**/*.ts");

async function setup(opts: { stage?: string; rehearsal?: boolean; said?: boolean } = {}) {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const endedAt = now - 60_000;
  const ids = await t.run(async (ctx: any) => {
    const home = await ctx.db.insert("homes", { ownerSub: "owner_1", createdAt: now, savingAllowed: true });
    await ctx.db.insert("members", { home, sub: "owner_1", role: "owner" });
    if (opts.rehearsal) await ctx.db.insert("members", { home, sub: "editor_1", role: "editor" });
    const branch = await ctx.db.insert("branches", {
      slug: "b1",
      name: "Test Kitchen",
      address: "1044 Wisconsin Ave NW, Washington, DC 20007",
      timezone: "America/New_York",
      publicSourceUrl: "https://example.com/menu",
      ...(opts.rehearsal ? { rehearsal: true } : {}),
    });
    const audio = await ctx.storage.store(new Blob([new Uint8Array(64)], { type: "audio/wav" }));
    const check = await ctx.db.insert("checks", {
      home,
      branch,
      creatorSub: "owner_1",
      revision: 4,
      stage: opts.stage ?? "complete",
      sourceKind: "url",
      menu: [
        { id: 1, label: "Pad Thai", snippet: "tamarind sauce", hints: ["sauce"] },
        { id: 2, label: "Spring Rolls", snippet: "wrapper", hints: [] },
      ],
      chosen: [1, 2],
      targets: ["peanut"],
      questions: [
        { id: "q1-ingredients", item: 1, axis: "ingredients", text: "For Pad Thai, which of peanut are ingredients?", targets: ["peanut"] },
        { id: "q1-equipment", item: 1, axis: "equipment", text: "What equipment for Pad Thai is also used with peanut?", targets: ["peanut"] },
        { id: "q2-ingredients", item: 2, axis: "ingredients", text: "For Spring Rolls, which of peanut are ingredients?", targets: ["peanut"] },
      ],
      branchMatchedAt: now - 600_000,
      branchMatchStatus: "matched",
      audioId: audio,
      endedAt,
      approvedAt: endedAt - 30_000,
      expiresAt: now + 24 * 3600_000,
      createdAt: now - 3600_000,
      updatedAt: now,
    });
    await ctx.db.insert("turns", {
      check, seq: 5, questionId: "q1-ingredients", speaker: "staff", finalText: "The sauce contains peanut.",
      startMs: 9000, endMs: 13000,
    });
    await ctx.db.insert("turns", {
      check, seq: 6, questionId: "q1-equipment", speaker: "staff", finalText: "We use the same wok.",
      startMs: 27000, endMs: 30000,
    });
    await ctx.db.insert("evidence", {
      check, questionId: "q1-ingredients", turnIds: [5], quote: "The sauce contains peanut.", state: "staffSaid",
      reviewedBy: "owner_1", reviewedAt: now - 30_000,
    });
    await ctx.db.insert("evidence", {
      check, questionId: "q1-equipment", turnIds: [6], quote: "We use the same wok.", state: opts.said === false ? "unresolved" : "conflict",
    });
    await ctx.db.insert("evidence", {
      check, questionId: "q2-ingredients", turnIds: [], state: "unresolved",
    });
    return { home, branch, check };
  });
  return { t, ...ids, endedAt, now };
}

describe("Called-Ahead Pass", () => {
  it("preview shows only reviewed words, orders dishes as chosen, and hides internal ids", async () => {
    const { t, check } = await setup();
    const p = await t.withIdentity({ subject: "owner_1" }).query(api.passes.preview, { check });
    expect(p.ready).toBe(true);
    expect(p.dishes.map((d: any) => d.label)).toEqual(["Pad Thai", "Spring Rolls"]);
    const thai: any = p.dishes[0];
    expect(thai.questions[0]).toMatchObject({ axis: "ingredients", state: "staffSaid", quote: "The sauce contains peanut.", atMs: 9000 });
    expect(thai.questions[1]).toEqual({ axis: "equipment", text: "What equipment for Pad Thai is also used with peanut?", state: "conflict" });
    expect(p.dishes[1].questions[0]).toEqual({ axis: "ingredients", text: "For Spring Rolls, which of peanut are ingredients?", state: "unresolved" });
    const text = JSON.stringify(p);
    expect(text).not.toContain(check);
    expect(text).not.toContain("We use the same wok");
    expect(text).not.toContain("homeId");
  });

  it("issue stores only the hash, read returns redacted words and gaps, rotation invalidates the old token", async () => {
    const { t, check } = await setup();
    const owner = t.withIdentity({ subject: "owner_1" });
    const first = await owner.action(api.passes.issue, { check });
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    const rows1 = await t.run(async (ctx: any) => ctx.db.query("passes").collect());
    expect(rows1).toHaveLength(1);
    expect(rows1[0].tokenHash).toBe(await sha256Hex(first.token));
    expect(JSON.stringify(rows1[0])).not.toContain(first.token);

    const read1 = await t.query(api.passes.read, { token: first.token });
    expect(read1?.branchName).toBe("Test Kitchen");
    expect(read1?.dishes[0].questions[0].quote).toBe("The sauce contains peanut.");
    expect(read1?.dishes[0].questions[1].state).toBe("conflict");
    expect(read1?.dishes[1].questions[0].state).toBe("unresolved");
    expect(JSON.stringify(read1)).not.toContain("We use the same wok");

    const second = await owner.action(api.passes.issue, { check });
    expect(second.expiresAt).toBe(first.expiresAt);
    expect(await t.query(api.passes.read, { token: first.token })).toBeNull();
    expect((await t.query(api.passes.read, { token: second.token }))?.branchName).toBe("Test Kitchen");
    const st = await owner.query(api.passes.status, { check });
    expect(st.active).toBe(true);
    expect(st.expiresAt).toBe(first.expiresAt);
  });

  it("revocation and expiry both make the pass unreadable, and reissue never extends expiry", async () => {
    const { t, check } = await setup();
    const owner = t.withIdentity({ subject: "owner_1" });
    const { token } = await owner.action(api.passes.issue, { check });
    await owner.mutation(api.passes.revoke, { check });
    expect(await t.query(api.passes.read, { token })).toBeNull();
    expect((await owner.query(api.passes.status, { check })).active).toBe(false);

    const expiredToken = "expired-token-for-test-1234567890";
    const now = Date.now();
    await t.run(async (ctx: any) => {
      await ctx.db.insert("passes", {
        check, tokenHash: await sha256Hex(expiredToken), expiresAt: now - 1000,
      });
    });
    expect(await t.query(api.passes.read, { token: expiredToken })).toBeNull();
  });

  it("only owners can preview, issue or revoke; a check with no reviewed answer cannot issue", async () => {
    const { t, check } = await setup({ rehearsal: true });
    const editor = t.withIdentity({ subject: "editor_1" });
    await expect(editor.query(api.passes.preview, { check })).rejects.toThrow(/forbidden/);
    await expect(editor.action(api.passes.issue, { check })).rejects.toThrow(/forbidden/);
    await expect(editor.mutation(api.passes.revoke, { check })).rejects.toThrow(/forbidden/);

    const empty = await setup({ said: false });
    // Only the conflict row remains visible; make the one staffSaid row unresolved too.
    await empty.t.run(async (ctx: any) => {
      const rows = await ctx.db.query("evidence").collect();
      for (const r of rows) await ctx.db.patch("evidence", r._id, { state: "unresolved", quote: undefined, turnIds: [] });
    });
    const owner = empty.t.withIdentity({ subject: "owner_1" });
    const prev = await owner.query(api.passes.preview, { check: empty.check });
    expect(prev.ready).toBe(false);
    expect(prev.reason).toBe("noReviewedAnswer");
    await expect(owner.action(api.passes.issue, { check: empty.check })).rejects.toThrow(/noReviewedAnswer/);
  });
});
