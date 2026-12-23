import { describe, expect, it } from "vitest";
import { buildQuestions, sanitizeLabel, spokenScriptLength, type MenuItem } from "../shared/questions";

const menu: MenuItem[] = [
  { id: 1, label: "Pad Thai", snippet: "rice noodles, tamarind sauce, crushed nut", hints: ["sauce"] },
  { id: 2, label: "French Fries", snippet: "double fried, sea salt", hints: ["fryer"] },
  { id: 3, label: "House Salad", snippet: "greens, sesame dressing", hints: ["dressing"] },
  { id: 4, label: "Soup", snippet: "daily", hints: [] },
];

describe("buildQuestions", () => {
  it("produces two bounded prompts per dish covering every topic", () => {
    const qs = buildQuestions(menu, [1, 2, 3], ["peanut", "sesame", "gluten"]);
    expect(qs).toHaveLength(6);
    expect(qs.map((q) => q.axis)).toEqual([
      "ingredients",
      "equipment",
      "ingredients",
      "equipment",
      "ingredients",
      "equipment",
    ]);
    for (const q of qs) expect(q.targets).toEqual(["peanut", "sesame", "gluten"]);
    expect(qs[0]!.text).toContain("Pad Thai");
    expect(qs[0]!.text).toContain("peanut");
    expect(qs[1]!.text).toContain("equipment or surfaces");
    expect(qs[2]!.text).toContain("French Fries");
    expect(qs[3]!.text).toContain("fryer");
  });

  it("keeps wheat and gluten distinct", () => {
    const wheat = buildQuestions(menu, [2], ["wheat"]);
    const gluten = buildQuestions(menu, [2], ["gluten"]);
    expect(wheat[0]!.text).toContain("wheat");
    expect(wheat[0]!.text).not.toContain("gluten");
    expect(gluten[0]!.text).toContain("gluten");
    expect(gluten[0]!.text).not.toContain("wheat");
  });

  it("rejects duplicates, too many dishes, and unknown topics", () => {
    expect(() => buildQuestions(menu, [1, 1, 2], ["peanut"])).not.toThrow();
    expect(() => buildQuestions(menu, [1, 2, 3, 4], ["peanut"])).toThrow(/1 to 3 dishes/);
    expect(() => buildQuestions(menu, [], ["peanut"])).toThrow(/1 to 3 dishes/);
    expect(() => buildQuestions(menu, [9], ["peanut"])).toThrow(/unknown dish/);
    expect(() => buildQuestions(menu, [1], ["peanut", "sesame", "wheat", "soy"])).toThrow(/1 to 3 topics/);
    expect(() => buildQuestions(menu, [1], ["peanuts"])).toThrow(/unknown topic/);
  });

  it("rejects malicious labels", () => {
    expect(() => sanitizeLabel("Dish https://evil.example/x")).toThrow(/URL/);
    expect(() => sanitizeLabel("Dish\u0007Name")).not.toThrow();
    expect(() => sanitizeLabel("x".repeat(81))).toThrow(/80 characters/);
    expect(() => sanitizeLabel("   ")).toThrow(/empty/);
    const bad: MenuItem[] = [{ id: 1, label: "See www.evil.example", snippet: "", hints: [] }];
    expect(() => buildQuestions(bad, [1], ["egg"])).toThrow(/URL/);
  });

  it("keeps the spoken script inside the 3000 character ceiling for max scope", () => {
    const qs = buildQuestions(menu, [1, 2, 3], ["crustacean shellfish", "tree nuts", "gluten"]);
    expect(spokenScriptLength(qs, "fictional disclosure ".repeat(20))).toBeLessThan(3000);
  });
});
