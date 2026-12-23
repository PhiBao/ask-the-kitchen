import { convexTest } from "convex-test";
import { afterEach, describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { sha256Hex } from "../convex/signature";

process.env.WORKOS_CLIENT_ID ??= "client_test_fixture";

const modules = import.meta.glob("../convex/**/*.ts");

function daytimeZone(): string {
  const zones = [
    "America/New_York", "America/Los_Angeles", "UTC", "Asia/Tokyo", "Pacific/Honolulu",
    "Europe/London", "Asia/Kolkata", "Australia/Sydney", "Pacific/Auckland",
  ];
  for (const tz of zones) {
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hour12: false }).format(new Date()));
    if (h >= 10 && h < 17) return tz;
  }
  return "UTC";
}

let saved: Record<string, string | undefined> = {};

function setPilotEnv() {
  saved = {
    PILOT_ENABLED: process.env.PILOT_ENABLED,
    PILOT_OPERATOR_SUB: process.env.PILOT_OPERATOR_SUB,
    WORKER_URL: process.env.WORKER_URL,
    WORKER_SHARED_SECRET: process.env.WORKER_SHARED_SECRET,
  };
  process.env.PILOT_ENABLED = "true";
  process.env.PILOT_OPERATOR_SUB = "owner_1";
  process.env.WORKER_URL = "http://127.0.0.1:9";
  process.env.WORKER_SHARED_SECRET = "test-shared-secret-not-a-real-key";
}

function restorePilotEnv() {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

afterEach(() => restorePilotEnv());

async function setup() {
  setPilotEnv();
  const t = convexTest(schema, modules).withIdentity({ subject: "owner_1" });
  const homeId = await t.mutation(api.household.create, {
    adultConfirm: true,
    collectionOptIn: true,
    sharingConsent: true,
  });
  const now = Date.now();
  await t.mutation(internal.pilot.enrollBranch, {
    slug: "b1",
    name: "Test Kitchen",
    address: "1044 Wisconsin Ave NW, Washington, DC 20007",
    timezone: daytimeZone(),
    menuUrl: "https://example.com/menu",
    publicSourceUrl: "https://example.com/menu",
  });
  const grant = await t.mutation(internal.pilot.enrollGrant, {
    slug: "b1",
    privateE164: "+12025550101",
    role: "dining room manager",
    slotStart: now - 60_000,
    slotEnd: now + 3_600_000,
    writtenRef: "synthetic-ref",
    allowPrivateCapture: true,
    allowTableShare: true,
  });
  await t.mutation(internal.pilot.permit, { home: homeId, slug: "b1", operatorSub: "owner_1" });
  const id = await t.mutation(api.checks.create, { branchSlug: "b1", requestId: "c1" });
  await t.mutation(internal.menus.commitMenu, {
    id,
    revision: 1,
    menu: [
      { id: 1, label: "Pad Thai", snippet: "tamarind sauce", hints: ["sauce"] },
      { id: 2, label: "Fries", snippet: "fried", hints: ["fryer"] },
    ],
    branchMatchStatus: "matched",
    placeName: null,
  });
  const sel = await t.mutation(api.checks.select, {
    id,
    revision: 2,
    chosen: [1],
    targets: ["peanut"],
  });
  return { t, id, revision: sel.revision, grant, homeId };
}

async function ev(t: any, attemptId: string, seq: number, kind: string, payload: any) {
  const digest = await sha256Hex(JSON.stringify(payload));
  return t.mutation(internal.jobs.recordEvent, { attemptId, seq, kind, payload, digest });
}

const WAV = (() => {
  const bytes = new Uint8Array(64);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x57, 0x41, 0x56, 0x45], 8);
  return bytes;
})();

async function authorize(t: any, id: any, revision: number, grant: any, requestId = "req-1") {
  return t.mutation(api.checks.authorize, {
    id,
    revision,
    grant,
    requestId,
    sharingConsent: true,
  });
}

describe("dispatch gating", () => {
  it("authorize is forbidden when pilot is disabled", async () => {
    const { t, id, revision, grant } = await setup();
    process.env.PILOT_ENABLED = "false";
    await expect(authorize(t, id, revision, grant)).rejects.toThrow(/forbidden/);
  });

  it("authorize is idempotent, creates one job, and claim works exactly once", async () => {
    const { t, id, revision, grant } = await setup();
    const attemptId = await authorize(t, id, revision, grant);
    const again = await authorize(t, id, revision, grant);
    expect(again).toBe(attemptId);
    const claim = await t.mutation(internal.jobs.claim, { attemptId });
    expect(claim.ok).toBe(true);
    expect(claim.destination).toBe("+12025550101");
    expect(claim.questions).toHaveLength(2);
    const second = await t.mutation(internal.jobs.claim, { attemptId });
    expect(second.ok).toBe(false);
  });

  it("authorize rejects stale revision and revoked grant", async () => {
    const { t, id, revision, grant } = await setup();
    await expect(authorize(t, id, revision + 1, grant)).rejects.toThrow(/stale/);
    await t.mutation(internal.pilot.revokeGrant, { slug: "b1" });
    await expect(authorize(t, id, revision, grant, "req-2")).rejects.toThrow(/invalid/);
  });

  it("suppressed number blocks authorization", async () => {
    const { t, id, revision, grant } = await setup();
    await t.mutation(internal.pilot.suppress, { e164: "+12025550101" });
    await expect(authorize(t, id, revision, grant)).rejects.toThrow(/invalid/);
  });

  it("events before consent are rejected, duplicates idempotent, gaps rejected", async () => {
    const { t, id, revision, grant } = await setup();
    const attemptId = await authorize(t, id, revision, grant);
    await t.mutation(internal.jobs.claim, { attemptId });
    expect((await ev(t, attemptId, 1, "dialing", {})).ok).toBe(true);
    expect((await ev(t, attemptId, 1, "dialing", {})).duplicate).toBe(true);
    expect((await ev(t, attemptId, 1, "dialing", { x: 1 })).code).toBe("mismatch");
    expect((await ev(t, attemptId, 3, "answered", {})).code).toBe("gap");
    expect((await ev(t, attemptId, 2, "turn", { text: "too early", speaker: "staff" })).code).toBe("consentRequired");
    expect((await ev(t, attemptId, 2, "answered", {})).ok).toBe(true);
  });

  it("complete flow stores turn and audio, sets indexing", async () => {
    const { t, id, revision, grant } = await setup();
    const attemptId = await authorize(t, id, revision, grant);
    await t.mutation(internal.jobs.claim, { attemptId });
    expect((await ev(t, attemptId, 1, "dialing", {})).ok).toBe(true);
    expect((await ev(t, attemptId, 2, "answered", {})).ok).toBe(true);
    expect((await ev(t, attemptId, 3, "consent", { decision: "consented" })).ok).toBe(true);
    expect((await ev(t, attemptId, 4, "question", { index: 0, questionId: "q1-ingredients" })).ok).toBe(true);
    expect(
      (await ev(t, attemptId, 5, "turn", {
        questionId: "q1-ingredients",
        speaker: "staff",
        text: "The sauce contains peanut.",
        startMs: 100,
        endMs: 900,
        usable: true,
      })).ok,
    ).toBe(true);
    const storageId = await t.run((ctx: any) => ctx.storage.store(new Blob([WAV], { type: "audio/wav" })));
    expect((await t.mutation(internal.jobs.attachAudio, { attemptId, storageId })).ok).toBe(true);
    expect((await ev(t, attemptId, 6, "ended", { reason: "complete" })).ok).toBe(true);
    const got = await t.query(api.checks.get, { id });
    expect(got.stage).toBe("indexing");
    expect(got.hasAudio).toBe(true);
    expect(got.turns).toHaveLength(1);
    expect(got.turns[0]!.finalText).toBe("The sauce contains peanut.");
    // duplicate audio upload rejected and deleted
    const storage2 = await t.run((ctx: any) => ctx.storage.store(new Blob([WAV], { type: "audio/wav" })));
    const dup = await t.mutation(internal.jobs.attachAudio, { attemptId, storageId: storage2 });
    expect(dup.ok).toBe(false);
  });

  it("withdrawal wipes turns and audio, suppresses the line, revokes passes", async () => {
    const { t, id, revision, grant } = await setup();
    const attemptId = await authorize(t, id, revision, grant);
    await t.mutation(internal.jobs.claim, { attemptId });
    await ev(t, attemptId, 1, "dialing", {});
    await ev(t, attemptId, 2, "answered", {});
    await ev(t, attemptId, 3, "consent", { decision: "consented" });
    await ev(t, attemptId, 4, "turn", { questionId: "q1-ingredients", speaker: "staff", text: "contains peanut", startMs: 0, endMs: 500, usable: true });
    const storageId = await t.run((ctx: any) => ctx.storage.store(new Blob([WAV], { type: "audio/wav" })));
    await t.mutation(internal.jobs.attachAudio, { attemptId, storageId });
    expect((await ev(t, attemptId, 5, "ended", { reason: "withdrawn" })).ok).toBe(true);
    const got = await t.query(api.checks.get, { id });
    expect(got.stage).toBe("withdrawn");
    expect(got.turns).toHaveLength(0);
    expect(got.hasAudio).toBe(false);
    expect(await t.query(internal.pilot.isSuppressed, { e164: "+12025550101" })).toBe(true);
    // further events rejected
    expect((await ev(t, attemptId, 6, "turn", { text: "late" })).ok).toBe(false);
  });

  it("decline ends as refused and status reports stop", async () => {
    const { t, id, revision, grant } = await setup();
    const attemptId = await authorize(t, id, revision, grant);
    await t.mutation(internal.jobs.claim, { attemptId });
    await ev(t, attemptId, 1, "dialing", {});
    await ev(t, attemptId, 2, "answered", {});
    expect((await ev(t, attemptId, 3, "consent", { decision: "declined" })).ok).toBe(true);
    const got = await t.query(api.checks.get, { id });
    expect(got.stage).toBe("refused");
    const st = await t.mutation(internal.jobs.status, { attemptId });
    expect(st.stop).toBe(true);
  });

  it("owner cancel stops the job and status says stop", async () => {
    const { t, id, revision, grant } = await setup();
    const attemptId = await authorize(t, id, revision, grant);
    await t.mutation(internal.jobs.claim, { attemptId });
    await t.mutation(api.checks.cancel, { id });
    const st = await t.mutation(internal.jobs.status, { attemptId });
    expect(st.stop).toBe(true);
    expect((await t.query(api.checks.get, { id })).stage).toBe("cancelled");
  });
});
