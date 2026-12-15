// Analyze's sample hands, graded preflop before and after a game no stored solve answers is solved on demand (W17,
// docs/ACCURACY.md section 41.4): the same path as the page's grade (prepare, gradeHands, GradingPanel's PfDemand on the
// solver client), on the native advisor (advserver.py, the worker's routing) instead of the browser's worker. "Before" is
// the grade with no demand (the stored games and the charts, as before W17); "after" solves each game the hands are
// played in, once, with no time budget, and says what a browser run of the default 15-minute budget would have solved,
// by the engine's own estimates scaled to Pyodide (pf_study.estimate_seconds: 0.21 s an iteration there against 0.12
// natively). Since W19 (section 46) a run solves at the hands' own raise sizes, its games planned together
// (grading/pfPlan.ts). Run: node scripts/qa/run.mjs --pf-analyze [--only TEXT] [--files FILE|DIR[,...]] [--out DIR]
// [--equal] (--only: the sample files whose name has it; --files: hand histories of your own in place of the samples,
// scripts/qa/site_hands.py's, each file graded as one import; --equal: only the games at one stack, the stored games'
// depths, solved, and those at a hand's own stacks left as a run out of time would leave them).
// (the browser's "lizard-pf" store, so a solve the advisor's restart dropped is handed back as the page's would be)
import "fake-indexeddb/auto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { prepare } from "@/features/analyze/analyze";
import { gradeHands, type Ask, type PfOnDemand } from "@/features/analyze/grading";
import { PfDemand, type PfDemandStatus } from "@/grading/pfDemand";
import type { DecisionRecord } from "@/data/db";
import { SolverClient } from "@/solver/client";
import { PyAdvisor, ROOT } from "./py";

/** the words an off-path grade's label carries (pfGrade.ts PF_OFF_PATH) */
const OFF = "off the solve's path";

/** Pyodide's iteration against the native one (pf_study.estimate_seconds) */
export const BROWSER_SLOWER = 0.21 / 0.12;
/** GradingPanel's default budget, seconds */
export const DEFAULT_BUDGET_S = 900;

/** The sample files, as samples.ts names them (its import.meta.glob is Vite's: its list is read from its source). */
export function sampleTexts(): { name: string; text: string }[] {
  const src = readFileSync(resolve(ROOT, "web/src/features/analyze/samples.ts"), "utf8");
  const list = src.match(/hh\/\{([^}]+)\}\.txt/)?.[1];
  if (!list) throw new Error("samples.ts: no sample list found");
  return list.split(",").map((n) => ({ name: `${n}.txt`, text: readFileSync(resolve(ROOT, "solver/tests/data/hh", `${n}.txt`), "utf8") }));
}

/** Hand histories from disk, a file or a folder of .txt files each. */
export function textsOf(paths: readonly string[]): { name: string; text: string }[] {
  const files = paths.flatMap((p) => (statSync(p).isDirectory() ? readdirSync(p).filter((f) => f.endsWith(".txt")).sort().map((f) => resolve(p, f)) : [resolve(p)]));
  return files.map((f) => ({ name: f.split("/").pop()!, text: readFileSync(f, "utf8") }));
}

/** A game a run solved, with the decisions it was solved for. */
export type SolvedGame = PfDemandStatus & { decisions: number; equal: boolean };

export interface PfAnalyzeRow {
  hand: string;
  pos: string;
  action: string;
  before: { source: string; verdict: string; evLossBb: number | null; pfWhy?: string };
  after: { source: string; verdict: string; evLossBb: number | null; pfWhy?: string; pfSolve?: string; version?: string; note?: string; offPath?: boolean };
}

const brief = (d: DecisionRecord) => ({ source: d.source, verdict: d.verdict, evLossBb: d.evLossBb, ...(d.pfWhy ? { pfWhy: d.pfWhy } : {}) });

export async function pfAnalyze(o: { out: string; log: (s: string) => void; only?: string; files?: { name: string; text: string }[]; equal?: boolean }): Promise<{ rows: PfAnalyzeRow[]; games: SolvedGame[]; md: string }> {
  mkdirSync(o.out, { recursive: true });
  const files = (o.files ?? sampleTexts()).filter((f) => !o.only || f.name.includes(o.only));
  // (a solve's chunk and the 6-max tree: room above the bridge's preflop cap, so a solve isn't dropped part way)
  const adv = new PyAdvisor("advisor", () => 600, { QA_RSS_CAP_MB: process.env.QA_RSS_CAP_MB ?? "950" }, o.log);
  const client = new SolverClient(adv, "qa");
  const ask: Ask = (state) => client.solve({ state, mode: "fast", ...(state.preflop_solve ? { untimed: true } : {}) });
  const rows: PfAnalyzeRow[] = [];
  const games: SolvedGame[] = [];
  const unsolved = { games: 0 };
  // (the samples are one import; files given are each one)
  const imports = o.files ? files.map((f) => [f]) : [files];
  const keep = () => {
    writeFileSync(resolve(o.out, "pfanalyze.json"), JSON.stringify({ rows, games, unsolved }, null, 1));
    const md = pfAnalyzeMarkdown(rows, games, o.files ? files.map((f) => f.name).join(", ") : undefined);
    writeFileSync(resolve(o.out, "pfanalyze.md"), md);
    return md;
  };
  try {
    for (const fs of imports) {
      const prep = await prepare(fs, { id: "sample", name: "Sample hands", at: 0 });
      const hands = prep.hands;
      const one = fs.length === hands.length;
      const name = (id: string) => (one ? fs[hands.findIndex((h) => h.id === id)]?.name : `${fs[0]!.name} ${hands.findIndex((h) => h.id === id) + 1}`) ?? id;
      o.log(`[pf-analyze] ${fs.length === 1 ? fs[0]!.name : `${fs.length} files`}: ${hands.length} hands\n`);
      const before: DecisionRecord[] = [];
      await gradeHands(hands, "preflop", new Set(), ask, { onHand: (_k, _n, ds) => void before.push(...ds) });
      o.log(`[pf-analyze] before: ${before.length} preflop decisions, ${before.filter((d) => d.source === "preflop-solve").length} by EV\n`);
      let on = { k: 0, n: 0, decisions: 0, equal: true };
      const solver = new PfDemand((st) => client.solve({ state: st, mode: "fast", untimed: true }), {
        budgetS: Infinity,
        version: client.solverVersion,
        onStatus: (s) => {
          if (s.state !== "solving") {
            games.push({ ...s, decisions: on.decisions, equal: on.equal });
            o.log(`[pf-analyze] game ${on.k} of ${on.n}, ${on.decisions} decisions, ${s.key}: ${s.state}${s.why ? ` (${s.why})` : ""}, ${s.it} iterations, ${s.mbb ?? "?"} mbb, ${Math.round(s.secs)} s (estimate ${Math.round(s.estimate)} s)\n`);
          }
        },
      });
      const demand: PfOnDemand = {
        kept: () => solver.kept(),
        node: async (state) => {
          on.equal = !Object.keys(state.stacks ?? {}).length;
          if (o.equal && !on.equal) {
            unsolved.games++;
            return { unsolved: "A game at this hand's own stacks: this run leaves those out.", later: true };
          }
          return solver.node(state);
        },
      };
      const after = new Map<string, DecisionRecord>();
      await gradeHands(hands, "preflop", new Set(), ask, {
        demand,
        onGame: (k, n, decisions) => void (on = { k, n, decisions, equal: true }),
        onHand: (_k, _n, ds) => ds.forEach((d) => after.set(d.id, d)),
        onSolved: (_k, _n, ds) => ds.forEach((d) => after.set(d.id, d)),
      });
      for (const d of after.values()) {
        const b = before.find((x) => x.id === d.id);
        rows.push({
          hand: name(d.handId),
          pos: d.pos,
          action: d.action,
          before: b ? brief(b) : { source: "", verdict: "(none)", evLossBb: null },
          after: { ...brief(d), ...(d.pfSolve ? { pfSolve: d.pfSolve } : {}), ...(d.version ? { version: d.version } : {}), ...(d.note ? { note: d.note } : {}), ...(d.label.includes(OFF) ? { offPath: true } : {}) },
        });
      }
      keep();
    }
    return { rows, games, md: keep() };
  } finally {
    adv.close();
  }
}

/** The games a browser run of `budgetS` would have solved, in the order the hands meet them, by the estimates scaled
 * to Pyodide (PfDemand.run: a game is started only while its estimate fits what's left; the run's spend is taken as
 * the estimate, Pyodide's measured time being near it: docs/ACCURACY.md section 41.6). */
export function solvedWithin(games: readonly PfDemandStatus[], budgetS: number): Set<string> {
  const ok = new Set<string>();
  let used = 0;
  for (const g of games) {
    if (g.state !== "ready" || g.how !== "solved") continue;
    const est = g.estimate * BROWSER_SLOWER;
    if (est > budgetS - used) continue;
    used += est;
    ok.add(g.key);
  }
  return ok;
}

/** A refusal with its numbers and seats out, so alike ones count together. */
const likeWhy = (w: string) =>
  w
    .replace(/^The stacks are too far .*?(?:may be|under \d+bb|times it|% of it)\./, "The stacks are too far from the stored games'.")
    .replace(/^The line has left .*?read within\./, "A raise on the line is past 10% off.")
    .replace(/^The solve has no such move here.*?read within\./, "Your raise is past 10% off.")
    .replace(/\b(UTG\d?|LJ|HJ|CO|BTN|SB|BB)\b/g, "X")
    .replace(/\b[2-9TJQKA]{2}[so]?\b/g, "#")
    .replace(/[\d.,]*\d/g, "#");

export function pfAnalyzeMarkdown(rows: readonly PfAnalyzeRow[], games: readonly SolvedGame[], title?: string): string {
  const ev = (s: string) => s === "preflop-solve";
  const n = rows.length;
  const pct = (k: number) => `${k} of ${n} (${n ? Math.round((100 * k) / n) : 0}%)`;
  const keyOf = (r: PfAnalyzeRow) => r.after.version?.match(/\+pf:([\w.-]+):solved/)?.[1];
  const within = solvedWithin(games, DEFAULT_BUDGET_S);
  const lines = [
    `# ${title ?? "Analyze's sample hands"}, preflop by EV before and after games are solved on demand`,
    ``,
    `- preflop decisions: ${n}`,
    `- by EV before (a stored solve): ${pct(rows.filter((r) => ev(r.before.source)).length)}`,
    `- by EV after, no time budget: ${pct(rows.filter((r) => ev(r.after.source)).length)}`,
    `- by EV after, within the default ${DEFAULT_BUDGET_S / 60}-minute budget in a browser (estimates x${BROWSER_SLOWER.toFixed(2)}): ${pct(rows.filter((r) => ev(r.before.source) || (ev(r.after.source) && (!keyOf(r) || within.has(keyOf(r)!)))).length)}`,
    `- of them off the solve's path (the class's own EVs, engine/offrange.py): ${rows.filter((r) => ev(r.after.source) && r.after.offPath).length}`,
    `- of them read at sizes of the hand's own (grading/pfLineSizes.ts): ${rows.filter((r) => ev(r.after.source) && r.after.note?.includes("own sizes:")).length}`,
    `- games solved: ${games.filter((g) => g.how === "solved").length}, ${Math.round(games.reduce((x, g) => x + g.secs, 0))} s natively`,
    ``,
    `| why not by EV after | decisions |`,
    `|---|---:|`,
    ...[...rows.filter((r) => !ev(r.after.source)).reduce((m, r) => m.set(likeWhy(r.after.pfWhy ?? "?"), (m.get(likeWhy(r.after.pfWhy ?? "?")) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]).map(([w, k]) => `| ${w.replace(/\|/g, "/")} | ${k} |`),
    ``,
    `| game | decisions | state | iterations | mbb | native s | estimate s (native) | browser estimate s |`,
    `|---|---:|---|---:|---:|---:|---:|---:|`,
    ...games.map((g) => `| ${rows.length > 20 ? g.key : g.label} | ${g.decisions} | ${g.state}${g.how ? ` (${g.how})` : ""} | ${g.it} | ${g.mbb ?? ""} | ${Math.round(g.secs)} | ${Math.round(g.estimate)} | ${Math.round(g.estimate * BROWSER_SLOWER)} |`),
    ``,
    `| hand | seat | move | before | after | why not by EV after |`,
    `|---|---|---|---|---|---|`,
    ...rows.map(
      (r) =>
        `| ${r.hand} | ${r.pos} | ${r.action} | ${r.before.source} ${r.before.verdict}${r.before.evLossBb != null ? ` (${r.before.evLossBb}bb)` : ""} | ${r.after.source} ${r.after.verdict}${r.after.evLossBb != null ? ` (${r.after.evLossBb}bb)` : ""}${r.after.offPath ? " off-path" : ""} | ${ev(r.after.source) ? "" : (r.after.pfWhy ?? "").replace(/\|/g, "/").slice(0, rows.length > 20 ? 160 : 400)} |`,
    ),
  ];
  return lines.join("\n") + "\n";
}
