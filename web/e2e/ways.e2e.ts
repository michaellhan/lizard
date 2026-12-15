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
