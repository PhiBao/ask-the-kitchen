import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const target = v.union(
  v.literal("milk"),
  v.literal("egg"),
  v.literal("fish"),
  v.literal("crustacean shellfish"),
  v.literal("tree nuts"),
  v.literal("peanut"),
  v.literal("wheat"),
  v.literal("soy"),
  v.literal("sesame"),
  v.literal("gluten"),
);
const targets = v.array(target);

const menuItem = v.object({
  id: v.number(),
  label: v.string(),
  snippet: v.string(),
  hints: v.array(v.string()),
});

const question = v.object({
  id: v.string(),
  item: v.number(),
  axis: v.union(v.literal("ingredients"), v.literal("equipment")),
  text: v.string(),
  targets,
});

export default defineSchema({
  homes: defineTable({
    ownerSub: v.string(),
    createdAt: v.number(),
    savingAllowed: v.boolean(),
  }).index("by_ownerSub", ["ownerSub"]),

  members: defineTable({
    home: v.id("homes"),
    sub: v.string(),
    role: v.union(v.literal("owner"), v.literal("editor")),
  })
    .index("by_home_sub", ["home", "sub"])
    .index("by_sub", ["sub"]),

  invites: defineTable({
    home: v.id("homes"),
    tokenHash: v.string(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
  }).index("by_tokenHash", ["tokenHash"]),

  requests: defineTable({
    home: v.id("homes"),
    sub: v.string(),
    expiresAt: v.number(),
  }).index("by_home_sub", ["home", "sub"]),

  sets: defineTable({
    home: v.id("homes"),
    slot: v.number(),
    targets,
    consentedAt: v.number(),
    revision: v.number(),
  }).index("by_home", ["home"]),

  branches: defineTable({
    slug: v.string(),
    name: v.string(),
    address: v.string(),
    timezone: v.string(),
    menuUrl: v.optional(v.string()),
    publicSourceUrl: v.string(),
    rehearsal: v.optional(v.boolean()),
  }).index("by_slug", ["slug"]),

  grants: defineTable({
    branch: v.id("branches"),
    privateE164: v.string(),
    role: v.string(),
    slotStart: v.number(),
    slotEnd: v.number(),
    writtenRef: v.string(),
    allowPrivateCapture: v.boolean(),
    allowTableShare: v.boolean(),
    revokedAt: v.optional(v.number()),
    consumedAt: v.optional(v.number()),
  }).index("by_branch_slotStart", ["branch", "slotStart"]),

  suppressions: defineTable({
    numberHash: v.string(),
    at: v.number(),
  }).index("by_numberHash", ["numberHash"]),

  permits: defineTable({
    home: v.id("homes"),
    grant: v.id("grants"),
    operatorSub: v.string(),
    expiresAt: v.number(),
  }).index("by_home_grant", ["home", "grant"]),

  checks: defineTable({
    home: v.id("homes"),
    branch: v.id("branches"),
    creatorSub: v.string(),
    revision: v.number(),
    stage: v.string(),
    sourceKind: v.union(v.literal("photo"), v.literal("url")),
    sourceRef: v.optional(v.string()),
    photoId: v.optional(v.id("_storage")),
    menu: v.array(menuItem),
    chosen: v.array(v.number()),
    targets,
    questions: v.array(question),
    branchMatchedAt: v.optional(v.number()),
    branchMatchStatus: v.optional(v.string()),
    grant: v.optional(v.id("grants")),
    approvedAt: v.optional(v.number()),
    captureConsentAt: v.optional(v.number()),
    stopCode: v.optional(v.string()),
    audioId: v.optional(v.id("_storage")),
    endedAt: v.optional(v.number()),
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    sharingConsent: v.optional(v.boolean()),
  })
    .index("by_home_created", ["home", "createdAt"])
    .index("by_expiresAt", ["expiresAt"])
    .index("by_endedAt", ["endedAt"])
    .index("by_branch_created", ["branch", "createdAt"]),

  turns: defineTable({
    check: v.id("checks"),
    seq: v.number(),
    questionId: v.optional(v.string()),
    speaker: v.string(),
    finalText: v.string(),
    startMs: v.number(),
    endMs: v.number(),
  }).index("by_check_seq", ["check", "seq"]),

  evidence: defineTable({
    check: v.id("checks"),
    questionId: v.string(),
    turnIds: v.array(v.number()),
    quote: v.optional(v.string()),
    state: v.string(),
    reviewedBy: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
  }).index("by_check_question", ["check", "questionId"]),

  jobs: defineTable({
    check: v.id("checks"),
    attemptId: v.string(),
    revision: v.number(),
    state: v.string(),
    leaseUntil: v.number(),
    lastSeq: v.number(),
    consentAt: v.optional(v.number()),
    workerClaimedAt: v.optional(v.number()),
  })
    .index("by_attemptId", ["attemptId"])
    .index("by_check", ["check"]),

  events: defineTable({
    attemptId: v.string(),
    seq: v.number(),
    kind: v.string(),
    digest: v.string(),
    at: v.number(),
  }).index("by_attempt_seq", ["attemptId", "seq"]),

  passes: defineTable({
    check: v.id("checks"),
    tokenHash: v.string(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_check", ["check"])
    .index("by_expiresAt", ["expiresAt"]),

  releases: defineTable({
    check: v.id("checks"),
    releaseRef: v.string(),
    approvedFields: v.array(v.string()),
    snapshot: v.string(),
    excerptAudioId: v.optional(v.id("_storage")),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_check", ["check"])
    .index("by_expiresAt", ["expiresAt"])
    .index("by_releaseRef", ["releaseRef"]),

  budgets: defineTable({
    key: v.string(),
    count: v.number(),
    reservedCents: v.number(),
    periodEnd: v.number(),
  }).index("by_key", ["key"]),

  operations: defineTable({
    scope: v.string(),
    requestId: v.string(),
    resultId: v.optional(v.string()),
    stage: v.string(),
  }).index("by_scope_request", ["scope", "requestId"]),

  nonces: defineTable({
    nonce: v.string(),
    expiresAt: v.number(),
  }).index("by_nonce", ["nonce"]),

  anonReservations: defineTable({
    key: v.string(),
    count: v.number(),
    expiresAt: v.number(),
  }).index("by_key", ["key"]),

  cleanupQueue: defineTable({
    storageId: v.id("_storage"),
    kind: v.string(),
    attempts: v.number(),
    nextAt: v.number(),
  }).index("by_nextAt", ["nextAt"]),
});
