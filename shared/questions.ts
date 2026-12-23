import { joinTargets, validateTargets, type Target } from "./domain";

export interface MenuItem {
  id: number;
  label: string;
  snippet: string;
  hints: string[];
}

export interface PlannedQuestion {
  id: string;
  item: number;
  axis: "ingredients" | "equipment";
  text: string;
  targets: Target[];
}

const HINT_COMPONENT_WORDS = ["sauce", "garnish", "marinade", "dressing", "oil", "coating", "batter"] as const;
const HINT_EQUIPMENT_WORDS = ["fryer", "grill", "utensil", "surface", "board", "wok", "pan"] as const;

export function sanitizeLabel(label: string): string {
  const clean = label.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) throw new Error("dish label is empty");
  if (clean.length > 80) throw new Error("dish label exceeds 80 characters");
  if (/https?:\/\//i.test(clean) || /\bwww\./i.test(clean)) {
    throw new Error("dish label must not contain a URL");
  }
  return clean;
}

export function componentsFor(item: MenuItem): string {
  const fromHints = item.hints.filter((h) => HINT_COMPONENT_WORDS.some((w) => h.toLowerCase().includes(w)));
  const fromText = `${item.label} ${item.snippet}`.toLowerCase();
  const found = HINT_COMPONENT_WORDS.filter((w) => fromText.includes(w));
  const all = [...new Set([...fromHints.map((h) => h.toLowerCase()), ...found])];
  return all.length ? all.join(", ") : "sauces and garnishes";
}

export function equipmentFor(item: MenuItem): string {
  const fromHints = item.hints.filter((h) => HINT_EQUIPMENT_WORDS.some((w) => h.toLowerCase().includes(w)));
  const fromText = `${item.label} ${item.snippet}`.toLowerCase();
  const found = HINT_EQUIPMENT_WORDS.filter((w) => fromText.includes(w));
  const all = [...new Set([...fromHints.map((h) => h.toLowerCase()), ...found])];
  return all.length ? all.join(", ") : "utensils and surfaces";
}

export function buildQuestions(items: MenuItem[], chosenIds: readonly number[], targetValues: readonly string[]): PlannedQuestion[] {
  const targets = validateTargets(targetValues);
  const uniqueChosen = [...new Set(chosenIds)];
  if (uniqueChosen.length < 1 || uniqueChosen.length > 3) {
    throw new Error("choose 1 to 3 dishes");
  }
  const byId = new Map(items.map((i) => [i.id, i]));
  const questions: PlannedQuestion[] = [];
  for (const id of uniqueChosen) {
    const item = byId.get(id);
    if (!item) throw new Error(`unknown dish id ${id}`);
    const label = sanitizeLabel(item.label);
    questions.push({
      id: `q${id}-ingredients`,
      item: id,
      axis: "ingredients",
      text: `For ${label}, which of ${joinTargets(targets)} are ingredients, including in the ${componentsFor(item)}?`,
      targets,
    });
    questions.push({
      id: `q${id}-equipment`,
      item: id,
      axis: "equipment",
      text: `For ${label}, what equipment or surfaces are also used with ${joinTargets(targets)}, including the ${equipmentFor(item)}?`,
      targets,
    });
  }
  return questions;
}

export const CONSENT_PROMPT =
  "Hi, this is Ask the Kitchen, an AI assistant calling at the prearranged time about menu ingredients. Press 1 to agree to recording and transcription of your answers; press 9 to decline.";

export const CLOSING_LINE =
  "Thank you. That is all we will ask. Please confirm any details with the diner at the table.";

export function spokenScriptLength(questions: readonly PlannedQuestion[], extra = ""): number {
  return CONSENT_PROMPT.length + CLOSING_LINE.length + extra.length + questions.reduce((n, q) => n + q.text.length, 0);
}
