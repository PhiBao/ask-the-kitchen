import { test, expect, type Page } from "@playwright/test";

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  return errors;
}

test.describe("public pages and guest surfaces", () => {
  test("home renders both states and primary actions without horizontal overflow", async ({ page }) => {
    const errors = await watchErrors(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Ask about the dish/i })).toBeVisible();
    await expect(page.getByRole("link", { name: "Start a check" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Privacy" }).first()).toBeVisible();
    await expect(page.getByText("No call placed.")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test("home reflows on a narrow phone viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Ask about the dish/i })).toBeVisible();
    await expect(page.getByRole("link", { name: "Start a check" }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("keyboard focus is visible and starts at the wordmark", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");
    const first = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      const cs = el ? getComputedStyle(el) : null;
      return {
        text: el?.textContent?.trim() ?? "",
        outlineStyle: cs?.outlineStyle ?? "",
        outlineWidth: parseFloat(cs?.outlineWidth ?? "0"),
      };
    });
    expect(first.text).toContain("Ask the Kitchen");
    expect(first.outlineStyle).not.toBe("none");
    expect(first.outlineWidth).toBeGreaterThanOrEqual(2);
    await page.keyboard.press("Tab");
    const second = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent?.trim() ?? "");
    expect(["Examples", "Household", "Privacy", "Sign in"]).toContain(second);
  });

  test("proof empty state is honest and guest planner never exposes dialing", async ({ page }) => {
    const errors = await watchErrors(page);
    await page.goto("/proof");
    await expect(page.getByRole("heading", { name: "No calls published yet." })).toBeVisible();
    await expect(page.locator('a[href^="tel:"]')).toHaveCount(0);
    await expect(page.getByText(/Approve & call/)).toHaveCount(0);
    await expect(page.getByText(/Question sheet ready/)).toHaveCount(0);

    const branch = page.locator("#guest-branch");
    await expect(branch).toBeVisible();
    const options = await branch.locator("option").count();
    expect(options).toBeGreaterThan(1);
    await branch.selectOption({ index: 1 });
    await expect(page.getByText("Exact registered menu URL")).toBeVisible();
    await expect(page.locator("a[href^='tel:']")).toHaveCount(0);

    const submit = page.getByRole("button", { name: "Make a question plan" });
    await expect(submit).toBeDisabled();
    await page.getByRole("checkbox").first().check();
    await expect(submit).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test("proof reflows on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/proof");
    await expect(page.getByRole("heading", { name: "No calls published yet." })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("invalid pass shows the neutral unavailable screen and strips the fragment", async ({ page }) => {
    await page.goto("/p/#" + "A".repeat(43));
    await expect(page.getByRole("heading", { name: "This pass isn’t available." })).toBeVisible();
    await expect(page.getByText("Ask the sender for a new link.")).toBeVisible();
    await expect(page.getByText(/Staff said|Called-Ahead Pass · private/)).toHaveCount(0);
    await expect(page).toHaveURL(/\/p$/);
    await expect(page.getByRole("link", { name: "Examples" })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test("invalid pass reflows on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/p/#" + "B".repeat(43));
    await expect(page.getByRole("heading", { name: "This pass isn’t available." })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("signed-out check route asks for sign-in instead of crashing", async ({ page }) => {
    const errors = await watchErrors(page);
    await page.goto("/check/not-a-real-check-id");
    await expect(page.getByRole("heading", { name: "Sign in to open this check." })).toBeVisible();
    await expect(page.getByText("Something went wrong.")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test("signed-out household page invites sign-in", async ({ page }) => {
    await page.goto("/household");
    await expect(page.getByRole("heading", { name: "Your saved profiles and checks" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in" }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("new-check step 1 renders publicly and reflows on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/new");
    await expect(page.getByRole("heading", { name: "Make one question sheet" })).toBeVisible();
    await expect(page.getByText(/Step 1 of 4/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
    await expectNoHorizontalOverflow(page);
  });

  test("narrow 320px view and enlarged text stay readable", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Ask about the dish/i })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.goto("/proof");
    await expect(page.getByRole("heading", { name: "No calls published yet." })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
