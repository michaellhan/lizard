// "Save as picture" (features/picture): a PNG made in the page from a finished Practice hand and from a hand in Analyze,
// with nothing sent anywhere and no other player's name in it unless it's asked for.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, openGame, overflow, test, type Page } from "./fixtures";

const HAND = join(dirname(fileURLToPath(import.meta.url)), "../../solver/tests/data/hh/stars_6max_srp.txt");
const panel = (page: Page) => page.getByRole("region", { name: "Hand picture" });

/** Saves the picture, and gives its name, its size in pixels and what it's a picture of; nothing may be sent while it does. */
async function save(page: Page, testInfo: { outputPath: (f: string) => string }) {
  const sent: string[] = [];
  const note = (r: { method: () => string; url: () => string }) => void (r.method() !== "GET" && sent.push(`${r.method()} ${r.url()}`));
  page.on("request", note);
  const [file] = await Promise.all([page.waitForEvent("download"), panel(page).getByRole("button", { name: "Save PNG" }).click()]);
  await expect(panel(page).getByRole("status")).toHaveText("Saved by your browser.");
  page.off("request", note);
  expect(sent).toEqual([]);
  const at = testInfo.outputPath(file.suggestedFilename());
  await file.saveAs(at);
  const png = readFileSync(at);
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  // (its header: 16 bytes in, the width and the height)
  return { name: file.suggestedFilename(), width: png.readUInt32BE(16), height: png.readUInt32BE(20), bytes: png.length };
}

test("Hand picture: a finished Practice hand saved as a PNG on a phone, with its verdicts and what they stand on", async ({ page, problems }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/lizard/practice/");
  await openGame(page);
  await expect(page.getByRole("button", { name: "New session" })).toBeEnabled({ timeout: 60_000 });
  await page.getByLabel("Players").selectOption("2");
  await page.getByLabel("Stack in big blinds").fill("40");
  await page.getByRole("button", { name: "New session" }).click();
  // the first choice each time (a fold where there's one) ends the hand soon
  const open = page.getByRole("button", { name: "Save as picture" });
  const option = page.getByRole("group", { name: "Your options" }).getByRole("button").first();
  await expect(async () => {
    if (await open.isVisible()) return;
    if (await option.isVisible()) await option.click({ timeout: 2_000 });
    await expect(open).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 120_000 });
  await open.click();
  const picture = panel(page).getByRole("img", { name: /^Practice hand\. Heads-up · 40bb/ });
  await expect(picture).toBeVisible();
  await expect(picture).toHaveAccessibleName(/You .*: (Best|Correct|Inaccuracy|Mistake|Blunder), .*(Preflop|solve|chart)/);
  await expect(panel(page)).toContainText("nothing is uploaded");
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  const png = await save(page, info);
  expect(png.name).toMatch(/^lizard-hand-([2-9TJQKA][shdc]){2}\.png$/);
  expect(png.width).toBe(1440);
  expect(png.height).toBeGreaterThan(500);
  expect(png.bytes).toBeGreaterThan(10_000);
  expect(problems.errors).toEqual([]);
});

test("Hand picture: a hand in Analyze, other players' names left out until they're asked for", async ({ page, problems }, info) => {
  await page.goto("/lizard/analyze/");
  await page.getByLabel("Paste hand histories").fill(readFileSync(HAND, "utf8"));
  await page.getByRole("button", { name: "Import pasted hands" }).click();
  await page.getByRole("button", { name: /^Open the hand/ }).first().click();
  const hand = page.getByRole("region", { name: "Hand", exact: true });
  await hand.getByRole("button", { name: "Save as picture" }).click();
  const picture = panel(page).getByRole("img");
  await expect(picture).toHaveAccessibleName(/^PokerStars hand\. 6-handed/);
  const plain = (await picture.getAttribute("aria-label"))!;
  const names = [...readFileSync(HAND, "utf8").matchAll(/^Seat \d: (.+?) \(/gm)].map((m) => m[1]!);
  expect(names.length).toBeGreaterThan(1);
  for (const n of names) expect(plain).not.toContain(n);
  const before = await save(page, info);
  await panel(page).getByRole("checkbox", { name: /screen names/ }).check();
  // (the big blind's, the one who played on; yours stays "You")
  await expect(picture).toHaveAccessibleName(/BB \(OldTAG\) calls/);
  expect(await picture.getAttribute("aria-label")).not.toContain("HeroName");
  const after = await save(page, info);
  expect([before.width, after.width]).toEqual([1440, 1440]);
  expect(problems.errors).toEqual([]);
});
