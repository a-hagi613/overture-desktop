import { expect, test } from "@playwright/test";

/**
 * The dev-only `/__primitives` gallery: keyboard and focus behaviour of the shared primitives that the per-screen
 * ports depend on. Runs against the Vite dev server (the route is registered only in development).
 */
test.describe("shared primitives gallery", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/__primitives");
    await expect(
      page.getByRole("heading", { name: "Primitives" }),
    ).toBeVisible();
  });

  test("tabs move with the arrow keys and show the selected panel", async ({
    page,
  }) => {
    const one = page.getByRole("tab", { name: "One" });
    const two = page.getByRole("tab", { name: "Two" });

    await one.focus();
    await expect(one).toHaveAttribute("aria-selected", "true");

    await page.keyboard.press("ArrowRight");

    await expect(two).toBeFocused();
    await expect(two).toHaveAttribute("aria-selected", "true");
    await expect(one).toHaveAttribute("aria-selected", "false");
    await expect(page.getByText("Tab two content")).toBeVisible();
  });

  test("segmented control moves with arrows, wraps, and sets aria-pressed", async ({
    page,
  }) => {
    const list = page.getByRole("button", { name: "List" });
    const board = page.getByRole("button", { name: "Board" });

    await list.focus();
    await page.keyboard.press("ArrowRight");

    await expect(board).toBeFocused();
    await expect(board).toHaveAttribute("aria-pressed", "true");
    await expect(list).toHaveAttribute("aria-pressed", "false");

    await page.keyboard.press("ArrowRight");

    await expect(list).toBeFocused();
    await expect(list).toHaveAttribute("aria-pressed", "true");
  });

  test("drawer is a labelled modal dialog, traps Tab, closes on Escape and returns focus", async ({
    page,
  }) => {
    const opener = page.getByRole("button", { name: "Open drawer" });

    await opener.click();

    const dialog = page.getByRole("dialog", { name: "Drawer" });

    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(
      page.getByRole("heading", { name: "Drawer", level: 2 }),
    ).toBeFocused();

    // Eight Tab presses in a row cover the dialog's focusable items and wrap around them.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");

    const focusStaysInDialog = await page.evaluate(
      () =>
        document.querySelector("dialog")?.contains(document.activeElement) ??
        false,
    );

    expect(focusStaysInDialog).toBe(true);

    await page.keyboard.press("Escape");

    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });
});
