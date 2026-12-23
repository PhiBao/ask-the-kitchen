import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { addressTokensMatch, pickMatchingPlace } from "../convex/providers";
import { normalizeExtraction } from "../convex/model";

process.env.WORKOS_CLIENT_ID ??= "client_test_fixture";

const modules = import.meta.glob("../convex/**/*.ts");

describe("branch identity matching", () => {
  it("accepts a candidate whose address contains the registered street tokens", () => {
    expect(addressTokensMatch("3333 M St NW, Washington, DC 20007", "Sweetgreen, 3333 M St NW, Washington, DC 20007")).toBe(true);
  });
  it("rejects the wrong street or missing number", () => {
    expect(addressTokensMatch("3333 M St NW, Washington, DC 20007", "Chipotle, 1300 Connecticut Ave NW, Washington, DC 20036")).toBe(false);
  });
  it("skips permanently closed places", () => {
    const items = [
      { address: "3333 M St NW, Washington, DC 20007", permanentlyClosed: true },
      { address: "3333 M St NW, Washington, DC 20007", permanentlyClosed: false, name: "Open one" },
    ];
    const picked = pickMatchingPlace(items, "3333 M St NW, Washington, DC 20007");
    expect(picked?.name).toBe("Open one");
  });
  it("returns null when nothing matches", () => {
    expect(pickMatchingPlace([{ address: "1 Nowhere Ave" }], "3333 M St NW, Washington, DC 20007")).toBeNull();
  });
});

describe("menu extraction normalization", () => {
  it("drops URL labels, dedupes, caps at 10 and assigns sequential ids", () => {
    const raw = {
      complete: true,
      dishes: [
        { label: "Pad Thai", snippet: "rice noodles", hints: ["Sauce", "fryer"] },
        { label: "pad thai", snippet: "dup", hints: [] },
        { label: "See www.evil.example", snippet: "x", hints: [] },
        ...Array.from({ length: 12 }, (_, i) => ({ label: `Dish ${i}`, snippet: "s", hints: [] })),
      ],
    };
    const items = normalizeExtraction(raw);
    expect(items.length).toBeLessThanOrEqual(10);
    expect(items[0]).toEqual({ id: 1, label: "Pad Thai", snippet: "rice noodles", hints: ["sauce", "fryer"] });
    expect(items.every((d, i) => d.id === i + 1)).toBe(true);
    expect(items.some((d) => d.label.includes("www."))).toBe(false);
  });
});

describe("menu commit guards", () => {
  it("commitMenu ignores a stale revision and applies a fresh one", async () => {
    const t = convexTest(schema, modules).withIdentity({ subject: "owner_1" });
    await t.mutation(api.household.create, { adultConfirm: true, collectionOptIn: true, sharingConsent: true });
    await t.mutation(internal.pilot.seedDemo, {});
    const id = await t.mutation(api.checks.create, { branchSlug: "sweetgreen-georgetown", requestId: "m1" });
    await t.mutation(internal.menus.commitMenu, {
      id,
      revision: 99,
      menu: [{ id: 1, label: "X", snippet: "", hints: [] }],
      branchMatchStatus: "matched",
      placeName: null,
    });
    let got = await t.query(api.checks.get, { id });
    expect(got.menu).toHaveLength(0);
    await t.mutation(internal.menus.commitMenu, {
      id,
      revision: 1,
      menu: [{ id: 1, label: "Pad Thai", snippet: "sauce", hints: [] }],
      branchMatchStatus: "matched",
      placeName: null,
    });
    got = await t.query(api.checks.get, { id });
    expect(got.menu).toHaveLength(1);
    expect(got.stage).toBe("review");
    expect(got.branchMatchStatus).toBe("matched");
  });

  it("analyze rejects unauthorized and unauthenticated callers without calling providers", async () => {
    const t = convexTest(schema, modules).withIdentity({ subject: "owner_1" });
    await t.mutation(api.household.create, { adultConfirm: true, collectionOptIn: true, sharingConsent: true });
    await t.mutation(internal.pilot.seedDemo, {});
    const id = await t.mutation(api.checks.create, { branchSlug: "sweetgreen-georgetown", requestId: "m2" });
    const asOther = t.withIdentity({ subject: "stranger" });
    const r1 = await asOther.action(api.menus.analyze, { id, revision: 1 });
    expect(r1).toEqual({ ok: false, code: "forbidden" });
    const r2 = await t.action(api.menus.analyze, { id, revision: 5 });
    expect(r2).toEqual({ ok: false, code: "stale" });
  });
});
