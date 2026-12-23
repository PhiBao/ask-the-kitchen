import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";

process.env.WORKOS_CLIENT_ID ??= "client_test_fixture";

const modules = import.meta.glob("../convex/**/*.ts");

async function setup() {
  const t = convexTest(schema, modules).withIdentity({ subject: "owner_1" });
  const homeId = await t.mutation(api.household.create, { adultConfirm: true, collectionOptIn: true, sharingConsent: true });
  await t.mutation(internal.pilot.seedDemo, {});
  return { t, homeId };
}

describe("retention sweep", () => {
  it("expires an uncalled draft after 24h and deletes the check after 7 days", async () => {
    const { t } = await setup();
    const id = await t.mutation(api.checks.create, { branchSlug: "sweetgreen-georgetown", requestId: "a" });
    const photo = await t.run((ctx: any) => ctx.storage.store(new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" })));
    await t.run(async (ctx: any) => ctx.db.patch("checks", id, { photoId: photo, expiresAt: Date.now() - 1000 }));
    const res = await t.mutation(internal.cleanup.sweep, {});
    expect(res.expiredDrafts).toBe(1);
    expect((await t.query(api.checks.get, { id })).stage).toBe("expired");
    expect((await t.query(api.checks.get, { id })).hasPhoto).toBe(false);
    // Age the check past 7 days.
    await t.run(async (ctx: any) => ctx.db.patch("checks", id, { createdAt: Date.now() - 8 * 24 * 60 * 60 * 1000 }));
    const res2 = await t.mutation(internal.cleanup.sweep, {});
    expect(res2.checksDeleted).toBeGreaterThanOrEqual(1);
    const after = await t.run(async (ctx: any) => ctx.db.get("checks", id));
    expect(after).toBeNull();
  });

  it("removes audio 24h after call end and revokes expired passes", async () => {
    const { t } = await setup();
    const id = await t.mutation(api.checks.create, { branchSlug: "sweetgreen-georgetown", requestId: "b" });
    const audio = await t.run((ctx: any) => ctx.storage.store(new Blob([new Uint8Array([1, 2])], { type: "audio/wav" })));
    const now = Date.now();
    await t.run(async (ctx: any) => {
      await ctx.db.patch("checks", id, {
        stage: "complete",
        audioId: audio,
        endedAt: now - 25 * 60 * 60 * 1000,
      });
      await ctx.db.insert("passes", { check: id, tokenHash: "hash1", expiresAt: now - 1000 });
    });
    const res = await t.mutation(internal.cleanup.sweep, {});
    expect(res.mediaRemoved).toBe(1);
    expect(res.passesRevoked).toBe(1);
    const got = await t.query(api.checks.get, { id });
    expect(got.hasAudio).toBe(false);
    const pass = await t.run(async (ctx: any) => ctx.db.query("passes").take(5));
    expect(pass[0].revokedAt).toBeTypeOf("number");
  });

  it("deleting a home cascades checks, sets, members and storage", async () => {
    const { t, homeId } = await setup();
    const id = await t.mutation(api.checks.create, { branchSlug: "sweetgreen-georgetown", requestId: "c" });
    await t.mutation(api.household.saveSet, { home: homeId, slot: 1, targets: ["peanut"], sharingConsent: true });
    const photo = await t.run((ctx: any) => ctx.storage.store(new Blob([new Uint8Array([9, 9])], { type: "image/jpeg" })));
    await t.run(async (ctx: any) => ctx.db.patch("checks", id, { photoId: photo }));
    await t.mutation(api.household.deleteHome, { home: homeId });
    expect(await t.query(api.household.mine, {})).toBeNull();
    const left = await t.run(async (ctx: any) => ({
      checks: await ctx.db.query("checks").take(5),
      sets: await ctx.db.query("sets").take(5),
      homes: await ctx.db.query("homes").take(5),
    }));
    expect(left.checks).toHaveLength(0);
    expect(left.sets).toHaveLength(0);
    expect(left.homes).toHaveLength(0);
  });

  it("removing an editor cancels active checks and revokes passes", async () => {
    const { t, homeId } = await setup();
    const { token } = await t.mutation(api.household.invite, { home: homeId });
    const asEditor = t.withIdentity({ subject: "editor_1" });
    await asEditor.mutation(api.household.join, { token });
    await t.mutation(api.household.approve, { home: homeId, sub: "editor_1" });
    const id = await t.mutation(api.checks.create, { branchSlug: "sweetgreen-georgetown", requestId: "d" });
    await t.run(async (ctx: any) => {
      await ctx.db.patch("checks", id, { stage: "review", endedAt: Date.now() });
      await ctx.db.insert("passes", { check: id, tokenHash: "hash2", expiresAt: Date.now() + 3_600_000 });
    });
    await t.mutation(api.household.remove, { home: homeId, sub: "editor_1" });
    const got = await t.query(api.checks.get, { id });
    expect(got.stage).toBe("cancelled");
    const passes = await t.run(async (ctx: any) => ctx.db.query("passes").take(5));
    expect(passes[0].revokedAt).toBeTypeOf("number");
  });
});
