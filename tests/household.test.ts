import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import { sha256Hex } from "../convex/signature";
import { randomToken } from "../convex/access";

process.env.WORKOS_CLIENT_ID ??= "client_test_fixture";
const modules = import.meta.glob("../convex/**/*.ts");

async function setupHome() {
  const t = convexTest(schema, modules);
  const owner = t.withIdentity({ subject: "owner_1" });
  const home = await owner.mutation(api.household.create, {
    adultConfirm: true,
    collectionOptIn: true,
    sharingConsent: true,
  });
  return { t, owner, home };
}

describe("household collaboration", () => {
  it("invite is single-use, joins as a pending request, and needs owner approval", async () => {
    const { t, owner, home } = await setupHome();
    const { token } = await owner.mutation(api.household.invite, { home });
    const editor = t.withIdentity({ subject: "editor_1" });
    const res = await editor.mutation(api.household.join, { token });
    expect(res.pending).toBe(true);
    expect(await editor.query(api.household.mine, {})).toBeNull();

    // Same token cannot be used by a second person.
    const other = t.withIdentity({ subject: "other_1" });
    await expect(other.mutation(api.household.join, { token })).rejects.toThrow(/invalid/);

    const ownerView = await owner.query(api.household.mine, {});
    expect(ownerView.pendingRequests).toEqual(["editor_1"]);
    await owner.mutation(api.household.approve, { home, sub: "editor_1" });
    const mine = await editor.query(api.household.mine, {});
    expect(mine.homeId).toBe(home);
    expect(mine.role).toBe("editor");
    expect(mine.members.map((m: any) => [m.sub, m.role]).sort()).toEqual([["editor_1", "editor"], ["owner_1", "owner"]]);
  });

  it("editors cannot invite, approve, remove or delete the household", async () => {
    const { t, owner, home } = await setupHome();
    const { token } = await owner.mutation(api.household.invite, { home });
    const editor = t.withIdentity({ subject: "editor_1" });
    await editor.mutation(api.household.join, { token });
    await owner.mutation(api.household.approve, { home, sub: "editor_1" });

    await expect(editor.mutation(api.household.invite, { home })).rejects.toThrow(/forbidden/);
    await expect(editor.mutation(api.household.remove, { home, sub: "owner_1" })).rejects.toThrow(/forbidden/);
    await expect(editor.mutation(api.household.deleteHome, { home })).rejects.toThrow(/forbidden/);
    await expect(editor.mutation(api.household.leave, { home })).resolves.toMatchObject({ ok: true });
    expect(await editor.query(api.household.mine, {})).toBeNull();
  });

  it("removing an editor clears membership, cancels active checks and revokes passes", async () => {
    const { t, owner, home } = await setupHome();
    const { token } = await owner.mutation(api.household.invite, { home });
    const editor = t.withIdentity({ subject: "editor_1" });
    await editor.mutation(api.household.join, { token });
    await owner.mutation(api.household.approve, { home, sub: "editor_1" });

    const now = Date.now();
    const ids = await t.run(async (ctx: any) => {
      const branch = await ctx.db.insert("branches", {
        slug: "b1", name: "Test Kitchen", address: "1 Test St", timezone: "UTC", publicSourceUrl: "https://example.com/menu",
      });
      const check = await ctx.db.insert("checks", {
        home, branch, creatorSub: "owner_1", revision: 1, stage: "scheduled", sourceKind: "url",
        menu: [], chosen: [], targets: [], questions: [], expiresAt: now + 86_400_000, createdAt: now, updatedAt: now,
      });
      await ctx.db.insert("passes", {
        check, tokenHash: await sha256Hex("some-pass-token-1234567890"), expiresAt: now + 3_600_000,
      });
      return { branch, check };
    });

    await owner.mutation(api.household.remove, { home, sub: "editor_1" });
    expect(await editor.query(api.household.mine, {})).toBeNull();
    const state = await t.run(async (ctx: any) => ({
      check: await ctx.db.get("checks", ids.check),
      passes: await ctx.db.query("passes").collect(),
    }));
    expect(state.check.stage).toBe("cancelled");
    expect(state.passes[0].revokedAt).toBeTypeOf("number");
  });

  it("approving an expired or missing request is rejected", async () => {
    const { t, owner, home } = await setupHome();
    await t.run(async (ctx: any) => {
      await ctx.db.insert("requests", { home, sub: "late_1", expiresAt: Date.now() - 1000 });
    });
    await expect(owner.mutation(api.household.approve, { home, sub: "late_1" })).rejects.toThrow(/notFound/);
    await expect(owner.mutation(api.household.approve, { home, sub: "nobody" })).rejects.toThrow(/notFound/);
  });

  it("the last owner cannot be removed by another owner", async () => {
    const { t, owner, home } = await setupHome();
    // Insert a second owner directly to exercise the last-owner guard.
    await t.run(async (ctx: any) => {
      await ctx.db.insert("members", { home, sub: "owner_2", role: "owner" });
    });
    const second = t.withIdentity({ subject: "owner_2" });
    await expect(second.mutation(api.household.remove, { home, sub: "owner_1" })).resolves.toMatchObject({ ok: true });
    await expect(second.mutation(api.household.remove, { home, sub: "owner_2" })).rejects.toThrow(/invalid/);
    void owner;
  });
});

// Keep the randomToken import honest: invite tokens are URL-safe fragments.
describe("invite token shape", () => {
  it("is URL-safe and never contains fragment delimiters", () => {
    const token = randomToken(16);
    expect(token).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(token).not.toMatch(/[#?&/=\s]/);
  });
});
