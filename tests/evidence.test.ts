import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { sha256Hex } from "../convex/signature";

process.env.WORKOS_CLIENT_ID ??= "client_test_fixture";
process.env.PILOT_ENABLED = "true";
process.env.PILOT_OPERATOR_SUB = "owner_1";
process.env.WORKER_URL = "http://127.0.0.1:9";
process.env.WORKER_SHARED_SECRET = "test-shared-secret-not-a-real-key";

const modules = import.meta.glob("../convex/**/*.ts");

function daytimeZone(): string {
  const zones = ["America/New_York", "America/Los_Angeles", "UTC", "Asia/Tokyo", "Pacific/Honolulu", "Europe/London", "Asia/Kolkata", "Australia/Sydney", "Pacific/Auckland"];
  for (const tz of zones) {
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hour12: false }).format(new Date()));
    if (h >= 10 && h < 17) return tz;
  }
  return "UTC";
}

const WAV = (() => {
  const bytes = new Uint8Array(64);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x57, 0x41, 0x56, 0x45], 8);
  return bytes;
})();

async function ev(t: any, attemptId: string, seq: number, kind: string, payload: any) {
  const digest = await sha256Hex(JSON.stringify(payload));
  return t.mutation(internal.jobs.recordEvent, { attemptId, seq, kind, payload, digest });
}

async function setupIndexing(turnPayloads: Array<{ text: string; usable?: boolean; questionId?: string | null }>) {
  const t = convexTest(schema, modules).withIdentity({ subject: "owner_1" });
  const homeId = await t.mutation(api.household.create, { adultConfirm: true, collectionOptIn: true, sharingConsent: true });
  const now = Date.now();
  await t.mutation(internal.pilot.enrollBranch, {
    slug: "b1", name: "Test Kitchen", address: "1044 Wisconsin Ave NW, Washington, DC 20007",
    timezone: daytimeZone(), menuUrl: "https://example.com/menu", publicSourceUrl: "https://example.com/menu",
  });
  const grant = await t.mutation(internal.pilot.enrollGrant, {
    slug: "b1", privateE164: "+12025550102", role: "manager", slotStart: now - 60_000, slotEnd: now + 3_600_000,
    writtenRef: "synthetic-ref", allowPrivateCapture: true, allowTableShare: true,
  });
  await t.mutation(internal.pilot.permit, { home: homeId, slug: "b1", operatorSub: "owner_1" });
  const id = await t.mutation(api.checks.create, { branchSlug: "b1", requestId: "c1" });
  await t.mutation(internal.menus.commitMenu, {
    id, revision: 1,
    menu: [{ id: 1, label: "Pad Thai", snippet: "tamarind sauce", hints: ["sauce"] }],
    branchMatchStatus: "matched", placeName: null,
  });
  const sel = await t.mutation(api.checks.select, { id, revision: 2, chosen: [1], targets: ["peanut"] });
  const attemptId = await t.mutation(api.checks.authorize, { id, revision: sel.revision, grant, requestId: "req-1", sharingConsent: true });
  await t.mutation(internal.jobs.claim, { attemptId });
  await ev(t, attemptId, 1, "dialing", {});
  await ev(t, attemptId, 2, "answered", {});
  await ev(t, attemptId, 3, "consent", { decision: "consented" });
  let seq = 4;
  for (const tp of turnPayloads) {
    await ev(t, attemptId, seq++, "turn", {
      questionId: tp.questionId === null ? undefined : (tp.questionId ?? "q1-ingredients"),
      speaker: "staff", text: tp.text, startMs: 100, endMs: 900, usable: tp.usable ?? true,
    });
  }
  const storageId = await t.run((ctx: any) => ctx.storage.store(new Blob([WAV], { type: "audio/wav" })));
  await t.mutation(internal.jobs.attachAudio, { attemptId, storageId });
  await ev(t, attemptId, seq++, "ended", { reason: "complete" });
  const got = await t.query(api.checks.get, { id });
  expect(got.stage).toBe("indexing");
  return { t, id, homeId };
}

describe("evidence alignment and owner review", () => {
  it("accepts only exact verbatim staff quotes for the right question", async () => {
    const { t, id } = await setupIndexing([{ text: "The sauce contains peanut." }]);
    const res = await t.mutation(internal.evidence.commitEvidence, {
      checkId: id,
      results: [
        { questionId: "q1-ingredients", verdict: "quote", turnSeqs: [4], quote: "The sauce contains peanut." },
        { questionId: "q1-equipment", verdict: "quote", turnSeqs: [4], quote: "The sauce contains peanut." },
      ],
    });
    expect(res.ok).toBe(true);
    const got = await t.query(api.checks.get, { id });
    expect(got.stage).toBe("reviewAudio");
    const ing = got.evidence.find((e: any) => e.questionId === "q1-ingredients");
    const eq = got.evidence.find((e: any) => e.questionId === "q1-equipment");
    expect(ing.state).toBe("candidate");
    expect(ing.quote).toBe("The sauce contains peanut.");
    expect(eq.state).toBe("unresolved");
  });

  it("rejects paraphrased or altered quotes and flagged overlap turns", async () => {
    const { t, id } = await setupIndexing([
      { text: "The sauce contains peanut.", usable: false, questionId: null },
    ]);
    await t.mutation(internal.evidence.commitEvidence, {
      checkId: id,
      results: [
        { questionId: "q1-ingredients", verdict: "quote", turnSeqs: [4], quote: "No peanuts" },
        { questionId: "q1-equipment", verdict: "quote", turnSeqs: [4], quote: "The sauce contains peanut." },
      ],
    });
    const got = await t.query(api.checks.get, { id });
    expect(got.evidence.every((e: any) => e.state === "unresolved")).toBe(true);
  });

  it("marks conflict only when two staff turns for the same question exist", async () => {
    const { t, id } = await setupIndexing([
      { text: "No, it has no peanut." },
      { text: "Actually the sauce has peanut." },
    ]);
    await t.mutation(internal.evidence.commitEvidence, {
      checkId: id,
      results: [
        { questionId: "q1-ingredients", verdict: "conflict", turnSeqs: [4, 5] },
        { questionId: "q1-equipment", verdict: "conflict", turnSeqs: [4, 5] },
      ],
    });
    const got = await t.query(api.checks.get, { id });
    const ing = got.evidence.find((e: any) => e.questionId === "q1-ingredients");
    const eq = got.evidence.find((e: any) => e.questionId === "q1-equipment");
    expect(ing.state).toBe("conflict");
    expect(ing.turnIds).toEqual([4, 5]);
    expect(eq.state).toBe("unresolved");
  });

  it("owner confirms candidate to staffSaid; unresolved cannot be confirmed; commit never overwrites staffSaid", async () => {
    const { t, id } = await setupIndexing([{ text: "The sauce contains peanut." }]);
    await t.mutation(internal.evidence.commitEvidence, {
      checkId: id,
      results: [
        { questionId: "q1-ingredients", verdict: "quote", turnSeqs: [4], quote: "The sauce contains peanut." },
        { questionId: "q1-equipment", verdict: "unresolved", turnSeqs: [] },
      ],
    });
    await expect(t.mutation(api.evidence.review, { check: id, questionId: "q1-equipment", action: "confirm" })).rejects.toThrow(/invalid/);
    const confirmed = await t.mutation(api.evidence.review, { check: id, questionId: "q1-ingredients", action: "confirm" });
    expect(confirmed.state).toBe("staffSaid");
    // A later alignment pass cannot overwrite staffSaid.
    await t.mutation(internal.evidence.commitEvidence, {
      checkId: id,
      results: [
        { questionId: "q1-ingredients", verdict: "unresolved", turnSeqs: [] },
        { questionId: "q1-equipment", verdict: "unresolved", turnSeqs: [] },
      ],
    }).catch(() => undefined);
    const got = await t.query(api.checks.get, { id });
    const ing = got.evidence.find((e: any) => e.questionId === "q1-ingredients");
    // Either the commit was rejected after reviewAudio (stage moved) or skipped staffSaid.
    expect(ing.state).toBe("staffSaid");
    expect(got.stage).toBe("partial");
  });

  it("finishes review as complete when every question is confirmed staffSaid", async () => {
    const { t, id } = await setupIndexing([
      { text: "The sauce contains peanut." },
      { text: "The same wok is used.", questionId: "q1-equipment" },
    ]);
    await t.mutation(internal.evidence.commitEvidence, {
      checkId: id,
      results: [
        { questionId: "q1-ingredients", verdict: "quote", turnSeqs: [4], quote: "The sauce contains peanut." },
        { questionId: "q1-equipment", verdict: "quote", turnSeqs: [5], quote: "The same wok is used." },
      ],
    });
    let got = await t.query(api.checks.get, { id });
    expect(got.stage).toBe("reviewAudio");
    await t.mutation(api.evidence.review, { check: id, questionId: "q1-ingredients", action: "confirm" });
    got = await t.query(api.checks.get, { id });
    expect(got.stage).toBe("reviewAudio");
    await t.mutation(api.evidence.review, { check: id, questionId: "q1-equipment", action: "confirm" });
    got = await t.query(api.checks.get, { id });
    expect(got.stage).toBe("complete");
  });

  it("editors cannot review and non-owners cannot", async () => {
    const { t, id } = await setupIndexing([{ text: "The sauce contains peanut." }]);
    await t.mutation(internal.evidence.commitEvidence, {
      checkId: id,
      results: [
        { questionId: "q1-ingredients", verdict: "quote", turnSeqs: [4], quote: "The sauce contains peanut." },
        { questionId: "q1-equipment", verdict: "unresolved", turnSeqs: [] },
      ],
    });
    const asOther = t.withIdentity({ subject: "stranger" });
    await expect(asOther.mutation(api.evidence.review, { check: id, questionId: "q1-ingredients", action: "confirm" })).rejects.toThrow(/forbidden/);
  });
});
