// Analyze's grading: the queue that grades your kept hands' decisions in this browser (grading.ts gradeHands, through
// the page's solver: the charts and the flop library, or every street by Quick triage or at Fast, the doubtful reads
// then checked at Fast: triage.ts), and the report over what's graded (report.ts): the grades, what they stand on, the
// leaks and what's too few to call one, the breakdowns (BreakdownPanel.tsx), your flop play by board (BoardsPanel.tsx),
// the frequencies against the answer's, the decisions that lost the most, and CSV and JSON export. Every number says
// what it stands on: the charts (by frequency, not a solve), the stored preflop solve (by EV, of a class-level model),
// the library, a read or a solve.
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { Link, useSearchParams } from "react-router";
import { VerdictTag } from "@/components/VerdictTag";
import type { DecisionRecord, HandRecord } from "@/data/db";
import { clearDecisions, putDecisions } from "@/data/hands";
import type { Street } from "@/poker/table";
import { MODE_BUDGETS, solverThreads } from "@/solver/client";
import { useRuntime } from "@/solver/runtime";
import { useSolver } from "@/solver/useSolver";
import { useKept } from "@/state/kept";
import { useSettings } from "@/state/settings";
import { STREETS } from "./analyze";
import { BoardsPanel } from "./BoardsPanel";
import { Breakdowns } from "./BreakdownPanel";
import { DecisionList, GroupTable, RangeCell } from "./DecisionTables";
import { answeredIds, gradeHands, SCOPES, type Ask, type GradeScope, type PfOnDemand } from "./grading";
import type { PfDemand, PfDemandStatus } from "@/grading/pfDemand";
import { leakParam, withParams } from "./leakDrill";
import { isEquilibriumHand } from "./sessions";
import { cellDecisions } from "./nodes";
import { NodeTables } from "./NodeTables";
import { basisOf, COUNTED_WORDS, isGraded, isPfSolve, leakBarWords, leakReading, leakTest, missesOf, report, spotOf, toCSV, toJSON, VERDICTS, type Leak } from "./report";
import { deepenPlan, fmtDur, secondsLeft, toAsk, type Timing } from "./triage";

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const bbs = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100) / 100}bb`);

/** The solver's setting a scope's solves run at. */
const modeOf = (sc: GradeScope) => (sc === "accurate" ? "accurate" : "fast");

const nDecisions = (n: number) => `${n.toLocaleString()} ${n === 1 ? "decision" : "decisions"}`;

/** How long a run may spend solving preflop games no stored solve answers (grading/pfDemand.ts), kept in this browser. */
const PF_BUDGETS = { "0": "none", "300": "up to 5 min", "900": "up to 15 min", "3600": "up to 1 hour" } as const;
type PfBudget = keyof typeof PF_BUDGETS;
const PF_BUDGET_DEFAULT: PfBudget = "900";

/** What a run's preflop solves came to, in a sentence; null with none. */
function pfSolvesWords(games: Iterable<PfDemandStatus>, unreached: number): string | null {
  const gs = [...games];
  const late = gs.filter((g) => g.later).length + unreached;
  if (!gs.length && !late) return null;
  const solved = gs.filter((g) => g.state === "ready" && g.how === "solved").map((g) => g.label);
  const other = gs.filter((g) => !g.later && (g.state === "skipped" || g.state === "failed")).map((g) => `${g.label} (${g.why ?? g.state})`);
  // (a game at a hand's own sizes has a long name: past two, how many)
  const named = (xs: string[]) => (xs.length > 2 ? `${xs.length} games` : xs.join("; "));
  const parts = [
    solved.length ? `solved ${named(solved)} in this browser` : "",
    late ? `${late} ${late === 1 ? "game" : "games"} left for another run` : "",
    other.length ? `couldn't solve ${named(other)}` : "",
  ].filter(Boolean);
  return parts.length ? ` Preflop: ${parts.join(", ")}.` : null;
}

/** Where a run is: its hand of how many, then, with every hand asked, the preflop game it's solving for the decisions that
 * wait for one (which can take minutes a game). */
export interface GradeProgress {
  k: number;
  n: number;
  game?: { k: number; n: number };
}

/** `handle`: what starts a run from outside the panel (a session's "Grade this session"). */
export interface GradeHandle {
  start: () => void;
}

export function GradePanel({
  hands,
  decisions,
  onGraded,
  onRunning,
  forget = true,
  handle,
}: {
  hands: HandRecord[];
  decisions: DecisionRecord[];
  onGraded: (ds: DecisionRecord[] | null) => void;
  /** where a run is, for a line elsewhere on the page; null once it ends (a stable function) */
  onRunning?: (p: GradeProgress | null) => void;
  /** offer to forget every grade kept (not from one session's review: it would take the others' too) */
  forget?: boolean;
  handle?: Ref<GradeHandle>;
}) {
  const getSolver = useSolver();
  const status = useRuntime((s) => s.status);
  // (the setting, not the status: nothing has started the solver until a run does)
  const transport = useSettings((s) => s.transport);
  // (the scope last picked, kept in this browser)
  const [kept, keep] = useKept("gradeScope", (s): s is GradeScope => s in SCOPES);
  const scope: GradeScope = kept ?? "triage";
  const setScope = keep;
  const [pfKept, keepPf] = useKept("pfSolveBudget", (s): s is PfBudget => s in PF_BUDGETS);
  const pfBudget: PfBudget = pfKept ?? PF_BUDGET_DEFAULT;
  const solving = pfBudget !== "0";
  const [pfStat, setPfStat] = useState<PfDemandStatus | null>(null);
  // (which of the run's games is being solved for, and how many decisions wait for it)
  const [pfGame, setPfGame] = useState<{ k: number; n: number; decisions: number } | null>(null);
  const [prog, setProg] = useState<{ k: number; n: number; graded: number; eta: number | null; checking: boolean } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [arm, setArm] = useState(false);
  const [planned, setPlanned] = useState<{ of: HandRecord[]; scope: GradeScope; left: Record<Street, number> } | null>(null);
  const ac = useRef<AbortController | null>(null);
  // (leaving the page stops the queue: what's graded is kept, and the rest is graded when asked again)
  useEffect(() => () => ac.current?.abort(), []);
  const running = prog !== null;
  const threads = transport === "worker" ? solverThreads() : 1;
  const secs = (left: Record<Street, number>, sc: GradeScope, timing: Timing = {}) => secondsLeft(left, timing, sc, MODE_BUDGETS[transport][modeOf(sc)], threads);

  useEffect(() => {
    if (running) return;
    const ctl = new AbortController();
    void toAsk(hands, scope, answeredIds(decisions, hands, solving), { signal: ctl.signal }).then((left) => {
      if (left) setPlanned({ of: hands, scope, left });
    });
    return () => ctl.abort();
  }, [hands, decisions, scope, running, solving]);
  // (not while a run adds to the decisions hand by hand)
  const toCheck = useMemo(() => (running ? null : { flagged: deepenPlan(hands, decisions), every: deepenPlan(hands, decisions, true) }), [hands, decisions, running]);

  /** A run: `done` skipped, or only `deepen`'s reads; `left` what it will ask, by street, for its clock. */
  const run = async (sc: GradeScope, list: HandRecord[], done: ReadonlySet<string>, left: Record<Street, number> | null, deepen?: Map<string, DecisionRecord>) => {
    const ctl = new AbortController();
    ac.current = ctl;
    setError(null);
    setMsg(null);
    const checking = !!deepen;
    setProg({ k: 0, n: list.length, graded: 0, eta: null, checking });
    let graded = 0;
    let unanswered = 0;
    let unchecked = 0;
    let unkept = 0;
    const timing: Timing = {};
    const togo = left ?? (await toAsk(list, sc, done, { signal: ctl.signal }));
    // (set inside the demand's first ask)
    const pf: { made: Promise<PfDemand> | null } = { made: null };
    setPfStat(null);
    setPfGame(null);
    try {
      const client = await getSolver();
      // (a game no stored solve answers is solved in this browser, once a run, within its budget: loaded only once a run
      // meets one; a check at Fast asks no preflop)
      const made = () =>
        (pf.made ??= import("@/grading/pfDemand").then(
          ({ PfDemand }) =>
            new PfDemand((st) => client.solve({ state: st, mode: modeOf(sc), signal: ctl.signal, untimed: true }), { budgetS: Number(pfBudget), signal: ctl.signal, onStatus: setPfStat, version: client.solverVersion }),
        ));
      let used = () => Infinity;
      const demand: PfOnDemand | null =
        solving && !deepen
          ? {
              node: async (state) => (await made()).node(state),
              kept: async () => {
                const d = await made();
                used = () => d.left();
                return d.kept();
              },
              left: () => used(),
            }
          : null;
      const ask: Ask = async (state) => {
        // (the solver's boot isn't the street's time, and it starts inside the first ask: only a ready solver is timed)
        // (the stored solve's file is a fetch, not a street's time, and its read goes with the chart's for one decision)
        const pf = !!state.preflop_solve;
        const timed = !pf && useRuntime.getState().status.phase === "ready";
        const t0 = performance.now();
        const ans = await client.solve({ state, mode: modeOf(sc), signal: ctl.signal, ...(pf ? { untimed: true } : {}) });
        const s = STREETS[[0, 6, 8, 10].indexOf(state.board?.length ?? 0)];
        if (timed && s) {
          const m = (timing[s] ??= [0, 0]);
          m[0] += (performance.now() - t0) / 1000;
          m[1]++;
        }
        return ans;
      };
      const r = await gradeHands(list, sc, done, ask, {
        // (the decisions whose game had to be solved, graded again in their places)
        onGame: (k, n, decisions) => {
          setPfStat(null);
          setPfGame({ k, n, decisions });
        },
        onSolved: async (_k, _n, ds) => {
          if (!(await putDecisions(ds))) unkept += ds.length;
          onGraded(ds);
        },
        signal: ctl.signal,
        ...(deepen ? { deepen } : { demand }),
        onHand: async (k, n, ds) => {
          graded += ds.length;
          for (const d of ds) {
            if (togo) togo[d.street as Street]--;
            if (d.notChecked !== undefined) unchecked++;
            if (!isGraded(d)) unanswered++;
          }
          if (ds.length) {
            if (!(await putDecisions(ds))) unkept += ds.length;
            onGraded(ds);
          }
          setProg({ k, n, graded, eta: togo ? secs(togo, sc, timing) : null, checking });
        },
      });
      const said = deepen
        ? `${(graded - unchecked).toLocaleString()} checked at Fast${unchecked ? `; ${unchecked.toLocaleString()} it couldn't grade, whose reads stand` : ""}`
        : `${nDecisions(graded - unanswered)} graded in this run${unanswered ? `, ${unanswered.toLocaleString()} without a grade` : ""}`;
      setMsg(`${r.stopped ? "Stopped" : "Done"}: ${said}${r.stopped ? "; the rest are graded when you ask again" : ""}.${(pf.made ? pfSolvesWords((await pf.made).games.values(), r.unsolved ?? 0) : null) ?? ""}${unkept ? " These grades aren't saved: this browser isn't keeping Lizard's data right now." : ""}`);
    } catch (e) {
      setError(`Grading stopped: ${e instanceof Error ? e.message : String(e)}. What was graded is kept.`);
    } finally {
      setProg(null);
      setPfStat(null);
      setPfGame(null);
      ac.current = null;
    }
  };
  const start = () => void run(scope, hands, answeredIds(decisions, hands, solving), null);
  const deepen = (every: boolean) => {
    const p = deepenPlan(hands, decisions, every);
    void run("all", p.hands, new Set(), p.left, p.reads);
  };
  useImperativeHandle(handle, () => ({
    start: () => {
      if (!running && hands.length) start();
    },
  }));
  const at = prog && `${prog.k} ${prog.n}${pfGame ? ` ${pfGame.k} ${pfGame.n}` : ""}`;
  useEffect(() => {
    const [k, n, gk, gn] = at?.split(" ").map(Number) ?? [];
    onRunning?.(at ? { k: k!, n: n!, ...(gk ? { game: { k: gk, n: gn! } } : {}) } : null);
  }, [at, onRunning]);
  useEffect(() => () => onRunning?.(null), [onRunning]);
  const plan = planned?.scope === scope && planned.of === hands ? planned.left : null;
  const asks = plan ? STREETS.reduce((t, s) => t + plan[s], 0) : 0;

  return (
    <section aria-label="Grading" className="space-y-2 panel p-3 text-sm">
      <h2 className="text-lg font-semibold">Grade your decisions</h2>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          <span>Grade</span>
          <select value={scope} disabled={running} onChange={(e) => setScope(e.target.value as GradeScope)} className="rounded border border-border bg-bg px-1 py-0.5">
            {(Object.keys(SCOPES) as GradeScope[]).map((s) => (
              <option key={s} value={s}>
                {SCOPES[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1" title="A preflop game with no stored solve is solved in this browser, once, and kept for next time; the charts grade it until then">
          <span>Solve preflop games</span>
          <select aria-label="Solve preflop games" value={pfBudget} disabled={running} onChange={(e) => keepPf(e.target.value as PfBudget)} className="rounded border border-border bg-bg px-1 py-0.5">
            {(Object.keys(PF_BUDGETS) as PfBudget[]).map((b) => (
              <option key={b} value={b}>
                {PF_BUDGETS[b]}
              </option>
            ))}
          </select>
        </label>
        {running ? (
          <button type="button" onClick={() => ac.current?.abort()} className="rounded border border-border px-3 py-1 hover:bg-surface-2">
            Stop
          </button>
        ) : (
          <button type="button" onClick={start} disabled={!hands.length} className="rounded bg-accent px-3 py-1 font-medium text-bg disabled:opacity-50">
            Grade {hands.length.toLocaleString()} {hands.length === 1 ? "hand" : "hands"}
          </button>
        )}
        <span className="flex-1" />
        {forget &&
          decisions.length > 0 &&
          !running &&
          (arm ? (
            <>
              <button
                type="button"
                onClick={() =>
                  void clearDecisions().then(() => {
                    setArm(false);
                    setMsg(null);
                    onGraded(null);
                  })
                }
                className="rounded border border-danger/60 px-2 py-0.5 text-danger hover:bg-danger/10"
              >
                Forget {decisions.length.toLocaleString()} grades
              </button>
              <button type="button" onClick={() => setArm(false)} className="rounded border border-border px-2 py-0.5">
                Keep
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setArm(true)} className="rounded border border-border px-2 py-0.5 hover:bg-surface-2">
              Forget the grades
            </button>
          ))}
      </div>
      <p className="text-muted">
        {plan && !running && (asks ? `${nDecisions(asks)} to ask: about ${fmtDur(secs(plan, scope))} ${transport === "worker" ? "in this browser" : "on your solver"}.` : "Every decision here has its answer.")}
      </p>
      {running && (
        <p role="status" aria-label="Grading progress">
          {status.phase === "booting" ? `Starting the solver in this browser${status.message ? `: ${status.message}` : ""}. ` : ""}
          Hand {prog.k.toLocaleString()} of {prog.n.toLocaleString()}: {nDecisions(prog.graded)} {prog.checking ? "checked" : "graded"}{prog.eta != null && prog.eta > 0 ? `, about ${fmtDur(prog.eta)} left` : ""}.
        </p>
      )}
      {running && pfStat?.state === "solving" && (
        <p role="status" aria-label="Preflop solve progress">
          Solving this game&rsquo;s preflop in this browser ({pfStat.label}): {Math.round(pfStat.fraction * 100)}%, {fmtDur(pfStat.secs)} in
          {pfStat.estimate > 0 ? ` of about ${fmtDur(pfStat.estimate)}` : ""}
          {pfGame ? `, game ${pfGame.k} of ${pfGame.n}, for ${nDecisions(pfGame.decisions)}` : ""}. It&rsquo;s kept for next time; the class-level model, not a full solve.
        </p>
      )}
      {toCheck && toCheck.every.reads.size > 0 && (
        <div role="group" aria-label="Check at Fast" className="flex flex-wrap items-center gap-2">
          <span>
            {toCheck.flagged.reads.size
              ? `${nDecisions(toCheck.flagged.reads.size)} flagged.`
              : "No read is flagged."}
          </span>
          {toCheck.flagged.reads.size > 0 && (
            <button type="button" onClick={() => deepen(false)} className="rounded border border-border px-2 py-0.5 hover:bg-surface-2">
              Check {toCheck.flagged.reads.size.toLocaleString()} at Fast (about {fmtDur(secs(toCheck.flagged.left, "all"))})
            </button>
          )}
          {toCheck.every.reads.size > toCheck.flagged.reads.size && (
            <button type="button" onClick={() => deepen(true)} className="rounded border border-border px-2 py-0.5 hover:bg-surface-2">
              Check every read, {toCheck.every.reads.size.toLocaleString()} (about {fmtDur(secs(toCheck.every.left, "all"))})
            </button>
          )}
        </div>
      )}
      {msg && <p role="status">{msg}</p>}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

const NO_EXPLOITS: ReadonlySet<string> = new Set();
const nHands = (n: number) => `${n.toLocaleString()} ${n === 1 ? "hand" : "hands"}`;

/** The report over the graded decisions of `hands` (the hands the filters show, of `of` kept). */
export function GradeReport({ decisions, hands, of, exploits = NO_EXPLOITS }: { decisions: DecisionRecord[]; hands: HandRecord[]; of?: number; exploits?: ReadonlySet<string> }) {
  const byId = useMemo(() => new Map(hands.map((h) => [h.id, h])), [hands]);
  // (decisions of hands no longer kept are left out)
  const ds = useMemo(() => decisions.filter((d) => byId.has(d.handId)), [decisions, byId]);
  // (leaks read from the hands an equilibrium can be read from, as the Plan's are: sessions.ts isEquilibriumHand)
  const eq = useMemo(() => ds.filter((d) => isEquilibriumHand(byId.get(d.handId)!, exploits)), [ds, byId, exploits]);
  const rp = useMemo(() => report(ds, 20, eq), [ds, eq]);
  const apart = useMemo(() => ds.length && ds.reduce((n, d) => n + Number(isGraded(d)), 0) - eq.reduce((n, d) => n + Number(isGraded(d)), 0), [ds, eq]);
  const [leak, setLeak] = useState<Leak | null>(null);
  const [nodesOpen, setNodesOpen] = useState(false); // (the node tables are worked out only once asked for)
  const [boardsOpen, setBoardsOpen] = useState(false); // (and the board view)
  const [freq, setFreq] = useState<string | null>(null);
  const [params] = useSearchParams();
  const streetOf = useCallback((d: DecisionRecord) => d.street, []);
  const pfOf = useCallback((d: DecisionRecord) => (d.street === "preflop" && !isPfSolve(d) ? d.situation : null), []);
  const pfSolveOf = useCallback((d: DecisionRecord) => (d.street === "preflop" && isPfSolve(d) ? d.situation : null), []);
  const basisKey = useCallback((d: DecisionRecord) => (isGraded(d) ? basisOf(d) : null), []);
  const freqTest = useMemo(() => (freq ? leakTest({ kind: "freq", key: freq }) : null), [freq]);
  const freqDs = useMemo(() => (freqTest ? ds.filter(freqTest) : []), [freqTest, ds]);
  const misses = useMemo(
    () => missesOf(ds),
    [ds],
  );
  if (!ds.length)
    return of !== undefined && hands.length < of && decisions.length > 0 ? (
      <section aria-label="Report" className="space-y-1 text-sm">
        <h2 className="text-lg font-semibold">Report</h2>
        <p className="text-muted">None of your graded decisions is in the {nHands(hands.length)} the filters show.</p>
      </section>
    ) : null;
  const a = rp.all;
  const download = (name: string, text: string, type: string) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const el = document.createElement("a");
    el.href = url;
    el.download = name;
    document.body.append(el);
    el.click();
    el.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const stamp = new Date().toISOString().slice(0, 10);
  return (
    <section aria-label="Report" className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">Report</h2>
        <span className="flex-1" />
        <button type="button" onClick={() => download(`lizard-decisions-${stamp}.csv`, toCSV(ds, byId), "text/csv")} className="rounded border border-border px-2 py-0.5 hover:bg-surface-2">
          Export CSV
        </button>
        <button type="button" onClick={() => download(`lizard-decisions-${stamp}.json`, toJSON(ds, byId), "application/json")} className="rounded border border-border px-2 py-0.5 hover:bg-surface-2">
          Export JSON
        </button>
      </div>
      <div role="group" aria-label="Summary" className="space-y-1">
        {of !== undefined && hands.length < of && (
          <p className="text-muted">
            Over the {nHands(hands.length)} the filters show, of {of.toLocaleString()} kept.
          </p>
        )}
        <p>
          {a.graded.toLocaleString()} of your decisions graded in {rp.hands.toLocaleString()} hands: {pct(a.graded ? a.ok / a.graded : null)} in the mix (Best or Correct).
        </p>
        <p className="flex flex-wrap gap-2">
          {VERDICTS.map((v) => (
            <span key={v} className="flex items-center gap-1">
              <VerdictTag v={v} /> {a.by[v]}
            </span>
          ))}
        </p>
        {rp.spotEv.n > 0 && (
          <p>
            Graded by EV: {nDecisions(rp.spotEv.n)}, {bbs(rp.spotEv.lost)} of solver EV lost in all, {rp.spotEv.avgPct}% of the pot per decision. <span className="text-muted">{COUNTED_WORDS}</span>
          </p>
        )}
        {rp.pfEv.n > 0 && (
          <p>
            Graded by the preflop solve (class-level model): {nDecisions(rp.pfEv.n)}, {bbs(rp.pfEv.lost)} lost, kept apart.
          </p>
        )}
        {rp.low.n > 0 && (
          <p>
            {nDecisions(rp.low.n)} graded on a low-confidence read{rp.low.lost > 0 ? `, ${bbs(rp.low.lost)} of that EV` : ""}.
          </p>
        )}
        {rp.agree.n > 0 && (
          <p role="group" aria-label="Checked at Fast">
            {rp.agree.n.toLocaleString()} {rp.agree.n === 1 ? "read" : "reads"} checked at Fast: {rp.agree.same} graded alike, {rp.agree.worse} worse at Fast, {rp.agree.better} better.
          </p>
        )}
        {rp.notGraded.length > 0 && (
          <details>
            <summary className="cursor-pointer text-muted">
              {(a.n - a.graded).toLocaleString()} not graded
            </summary>
            <ul className="list-disc pl-5 text-muted">
              {rp.notGraded.map((w) => (
                <li key={w.why}>
                  {w.why}: {w.n}
                </li>
              ))}
            </ul>
          </details>
        )}
        {rp.versions && (
          <p role="group" aria-label="Versions graded on" className="text-xs text-muted">
            {rp.versions}
          </p>
        )}
      </div>

      {misses.length > 0 ? (
        <div id="analyze-misses" className="scroll-mt-16">
          <DecisionList title="Your misses" ds={misses} byId={byId} />
        </div>
      ) : (
        a.graded > 0 && <p>Every decision graded here is in the mix.</p>
      )}

      {rp.leaks.length > 0 && (
        <div className="space-y-1">
          <h3 className="font-semibold">Leaks</h3>
          <ul aria-label="Leaks" className="space-y-1">
            {rp.leaks.slice(0, TOP_LEAKS).map((l) => (
              <LeakItem key={`${l.kind}|${l.key}`} l={l} open={leak} onOpen={setLeak} drill={withParams(params, { drill: leakParam(l) })} />
            ))}
          </ul>
          {rp.leaks.length > TOP_LEAKS && (
            <details>
              <summary className="cursor-pointer text-muted">
                {(rp.leaks.length - TOP_LEAKS).toLocaleString()} more, each smaller
              </summary>
              <ul aria-label="More leaks" className="space-y-1">
                {rp.leaks.slice(TOP_LEAKS).map((l) => (
                  <LeakItem key={`${l.kind}|${l.key}`} l={l} open={leak} onOpen={setLeak} drill={withParams(params, { drill: leakParam(l) })} />
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {rp.leaks.length === 0 && <p className="text-muted">No clear leak yet.</p>}
      {rp.leakBar.tests > 0 && (
        <p role="group" aria-label="How leaks are read" className="text-xs text-muted">
          {leakBarWords(rp.leakBar)}
        </p>
      )}
      {apart > 0 && (
        <p role="group" aria-label="Left out of the leaks" className="text-xs text-muted">
          {nDecisions(apart)} in tournament hands left out of the leaks.
        </p>
      )}
      {rp.thin.length > 0 && (
        <details className="space-y-1">
          <summary className="cursor-pointer text-muted">
            {rp.thin.length.toLocaleString()} {rp.thin.length === 1 ? "row looks" : "rows look"} off but {rp.thin.length === 1 ? "is" : "are"} too few to read
          </summary>
          <ul aria-label="Too few to read" className="space-y-1">
            {rp.thin.map((l) => (
              <li key={`${l.kind}|${l.key}`} className="flex flex-wrap items-center gap-2 text-muted">
                <span>{leakText(l)}</span>
                <button type="button" onClick={() => setLeak(leak?.key === l.key && leak.kind === l.kind ? null : l)} className="rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2">
                  {leak?.key === l.key && leak.kind === l.kind ? "Hide" : "Show"} its decisions
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {leak && <DecisionList title={leak.key} ds={cellDecisions(eq, leakTest(leak))} byId={byId} />}

      <details className="space-y-2" onToggle={(e) => setNodesOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer font-semibold">Your play at each node, by seat and by spot</summary>
        {nodesOpen && <NodeTables ds={eq} byId={byId} />}
      </details>

      <details className="space-y-2" onToggle={(e) => setBoardsOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer font-semibold">Your flop play by board, against the answer's</summary>
        {boardsOpen && <BoardsPanel ds={ds} byId={byId} />}
      </details>

      <details className="space-y-4">
        <summary className="cursor-pointer font-semibold">Every breakdown</summary>
      <div className="mt-2 space-y-4">
      {rp.byBasis.length > 0 && <GroupTable title="What the grades stand on" first="Answer" rows={rp.byBasis} ds={ds} keyOf={basisKey} byId={byId} ev noUngraded />}
      <Breakdowns ds={ds} hands={hands} byId={byId} />
      <GroupTable title="By street" first="Street" rows={rp.byStreet} ds={ds} keyOf={streetOf} byId={byId} />
      {rp.byPf.length > 0 && <GroupTable title="Preflop, by situation (charts, not a solve)" first="Situation" rows={rp.byPf} ds={ds} keyOf={pfOf} byId={byId} />}
      {rp.byPfSolve.length > 0 && <GroupTable title="Preflop, by situation (preflop solve, class-level model)" first="Situation" rows={rp.byPfSolve} ds={ds} keyOf={pfSolveOf} byId={byId} ev />}
      {rp.bySpot.length > 0 && <GroupTable title="After the flop, by spot" first="Spot" rows={rp.bySpot} ds={ds} keyOf={spotOf} byId={byId} ev />}
      {rp.freqs.length > 0 && (
        <div className="space-y-1">
          <h3 className="font-semibold">Your frequencies against the answer's</h3>
          <div className="relative scroll-x">
            <table aria-label="Frequencies" className="min-w-full text-left">
              <thead className="text-xs text-muted">
                <tr>
                  <th scope="col" className="pr-3 font-normal">Decision</th>
                  <th scope="col" className="pr-3 text-right font-normal">Decisions</th>
                  <th scope="col" className="pr-3 text-right font-normal">You</th>
                  <th scope="col" className="whitespace-nowrap pr-3 font-normal">95% range</th>
                  <th scope="col" className="pr-3 text-right font-normal">The answer</th>
                  <th scope="col" className="font-normal">
                    <span className="sr-only">Decisions behind it</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rp.freqs.map((f) => (
                  <tr key={f.label} aria-label={f.label} className="border-t border-border">
                    <th scope="row" className="pr-3 font-normal">{f.label}</th>
                    <td className="pr-3 text-right tabular-nums">{f.n.toLocaleString()}</td>
                    <td className="pr-3 text-right tabular-nums">{pct(f.you)}</td>
                    <td className="whitespace-nowrap pr-3 tabular-nums">
                      <RangeCell k={f.k} n={f.n} />
                    </td>
                    <td className="pr-3 text-right tabular-nums">{pct(f.gto)}</td>
                    <td className="text-right">
                      <button type="button" aria-expanded={freq === f.label} aria-label={`Decisions: ${f.label}`} onClick={() => setFreq(freq === f.label ? null : f.label)} className="rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2">
                        Decisions
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {freq && freqDs.length > 0 && <DecisionList title={freq} ds={freqDs} byId={byId} />}
        </div>
      )}
      {rp.mistakes.length > 0 && <DecisionList title="The most EV lost" ds={rp.mistakes} byId={byId} />}
      {rp.offChart.length > 0 && <DecisionList title="Off the chart (the charts play it under 3% of the time)" ds={rp.offChart} byId={byId} />}
      {rp.offRead.length > 0 && <DecisionList title="Off the read (played under 3% of the time, no EV to weigh it)" ds={rp.offRead} byId={byId} />}
      </div>
      </details>
    </section>
  );
}

/** How many leaks are listed before the rest fold away. */
const TOP_LEAKS = 10;

function leakText(l: Leak): string {
  return `${l.key}: ${leakReading(l)}${l.low ? `; ${l.low} on a low-confidence read` : ""}`;
}

function LeakItem({ l, open, onOpen, drill }: { l: Leak; open: Leak | null; onOpen: (l: Leak | null) => void; drill: string }) {
  const on = open?.key === l.key && open.kind === l.kind;
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span>
        {leakText(l)}
        {l.versions && <span className="text-xs text-muted"> {l.versions}</span>}
      </span>
      <button type="button" onClick={() => onOpen(on ? null : l)} className="rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2">
        {on ? "Hide" : "Show"} its decisions
      </button>
      <Link to={drill} className="rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2">
        Drill this leak
      </Link>
    </li>
  );
}
