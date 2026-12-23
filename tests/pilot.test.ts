import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";

process.env.WORKOS_CLIENT_ID ??= "client_test_fixture";

const modules = import.meta.glob("../convex/**/*.ts");

async function setup() {
  const t = convexTest(schema, modules).withIdentity({ subject: "owner_1" });
  const homeId = await t.mutation(api.household.create, {
    adultConfirm: true,
    collectionOptIn: true,
    sharingConsent: true,
  });
  await t.mutation(internal.pilot.seedDemo, {});
  return { t, homeId };
}

describe("pilot gates and budgets", () => {
  it("creates a check idempotently per requestId", async () => {
    const { t } = await setup();
    const a = await t.mutation(api.checks.create, { branchSlug: "sweetgreen-georgetown", requestId: "r1" });
    const b = await t.mutation(api.checks.create, { branchSlug: "sweetgreen-georgetown", requestId: "r1" });
    expect(a).toBe(b);
    const c = await t.mutation(api.checks.create, { branchSlug: "chipotle-dupont", requestId: "r2" });
    expect(c).not.toBe(a);
  });

  it("select builds six questions and stale revision fails", async () => {
    const { t } = await setup();
    const id = await t.mutation(api.checks.create, { branchSlug: "sweetgreen-georgetown", requestId: "s1" });
    const menu = [
      { id: 1, label: "Pad Thai", snippet: "sauce", hints: ["sauce"] },
      { id: 2, label: "Fries", snippet: "fried", hints: ["fryer"] },
      { id: 3, label: "Salad", snippet: "dressing", hints: [] },
    ];
    const res = await t.mutation(api.checks.select, {
      id,
      revision: 1,
      menu,
      chosen: [1, 2, 3],
      targets: ["peanut", "gluten"],
    });
    expect(res.revision).toBe(2);
    const got = await t.query(api.checks.get, { id });
    expect(got.questions).toHaveLength(6);
    expect(got.stage).toBe("review");
    await expect(
      t.mutation(api.checks.select, { id, revision: 1, chosen: [1], targets: ["egg"] }),
    ).rejects.toThrow(/stale/);
  });

  it("budget meter stops at the call ceiling", async () => {
    const { t } = await setup();
    for (let i = 0; i < 30; i++) {
      await t.mutation(internal.budget.reserve, { kind: "calls", cents: 13, units: 1 });
    }
    await expect(
      t.mutation(internal.budget.reserve, { kind: "calls", cents: 13, units: 1 }),
    ).rejects.toThrow(/limit/);
    const counters = await t.query(internal.budget.counters, {});
    expect(counters.calls).toBe(30);
  });

  it("cross-home check access is hidden", async () => {
    const { t } = await setup();
    const id = await t.mutation(api.checks.create, { branchSlug: "sweetgreen-georgetown", requestId: "x1" });
    const asOther = t.withIdentity({ subject: "stranger" });
    expect(await asOther.query(api.checks.get, { id })).toBeNull();
    // Malformed or unknown ids from the URL return null instead of throwing into the error boundary.
    expect(await t.query(api.checks.get, { id: "not-a-real-check-id" })).toBeNull();
    expect(await t.query(api.checks.get, { id: "jh00000000000000000000000000000000" })).toBeNull();
  });
});
