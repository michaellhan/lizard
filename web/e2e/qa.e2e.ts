// The plan's QA list (IMPLEMENTATION_PLAN.md section 10), each scenario named by its number, on the built site and the
// real worker. Scenario 1 (every route and deep link, refreshed) is routes.e2e.ts. These are long flows, so they run at
// one width: routes.e2e.ts and content.e2e.ts carry the three widths of scenario 14.
import { readFileSync } from "node:fs";
import { expect, overflow, test, type Problems, noPreflopSolves, openGame, openScoreNotes } from "./fixtures";
import type { Locator, Page } from "@playwright/test";

const hh = (name: string) => readFileSync(new URL(`../../solver/tests/data/hh/${name}`, import.meta.url), "utf8");

/** History's breakdown tables are under a closed Breakdown fold: opened if it's closed. */
async function openBreakdown(page: Page): Promise<void> {
  const fold = page.locator("details").filter({ has: page.locator(":scope > summary", { hasText: /^Breakdown$/ }) }).first();
  if (!(await fold.evaluate((d) => (d as HTMLDetailsElement).open))) await fold.locator(":scope > summary").click();
}

test.skip(({ viewport }) => viewport?.width !== 1440, "one width: see the top of this file");
test.describe.configure({ timeout: 240_000 });

const clean = async (page: Page, problems: Problems) => {
  expect(await overflow(page), "sideways scroll, px").toBeLessThanOrEqual(0);
  expect(problems.errors).toEqual([]);
};

const actions = (page: Page) => page.getByRole("region", { name: "Actions" });

/** plays the action whose name starts with `name`, once the seat named has been answered */
async function act(page: Page, seat: string, name: RegExp) {
  await expect(actions(page).getByRole("strong")).toHaveText(seat, { timeout: 120_000 });
  await actions(page).getByRole("button", { name }).first().click();
}

async function deal(page: Page, street: string, cards: string) {
  const box = page.getByLabel(new RegExp(`^Deal the ${street}`));
  await expect(box).toBeVisible({ timeout: 120_000 });
  await box.fill(cards);
  await page.getByRole("button", { name: "Deal", exact: true }).click();
}

test("2. A 6-max hand built from the form and walked to the river", async ({ page, problems }) => {
  await page.goto("/lizard/study/");
  await page.getByLabel("Players").selectOption("6");
  await page.getByLabel("Stack in big blinds").fill("100");
  await page.getByRole("button", { name: "New hand" }).click();
  for (const seat of ["UTG", "HJ", "CO"]) await act(page, seat, /^fold/);
  await act(page, "BTN", /^raise/);
  await act(page, "SB", /^fold/);
  await act(page, "BB", /^call/);
  await deal(page, "flop", "Ks7d2c");
  await act(page, "BB", /^check/);
  await act(page, "BTN", /^check/);
  await deal(page, "turn", "5h");
  await act(page, "BB", /^check/);
  await act(page, "BTN", /^check/);
  await deal(page, "river", "9d");
  await expect(actions(page).getByText(/to act on the river/)).toBeVisible({ timeout: 120_000 });
  await expect(page).toHaveURL(/b=Ks7d2c5h9d/);
  await clean(page, problems);
});

test("2b. The turn on screen swapped for another card, the line kept", async ({ page, problems }) => {
  await page.goto("/lizard/study/?p=2&s=100&pre=SB:c,BB:x&b=Ks7d2c5h&flop=BB:x,SB:x");
  await expect(actions(page).getByRole("strong")).toHaveText("BB", { timeout: 120_000 });
  await page.getByRole("button", { name: "Change the turn" }).click();
  const form = page.getByRole("form", { name: "Change the turn" });
  await form.getByLabel("New turn").fill("Ks");
  await form.getByRole("button", { name: "Change", exact: true }).click();
  await expect(form.getByRole("alert")).toHaveText("that card is already on the board");
  await form.getByLabel("New turn").fill("9d");
  await form.getByRole("button", { name: "Change", exact: true }).click();
  await expect(page).toHaveURL(/b=Ks7d2c9d&flop=BB%3Ax%2CSB%3Ax|b=Ks7d2c9d&flop=BB:x,SB:x/);
  await expect(actions(page).getByRole("strong")).toHaveText("BB", { timeout: 120_000 });
  await expect(page.getByRole("button", { name: "Change the turn" })).toBeVisible();
  await clean(page, problems);
});

test("3. A class picked in the grid shows its exact combos, without the ones the board blocks", async ({ page, problems }) => {
  await page.goto("/lizard/study/?p=2&s=100&pre=SB:c,BB:x&b=Ks7d2c5h9d&flop=BB:x,SB:x&turn=BB:x,SB:x");
  await expect(actions(page)).toBeVisible({ timeout: 120_000 });
  // (a suited class in this range with a nine: the board's 9d takes one of its four combos)
  await page.getByRole("gridcell", { name: /^(?:[AKQJT]9|9[2-8])s: [\d.]+% in range/ }).first().click();
  const combos = page.locator("table").filter({ hasText: "Combo" }).first();
  const each = combos.getByRole("cell", { name: /^[2-9TJQKA][shdc][2-9TJQKA][shdc]/ });
  await expect(each.first()).toBeVisible();
  expect(await each.count()).toBeLessThanOrEqual(3);
  await expect(combos.getByRole("cell", { name: /9d/ })).toHaveCount(0);
  await clean(page, problems);
});

test("4. A heads-up postflop solve from the Solve page, and a 3-way one", async ({ page, problems }) => {
  await page.goto("/lizard/solve/");
  await page.getByRole("combobox").first().selectOption("2");
  await page.getByRole("button", { name: "Open in Study" }).click();
  await expect(page).toHaveURL(/\/study/);
  await act(page, "SB", /^call/);
  await act(page, "BB", /^check/);
  await deal(page, "flop", "Ks7d2c");
  await expect(actions(page).getByText(/to act on the flop/)).toBeVisible({ timeout: 120_000 });
  await expect(actions(page).getByText(/solve/i).first()).toBeVisible();

  await page.goto("/lizard/study/?p=3&s=100&pre=BTN:c,SB:c,BB:x&b=Ks7d2c");
  await expect(actions(page).getByText(/to act on the flop/)).toBeVisible({ timeout: 180_000 });
  await expect(actions(page).getByText(/solve/i).first()).toBeVisible();
  // a 3-way pot of your own, solved live by the 3-player solver, saying how and how far from settled each seat is
  await page.goto("/lizard/study/?p=3&s=100&pre=BTN:r2.5,SB:c,BB:c&b=Qh8c3d");
  await expect(actions(page)).toContainText(/Live solve · [\d.]+% pot mean best-response gain in the solved game/, { timeout: 180_000 });
  await expect(actions(page)).toContainText(/3-way pot solved by 3-player CFR \(\d+ iterations\)/);
  await expect(actions(page)).toContainText(/best-response gains \(% pot\): SB [\d.]+, BB [\d.]+, BTN [\d.]+/);
  await clean(page, problems);
});

test("5. Rake, a straddle, an ante and separate stacks reach Study, and say so", async ({ page, problems }) => {
  await page.goto("/lizard/solve/");
  await page.getByLabel("Ante").fill("0.5");
  await page.getByLabel("Straddle").check();
  await page.getByLabel("Rake %").or(page.getByLabel("Rake", { exact: true })).first().fill("5");
  await page.getByLabel("Rake cap").fill("3");
  await page.locator("summary", { hasText: /^Seats/ }).click(); // (folded until a seat's set)
  await page.getByLabel("UTG stack").fill("30");
  await page.getByLabel("BTN stack").fill("60");
  await page.getByRole("button", { name: "Open in Study" }).click();
  await expect(page).toHaveURL(/\/study/);
  await expect(actions(page).getByText(/to act on the preflop/)).toBeVisible({ timeout: 120_000 });
  const setup = page.getByLabel("Setup");
  await expect(setup).toContainText("Your setup:");
  for (const word of ["rake 5%, capped at 3bb", "straddle", "ante 0.5bb", "UTG 30bb", "BTN 60bb"]) await expect(setup).toContainText(word);
  await clean(page, problems);
});

test("5b. Separate stacks all in: a side pot won by the bigger stack, the main pot lost to the short one", async ({ page, problems }) => {
  // Hero covers Shorty and is covered: Shorty wins the 120 main pot of 40 from each, Hero the 120 side pot of 60 from each, so Hero is up 20 on the 100 put in, 10bb
  const hand = `PokerStars Hand #252000000099:  Hold'em No Limit ($1/$2 USD) - 2024/07/01 18:00:12 CET [2024/07/01 12:00:12 ET]
Table 'Sides' 3-max Seat #1 is the button
Seat 1: Shorty ($40 in chips)
Seat 2: Hero ($100 in chips)
Seat 3: Deep ($300 in chips)
Hero: posts small blind $1
Deep: posts big blind $2
*** HOLE CARDS ***
Dealt to Hero [Qd Qc]
Shorty: raises $38 to $40 and is all-in
Hero: raises $60 to $100 and is all-in
Deep: calls $98
*** FLOP *** [Ah 7d 2c]
*** TURN *** [Ah 7d 2c] [4s]
*** RIVER *** [Ah 7d 2c 4s] [9h]
*** SHOW DOWN ***
Shorty: shows [As Kd]
Hero: shows [Qd Qc]
Deep: shows [Jh Jd]
Hero collected $120 from side pot
Shorty collected $120 from main pot
*** SUMMARY ***
Total pot $240 Main pot $120. Side pot $120. | Rake $0
`;
  await page.goto("/lizard/analyze/");
  await page.getByLabel("Paste hand histories").fill(hand);
  await page.getByRole("button", { name: "Import pasted hands" }).click();
  await expect(page.getByRole("row", { name: /^Hand / }).first()).toBeVisible();
  await expect(page.getByRole("row", { name: /^Hand / }).first()).toContainText("3bet pot120");
  // (one session's hands open it)
  await expect(page.getByRole("region", { name: "Session summary" })).toContainText("Won +10.0bb");
  await clean(page, problems);
});

test("6. A final table's ICM says what it is and what model it stands on", async ({ page, problems }) => {
  await page.goto("/lizard/tournaments/");
  await page.getByLabel("Payouts", { exact: true }).fill("50 30 20");
  await page.getByLabel("UTG stack").fill("15");
  await page.getByLabel("BTN stack").fill("60");
  await page.getByRole("button", { name: "Open in Study" }).click();
  await expect(page).toHaveURL(/\/study/);
  await expect(actions(page)).toBeVisible({ timeout: 120_000 });
  await expect(actions(page).getByText(/icm|prize/i).first()).toBeVisible();
  await clean(page, problems);
});

test("7. A bad Practice decision is told what it cost", async ({ page, problems }) => {
  await page.goto("/lizard/practice/");
  const options = page.getByRole("group", { name: "Your options" }).getByRole("button");
  let lost = false;
  for (let step = 0; step < 40 && !lost; step += 1) {
    await expect(options.first().or(page.getByRole("button", { name: /next hand|deal/i }).first())).toBeVisible({ timeout: 120_000 });
    if (await options.first().isVisible()) {
      const names = await options.allTextContents();
      const i = names.findIndex((n) => /call|check/i.test(n));
      await options.nth(i < 0 ? names.length - 1 : i).click();
    } else {
      await page.getByRole("button", { name: /next hand|deal/i }).first().click();
    }
    // (the grade by the table says what it cost; the list of recent decisions is folded to a line since 2026-11-13)
    lost = await page.getByRole("region", { name: "Last decision" }).getByText(/EV given up/).first().isVisible();
  }
  expect(lost, "a graded decision with its EV").toBe(true);
  await clean(page, problems);
});

test("8. A range built, saved and loaded again", async ({ page, problems }) => {
  await page.goto("/lizard/ranges/");
  const text = page.getByLabel("Range text");
  await text.fill("QQ+, AKs");
  await page.getByRole("button", { name: "Apply text" }).click();
  await expect(page.getByText(/22\.0 combos|^22\.0$/).first()).toBeVisible();
  await page.getByLabel("Save this range").fill("QA premium");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("form", { name: "Save range" }).getByRole("status")).toContainText(/saved/i);
  await page.reload();
  await page.getByRole("button", { name: "Clear" }).click();
  await page.getByLabel("Open a saved range").selectOption({ index: 1 });
  await expect(page.getByText(/22\.0/).first()).toBeVisible();
  await page.goto("/lizard/saved/");
  await expect(page.getByRole("region", { name: "Saved ranges" }).getByText("QA premium")).toBeVisible();
  await clean(page, problems);
});

test("9. PokerStars and GGPoker histories come in, and a malformed one is turned away", async ({ page, problems }) => {
  await page.goto("/lizard/analyze/");
  const box = page.getByLabel("Paste hand histories");
  const result = page.getByRole("status", { name: "Import result" });
  await box.fill(hh("stars_6max_srp.txt"));
  await page.getByRole("button", { name: "Import pasted hands" }).click();
  await expect(result).toContainText(/1|imported/);
  // (the import opened its session: the paste box is back on the import page, as after the next one)
  const back = page.getByRole("link", { name: "Import & sessions" });
  await back.click();
  await box.fill(hh("gg_allin_preflop.txt"));
  await page.getByRole("button", { name: "Import pasted hands" }).click();
  await expect(result).toContainText(/1|imported/);
  await back.click();
  await box.fill("This isn't a hand history.\nNor is this.");
  await page.getByRole("button", { name: "Import pasted hands" }).click();
  await expect(result).toContainText(/no hands|0|not/i);
  await clean(page, problems);
});

test("10. A session graded, and its biggest mistake opened in Study", async ({ page, problems }) => {
  await page.goto("/lizard/analyze/");
  const box = page.getByLabel("Paste hand histories");
  // (a button open with the worst hand there is: nothing a chart plays)
  const bad = hh("stars_6max_srp.txt").replace("[Ah Qd]", "[7c 2d]");
  await box.fill([bad, hh("stars_3bet_pot.txt"), hh("gg_limped_multiway.txt")].join("\n\n\n"));
  await page.getByRole("button", { name: "Import pasted hands" }).click();
  // (hands of several days are several sessions: all of them at once)
  await page.getByRole("link", { name: "All hands together" }).click();
  await page.getByRole("tab", { name: "Grades & leaks" }).click();
  await page.locator("select").filter({ has: page.locator('option[value="library"]') }).selectOption("library");
  await noPreflopSolves(page);
  await page.getByRole("button", { name: /^Grade \d/ }).click();
  const report = page.getByRole("region", { name: "Report" });
  await expect(report).toBeVisible({ timeout: 180_000 });
  const list = report.getByRole("list", { name: /Your misses|most EV lost|Off the chart|Off the read/ }).first();
  await expect(list).toBeVisible({ timeout: 180_000 });
  await list.getByRole("link").first().click();
  await page.getByRole("link", { name: /^Study preflop decision/ }).first().click();
  await expect(page).toHaveURL(/\/study/);
  await expect(actions(page)).toBeVisible({ timeout: 120_000 });
  await clean(page, problems);
});

test("12. A spot saved, a backup taken, and everything restored from it", async ({ page, problems }) => {
  await page.goto("/lizard/study/?p=6&s=100");
  await expect(actions(page)).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: /Save spot/ }).click();
  const form = page.getByRole("form", { name: "Save spot" }).or(page.getByRole("dialog", { name: "Save spot" }));
  await form.getByRole("textbox").first().fill("QA spot");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved in this browser.")).toBeVisible();
  await page.goto("/lizard/saved/");
  await expect(page.getByRole("region", { name: "Saved spots" }).getByText("QA spot")).toBeVisible();

  // (backup and restore are on Settings, reached from Saved's line about them)
  await page.getByRole("link", { name: "Settings", exact: true }).last().click();
  const backup = page.getByRole("region", { name: "Backup" });
  const taken = page.waitForEvent("download");
  await backup.getByRole("button", { name: /Download/ }).click();
  const path = await (await taken).path();

  await page.goto("/lizard/saved/");
  await page.getByRole("listitem", { name: "QA spot" }).getByRole("button", { name: "Delete" }).click();
  await page.getByRole("listitem", { name: "QA spot" }).getByRole("button", { name: /Delete|Yes/ }).first().click();
  await expect(page.getByRole("listitem", { name: "QA spot" })).toHaveCount(0);

  // deleted after that copy: it stays deleted, and the restore says so
  await page.goto("/lizard/settings/");
  await backup.getByLabel("Backup file to restore").setInputFiles(path);
  await expect(page.getByText(/left out because (it was|they were) deleted after that copy/)).toBeVisible();
  await page.goto("/lizard/saved/");
  await expect(page.getByRole("region", { name: "Saved spots" })).toHaveCount(0);

  // a browser that never deleted it, as after moving to a new one, gets it all back
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const q = indexedDB.open("lizard");
        q.onerror = () => reject(new Error("open"));
        q.onsuccess = () => {
          const tx = q.result.transaction("tombstones", "readwrite");
          tx.objectStore("tombstones").clear();
          tx.oncomplete = () => {
            q.result.close();
            resolve();
          };
        };
      }),
  );
  await page.goto("/lizard/settings/");
  await page.getByRole("region", { name: "Backup" }).getByLabel("Backup file to restore").setInputFiles(path);
  await expect(page.getByRole("region", { name: "Backup" }).getByRole("status")).toContainText("Restored");
  await page.goto("/lizard/saved/");
  await expect(page.getByRole("region", { name: "Saved spots" }).getByText("QA spot")).toBeVisible();
  await clean(page, problems);
});

test("13. PLO4 equity, labelled as equity, with Monte Carlo seeded", async ({ page, problems }) => {
  await page.goto("/lizard/equity/");
  await page.getByLabel("Player 1: hand or range").fill("AsAhKdKc");
  await page.getByLabel("Player 2: hand or range").fill("Jc9d8h7s");
  await page.getByLabel("Board").fill("");
  await page.getByRole("button", { name: /^(Run|Calculate|Work)/ }).click();
  const equity = page.getByRole("region", { name: "Equity" });
  await expect(equity.getByText(/\d\d\.\d+%/).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/not a strategy/)).toBeVisible();
  await clean(page, problems);
});

test("14. A solve stopped halfway, and a solver that fails, leave the page working", async ({ page, problems }) => {
  await page.goto("/lizard/study/?p=2&s=100&pre=SB:c,BB:x&b=Ks7d2c");
  const stop = page.getByRole("button", { name: "Stop" });
  await expect(stop).toBeVisible({ timeout: 120_000 });
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await clean(page, problems);

  // the worker falls over on the first thing it's asked
  await page.route(/\/solver\/worker\.js/, (r) =>
    r.fulfill({
      contentType: "text/javascript",
      headers: { "Cross-Origin-Embedder-Policy": "require-corp" },
      body: 'self.onmessage = () => { throw new Error("broken on purpose"); };',
    }),
  );
  await page.goto("/lizard/study/?p=6&s=100");
  await expect(page.getByText(/broken on purpose|engine|couldn.t|failed/i).first()).toBeVisible({ timeout: 90_000 });
  await page.getByRole("link", { name: "Practice" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  problems.errors.length = 0; // (the page said what threw, on purpose here)
});

// (needs the real library, which this preview server hasn't got: read through from the live site, so not in CI)
test("11. A texture-filtered flop report says how many flops it stands on", async ({ page, problems }) => {
  test.skip(Boolean(process.env.CI), "reads the live library");
  await page.route(/\/lizard-library\//, async (r) => {
    const u = new URL(r.request().url());
    await r.fulfill({ response: await r.fetch({ url: `https://www.michael-han.com${u.pathname}${u.search}` }) });
  });
  await page.goto("/lizard/reports/");
  await expect(page.getByText(/flop report over its \d+ stored flops/)).toBeVisible({ timeout: 60_000 });
  const shown = page.getByRole("row", { name: "Average" }).first();
  await expect(shown).toBeVisible();
  const all = await shown.textContent();
  await page.getByLabel("Suits").selectOption({ index: 1 });
  await expect(shown).not.toHaveText(all ?? "");
  await expect(page.getByText(/flop report over its \d+ stored flops/)).toBeVisible();
    await clean(page, problems);
});

// (the library has no nuts.json until the builds finish, so the file and its naming in the index are stood in here)
test("11d. A spot with nut shares has a Nut adv column, defined on the page, and the page stays within its width", async ({ page, problems }) => {
  test.skip(Boolean(process.env.CI), "reads the live library");
  // (asked for afresh: the page's own request can carry a condition that gets an empty 304)
  const index = async () => (await (await page.request.get("https://www.michael-han.com/lizard-library/index.json")).json()) as { spots: { id: string; fp: string[] }[] };
  await page.route(/\/lizard-library\//, async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith("/nuts.json")) {
      const fp = (await index()).spots.find((s) => s.id === "srp_btn_bb")!.fp;
      return r.fulfill({ json: { format: 1, nut_eq: 0.8, fp, flops: { "3c2d2c": [0.1, 0.25], "2h2d2c": [0.014, 0.066] } } });
    }
    if (u.pathname.endsWith("/lizard-library/index.json")) {
      const idx = await index();
      return r.fulfill({ json: { ...idx, spots: idx.spots.map((s) => (s.id === "srp_btn_bb" ? { ...s, nuts: "test" } : s)) } });
    }
    return r.fulfill({ response: await r.fetch({ url: `https://www.michael-han.com${u.pathname}${u.search}` }) });
  });
  await page.goto("/lizard/reports/?spot=srp_btn_bb");
  const words = page.getByText(/^Nut adv: from the stored ranges, not solved/);
  await expect(words).toContainText("2 of 1755 flops so far", { timeout: 60_000 });
  await expect(page.getByRole("row", { name: "Average" }).first()).toContainText("BTN +");
  await expect(page.getByRole("button", { name: "Nut adv" })).toBeVisible();
  await clean(page, problems);

  // at a phone's width it joins the columns behind the button
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByText(/Hidden at this width: .*Nut adv\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Nut adv" })).toBeHidden();
  await clean(page, problems);
});

test("11b. A river drill and a turn bet drill: answered by a live solve, or refused in words and not scored", async ({ page, problems }) => {
  test.skip(Boolean(process.env.CI), "reads the live library");
  await page.route(/\/lizard-library\//, async (r) => {
    const u = new URL(r.request().url());
    await r.fulfill({ response: await r.fetch({ url: `https://www.michael-han.com${u.pathname}${u.search}` }) });
  });
  const panel = page.getByRole("tabpanel");
  const decisions = () => panel.getByText("Decisions", { exact: true }).locator("..");
  for (const [view, street, words] of [
    ["oop", "river", /first to act on the river|to act first on the river/],
    ["checkfaces", "turn", /\w+ checks, \w+ bets 75%/],
  ] as const) {
    await page.goto(`/lizard/practice/?tab=drills&spot=srp_sb_bb_2max&street=${street}&view=${view}`);
    const answers = panel.getByRole("group", { name: "Your options" }).getByRole("button").first();
    const again = panel.getByRole("button", { name: "Deal again" });
    // a refused deal says why and scores nothing; the next is dealt on request
    for (let i = 0; i < 8; i++) {
      await expect(answers.or(again).first()).toBeVisible({ timeout: 120_000 });
      if (await answers.isVisible()) break;
      await expect(panel).toContainText("Nothing was scored");
      await expect(decisions()).toContainText("0");
      await again.click();
    }
    await expect(panel).toContainText(words);
    await answers.click();
    await expect(decisions()).toContainText("1");
    await expect(panel.getByRole("button", { name: /^Live solve · [\d.]+% pot from equilibrium/ })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Next hand" })).toBeVisible();
  }
  await clean(page, problems);
});

test("11c. A turn report read from a sample of stored flops says what it stands on", async ({ page, problems }) => {
  test.skip(Boolean(process.env.CI), "reads the live library");
  await page.route(/\/lizard-library\//, async (r) => {
    const u = new URL(r.request().url());
    await r.fulfill({ response: await r.fetch({ url: `https://www.michael-han.com${u.pathname}${u.search}` }) });
  });
  await page.goto("/lizard/reports/?spot=3bp_bb_btn&suits=rainbow");
  const panel = page.getByRole("region", { name: "Turn report", exact: true });
  await panel.getByRole("button", { name: "Read 40 flops" }).click();
  await expect(panel).toContainText(/40 of \d+ flops read/, { timeout: 60_000 });
  await expect(panel).toContainText(/Margin on All turns: ±[\d.]+ points/);
  await expect(panel.getByRole("button", { name: /^Stored turn from the flop library · 3bp_bb_btn · turn report over 40 of \d+ flops/ })).toBeVisible();
  await expect(panel.getByRole("row", { name: /^All turns/ })).toBeVisible();
  await clean(page, problems);
});

// (Practice's two modes that aren't cash, on the real worker)
async function session(page: Page, play: string, then?: () => Promise<unknown>) {
  await page.goto("/lizard/practice/");
  await openGame(page);
  await expect(page.getByRole("button", { name: "New session" })).toBeEnabled({ timeout: 60_000 });
  await page.getByLabel("Play", { exact: true }).selectOption(play);
  await then?.();
  await page.getByRole("button", { name: "New session" }).click();
}

const options = (page: Page) => page.getByRole("group", { name: "Your options" }).getByRole("button");

test("7b. Push/fold: all-in or fold, graded by frequency, and named a model", async ({ page, problems }) => {
  await session(page, "pushfold");
  await expect(options(page).first()).toBeVisible({ timeout: 120_000 });
  const names = (await options(page).allTextContents()).join(" ").toLowerCase();
  expect(names).toMatch(/fold/);
  expect(names).toMatch(/all-in|call/);
  await options(page).first().click();
  await expect(page.getByText("Decisions graded", { exact: true })).toBeVisible();
  await expect(page.getByText(/Push\/fold model \(not a solve\)/).first()).toBeVisible();
  await expect(page.getByText(/^Graded by push\/fold frequency/).first()).toBeVisible();
  await clean(page, problems);
});

test("7e. A 4-bet pot drill plays from the flop, with the preflop said to come from the charts", async ({ page, problems }) => {
  await session(page, "4bet");
  await expect(options(page).first()).toBeVisible({ timeout: 180_000 });
  // the 4-bet and the call were played for you; the pot is one
  const pot = Number((await page.getByRole("region", { name: /table/i }).first().innerText()).match(/pot\s*([\d.]+)/i)?.[1]);
  expect(pot).toBeGreaterThan(30);
  await options(page).first().click();
  await expect(page.getByText("Decisions graded", { exact: true })).toBeVisible({ timeout: 120_000 });
  await clean(page, problems);
});

test("7f. A 4-bet pot dealt to a hand category finds one on the worker in time, or stops in words", async ({ page, problems }) => {
  await session(page, "4bet", async () => {
    await page.getByLabel("Hands", { exact: true }).selectOption("Quads or better");
    await expect(page.locator("#hands-note")).toContainText("Quads or better: ");
  });
  const began = Date.now();
  const stopped = page.getByRole("button", { name: "Try again" });
  await expect(options(page).first().or(stopped)).toBeVisible({ timeout: 200_000 });
  const took = Date.now() - began;
  test.info().annotations.push({ type: "search", description: `${took} ms` });
  console.log(`4-bet quads search: ${took} ms, ${(await stopped.isVisible()) ? "stopped" : "found"}`);
  if (await stopped.isVisible()) await expect(page.getByText(/No 4-bet pot with Quads or better in [\d,]+ deals/)).toBeVisible();
  else await expect(page.getByRole("region", { name: "Table" })).toBeVisible();
  await clean(page, problems);
});

test("7g. Preflop graded by the stored solve where it's that very spot, by the charts where no game is stored, each under its own name, kept apart in History", async ({ page, problems }) => {
  const fetched: string[] = [];
  page.on("request", (r) => {
    if (/\/solver\/pf\//.test(r.url())) fetched.push(r.url());
  });
  // (ticked by default where the game is stored: nothing to tick)
  await session(page, "preflop", () => expect(page.getByLabel("Grade preflop by the preflop solve")).toBeChecked());
  const next = page.getByRole("button", { name: "Next hand" });
  const last = page.getByRole("region", { name: "Last decision" });
  const solve = page.getByRole("button", { name: /Preflop solve \(class-level model\)/ }).first();
  let bySolve = 0;
  for (let i = 0; i < 80 && !bySolve; i += 1) {
    await expect(options(page).first().or(next)).toBeVisible({ timeout: 90_000 });
    if (await next.isVisible()) {
      await next.click();
      continue;
    }
    await options(page).first().click();
    await expect(next.or(options(page).first())).toBeVisible({ timeout: 90_000 });
    if (await solve.isVisible()) {
      // (the source a chip in Last decision: its whole description is its tooltip, and what it opens to)
      await expect(last.getByTitle(/not a full solve/).first()).toBeVisible();
      bySolve += 1;
    }
  }
  expect(bySolve, "preflop graded by the stored solve").toBeGreaterThan(0);
  // The stored solve came down once, and is no custom solve. At 6 players in a cash game the grade asks for the game
  // stored at the charts' own raise sizes (pfChartKey, _ch), which are the sizes the charts' own decisions are
  // in; the tree's own twin is what Study solves.
  expect(new Set(fetched).size).toBe(1);
  expect(fetched[0]).toMatch(/lz4_6max_100bb_ch\.bin$/);
  await openScoreNotes(page);
  await expect(page.getByText(/Preflop so far: \d+ by the preflop solve/)).toBeVisible();

  // The charts grade where no game is stored. They are met in a session of their own (6 players at 250bb, past the
  // stored depths) rather than waited for inside the stored one: since the grade asks the games stored at the charts'
  // own raise sizes, a stored game answers 98% of its spots (6-max 100bb playing the charts, ACCURACY section 18.12), so
  // a chart fallback there is too rare to wait on. (Since 2026-12-14 such a game can be solved in this browser first,
  // its box unticked by default: 7l.)
  await session(page, "preflop", async () => {
    await page.getByLabel("Stack in big blinds").fill("250");
    await expect(page.getByLabel("Grade preflop by the preflop solve")).not.toBeChecked();
    await expect(page.getByText("(solved in this browser first)")).toBeVisible();
  });
  let byChart = 0;
  for (let i = 0; i < 80 && !byChart; i += 1) {
    await expect(options(page).first().or(next)).toBeVisible({ timeout: 90_000 });
    if (await next.isVisible()) {
      await next.click();
      continue;
    }
    await options(page).first().click();
    await expect(next.or(options(page).first())).toBeVisible({ timeout: 90_000 });
    if (await last.getByText(/Preflop charts/).first().isVisible()) byChart += 1;
  }
  expect(byChart, "preflop graded by the charts, named so").toBeGreaterThan(0);
  // (no second file: nothing is stored at this depth)
  expect(new Set(fetched).size).toBe(1);

  await page.goto("/lizard/history/");
  await openBreakdown(page);
  const streets = page.getByRole("table", { name: "Totals by street" });
  await expect(streets.getByRole("row", { name: /preflop/i })).toHaveCount(2);
  await expect(streets).toContainText("Preflop solve");
  await expect(streets).toContainText("Preflop charts");
  await clean(page, problems);
});


test("7h. The solve's raise sizes are offered with the first box, ticked by default, and are off by default; at 2 to 6 players they're the charts' own, and a blind's 10bb 3bet is graded by the solve", async ({ page, problems }) => {
  // Since 2026-11-17 every stored cash game the grade asks is the one at the charts' own sizes (pfGradeSizes, see 7g),
  // at 2 to 6 players, so the second box moves no button: a blind's 3bet over a 2.5bb open is the charts' 10bb, and the
  // solve grades it. Until then 5 players read the tree's own game, whose blinds 3bet 12bb, and this step clicked that.
  await session(page, "preflop", async () => {
    await page.getByLabel("Players", { exact: true }).selectOption("5");
    const sizes = page.getByLabel("Offer the solve's raise sizes");
    await expect(page.getByLabel("Grade preflop by the preflop solve")).toBeChecked();
    await expect(sizes).not.toBeChecked();
    await sizes.check();
    await expect(page.locator("#pf-note")).toContainText("raise sizes are the charts’ own");
  });
  await expect(page.getByText(/preflop graded by the preflop solve, at its raise sizes/).first()).toBeVisible();
  const next = page.getByRole("button", { name: "Next hand" });
  let seen = 0;
  for (let i = 0; i < 80 && !seen; i += 1) {
    await expect(options(page).first().or(next)).toBeVisible({ timeout: 90_000 });
    if (await next.isVisible()) {
      await next.click();
      continue;
    }
    // (a blind's 3bet over a lone open, 4x a 2.5bb open, the charts' size and the stored game's; not over a caller, as the
    // big blind's squeeze adds the caller's chips)
    const raise = options(page).filter({ hasText: /raise\D*10(?![\d.])/ }).first();
    const line = (await page.getByRole("list", { name: "Actions so far" }).allInnerTexts()).join(" ");
    if ((await raise.isVisible()) && !/call|limp/i.test(line)) {
      await raise.click();
      await expect(page.getByRole("button", { name: /Preflop solve \(class-level model\)/ }).first()).toBeVisible({ timeout: 90_000 });
      seen += 1;
    } else await options(page).last().click();
    await expect(next.or(options(page).first())).toBeVisible({ timeout: 90_000 });
  }
  expect(seen).toBeGreaterThan(0);
  await clean(page, problems);
});

test("7j. A game of Lizard's stored grid, 4 players at 40bb: graded by the preflop solve from that game's own file", async ({ page, problems }) => {
  const fetched: string[] = [];
  page.on("request", (r) => {
    if (/\/solver\/pf\//.test(r.url())) fetched.push(r.url());
  });
  await session(page, "preflop", async () => {
    await page.getByLabel("Players", { exact: true }).selectOption("4");
    await page.getByLabel("Stack in big blinds").fill("40");
    await page.getByLabel("Grade preflop by the preflop solve").check();
  });
  const next = page.getByRole("button", { name: "Next hand" });
  const solve = page.getByRole("button", { name: /Preflop solve \(class-level model\)/ }).first();
  let bySolve = 0;
  for (let i = 0; i < 60 && !bySolve; i += 1) {
    await expect(options(page).first().or(next)).toBeVisible({ timeout: 90_000 });
    if (await next.isVisible()) {
      await next.click();
      continue;
    }
    await options(page).first().click();
    await expect(next.or(options(page).first())).toBeVisible({ timeout: 90_000 });
    if (await solve.isVisible()) bySolve += 1;
  }
  expect(bySolve).toBeGreaterThan(0);
  await expect(page.getByRole("region", { name: "Last decision" }).getByTitle(/not a full solve/).first()).toBeVisible();
  // (that game's file and no other: never the 6-max one read as if it were this game)
  expect([...new Set(fetched)].map((u) => u.split("/").pop())).toEqual(["lz4_4max_40bb_ch.bin"]);
  await clean(page, problems);
});

// One table of each format (FEATURE_MATRIX's Formats rows), full hands on the real worker: the hand plays through, preflop
// is graded by the stored solve of that very game where one is stored and by the charts where none is (each under its own
// name), a decision after the flop is graded too, and only that game's preflop file is read.
const FORMATS = [
  // (a cash grade at 2 to 9 players reads the game at the charts' own raise sizes, _ch, not the tree's own: see 7g)
  { name: "cash at 5% capped at 3bb, 6 players at 100bb", players: "6", stack: "100", rake: ["5", "3"], file: "lz4_6max_100bb_r5c3_ch.bin" },
  { name: "full ring, 9 players at 100bb (stored since 2026-11-26)", players: "9", stack: "100", file: "lz4_9max_100bb_ch.bin" },
  { name: "full ring, 8 players at 90bb, between the stored depths", players: "8", stack: "90", file: null },
  { name: "full ring with 3-way flops, 7 players at 100bb", players: "7", stack: "100", file: "lz4_7max_100bb_f3_ch.bin" },
  { name: "short, 3 players at 25bb", players: "3", stack: "25", file: "lz4_3max_25bb_ch.bin" },
  { name: "short, 6 players at 15bb, between push/fold and the stored depths", players: "6", stack: "15", file: null },
  { name: "deep, heads-up at 200bb", players: "2", stack: "200", file: "lz4_2max_200bb_ch.bin" },
  { name: "deep, 6 players at 250bb, past the stored depths", players: "6", stack: "250", file: null },
] as const;
for (const f of FORMATS) {
  test(`7k. A format plays through and grades every street under its own name: ${f.name}`, async ({ page, problems }) => {
    test.slow();
    const fetched: string[] = [];
    page.on("request", (r) => {
      if (/\/solver\/pf\//.test(r.url())) fetched.push(r.url().split("/").pop()!);
    });
    await session(page, "full", async () => {
      await page.getByLabel("Players", { exact: true }).selectOption(f.players);
      await page.getByLabel("Stack in big blinds").fill(f.stack);
      if ("rake" in f) {
        await page.getByLabel("Rake", { exact: true }).fill(f.rake[0]);
        await page.getByLabel("Rake cap").fill(f.rake[1]);
      }
      const box = page.getByLabel("Grade preflop by the preflop solve");
      if (f.file) await expect(box).toBeChecked();
      // (a game no stored solve is of: solved in this browser first only where its box is ticked, never by default: 7l)
      else await expect(box).not.toBeChecked();
    });
    const next = page.getByRole("button", { name: "Next hand" });
    const last = page.getByRole("region", { name: "Last decision" });
    const seen = { solve: 0, charts: 0, later: 0 };
    for (let i = 0; i < 80 && !(seen.later && (f.file ? seen.solve : seen.charts)); i += 1) {
      await expect(options(page).first().or(next)).toBeVisible({ timeout: 120_000 });
      if (await next.isVisible()) {
        await next.click();
        continue;
      }
      // (a call or check where there's one, so hands reach the flop rather than ending in a jam; else the first)
      // (by its name: its text starts with the key drawn on it)
      const keep = page.getByRole("group", { name: "Your options" }).getByRole("button", { name: /^(call|check)/ });
      await ((await keep.count()) ? keep.first() : options(page).first()).click();
      await expect(next.or(options(page).first())).toBeVisible({ timeout: 120_000 });
      const said = await last.innerText();
      if (/^Not graded/m.test(said)) continue;
      // (every graded decision names its source on its badge, under the street, "≈" first where it's approximate)
      const source = said.match(/^(?:preflop|flop|turn|river): you [^\n]*\n(?:≈\n)?([^\n]+)/m)?.[1] ?? "";
      expect(source, said.slice(0, 200)).toMatch(/^(Preflop solve \(class-level model\)|Preflop charts|Multiway solve|Push\/fold model \(not a solve\)|Live solve|Precomputed solution|Stored turn from the flop library|Answer at once|Heuristic rules \(not a solve\)|Equity estimate \(not a solve\))/);
      if (/^preflop: you /m.test(said)) {
        if (source.startsWith("Preflop solve (class-level model)")) seen.solve += 1;
        else if (source.startsWith("Preflop charts")) seen.charts += 1;
      } else if (/^(flop|turn|river): you /m.test(said)) seen.later += 1;
    }
    expect(seen.later, "a decision after the flop graded").toBeGreaterThan(0);
    if (f.file) {
      expect(seen.solve, "preflop graded by that game's stored solve").toBeGreaterThan(0);
      expect([...new Set(fetched)]).toEqual([f.file]);
    } else {
      expect(seen.solve).toBe(0);
      expect(seen.charts, "preflop graded by the charts, named so").toBeGreaterThan(0);
      expect(fetched).toEqual([]);
    }
    await clean(page, problems);
  });
}

test("7l. A game no stored solve is of, its box ticked: solved in this browser beside the table, then graded by that solve, by EV", async ({ page, problems }) => {
  test.slow();
  const fetched: string[] = [];
  page.on("request", (r) => {
    if (/\/solver\/pf\//.test(r.url())) fetched.push(r.url());
  });
  // (heads-up at 33bb: between the stored depths, and a tree the browser solves in seconds)
  await session(page, "preflop", async () => {
    await page.getByLabel("Players", { exact: true }).selectOption("2");
    await page.getByLabel("Stack in big blinds").fill("33");
    const box = page.getByLabel("Grade preflop by the preflop solve");
    await expect(box).not.toBeChecked();
    await expect(page.getByText(/No stored solve is of this game\. Ticked, Practice solves its preflop in this browser/)).toBeVisible();
    await box.check();
  });
  const status = page.getByRole("status", { name: "Preflop solve" });
  await expect(status).toBeVisible({ timeout: 120_000 });
  await expect(status).toContainText(/Solving this game’s preflop in this browser|preflop is solved in this browser/);
  const next = page.getByRole("button", { name: "Next hand" });
  const last = page.getByRole("region", { name: "Last decision" });
  const solve = page.getByRole("button", { name: /Preflop solve \(class-level model\)/ }).first();
  let bySolve = 0;
  let byChart = 0;
  for (let i = 0; i < 80 && !bySolve; i += 1) {
    await expect(options(page).first().or(next)).toBeVisible({ timeout: 120_000 });
    if (await next.isVisible()) {
      await next.click();
      continue;
    }
    await options(page).first().click();
    await expect(next.or(options(page).first())).toBeVisible({ timeout: 120_000 });
    if (await solve.isVisible()) bySolve += 1;
    else if (await last.getByText(/Preflop charts/).first().isVisible()) byChart += 1;
  }
  expect(bySolve, `graded by the solve run here (${byChart} by the charts while it ran)`).toBeGreaterThan(0);
  await expect(status).toContainText("This game’s preflop is solved in this browser (");
  // (named for what it is: the class-level model, run in this browser, not a stored file)
  await expect(last.getByTitle(/run in this browser/).first()).toBeVisible();
  await expect(last.getByTitle(/not a full solve/).first()).toBeVisible();
  expect(fetched, "no stored file is of this game").toEqual([]);
  // (kept in this browser's own store for next time, under the solver's build and the game)
  const kept = await page.evaluate(
    () =>
      new Promise<string[]>((res) => {
        const q = indexedDB.open("lizard-pf");
        q.onsuccess = () => {
          const k = q.result.transaction("solves").objectStore("solves").getAllKeys();
          k.onsuccess = () => res(k.result.map(String));
          k.onerror = () => res([]);
        };
        q.onerror = () => res([]);
      }),
  );
  expect(kept.some((k) => /lz\d_2max_33bb_ch$/.test(k)), kept.join(", ")).toBe(true);
  await clean(page, problems);
});

test("7m. A tournament spot no stored solve is of, its box ticked: solved in prize equity in this browser, then the preflop played and graded on that solve (W18)", async ({ page, problems }) => {
  test.slow();
  const fetched: string[] = [];
  page.on("request", (r) => {
    if (/\/solver\/pf\/icm/.test(r.url())) fetched.push(r.url());
  });
  // (3 players at 21bb, the button short at 13bb, 50/30/20: no stored spot, and a tree the browser solves in seconds)
  await session(page, "tournament", async () => {
    await page.getByLabel("Players", { exact: true }).selectOption("3");
    await page.getByLabel("Stack in big blinds").fill("21");
    await page.getByLabel("Stack at BTN").fill("13");
    const box = page.getByLabel("Grade preflop by the preflop solve");
    await expect(box).not.toBeChecked();
    await expect(page.getByText(/No stored solve is of this spot\. Ticked, Practice solves its preflop in this browser beside the table, in prize equity/)).toBeVisible();
    await box.check();
    await expect(page.getByText(/the preflop is solved for this spot in prize equity in this browser/)).toBeVisible();
  });
  const status = page.getByRole("status", { name: "Preflop solve" });
  await expect(status).toBeVisible({ timeout: 120_000 });
  const next = page.getByRole("button", { name: "Next hand" });
  const last = page.getByRole("region", { name: "Last decision" });
  const solve = page.getByRole("button", { name: /Preflop solve \(class-level model\)/ }).first();
  let bySolve = 0;
  let byChart = 0;
  for (let i = 0; i < 80 && !bySolve; i += 1) {
    await expect(options(page).first().or(next)).toBeVisible({ timeout: 120_000 });
    if (await next.isVisible()) {
      await next.click();
      continue;
    }
    await options(page).first().click();
    await expect(next.or(options(page).first())).toBeVisible({ timeout: 120_000 });
    if (await solve.isVisible()) bySolve += 1;
    else if (await last.getByText(/Preflop charts/).first().isVisible()) byChart += 1;
  }
  expect(bySolve, `graded by the solve run here (${byChart} by the charts while it ran)`).toBeGreaterThan(0);
  await expect(status).toContainText("This game’s preflop is solved in this browser (");
  await expect(status).toContainText("prize equity (ICM, Malmuth-Harville)");
  // (named for what it is: the class-level model paid in prize equity, run in this browser, not a stored file)
  await expect(last.getByTitle(/run in this browser/).first()).toBeVisible();
  await expect(last.getByTitle(/prize equity/).first()).toBeVisible();
  expect(fetched, "no stored tournament file is of this spot").toEqual([]);
  // (kept in this browser's own store for next time, under the solver's build and the spot)
  const kept = await page.evaluate(
    () =>
      new Promise<string[]>((res) => {
        const q = indexedDB.open("lizard-pf");
        q.onsuccess = () => {
          const k = q.result.transaction("solves").objectStore("solves").getAllKeys();
          k.onsuccess = () => res(k.result.map(String));
          k.onerror = () => res([]);
        };
        q.onerror = () => res([]);
      }),
  );
  expect(kept.some((k) => /icm3_[0-9a-f]{16}$/.test(k)), kept.join(", ")).toBe(true);
  await clean(page, problems);
});

test("7n. A real final table from the Tournaments page: open in Study on its stored preflop solve, and dealt in Practice graded by it (W23)", async ({ page, problems }) => {
  test.slow();
  const fetched: string[] = [];
  page.on("request", (r) => {
    if (/\/solver\/pf\/icm/.test(r.url())) fetched.push(r.url().split("/").pop()!);
  });
  const open = async (): Promise<Locator> => {
    await page.goto("/lizard/tournaments/");
    await page.locator("summary").filter({ hasText: /^Real final tables/ }).click();
    const row = page.getByRole("listitem", { name: "WSOP Main Event 2025, 9 left" });
    await expect(row).toContainText("9 left, 40.6bb average (14.8 to 67.6bb), at 800k/1.6M, 1.6M big-blind ante.");
    await expect(row.getByRole("link", { name: "PokerNews, live report, day 9" })).toHaveAttribute("href", /^https:\/\/www\.pokernews\.com\/tours\/wsop\/2025-wsop\//);
    return row;
  };
  await (await open()).getByRole("link", { name: "Study WSOP Main Event 2025, 9 left" }).click();
  await expect(page).toHaveURL(/\/study/);
  await expect(page.getByText(/Your setup: .*payouts 10,000,000\/6,000,000\//).first()).toBeVisible();
  await expect(actions(page)).toBeVisible({ timeout: 120_000 });
  // (its first hand, first in from UTG, from the stored file, under the class-level solve's own name)
  await expect(page.getByRole("status").filter({ hasText: /UTG to act .*Preflop solve \(class-level model\).* precomputed .* paid in prize equity/ })).toBeVisible({ timeout: 120_000 });
  expect(new Set(fetched).size, "one stored file").toBe(1);
  const file = fetched[0];

  await (await open()).getByRole("link", { name: "Practice WSOP Main Event 2025, 9 left" }).click();
  await expect(page.getByText("Started WSOP Main Event 2025, 9 left.")).toBeVisible({ timeout: 120_000 });
  const next = page.getByRole("button", { name: "Next hand" });
  const solve = page.getByRole("region", { name: "Last decision" }).getByRole("button", { name: /Preflop solve \(class-level model\)/ }).first();
  for (let i = 0; i < 20 && !(await solve.isVisible()); i += 1) {
    await expect(options(page).first().or(next)).toBeVisible({ timeout: 120_000 });
    if (await next.isVisible()) await next.click();
    else {
      await options(page).first().click();
      await expect(next.or(options(page).first())).toBeVisible({ timeout: 120_000 });
    }
  }
  await expect(solve, "the first decision graded by the table's stored solve").toBeVisible();
  expect([...new Set(fetched)], "the same stored file").toEqual([file]);
  await clean(page, problems);
});

test("7i. A link that lands on a hand under way asks first, with keeping it the focused answer", async ({ page, problems }) => {
  await session(page, "preflop", async () => {});
  await options(page).first().or(page.getByRole("button", { name: "Next hand" })).waitFor({ timeout: 90_000 });
  // (a hand finished or a move made: something to lose)
  if (await options(page).first().isVisible()) await options(page).first().click();
  // (in the page, as a link in the app goes: a new load is a new page with nothing running)
  await page.evaluate(() => {
    history.pushState(null, "", `${location.pathname}?play=preflop&seat=moves&players=2&stack=40`);
    dispatchEvent(new PopStateEvent("popstate"));
  });
  const ask = page.getByRole("alertdialog", { name: "A session is under way" });
  await expect(ask).toBeVisible();
  await expect(page.getByRole("button", { name: "Keep this session" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(page.getByText(/^Kept this session\./)).toBeVisible();
  await clean(page, problems);
});

test("7c. A tournament session in prize equity says so, with chip EV apart from it", async ({ page, problems }) => {
  await session(page, "tournament", () => page.getByLabel("Stack at UTG").fill("10"));
  await expect(options(page).first()).toBeVisible({ timeout: 120_000 });
  await page.screenshot({ path: "e2e-results/shots/desktop/practice-tournament.png" });
  await options(page).first().click();
  await expect(page.getByText("Decisions graded", { exact: true })).toBeVisible();
  await expect(page.getByTitle(/chip chart with a risk premium|prize equity · /).first()).toBeVisible();
  await page.screenshot({ path: "e2e-results/shots/desktop/practice-tournament-graded.png", fullPage: true });

  await session(page, "tournament", () => page.getByLabel("Answers in").selectOption("chips"));
  await expect(options(page).first()).toBeVisible({ timeout: 120_000 });
  await options(page).first().click();
  await expect(page.getByText("Decisions graded", { exact: true })).toBeVisible();
  await clean(page, problems);
});

test("14b. The keyboard alone: a page change moves focus, the grid is one tab stop, and playing an action keeps your place", async ({ page, problems }) => {
  await page.goto("/lizard/");
  // (Ranges, picked from the bar by the keyboard)
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Ranges", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveTitle(/Ranges/);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  await page.goto("/lizard/study/?p=6&s=100");
  await expect(actions(page).getByRole("button").first()).toBeVisible({ timeout: 120_000 });
  const grid = page.getByRole("grid").first();
  await expect(grid.locator('[tabindex="0"]')).toHaveCount(1);
  await grid.locator('[tabindex="0"]').focus();
  const from = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  await page.keyboard.press("ArrowRight");
  const to = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  expect(to).not.toBe(from);
  await expect(page).not.toHaveURL(/pre=/); // (the grid's arrows, not the line's)
  await page.keyboard.press("End");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.closest('[role="grid"]') === null)).toBe(true);

  await actions(page).getByRole("button", { name: /^fold/ }).first().focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/pre=/);
  await expect(actions(page).getByRole("strong")).toHaveText("HJ");
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest('[aria-label="Actions"]') !== null), { timeout: 10_000 })
    .toBe(true);
  await clean(page, problems);
});

test("14c. Painting a range by dragging still paints, in Study's build mode", async ({ page, problems }) => {
  await page.goto("/lizard/study/?p=6&s=100");
  await expect(actions(page).getByRole("button").first()).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: /Build/ }).first().click();
  const grid = page.getByRole("grid").first();
  await expect(grid).toBeVisible();
  const cell = (i: number) => grid.getByRole("gridcell").nth(i);
  const before = await Promise.all([0, 1, 2, 3].map((i) => cell(i).getAttribute("aria-label")));
  const a = await cell(0).boundingBox();
  const b = await cell(3).boundingBox();
  await page.mouse.move(a!.x + a!.width / 2, a!.y + a!.height / 2);
  await page.mouse.down();
  await page.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2, { steps: 8 });
  await page.mouse.up();
  for (const i of [0, 1, 2, 3]) await expect(cell(i)).not.toHaveAttribute("aria-label", before[i] ?? "");
  await page.screenshot({ path: "e2e-results/shots/desktop/study-build-drag.png" });
  await clean(page, problems);
});

test("7d. An exploit drill against an assumed profile, on the real worker, and the scenario saved and started again", async ({ page, problems }) => {
  await session(page, "srp", async () => {
    await page.getByLabel("Exploit").selectOption("station");
    await page.getByRole("button", { name: "Save scenario" }).click();
    const form = page.getByRole("form", { name: "Save scenario" });
    await form.getByRole("textbox").first().fill("QA station");
    // (Enter saves: it's inside the New session form, and must not start a session)
    await form.getByRole("textbox").first().press("Enter");
    await expect(page.getByText(/Saved in this browser/)).toBeVisible();
    await expect(options(page)).toHaveCount(0);
    await form.getByRole("button", { name: "Close" }).click();
  });
  await expect(options(page).first()).toBeVisible({ timeout: 120_000 });
  await page.screenshot({ path: "e2e-results/shots/desktop/practice-exploit.png" });
  await options(page).first().click();
  // (the profile re-solved across the tree where the worker can hold it, engine/profile_solve.py; the one-node best
  // response elsewhere, each under its own name)
  await expect(
    page.getByText(/^Graded against: (Exploit re-solve against an assumed profile \(not an equilibrium\)|Exploiting an assumed profile \(best response, not a solve\))/),
  ).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: "e2e-results/shots/desktop/practice-exploit-graded.png", fullPage: true });
  // The next decision is its own live solve at Quick.
  const next = page.getByRole("button", { name: /next/i }).first();
  if (await next.isVisible().catch(() => false)) await next.click();
  await expect(options(page).first()).toBeEnabled({ timeout: 120_000 });
  // Played to its end: every move of the opponent's after the flop is drawn from the read (engine/exploit_play.py), and
  // the hand says how many were, so its chips count in Net against the profile only where all of them were.
  const said = page.getByText(/^(Their move|All \d+ of their moves|\d+ of their \d+ moves) after the flop|^No move of theirs after the flop/);
  for (let i = 0; i < 8 && !(await said.isVisible()); i++) {
    const opt = options(page).first();
    await expect(opt.or(said)).toBeVisible({ timeout: 120_000 });
    if (await said.isVisible()) break;
    await opt.click();
    await expect(opt.or(said)).toBeVisible({ timeout: 120_000 });
  }
  await expect(said).toBeVisible();
  // (a move the read can't draw, their hand off their range for the line, is the equilibrium's and says why; never "can't
  // play a read", which is a solver with no engine/)
  await expect(page.getByText(/can't play a read/)).toHaveCount(0);
  await expect(page.getByText("Net against the profile", { exact: true })).toBeVisible();

  await page.goto("/lizard/saved/");
  await page.getByRole("link", { name: "Start QA station" }).click();
  await expect(page).toHaveURL(/\/practice/);
  // (a hand kept in time comes back with the page and the link asks first; one not yet kept doesn't, and it starts at once)
  const asked = page.getByRole("alertdialog", { name: "A session is under way" });
  const started = page.getByText("Started QA station.");
  await expect(asked.or(started)).toBeVisible();
  if (await asked.isVisible()) await asked.getByRole("button", { name: "Start the new one" }).click();
  await expect(started).toBeVisible();
  await expect(page.getByLabel("Play", { exact: true })).toHaveValue("srp");
  await expect(options(page).first()).toBeVisible({ timeout: 120_000 });
  await clean(page, problems);
});

test("10b. The filters narrow every report, in the URL, and a breakdown's row opens its decisions", async ({ page, problems }) => {
  await page.goto("/lizard/analyze/");
  await page.getByLabel("Paste hand histories").fill([hh("stars_6max_srp.txt"), hh("stars_3bet_pot.txt"), hh("gg_limped_multiway.txt")].join("\n\n\n"));
  await page.getByRole("button", { name: "Import pasted hands" }).click();
  // (hands of several days are several sessions: all of them at once)
  await page.getByRole("link", { name: "All hands together" }).click();
  await page.getByRole("tab", { name: "Grades & leaks" }).click();
  await page.locator("select").filter({ has: page.locator('option[value="library"]') }).selectOption("library");
  await noPreflopSolves(page);
  await page.getByRole("button", { name: /^Grade \d/ }).click();
  const report = page.getByRole("region", { name: "Report" });
  await expect(report).toBeVisible({ timeout: 180_000 });
  const filters = page.getByRole("region", { name: "Filters" });
  await expect(filters).toBeVisible();

  // (every breakdown is folded under one line beneath the misses)
  await report.getByText(/^Every breakdown/).click();
  const breaks = page.getByRole("group", { name: "Breakdowns" });
  await expect(breaks).toBeVisible({ timeout: 120_000 });
  await page.screenshot({ path: "e2e-results/shots/desktop/analyze-reports.png", fullPage: true });
  for (const by of ["Street", "Bet size faced", "Effective stack", "Flop: suits"]) {
    await breaks.getByLabel("Break decisions down by").selectOption({ label: by });
    await expect(breaks.getByRole("table").or(breaks.getByText(/can be broken down this way/)).first()).toBeVisible({ timeout: 60_000 });
  }
  await breaks.getByLabel("Break decisions down by").selectOption({ label: "Street" });
  const open = breaks.getByRole("button", { name: /^Decisions: / }).first();
  await open.click();
  await expect(open).toHaveAttribute("aria-expanded", "true");

  await filters.getByRole("button", { name: /^Filters/ }).click();
  const pot = filters.getByLabel("Pot", { exact: true });
  const pots = (await pot.locator("option").allTextContents()).filter((t) => t !== "Any");
  expect(pots.length).toBeGreaterThan(1);
  await pot.selectOption(pots[0]);
  await expect(page).toHaveURL(/[?&]pot=/);
  await expect(filters.getByRole("status", { name: "Sample after filtering" })).toContainText(/1 hand of 3/);
  await page.reload();
  await expect(page.getByRole("region", { name: "Filters" }).getByLabel("Pot", { exact: true })).toHaveValue(pots[0]);

  // The filters saved as a report, and opened again from Saved
  await page.getByRole("button", { name: "Save this report" }).click();
  const save = page.getByRole("form", { name: "Save this report" });
  await save.getByRole("textbox", { name: "Name" }).fill("QA report");
  await save.getByRole("button", { name: "Save" }).click();
  await expect(save.getByRole("status")).toContainText("Saved in this browser.");
  await page.goto("/lizard/saved/");
  await page.getByRole("link", { name: "Open QA report" }).click();
  await expect(page).toHaveURL(/\/analyze\?pot=/);
  await expect(page.getByRole("region", { name: "Filters" }).getByRole("status", { name: "Sample after filtering" })).toContainText(/1 hand of 3/);
  await clean(page, problems);
});

test("10c. Review's plan starts empty, reads what's graded, and its practice step opens a started session", async ({ page, problems }) => {
  await page.goto("/lizard/progress/");
  await expect(page.getByRole("heading", { level: 1, name: "Review" })).toBeVisible();
  const start = page.getByRole("region", { name: "Start here" });
  await expect(start.getByRole("link", { name: "Play hands in Practice" })).toBeVisible();
  await start.getByRole("link", { name: "Import hands in Analyze" }).click();
  await expect(page).toHaveURL(/\/analyze/);

  await page.getByLabel("Paste hand histories").fill([hh("stars_6max_srp.txt"), hh("stars_3bet_pot.txt"), hh("gg_limped_multiway.txt")].join("\n\n\n"));
  await page.getByRole("button", { name: "Import pasted hands" }).click();
  // (hands of several days are several sessions: all of them at once)
  await page.getByRole("link", { name: "All hands together" }).click();
  await page.getByRole("tab", { name: "Grades & leaks" }).click();
  await page.locator("select").filter({ has: page.locator('option[value="library"]') }).selectOption("library");
  await noPreflopSolves(page);
  await page.getByRole("button", { name: /^Grade \d/ }).click();
  await expect(page.getByRole("region", { name: "Report" })).toBeVisible({ timeout: 180_000 });

  // Graded and clean, there's nothing to do yet, and the page says so
  await page.goto("/lizard/progress/");
  await expect(page.getByRole("region", { name: "Start here" })).toContainText(/Nothing to do yet over/);

  // Marked as missed in the browser's own store, as a worse player's grades would be
  await page.evaluate(
    () =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open("lizard");
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const store = open.result.transaction("decisions", "readwrite").objectStore("decisions");
          const all = store.getAll();
          all.onsuccess = () => {
            for (const d of all.result) store.put({ ...d, verdict: "Mistake" });
            store.transaction.oncomplete = () => (open.result.close(), done());
          };
        };
      }),
  );
  await page.goto("/lizard/progress/");
  await expect(page.getByRole("region", { name: "Start here" })).toHaveCount(0);
  const drill = page.getByRole("region", { name: "Practice drill" });
  await expect(drill).toBeVisible();
  await page.screenshot({ path: "e2e-results/shots/desktop/plan.png", fullPage: true });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: "e2e-results/shots/desktop/plan-phone.png", fullPage: true });
  expect(await overflow(page), "sideways scroll at phone width, px").toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1440, height: 900 });

  await drill.getByRole("link", { name: /^Practice / }).first().click();
  await expect(page).toHaveURL(/\/practice/);
  await expect(page.getByRole("status").filter({ hasText: /^Started / })).toBeVisible({ timeout: 60_000 });
  await expect(page).not.toHaveURL(/play=/);
  await clean(page, problems);
});

test("10e. Two hands of a game no stored solve is of: the game solved once in this browser, with its progress, and both graded by it, by EV", async ({ page, problems }) => {
  test.slow();
  // (4 players at 100bb with the small blind on 32.4bb, still to act at the button's 3bet: too short for the stored 100bb
  // game (docs/ACCURACY.md section 50), so the game at its own stacks, a tree the browser solves in under a minute; two hands of it, one solve)
  const one = hh("stars_run_twice.txt").replace("Seat 3: sb_guy ($100 in chips)", "Seat 3: sb_guy ($32.40 in chips)");
  const two = one.replace(/Hand #(\d+)/, (_m, n: string) => `Hand #${Number(n) + 1}`);
  await page.goto("/lizard/analyze/");
  await page.getByLabel("Paste hand histories").fill([one, two].join("\n\n\n"));
  await page.getByRole("button", { name: "Import pasted hands" }).click();
  await expect(page.getByRole("status", { name: "Import result" })).toContainText(/2/);
  await page.getByRole("tab", { name: "Grades & leaks" }).click();
  await page.locator("select").filter({ has: page.locator('option[value="preflop"]') }).selectOption("preflop");
  await expect(page.getByLabel("Solve preflop games")).toHaveValue("900");
  await page.getByLabel("Solve preflop games").selectOption("300");
  // (the progress line can come and go between two looks: every text it showed is kept)
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { pfSeen: string[] }).pfSeen = seen;
    new MutationObserver(() => {
      const t = document.querySelector('[aria-label="Preflop solve progress"]')?.textContent;
      if (t && seen.at(-1) !== t) seen.push(t);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.getByRole("button", { name: /^Grade \d/ }).click();
  const done = page.getByRole("status").filter({ hasText: /^Done: / });
  await expect(done).toBeVisible({ timeout: 240_000 });
  await expect(done).toContainText(/Preflop: solved [^;]+ in this browser\./);
  const seen = await page.evaluate(() => (window as unknown as { pfSeen: string[] }).pfSeen);
  expect(seen.length, "the solve's progress shown while it ran").toBeGreaterThan(0);
  expect(seen[0]).toMatch(/^Solving this game’s preflop in this browser \(.+\): \d+%/);
  // Every preflop decision of both hands graded by that one solve, by EV, its grade stamped with the game solved here
  const ds = await page.evaluate(
    () =>
      new Promise<{ street: string; source: string; byEv?: boolean; version?: string; evLossBb: number | null }[]>((res, rej) => {
        const q = indexedDB.open("lizard");
        q.onsuccess = () => {
          const all = q.result.transaction("decisions").objectStore("decisions").getAll();
          all.onsuccess = () => res(all.result);
          all.onerror = () => rej(all.error);
        };
        q.onerror = () => rej(q.error);
      }),
  );
  const pre = ds.filter((d) => d.street === "preflop");
  expect(pre.length).toBeGreaterThanOrEqual(2);
  for (const d of pre) {
    expect(d.source, JSON.stringify(d)).toBe("preflop-solve");
    expect(d.evLossBb).not.toBeNull();
    expect(d.version).toMatch(/\+pf:lz\d_4max_s100-100-32\.5-100_ch:solved$/);
  }
  expect(new Set(pre.map((d) => d.version)).size, "one game, one solve").toBe(1);
  await clean(page, problems);
});

test("10f. A site's 3bet near the solve's size is read at it, by EV, and the label says so", async ({ page, problems }) => {
  // (the big blind's 3bet to 11bb over a 2.5bb open, where the stored game's is 10bb: 10% off, read at 10bb; nothing
  // solved here)
  await page.goto("/lizard/analyze/");
  await page.getByLabel("Paste hand histories").fill(hh("stars_3bet_pot.txt"));
  await page.getByRole("button", { name: "Import pasted hands" }).click();
  await expect(page.getByRole("status", { name: "Import result" })).toContainText(/1/);
  await page.getByRole("tab", { name: "Grades & leaks" }).click();
  await page.locator("select").filter({ has: page.locator('option[value="preflop"]') }).selectOption("preflop");
  await noPreflopSolves(page);
  await page.getByRole("button", { name: /^Grade \d/ }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Done: / })).toBeVisible({ timeout: 180_000 });
  const ds = await page.evaluate(
    () =>
      new Promise<{ street: string; source: string; byEv?: boolean; label: string; evLossBb: number | null; action: string }[]>((res, rej) => {
        const q = indexedDB.open("lizard");
        q.onsuccess = () => {
          const all = q.result.transaction("decisions").objectStore("decisions").getAll();
          all.onsuccess = () => res(all.result);
          all.onerror = () => rej(all.error);
        };
        q.onerror = () => rej(q.error);
      }),
  );
  const three = ds.find((d) => d.street === "preflop" && /raise/.test(d.action));
  expect(three, JSON.stringify(ds.map((d) => [d.street, d.action, d.source]))).toBeDefined();
  expect(three!.source).toBe("preflop-solve");
  expect(three!.byEv).toBe(true);
  expect(three!.evLossBb).not.toBeNull();
  expect(three!.label).toContain("read at the solve's raise sizes: your raise to 11bb as 10bb");
  await clean(page, problems);
});

test("10g. A site's raises past 10% of the solve's size: the games at the hands' own sizes solved here, by EV, the sizes named; one past the solver's sizes left to the charts in words; the kept game read by a later import", async ({ page, problems }) => {
  test.slow();
  // (heads-up at 100bb, trees this browser solves in seconds. The stored game opens 3bb from the small blind)
  const hand = (n: number, hero: "sb" | "bb", line: string[]) =>
    [
      `PokerStars Hand #24010000000${n}: Hold'em No Limit ($0.50/$1.00 USD) - 2026/12/01 20:0${n}:00 ET`,
      "Table 'Lyra' 2-max Seat #1 is the button",
      `Seat 1: ${hero === "sb" ? "HeroName" : "villain_1"} ($100 in chips)`,
      `Seat 2: ${hero === "sb" ? "villain_1" : "HeroName"} ($100 in chips)`,
      `${hero === "sb" ? "HeroName" : "villain_1"}: posts small blind $0.50`,
      `${hero === "sb" ? "villain_1" : "HeroName"}: posts big blind $1`,
      "*** HOLE CARDS ***",
      `Dealt to HeroName [${hero === "sb" ? "Ah 9d" : "Ks Qs"}]`,
      ...line,
      "*** SUMMARY ***",
      "Total pot $2 | Rake $0",
    ].join("\n");
  const opened = hand(1, "sb", ["HeroName: raises $1.50 to $2.50", "villain_1: folds", "Uncalled bet ($1.50) returned to HeroName", "HeroName collected $2 from pot"]);
  const raised = hand(2, "bb", ["villain_1: raises $1.40 to $2.40", "HeroName: raises $7.60 to $10", "villain_1: folds", "Uncalled bet ($7.60) returned to HeroName", "HeroName collected $4.80 from pot"]);
  const big = hand(3, "sb", ["HeroName: raises $6 to $7", "villain_1: folds", "Uncalled bet ($6) returned to HeroName", "HeroName collected $2 from pot"]);
  const later = hand(4, "bb", ["villain_1: raises $1.50 to $2.50", "HeroName: raises $7.50 to $10", "villain_1: folds", "Uncalled bet ($7.50) returned to HeroName", "HeroName collected $5 from pot"]);
  const graded = async (text: string) => {
    await page.goto("/lizard/analyze/");
    await page.getByLabel("Paste hand histories").fill(text);
    await page.getByRole("button", { name: "Import pasted hands" }).click();
    await expect(page.getByRole("status", { name: "Import result" })).toBeVisible();
    await page.getByRole("tab", { name: "Grades & leaks" }).click();
    await page.locator("select").filter({ has: page.locator('option[value="preflop"]') }).selectOption("preflop");
    await page.getByLabel("Solve preflop games").selectOption("300");
    await page.getByRole("button", { name: /^Grade \d/ }).click();
    const done = page.getByRole("status").filter({ hasText: /^Done: / });
    await expect(done).toBeVisible({ timeout: 240_000 });
    const ds = await page.evaluate(
      () =>
        new Promise<{ action: string; source: string; byEv?: boolean; label: string; note?: string; version?: string; pfWhy?: string; evLossBb: number | null }[]>((res, rej) => {
          const q = indexedDB.open("lizard");
          q.onsuccess = () => {
            const all = q.result.transaction("decisions").objectStore("decisions").getAll();
            all.onsuccess = () => res(all.result);
            all.onerror = () => rej(all.error);
          };
          q.onerror = () => rej(q.error);
        }),
    );
    return { ds, done: await done.innerText() };
  };
  const first = await graded([opened, raised, big].join("\n\n\n"));
  expect(first.done).toMatch(/Preflop: solved .+ in this browser/);
  const of = (ds: typeof first.ds, action: RegExp) => ds.find((d) => action.test(d.action))!;
  const show = JSON.stringify(first.ds);
  // Your 2.5bb open and the 2.4bb one you 3bet, each in a game solved here with a 2.5bb open in it
  for (const a of [/raise to 2\.5/, /raise to 10/]) {
    const d = of(first.ds, a);
    expect(d, show).toMatchObject({ source: "preflop-solve", byEv: true });
    expect(d.evLossBb, show).not.toBeNull();
    expect(d.version, show).toMatch(/\+pf:lz\d_2max_100bb_ch_at-so2\.5[\w.-]*:solved$/);
    expect(d.label).toContain("run in this browser");
    expect(d.note).toContain("at this hand's own sizes: the small blind's open to 2.5bb");
  }
  expect(of(first.ds, /raise to 10/).label).toContain("SB's raise to 2.4bb as 2.5bb");
  // 7bb is past what the solver takes: the charts', labelled, with the reason
  const charts = of(first.ds, /raise to 7/);
  expect(charts, show).toMatchObject({ source: "charts", byEv: false, evLossBb: null });
  expect(charts.pfWhy).toContain("your raise to 7bb is past the sizes it takes for the small blind's open (2 to 5bb)");
  // The words reach the page with the hand
  await page.getByRole("tab", { name: "Hands" }).click();
  await page.getByRole("row", { name: /^Hand / }).getByRole("button", { name: /^Open the hand/ }).first().click();
  const grade = page.getByRole("region", { name: "Hand", exact: true }).getByRole("group", { name: /^Grade of preflop decision/ }).first();
  await expect(grade).toHaveAttribute("title", /own sizes: the small blind.s open to 2\.5bb|past the sizes it takes/);
  // A later import, the page loaded afresh: a line the kept game holds is read from it, nothing solved
  const next = await graded(later);
  expect(next.done).not.toMatch(/Preflop: solved/);
  const again = next.ds.filter((d) => /raise to 10/.test(d.action));
  expect(again).toHaveLength(2);
  for (const d of again) expect(d).toMatchObject({ source: "preflop-solve", byEv: true });
  expect(new Set(again.map((d) => d.version?.replace(/:\w+$/, ""))).size, "one game for both").toBe(1);
  await clean(page, problems);
});

test("10d. A decision missed in Analyze goes to Review by a press, comes back graded with nothing solved, and can be deleted", async ({ page, problems }) => {
  await page.goto("/lizard/analyze/");
  await page.getByLabel("Paste hand histories").fill(hh("stars_6max_srp.txt"));
  await page.getByRole("button", { name: "Import pasted hands" }).click();
  await page.getByRole("tab", { name: "Grades & leaks" }).click();
  await page.locator("select").filter({ has: page.locator('option[value="library"]') }).selectOption("library");
  await noPreflopSolves(page);
  await page.getByRole("button", { name: /^Grade \d/ }).click();
  await expect(page.getByRole("region", { name: "Report" })).toBeVisible({ timeout: 180_000 });
  // Marked as missed in the browser's own store, as the fixtures grade clean
  await page.evaluate(
    () =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open("lizard");
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const store = open.result.transaction("decisions", "readwrite").objectStore("decisions");
          const all = store.getAll();
          all.onsuccess = () => {
            for (const d of all.result) store.put({ ...d, verdict: "Mistake" });
            store.transaction.oncomplete = () => (open.result.close(), done());
          };
        };
      }),
  );
  await page.reload();
  await page.getByRole("tab", { name: "Hands" }).click();
  await page.getByRole("row", { name: /^Hand / }).getByRole("button", { name: /^Open the hand/ }).first().click();
  const hand = page.getByRole("region", { name: "Hand", exact: true });
  await expect(hand.getByText(/Misses reach Review only through Add to review/)).toBeVisible();
  const add = hand.getByRole("button", { name: /^Add to review: / }).first();
  await add.click();
  await expect(hand.getByRole("status").filter({ hasText: /^Added, due tomorrow/ })).toBeVisible();
  // the same spot pressed again isn't a second entry
  await page.reload();
  await page.getByRole("tab", { name: "Hands" }).click();
  await page.getByRole("row", { name: /^Hand / }).getByRole("button", { name: /^Open the hand/ }).first().click();
  await hand.getByRole("button", { name: /^Add to review: / }).first().click();
  await expect(hand.getByRole("status").filter({ hasText: /^Already kept/ })).toBeVisible();
  await hand.getByRole("link", { name: "Review" }).first().click();

  await expect(page).toHaveURL(/\/progress/);
  const entry = page.getByText("Added from Analyze").first();
  await expect(entry).toBeVisible();
  await page.screenshot({ path: "e2e-results/shots/desktop/review-from-analyze.png", fullPage: true });
  await page.getByRole("button", { name: /^Retry early: / }).first().click();
  const retry = page.getByRole("region", { name: "Retry" });
  await expect(retry.getByText(/Against the answer kept in Analyze; nothing solved/)).toBeVisible();
  await retry.getByRole("group", { name: "Your options" }).getByRole("button").first().click();
  await expect(retry.getByText(/The same answer both times/)).toBeVisible();
  await page.getByRole("button", { name: /^Delete: / }).first().click();
  await page.getByRole("button", { name: "Delete this entry" }).click();
  await expect(page.getByText("Added from Analyze")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Review" })).toBeVisible();
  await expect(page.getByText("Added from Analyze")).toHaveCount(0);
  await clean(page, problems);
});

test("14d. A single combo painted apart from its class, graded by combo, on a real river answer, with EQR by combo", async ({ page, problems }) => {
  await page.goto("/lizard/study/?p=2&s=100&pre=SB:c,BB:x&b=Ks7d2c5h9d&flop=BB:x,SB:x&turn=BB:x,SB:x");
  await expect(actions(page)).toBeVisible({ timeout: 120_000 });
  const nine = /^(?:[AKQJT]9|9[2-8])s: [\d.]+% in range/;
  await page.getByRole("gridcell", { name: nine }).first().click();
  await expect(page.getByRole("columnheader", { name: "EQR" })).toBeVisible();
  await page.screenshot({ path: "e2e-results/shots/desktop/study-combo-eqr.png", fullPage: true });

  await page.getByRole("button", { name: /Build/ }).first().click();
  await page.getByRole("button", { name: "Open combos" }).click();
  await page.getByRole("gridcell", { name: /^(?:[AKQJT]9|9[2-8])s: yours / }).first().click();
  const panel = page.getByRole("region", { name: /^[2-9TJQKA]{2}s combos$/ });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(/1 blocked by the board/);
  await expect(panel.getByRole("group").getByRole("spinbutton")).not.toHaveCount(0);
  const share = panel.getByRole("spinbutton").first();
  await share.fill("40");
  await share.press("Enter");
  await expect(panel.getByRole("button", { name: /back to the class$/ })).toBeVisible();
  await expect(page.getByRole("gridcell", { name: /combos? painted apart/ })).toHaveCount(1);
  await page.screenshot({ path: "e2e-results/shots/desktop/study-combo-paint.png", fullPage: true });

  await page.getByRole("button", { name: "Check my range" }).click();
  await expect(page.getByText(/Graded combo by combo over [\d.]+ live combos/)).toBeVisible();
  await page.screenshot({ path: "e2e-results/shots/desktop/study-combo-graded.png", fullPage: true });
  await clean(page, problems);
});

test("14e. A combo locked apart from its class holds through Fill all and undo, by keyboard, at the panel's narrowest and at 375px", async ({ page, problems }) => {
  await page.goto("/lizard/study/?p=2&s=100&pre=SB:c,BB:x&b=Ks7d2c5h9d&flop=BB:x,SB:x&turn=BB:x,SB:x");
  await expect(actions(page)).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: /Build/ }).first().click();
  const hand = page.getByRole("gridcell", { name: /^(?:[AKQJT]9|9[2-8])s: yours / }).first();
  await page.getByRole("button", { name: "Open combos" }).click();
  await hand.click();
  const panel = page.getByRole("region", { name: /^[2-9TJQKA]{2}s combos$/ });
  await expect(panel).toBeVisible();

  // the panel at its narrowest, 320px: a combo's row still fits, lock and all
  const split = page.getByRole("separator", { name: "Resize the range and the panel beside it" });
  await split.focus();
  await page.keyboard.press("End");
  await expect.poll(async () => Math.round((await page.locator("aside").first().boundingBox())!.width)).toBeLessThanOrEqual(321);

  const rows = panel.getByRole("group");
  const first = rows.first().getByRole("spinbutton").first();
  const other = rows.nth(1).getByRole("spinbutton").first();
  await first.fill("40");
  await first.press("Enter");
  const lock = panel.getByRole("button", { name: /^Lock / });
  await expect(lock).toBeVisible();
  const fits = (el: HTMLElement) => el.scrollWidth <= el.clientWidth;
  expect(await panel.evaluate(fits), "the combo panel scrolls sideways at 320px").toBe(true);
  await page.screenshot({ path: "e2e-results/shots/desktop/study-combo-lock-320.png", fullPage: true });

  // reached with Tab alone, from the box just painted, and taken with a key
  await first.focus();
  for (let i = 0; i < 12 && !(await lock.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(lock).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await expect(lock).toBeFocused();
  await expect(panel.getByRole("group", { name: /, locked$/ })).toContainText("Locked");
  await expect(page.getByRole("gridcell", { name: /1 combo painted apart, 1 locked/ })).toHaveCount(1);

  // Fill all goes round it, and undo takes one step at a time
  await page.getByRole("group", { name: "Brush" }).getByRole("button").nth(1).click();
  await expect(other).not.toHaveValue("0");
  await page.getByRole("button", { name: "Fill all" }).click();
  await expect(first).toHaveValue("40");
  await expect(other).toHaveValue("0");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(other).not.toHaveValue("0");
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await expect(first).toHaveValue("40");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");

  // at phone width, one column: the lock on the hand and the combo, and nothing wider than the page
  await page.setViewportSize({ width: 375, height: 812 });
  await lock.scrollIntoViewIfNeeded();
  await expect(lock).toBeInViewport();
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  expect(await panel.evaluate(fits), "the combo panel scrolls sideways at 375px").toBe(true);
  await page.screenshot({ path: "e2e-results/shots/desktop/study-combo-lock-375.png", fullPage: true });
  await page.getByRole("gridcell", { name: /1 combo painted apart, 1 locked/ }).screenshot({ path: "e2e-results/shots/desktop/study-combo-lock-cell-375.png" });

  // a lock changes no score: the same range checked locked and unlocked
  await page.getByRole("button", { name: "Check my range" }).click();
  const score = page.getByRole("region", { name: "Your score" });
  await expect(page.getByText(/Graded combo by combo over [\d.]+ live combos/)).toBeVisible();
  const held = await score.textContent();
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("button", { name: "Open combos" }).click();
  await hand.click();
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Check my range" }).click();
  await expect(score).toHaveText(held ?? "");
  await clean(page, problems);
});
