// The keys changed in Settings (features/shortcuts), on the real page: pressed and kept, a taken one swapped, and what the
// pages then do with them.
import { expect, openGame, overflow, test, type Page } from "./fixtures";

const take = async (page: Page, name: string, key: string) => {
  await page.getByRole("button", { name: `Change ${name}`, exact: true }).click();
  await page.getByRole("button", { name: `Press a key for ${name}, or Esc` }).press(key);
};

test("Custom shortcuts: changed and swapped in Settings, kept over a reload, and used by Practice, its key list and Study", async ({ page, problems }) => {
  await page.goto("/lizard/settings/");
  const panel = page.getByRole("group", { name: "Keyboard shortcuts" });
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await take(page, "Edit the game", "y");
  await expect(panel.getByRole("status")).toHaveText("Edit the game is now Y.");
  // (Space can't be one, and mustn't press the button it's typed on)
  await take(page, "Fold", "Space");
  await expect(panel.getByRole("status")).toContainText("That key can't be used.");
  await page.keyboard.press("h");
  await expect(panel.getByRole("alert")).toHaveText("H is Hint now.");
  await panel.getByRole("button", { name: "Use it here; Hint gets F" }).click();
  await expect(panel.getByRole("status")).toHaveText("Fold is now H. Hint is now F.");
  await take(page, "Back along the line", "Comma");
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.reload();
  await expect(panel.getByRole("listitem").filter({ hasText: "Edit the game" })).toContainText("Y", { timeout: 30_000 });

  // (Practice: the list shows them, and the old key does nothing)
  await page.goto("/lizard/practice/");
  await expect(page.getByRole("tab", { name: "Full hands" })).toBeVisible({ timeout: 30_000 });
  await page.locator("body").press("?");
  const list = page.getByRole("region", { name: "Keyboard shortcuts" });
  await expect(list).toContainText("HFold (before your turn");
  await expect(list).toContainText("YEdit the game");
  await page.locator("body").press("?");
  await openGame(page);
  const players = page.getByLabel("Players");
  await expect(page.getByRole("button", { name: "New session" })).toBeEnabled({ timeout: 60_000 });
  await page.locator("h1").click();
  await page.keyboard.press("e");
  await expect(players).not.toBeFocused();
  await page.keyboard.press("y");
  await expect(page.locator("details :focus")).toHaveCount(1);

  // (Study: the line goes back by the new key, and not by the old)
  await page.goto("/lizard/study/?p=6&s=100&pre=UTG%3Af");
  const back = page.getByRole("button", { name: "← Back" });
  await expect(back).toBeEnabled({ timeout: 60_000 });
  await expect(back).toHaveAttribute("aria-keyshortcuts", ",");
  await page.keyboard.press("ArrowLeft");
  await expect(back).toBeEnabled();
  await page.keyboard.press(",");
  await expect(back).toBeDisabled();
  expect(problems.errors).toEqual([]);
});
