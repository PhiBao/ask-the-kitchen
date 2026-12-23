export const TARGETS = [
  "milk",
  "egg",
  "fish",
  "crustacean shellfish",
  "tree nuts",
  "peanut",
  "wheat",
  "soy",
  "sesame",
  "gluten",
] as const;

export type Target = (typeof TARGETS)[number];

export const TARGET_LABELS: Record<Target, string> = {
  milk: "Milk",
  egg: "Egg",
  fish: "Fish",
  "crustacean shellfish": "Shellfish (crustaceans)",
  "tree nuts": "Tree nuts",
  peanut: "Peanut",
  wheat: "Wheat",
  soy: "Soy",
  sesame: "Sesame",
  gluten: "Gluten",
};

export const STAGES = [
  "draft",
  "analyzing",
  "review",
  "scheduled",
  "dialing",
  "awaitingKey",
  "interviewing",
  "indexing",
  "reviewAudio",
  "complete",
  "partial",
  "noAnswer",
  "refused",
  "withdrawn",
  "cancelled",
  "failed",
  "expired",
] as const;

export type Stage = (typeof STAGES)[number];

export const TERMINAL_STAGES: readonly Stage[] = [
  "complete",
  "partial",
  "noAnswer",
  "refused",
  "withdrawn",
  "cancelled",
  "failed",
  "expired",
];

export function isTarget(value: string): value is Target {
  return (TARGETS as readonly string[]).includes(value);
}

export function validateTargets(values: readonly string[]): Target[] {
  const unique = [...new Set(values)];
  if (unique.length < 1 || unique.length > 3) {
    throw new Error("targets must contain 1 to 3 topics");
  }
  for (const value of unique) {
    if (!isTarget(value)) throw new Error(`unknown topic: ${value}`);
  }
  return unique as Target[];
}

export function joinTargets(targets: readonly Target[]): string {
  if (targets.length === 1) return targets[0]!;
  return `${targets.slice(0, -1).join(", ")} or ${targets[targets.length - 1]}`;
}
