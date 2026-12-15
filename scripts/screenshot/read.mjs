// Read a folder of pictures with Analyze's screenshot reader and print what it read of each, and the lines of play that fit:
//   npm run screenshots:read                      the pictures in screenshots/real/ (git ignores them)
//   npm run screenshots:read -- DIR               another folder: PNG, JPEG or WebP
//   npm run screenshots:read -- DIR --json        everything read, as JSON (no player's name in it)
//   npm run screenshots:read -- DIR --score       against DIR/truth.json, where make-fixtures.mjs drew the tables
//   npm run screenshots:read -- DIR --wrong       the same, with what was misread in each table named
//   npm run screenshots:read -- DIR --record      keep the text read in DIR/lines.json, for the tests to read without an OCR
//   ... --only 003,017                            only the files whose name has one of these in it
// It is the app's own reader, run as the app runs it: the code of web/src/features/analyze/screenshot/ served by Vite on
// this machine to a headless, muted Chromium, Tesseract there too. The pictures go nowhere else, and nothing is written
// unless --record is given. A player's name is never printed.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chipsOfTruth, marksOf } from "./score.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const WEB = join(ROOT, "web");
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const only = has("--only") ? (args[args.indexOf("--only") + 1] ?? "").split(",").filter(Boolean) : null;
const dir = resolve(args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--only") ?? join(ROOT, "screenshots/real"));

const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f) && (!only || only.some((o) => f.includes(o)))).sort() : [];
if (!files.length) {
  console.log(`No pictures in ${dir}. Put PNG, JPEG or WebP screenshots of finished or studied hands there and run this again.`);
  process.exit(0);
}
const truths = has("--score") || has("--wrong") ? new Map(JSON.parse(readFileSync(join(dir, "truth.json"), "utf8")).map((t) => [t.file, t])) : null;

const require = createRequire(join(WEB, "package.json"));
const { createServer } = await import(pathToFileURL(join(dirname(require.resolve("vite/package.json")), "dist/node/index.js")).href);
const { chromium } = require("@playwright/test");
// (a cache of its own: the app's dev server keeps one in node_modules, which checkouts share)
const cacheDir = mkdtempSync(join(tmpdir(), "lizard-read-"));
process.chdir(WEB);
const vite = await createServer({
  configFile: join(WEB, "vite.config.ts"),
  root: WEB,
  cacheDir,
  logLevel: "error",
  optimizeDeps: { noDiscovery: true, include: ["tesseract.js"] },
  server: { host: "127.0.0.1", port: 5291, hmr: false, watch: null, open: false },
});
let browser = null;
const stop = async () => {
  await browser?.close();
  await vite.close();
  rmSync(cacheDir, { recursive: true, force: true });
};

try {
  await vite.listen();
  const { port } = vite.httpServer.address();
  const base = `http://127.0.0.1:${port}/lizard/`;
  browser = await chromium.launch({ headless: true, args: ["--mute-audio"] });
  const page = await browser.newPage();
  const loud = [];
  page.on("pageerror", (e) => loud.push(String(e)));
  // (only this machine: the page has no business anywhere else)
  await page.route("**/*", (r) => (new URL(r.request().url()).origin === new URL(base).origin ? r.fallback() : r.abort()));
  await page.route(`${base}read.html`, (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>reader</title><input type=file>" }));
  await page.goto(`${base}read.html`);

  const total = new Map();
  const record = {};
  const json = [];
  for (const file of files) {
    await page.setInputFiles("input", join(dir, file));
    const t = truths?.get(file);
    const got = await page.evaluate(
      async ({ base, ideal }) => {
        const at = `${base}src/features/analyze/screenshot/`;
        const [{ decodeImage }, { readPicture }, { browserOcr }, { chipsOf, linesFor, sayLine, sayTurn }, { formatAmount }] = await Promise.all(["decode.ts", "read.ts", "ocr.ts", "line.ts", "numbers.ts"].map((f) => import(at + f)));
        const t0 = performance.now();
        const img = await decodeImage(document.querySelector("input").files[0]);
        if (!img) return null;
        const r = await readPicture(img, browserOcr());
        const chips = chipsOf(r);
        const fit = typeof chips === "string" ? { candidates: [], more: 0, notes: [], why: chips } : linesFor(chips);
        const n = r.layout?.seats.length ?? 0;
        const amount = (a) => formatAmount(a.value, a.unit === "bb" ? "bb" : r.unit, r.currency);
        return {
          ms: performance.now() - t0,
          r: JSON.parse(JSON.stringify(r)),
          fit: JSON.parse(JSON.stringify(fit)),
          said: fit.candidates.map((c) => [...sayLine(c.lines, n).map((s) => `${s.street}: ${s.said.map((x) => x.text + { read: "", worked: "~", assumed: "?" }[x.basis]).join(", ")}`), sayTurn(c, n)].join(" | ")),
          seats: (r.layout?.seats ?? []).map((s) => ({ stack: s.stack.unread ? "not read" : s.stack.allIn ? "all-in" : amount(s.stack.amount), bet: s.bet ? amount(s.bet.amount) : "" })),
          pots: r.pots.map((p) => `${amount(p.value)} (${{ total: "said to be the total", main: "before this street's bets", pot: "the picture doesn't say whether the bets are in it" }[p.kind]})`),
          ideal: ideal ? JSON.parse(JSON.stringify(linesFor(ideal))) : null,
        };
      },
      { base, ideal: t ? chipsOfTruth(t) : null },
    );
    if (!got) {
      console.log(`${file}\n  this browser couldn't open it\n`);
      continue;
    }
    const { r, fit } = got;
    record[file] = r.lines.map((l) => ({ ...l, ground: undefined, contrast: undefined }));
    if (t) {
      const set = t.set ?? "fixtures";
      const marks = marksOf(t, r, fit.candidates, got.ideal.candidates);
      for (const [what, ok] of marks) {
        const k = `${what}\n${set}`;
        const x = total.get(k) ?? [0, 0];
        total.set(k, [x[0] + (ok ? 1 : 0), x[1] + 1]);
      }
      const wrong = [...new Set(marks.filter(([w, ok]) => !ok && !w.includes("|")).map(([w]) => w))];
      if (has("--wrong") && wrong.length) console.log(`${file}: ${wrong.join(", ")}`);
      continue;
    }
    // (names stand in the lines of text, and in what a stack was read from)
    const bare = (k, v) => (["lines", "from", "inWhy"].includes(k) ? undefined : v);
    if (has("--json")) {
      json.push({ file, reading: JSON.parse(JSON.stringify(r, bare)), betting: fit });
      continue;
    }
    const sure = (c) => (c >= 0.6 ? "" : " (to check)");
    const cards = (cs) => cs.map((c) => `${c.code}${sure(c.conf)}`).join(" ");
    const b = r.blinds?.value;
    const row = (k, v) => console.log(`  ${k.padEnd(8)} ${v}`);
    console.log(`${basename(file)}  ${r.width}x${r.height}, ${(got.ms / 1000).toFixed(1)} s`);
    row("you", r.hero ? cards(r.hero.cards) : "not read");
    row("board", r.groups.board.length ? cards(r.groups.board) : "none");
    row("blinds", b ? `${b.sb}/${b.bb}${b.ante ? `, ante ${b.ante} each` : ""}${b.bbAnte ? `, big blind ante ${b.anteGuessed ? "(amount not read) " : ""}${b.bbAnte}` : ""}${b.straddle ? `, straddle ${b.straddle}` : ""}${sure(r.blinds.conf)}` : "not read");
    row("pot", got.pots.length ? got.pots.map((p, i) => p + sure(r.pots[i].conf)).join("; ") : "not read");
    if (!r.layout) row("seats", "not read");
    r.layout?.seats.forEach((s, i) => {
      const q = got.seats[i];
      const bits = [
        `${s.pos ?? `seat ${i + 1}`}${s.hero ? " (you)" : ""}`.padEnd(11),
        `${q.stack}${s.stack.unread ? "" : sure(s.stack.conf)}`.padEnd(14),
        s.bet ? `in front ${q.bet}${sure(s.bet.conf)}` : "",
        s.in === null ? "" : s.in ? "" : `out${sure(s.inConf)}`,
        s.label ? `says ${s.label.kind}${sure(s.label.conf)}` : "",
      ];
      row(i ? "" : "seats", bits.filter(Boolean).join("  "));
    });
    if (fit.candidates.length) got.said.forEach((x, i) => row(i ? "" : "lines", `${i + 1}. ${x}${fit.candidates[i].notes.length ? `\n${" ".repeat(14)}${fit.candidates[i].notes.join(" ")}` : ""}`));
    else row("lines", `none worked out: ${fit.why ?? "no line of play fits the chips as read"}`);
    if (fit.more) row("", `and ${fit.more} more that fit`);
    for (const n of [...fit.notes, ...r.notes]) row("note", n.replace(/\(([^)]*\d[^)]*)\) (wasn't|weren't) put with a seat/, "$2 put with a seat"));
    console.log("");
  }
  if (has("--json")) console.log(JSON.stringify(json, null, 1));
  if (has("--record")) {
    writeFileSync(join(dir, "lines.json"), `{\n${Object.entries(record).map(([f, ls]) => `${JSON.stringify(f)}: ${JSON.stringify(ls, (k, v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v))}`).join(",\n")}\n}\n`);
    console.log(`The text of ${files.length} pictures kept in ${join(dir, "lines.json")}`);
  }
  if (truths) {
    const sets = [...new Set([...total.keys()].map((k) => k.split("\n")[1]))].sort().reverse();
    console.log(`\n${files.length} synthetic tables (drawn by scripts/screenshot/make-fixtures.mjs, no poker room's): ${dir}`);
    console.log(`${"".padEnd(64)}${sets.map((s) => s.padStart(22)).join("")}`);
    for (const what of [...new Set([...total.keys()].map((k) => k.split("\n")[0]))]) {
      const [name, at] = what.split("|");
      console.log(`${`${name}${at ? ` (${at})` : ""}`.padEnd(64)}${sets.map((s) => { const x = total.get(`${what}\n${s}`); return (x ? `${x[0]}/${x[1]}  ${((100 * x[0]) / x[1]).toFixed(1)}%` : "-").padStart(22); }).join("")}`);
    }
  } else if (!has("--json")) console.log("~ worked out from the chips; ? assumed: other sizes or orders fit too; unmarked: read off the picture.");
  if (loud.length) console.error(`Errors in the page:\n${loud.join("\n")}`);
} finally {
  await stop();
}
process.exit(0);
