// What every browser test shares: no library behind the preview server, so the pages run on what a miss gives them,
// and a list of what the page said went wrong.
import { test as base, expect, type Page } from "@playwright/test";

/** Text the page's console may print with nothing wrong: the libraries this server doesn't have. */
const EXPECTED = [/lizard-library|gto-solver-library/, /Failed to load resource.*404/];

export interface Problems {
  errors: string[];
}

export const test = base.extend<{ problems: Problems }>({
  problems: [
    async ({ page }, use) => {
      const problems: Problems = { errors: [] };
      await page.route(/\/(lizard-library|gto-solver-library)\//, (r) => r.fulfill({ status: 404, body: "" }));
      page.on("pageerror", (e) => problems.errors.push(`pageerror: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() !== "error") return;
        const text = m.text();
        if (!EXPECTED.some((p) => p.test(text))) problems.errors.push(`console: ${text}`);
      });
      await use(problems);
    },
    { auto: true },
  ],
});

/** Sideways scroll on the page itself, in px (a table scrolling inside its own box doesn't count). */
export function overflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

export { expect };
export type { Page } from "@playwright/test";

/** Practice's Game form, folded at first so the table comes first, opened for a test to fill (once: a second call leaves it). */
export async function openGame(page: Page): Promise<void> {
  // (by CSS: a role query doesn't see into a closed <details>)
  const game = page.locator('details:has(form[aria-label="New session"])');
  if (!(await game.evaluate((d) => (d as HTMLDetailsElement).open))) await game.locator("summary").first().click();
}

/** One of Study's tabs beside the grid (Hand, Breakdown, Tools), picked once the answer is in (`timeout` to wait for it). */
export async function openStudyTab(page: Page, name: "Hand" | "Breakdown" | "Tools", timeout = 30_000): Promise<void> {
  const tab = page.getByRole("tablist", { name: "Study panel" }).getByRole("tab", { name: new RegExp(`^${name}`) });
  await expect(tab).toBeVisible({ timeout });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** Study's tools past the answer (Copy for AI, Compare this spot, the lock and sizing panels) are on its Tools tab. */
export async function openStudyTools(page: Page, timeout = 30_000): Promise<void> {
  await openStudyTab(page, "Tools", timeout);
}

/** Practice's score: what graded the session, and its notes, are on a fold under the figures; opened if it's closed. */
export async function openScoreNotes(page: Page): Promise<void> {
  const fold = page.locator("details").filter({ has: page.locator(":scope > summary", { hasText: /^(Graded against:|Nothing graded yet)/ }) }).first();
  if (!(await fold.evaluate((d) => (d as HTMLDetailsElement).open))) await fold.locator(":scope > summary").click();
}

/** Analyze's grade solves no preflop game in this run (its budget "none"): for a test of something else, whose hands'
 * games no stored solve is of would otherwise be solved in the browser first, minutes a 6-max game (grading/pfDemand.ts). */
export async function noPreflopSolves(page: Page): Promise<void> {
  await page.getByLabel("Solve preflop games").selectOption("0");
}
