// How Practice's decisions are put to you (features/practice/ways.ts), played on the real worker: what each way adds at the
// table, what's said of the decision after, and that the setup comes back with it.
import { expect, openGame, overflow, test, type Page } from "./fixtures";

const options = (page: Page) => page.getByRole("group", { name: "Your options" }).getByRole("button");
const last = (page: Page) => page.getByRole("region", { name: "Last decision" });

/** A heads-up session at 40bb, with the form's other fields set by `set`. */
async function session(page: Page, set: () => Promise<unknown>) {
  await page.goto("/lizard/practice/");
  await openGame(page);
  await expect(page.getByRole("button", { name: "New session" })).toBeEnabled({ timeout: 60_000 });
  await page.getByLabel("Players").selectOption("2");
  await page.getByLabel("Stack in big blinds").fill("40");
  await set();
  await page.getByRole("button", { name: "New session" }).click();
}

test("Random number: shown at your decision, what it pointed to said after, and the setup kept over a reload", async ({ page, problems }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await session(page, () => page.getByRole("combobox", { name: "Random number" }).selectOption("high"));
  await expect(options(page).first()).toBeVisible({ timeout: 60_000 });
  const number = page.getByRole("status", { name: "Random number" });
  await expect(number).toContainText(/Your number \d{1,3} of 100\. High is the more aggressive/);
  const said = Number(/Your number (\d+)/.exec(await number.innerText())![1]);
  expect(said).toBeGreaterThanOrEqual(1);
  expect(said).toBeLessThanOrEqual(100);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await options(page).first().click();
  const read = last(page).getByLabel("Your number");
  await expect(read).toContainText(`Your number was ${said} (high is the more aggressive)`);
  await expect(read).toContainText(/so it pointed to .* The verdict is by (EV|the mix)/);
  await expect(page.getByText("By your number", { exact: true })).toBeVisible();
  await page.reload();
  await openGame(page);
  await expect(page.getByRole("combobox", { name: "Random number" })).toHaveValue("high");
  expect(problems.errors).toEqual([]);
});

test("Answering by frequency: shares of 100% scored against the answer's mix, no grade, and no sideways scroll on a phone", async ({ page, problems }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await session(page, () => page.getByRole("combobox", { name: "Answer by" }).selectOption("freq"));
  const form = page.getByRole("form", { name: "Your frequencies" });
  await expect(form).toBeVisible({ timeout: 60_000 });
  const sliders = form.getByRole("slider");
  expect(await sliders.count()).toBeGreaterThanOrEqual(2);
  await sliders.first().press("ArrowRight");
  await expect(sliders.first()).toHaveAttribute("aria-valuetext", "5%");
  await form.getByRole("button", { name: /^Give the rest to/ }).last().click();
  await expect(form.getByRole("status")).toHaveText("All 100% given.");
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await form.getByRole("button", { name: "Answer" }).click();
  await expect(last(page).getByText(/Mix score [\d.]+ of 100/)).toBeVisible();
  const yours = last(page).getByRole("group", { name: "Your mix" });
  await expect(yours).toContainText(/Your mix: .* 95%, .* 5%\. It scores [\d.]+ of 100 against the mix of the /);
  await expect(yours).toContainText(/The hand went on with .*, drawn from your mix by the number \d+\. That move isn’t graded\./);
  await expect(last(page).getByText(/^(Best|Correct|Inaccuracy|Wrong|Blunder)$/)).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  expect(problems.errors).toEqual([]);
});

test("Time limit: the clock shown at your decision, and out of time the hand is folded for you, ungraded and counted apart", async ({ page, problems }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await session(page, () => page.getByRole("combobox", { name: "Time limit" }).selectOption("7"));
  await expect(options(page).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("timer", { name: "Time left" })).toHaveText(/^[1-7] s$/);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  // (heads-up on the button: there's a bet to you, so it folds)
  await expect(last(page).getByText("Not graded: time ran out")).toBeVisible({ timeout: 15_000 });
  await expect(last(page)).toContainText("preflop: played for you, fold");
  await expect(page.getByText(/^You folded/)).toBeVisible();
  const score = page.getByRole("region", { name: "Score" });
  await expect(score).toContainText("Decisions graded0");
  await expect(score).toContainText("Out of time1");
  expect(problems.errors).toEqual([]);
});

test("Only close decisions: the rest played for you and said so, and the table stops at one that's close", async ({ page, problems }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await session(page, async () => {
    const pick = page.getByRole("combobox", { name: "Decisions" });
    await pick.selectOption("2");
    await expect(page.getByText(/^A decision is close when the EVs of its two best actions are within 2% of the pot/)).toBeVisible();
  });
  const score = page.getByRole("region", { name: "Score" });
  const next = page.getByRole("button", { name: "Next hand" });
  // (which decisions are close is the cards': played on until one has been played for you, each stop a graded decision of yours)
  let mine = 0;
  for (let k = 0; k < 25 && !(mine && (await score.innerText()).includes("Played for you")); k++) {
    await expect(options(page).first().or(next)).toBeVisible({ timeout: 90_000 });
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    if (await next.isVisible()) await next.click();
    else {
      await options(page).last().click();
      mine += 1;
      await expect(score).toContainText(`Decisions graded${mine}`);
    }
  }
  expect(mine).toBeGreaterThan(0);
  await expect(score).toContainText(/Played for you\d+/);
  // (what the totals leave out is said under what they're graded against)
  await score.getByText(/^Graded against/).click();
  await expect(page.getByText(/\d+ decisions? played for you as not close.*: in no grade, total or streak/)).toBeVisible();
  expect(problems.errors).toEqual([]);
});
