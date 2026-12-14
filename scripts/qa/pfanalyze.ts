// Analyze's sample hands, graded preflop before and after a game no stored solve answers is solved on demand (W17,
// docs/ACCURACY.md section 41.3): the same path as the page's grade (prepare, gradeHands, GradingPanel's PfDemand on the
// solver client), on the native advisor (advserver.py, the worker's routing) instead of the browser's worker. "Before" is
// the grade with no demand (the stored games and the charts, as before W17); "after" solves each game the hands are
// played in, once, with no time budget, and says what a browser run of the default 15-minute budget would have solved,
// by the engine's own estimates scaled to Pyodide (pf_study.estimate_seconds: 0.21 s an iteration there against 0.12
// natively). Run: node scripts/qa/run.mjs --pf-analyze [--only TEXT] [--out DIR] (--only: the sample files whose name has it).
// (the browser's "lizard-pf" store, so a solve the advisor's restart dropped is handed back as the page's would be)
import "fake-indexeddb/auto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { prepare } from "@/features/analyze/analyze";
import { gradeHands, type Ask } from "@/features/analyze/grading";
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

export interface PfAnalyzeRow {
  hand: string;
  pos: string;
  action: string;
  before: { source: string; verdict: string; evLossBb: number | null; pfWhy?: string };
  after: { source: string; verdict: string; evLossBb: number | null; pfWhy?: string; pfSolve?: string; version?: string; note?: string; offPath?: boolean };
}

const brief = (d: DecisionRecord) => ({ source: d.source, verdict: d.verdict, evLossBb: d.evLossBb, ...(d.pfWhy ? { pfWhy: d.pfWhy } : {}) });

export async function pfAnalyze(o: { out: string; log: (s: string) => void; only?: string; files?: { name: string; text: string }[] }): Promise<{ rows: PfAnalyzeRow[]; games: PfDemandStatus[]; md: string }> {
  mkdirSync(o.out, { recursive: true });
  const files = (o.files ?? sampleTexts()).filter((f) => !o.only || f.name.includes(o.only));
  const prep = await prepare(files, { id: "sample", name: "Sample hands", at: 0 });
  const hands = prep.hands;
  o.log(`[pf-analyze] ${hands.length} sample hands\n`);
  // (a solve's chunk and the 6-max tree: room above the bridge's preflop cap, so a solve isn't dropped part way)
  const adv = new PyAdvisor("advisor", () => 600, { QA_RSS_CAP_MB: "950" }, o.log);
  const client = new SolverClient(adv, "qa");
  const ask: Ask = (state) => client.solve({ state, mode: "fast", ...(state.preflop_solve ? { untimed: true } : {}) });
  const name = (id: string) => files[hands.findIndex((h) => h.id === id)]?.name ?? id;
  try {
    const before: DecisionRecord[] = [];
    await gradeHands(hands, "preflop", new Set(), ask, { onHand: (_k, _n, ds) => void before.push(...ds) });
    o.log(`[pf-analyze] before: ${before.length} preflop decisions\n`);
    const games: PfDemandStatus[] = [];
    const demand = new PfDemand((st) => client.solve({ state: st, mode: "fast", untimed: true }), {
      budgetS: Infinity,
      onStatus: (s) => {
        if (s.state !== "solving") {
          games.push(s);
          o.log(`[pf-analyze] ${s.label}: ${s.state}${s.why ? ` (${s.why})` : ""}, ${s.it} iterations, ${Math.round(s.secs)} s (estimate ${Math.round(s.estimate)} s)\n`);
        }
      },
    });
    const after: DecisionRecord[] = [];
    await gradeHands(hands, "preflop", new Set(), ask, { demand, onHand: (_k, _n, ds) => void after.push(...ds) });
    const rows: PfAnalyzeRow[] = after.map((d) => {
      const b = before.find((x) => x.id === d.id);
      return {
        hand: name(d.handId),
        pos: d.pos,
        action: d.action,
        before: b ? brief(b) : { source: "", verdict: "(none)", evLossBb: null },
        after: { ...brief(d), ...(d.pfSolve ? { pfSolve: d.pfSolve } : {}), ...(d.version ? { version: d.version } : {}), ...(d.note ? { note: d.note } : {}), ...(d.label.includes(OFF) ? { offPath: true } : {}) },
      };
    });
    writeFileSync(resolve(o.out, "pfanalyze.json"), JSON.stringify({ rows, games }, null, 1));
    const md = pfAnalyzeMarkdown(rows, games);
    writeFileSync(resolve(o.out, "pfanalyze.md"), md);
    return { rows, games, md };
  } finally {
    adv.close();
  }
}

/** The games a browser run of `budgetS` would have solved, in the order the hands meet them, by the estimates scaled
 * to Pyodide (PfDemand.run: a game is started only while its estimate fits what's left; the run's spend is taken as
 * the estimate, Pyodide's measured time being near it: docs/ACCURACY.md section 41.3). */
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

export function pfAnalyzeMarkdown(rows: readonly PfAnalyzeRow[], games: readonly PfDemandStatus[]): string {
  const ev = (s: string) => s === "preflop-solve";
  const n = rows.length;
  const pct = (k: number) => `${k} of ${n} (${n ? Math.round((100 * k) / n) : 0}%)`;
  const keyOf = (r: PfAnalyzeRow) => r.after.version?.match(/\+pf:([\w.-]+):solved/)?.[1];
  const within = solvedWithin(games, DEFAULT_BUDGET_S);
  const lines = [
    `# Analyze's sample hands, preflop by EV before and after games are solved on demand`,
    ``,
    `- preflop decisions: ${n}`,
    `- by EV before (a stored solve): ${pct(rows.filter((r) => ev(r.before.source)).length)}`,
    `- by EV after, no time budget: ${pct(rows.filter((r) => ev(r.after.source)).length)}`,
    `- by EV after, within the default ${DEFAULT_BUDGET_S / 60}-minute budget in a browser (estimates x${BROWSER_SLOWER.toFixed(2)}): ${pct(rows.filter((r) => ev(r.before.source) || (ev(r.after.source) && (!keyOf(r) || within.has(keyOf(r)!)))).length)}`,
    `- of them off the solve's path (the class's own EVs, engine/offrange.py): ${rows.filter((r) => ev(r.after.source) && r.after.offPath).length}`,
    ``,
    `| game | state | iterations | mbb | native s | estimate s (native) | browser estimate s |`,
    `|---|---|---:|---:|---:|---:|---:|`,
    ...games.map((g) => `| ${g.label} | ${g.state}${g.how ? ` (${g.how})` : ""} | ${g.it} | ${g.mbb ?? ""} | ${Math.round(g.secs)} | ${Math.round(g.estimate)} | ${Math.round(g.estimate * BROWSER_SLOWER)} |`),
    ``,
    `| hand | seat | move | before | after | why not by EV after |`,
    `|---|---|---|---|---|---|`,
    ...rows.map(
      (r) =>
        `| ${r.hand} | ${r.pos} | ${r.action} | ${r.before.source} ${r.before.verdict}${r.before.evLossBb != null ? ` (${r.before.evLossBb}bb)` : ""} | ${r.after.source} ${r.after.verdict}${r.after.evLossBb != null ? ` (${r.after.evLossBb}bb)` : ""}${r.after.offPath ? " off-path" : ""} | ${ev(r.after.source) ? "" : (r.after.pfWhy ?? "").replace(/\|/g, "/").slice(0, 160)} |`,
    ),
  ];
  return lines.join("\n") + "\n";
}
