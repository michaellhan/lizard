#!/usr/bin/env node
// An import's preflop grading timed in a real browser, on the built site and its own worker (docs/ACCURACY.md section 46):
// the hands' file given to Analyze, "Grade preflop" pressed with a "Solve preflop games" budget, and each game the run solves
// timed from the page's own progress line. Then the same hands asked again with the page loaded afresh, with --again: what
// the games kept in the browser save.
//
//   (cd web && npx vite preview --port 4177 --strictPort) &
//   node scripts/qa/pf_import_browser.mjs FILE.txt[,FILE.txt...] [--hands N] [--budget 0|300|900|3600] [--again] [--url URL] [--out FILE.json]
//
// Headless and muted; LIZARD_CHROMIUM names the browser's program where the one Playwright pins isn't installed.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(join(resolve(dirname(fileURLToPath(import.meta.url)), "../.."), "web/package.json"));
const { chromium } = require("@playwright/test");

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const file = argv[0];
if (!file || file.startsWith("--")) {
  console.log("usage: node scripts/qa/pf_import_browser.mjs FILE.txt[,FILE.txt...] [--hands N] [--budget 0|300|900|3600] [--again] [--url URL] [--out FILE.json]");
  process.exit(1);
}
const url = opt("--url", "http://localhost:4177/lizard/");
const budget = opt("--budget", "900");
// (--hands: the first so many of each file)
const files = file.split(",").map((f) => {
  const all = readFileSync(f, "utf8").split(/\n{2,}(?=(?:PokerStars|Poker Hand) )/);
  return { name: f.split("/").pop(), hands: all.slice(0, Number(opt("--hands", all.length))) };
});

const exe = process.env.LIZARD_CHROMIUM;
const browser = await chromium.launch({ headless: true, args: ["--mute-audio"], ...(exe ? { executablePath: exe } : {}) });
const page = await (await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })).newPage();
page.on("pageerror", (e) => console.log("page error:", e.message));

const decisions = () =>
  page.evaluate(
    () =>
      new Promise((res, rej) => {
        const q = indexedDB.open("lizard");
        q.onsuccess = () => {
          const r = q.result.transaction("decisions").objectStore("decisions").getAll();
          r.onsuccess = () => (q.result.close(), res(r.result));
          r.onerror = () => rej(r.error);
        };
        q.onerror = () => rej(q.error);
      }),
  );

async function run(name, forget) {
  await page.goto(url + "analyze/");
  if (forget) {
    await page.getByRole("tab", { name: "Grades & leaks" }).click();
    await page.getByRole("button", { name: "Forget the grades" }).click();
    await page.getByRole("button", { name: /^Forget [\d,]+ grades$/ }).click();
  } else {
    await page.getByLabel("Choose hand-history files").setInputFiles(files.map((f) => ({ name: f.name, mimeType: "text/plain", buffer: Buffer.from(f.hands.join("\n\n\n")) })));
    await page.getByRole("status", { name: "Import result" }).waitFor({ timeout: 120_000 });
    await page.getByRole("tab", { name: "Grades & leaks" }).click();
  }
  await page.locator("select").filter({ has: page.locator('option[value="preflop"]') }).selectOption("preflop");
  await page.getByLabel("Solve preflop games").selectOption(budget);
  // (the page's progress line, every change of it with its time: a game's solve is from its first line to the next one's)
  await page.evaluate(() => {
    const seen = (window.__pf = []);
    const read = () => {
      const t = document.querySelector('[aria-label="Preflop solve progress"]')?.textContent ?? document.querySelector('[aria-label="Grading progress"]')?.textContent ?? "";
      if (t !== seen.at(-1)?.t) seen.push({ at: performance.now(), t });
    };
    new MutationObserver(read).observe(document.body, { subtree: true, childList: true, characterData: true });
    read();
  });
  const t0 = Date.now();
  await page.getByRole("button", { name: /^Grade [\d,]+ hands?$/ }).click();
  const done = page.getByRole("status").filter({ hasText: /^(Done|Stopped): / });
  await done.waitFor({ timeout: 4 * 3600_000 });
  const wall = (Date.now() - t0) / 1000;
  const seen = await page.evaluate(() => [...window.__pf, { at: performance.now(), t: "" }]);
  const games = new Map();
  seen.forEach((s, i) => {
    const label = s.t.match(/browser \((.*)\): \d+%, /)?.[1];
    const at = s.t.match(/, game (\d+) of (\d+), for ([\d,]+)/);
    if (!label || !at) return;
    const g = games.get(at[1]) ?? { game: Number(at[1]), of: Number(at[2]), label, decisions: Number(at[3]), from: s.at };
    games.set(at[1], { ...g, to: seen[i + 1].at, estimate: s.t.match(/ of about ([^,.]+)/)?.[1] ?? g.estimate });
  });
  const ds = await decisions();
  const ev = ds.filter((d) => d.source === "preflop-solve");
  // (why the rest aren't, alike but for their numbers and seats)
  const why = new Map();
  for (const d of ds) if (d.source !== "preflop-solve") ((w) => why.set(w, (why.get(w) ?? 0) + 1))((d.pfWhy ?? "no reason").replace(/[\d.]+/g, "#").replace(/\b(UTG|LJ|HJ|CO|BTN|SB|BB)(\+#)?/g, "SEAT"));
  const row = {
    name,
    wall_s: Math.round(wall),
    said: await done.innerText(),
    decisions: ds.length,
    by_ev: ev.length,
    own_sizes: ev.filter((d) => d.note?.includes("own sizes:")).length,
    // (section 50: seats read at another stack than their own, and tables read without the seats that folded first)
    seats_as_if: ev.filter((d) => d.note?.includes("read there as if at")).length,
    seats_left_out: ev.filter((d) => d.note?.includes("-handed game left after")).length,
    own_stacks: ev.filter((d) => d.note?.includes("this hand's own stacks")).length,
    not_by_ev: Object.fromEntries([...why].sort((a, b) => b[1] - a[1])),
    games: [...games.values()].map((g) => ({ game: g.game, of: g.of, label: g.label, decisions: g.decisions, seconds: Math.round((g.to - g.from) / 100) / 10, estimate: g.estimate })),
  };
  console.log(`${name}: ${row.wall_s} s in all; ${row.by_ev} of ${row.decisions} decisions by EV, ${row.own_sizes} at the hand's own sizes, ${row.seats_as_if} with a seat read as if at the depth, ${row.seats_left_out} without the seats that folded first, ${row.own_stacks} at the hand's own stacks`);
  console.log(`  ${row.said}`);
  for (const [w, n] of Object.entries(row.not_by_ev)) console.log(`  not by EV, ${n}: ${w}`);
  for (const g of row.games) console.log(`  game ${g.game} of ${g.of}, ${g.decisions} decisions, ${g.seconds} s (the page said ${g.estimate ? `about ${g.estimate}` : "nothing"}): ${g.label}`);
  return row;
}

try {
  const out = { file, hands: files.reduce((n, f) => n + f.hands.length, 0), budget, browser: browser.version(), runs: [await run("first run", false)] };
  if (argv.includes("--again")) out.runs.push(await run("grades forgotten, games kept", true));
  if (opt("--out", "")) writeFileSync(opt("--out", ""), JSON.stringify(out, null, 1));
} finally {
  await browser.close();
}
