import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

process.env.WORKOS_CLIENT_ID ??= "client_test_fixture";

const modules = import.meta.glob("../convex/**/*.ts");

function testClient(subject?: string) {
  const t = convexTest(schema, modules);
  return subject ? t.withIdentity({ subject }) : t;
}

describe("household access", () => {
  it("creates a home only with all consents", async () => {
    const t = testClient("user_a");
    await expect(
      t.mutation(api.household.create, {
        adultConfirm: true,
        collectionOptIn: true,
        sharingConsent: false,
      }),
    ).rejects.toThrow(/consentRequired/);
    const homeId = await t.mutation(api.household.create, {
      adultConfirm: true,
      collectionOptIn: true,
      sharingConsent: true,
    });
    const mine = await t.query(api.household.mine, {});
    expect(mine?.homeId).toBe(homeId);
    expect(mine?.role).toBe("owner");
    expect(mine?.savingAllowed).toBe(true);
  });

  it("anonymous cannot read or create", async () => {
    const t = testClient();
    expect(await t.query(api.household.mine, {})).toBeNull();
    await expect(
      t.mutation(api.household.create, {
        adultConfirm: true,
        collectionOptIn: true,
        sharingConsent: true,
      }),
    ).rejects.toThrow(/unauthenticated/);
  });

  it("cross-home access is denied and editor cannot invite", async () => {
    const t = testClient("user_a");
    const homeId = await t.mutation(api.household.create, {
      adultConfirm: true,
      collectionOptIn: true,
      sharingConsent: true,
    });
    await t.mutation(api.household.saveSet, {
      home: homeId,
      slot: 1,
      targets: ["peanut"],
      sharingConsent: true,
    });

    const other = testClient("user_b");
    // Separate convex-test instances have separate DBs; use same instance with new identity.
    const asB = t.withIdentity({ subject: "user_b" });
    await expect(
      asB.mutation(api.household.saveSet, {
        home: homeId,
        slot: 2,
        targets: ["egg"],
        sharingConsent: true,
      }),
    ).rejects.toThrow(/forbidden/);
    expect(await asB.query(api.household.mine, {})).toBeNull();
    void other;
  });

  it("invite then join requires owner approval", async () => {
    const t = testClient("owner_1");
    const homeId = await t.mutation(api.household.create, {
      adultConfirm: true,
      collectionOptIn: true,
      sharingConsent: true,
    });
    const { token } = await t.mutation(api.household.invite, { home: homeId });
    const asGuest = t.withIdentity({ subject: "guest_1" });
    await asGuest.mutation(api.household.join, { token });
    // Not yet a member.
    expect(await asGuest.query(api.household.mine, {})).toBeNull();
    await t.mutation(api.household.approve, { home: homeId, sub: "guest_1" });
    const mine = await asGuest.query(api.household.mine, {});
    expect(mine?.role).toBe("editor");
    // Editor cannot invite or create passes (invite is owner-only).
    await expect(asGuest.mutation(api.household.invite, { home: homeId })).rejects.toThrow(/forbidden/);
  });
});
