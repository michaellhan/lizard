// One heads-up PLO4 river, or a turn and every river after it, solved exactly on the sizes listed, from ranges a person
// types (engine/plo/river/, engine/plo/turn/). That's all it is: no street before the one typed is solved, the ranges aren't anyone's solution, rake is only what's typed, and pot-limit poker's other
// sizes aren't in the tree. A flop or turn too wide for every card can be solved on a sample of the cards after it
// (engine/plo/sample.ts), labelled approximate. The page says so, and every number under it sits under the solve's provenance. Loaded with its
// route, so no PLO code is in the first download; the work is done in a worker.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { PhoneColumns } from "@/components/PhoneColumns";
import { ProvenanceBadge } from "@/components/ProvenanceBadge";
import { cardName, parseIds } from "@/engine/plo/cards";
import { handAt } from "@/engine/plo/combos";
import { RiverClient } from "@/engine/plo/river/client";
import { DEFAULT_SECONDS, DEFAULT_TARGET_PCT, MAX_SECONDS, MIN_TARGET_PCT, SEAT_NAMES, type ResultNode, type RiverProgress, type RiverResult, type RiverView, type StopReason, type ViewPath } from "@/engine/plo/river/run";
import { MAX_BET_SIZES, MAX_RAISE_CAP, MAX_RAISE_SIZES } from "@/engine/plo/river/tree";
import { ploRiverProvenance } from "@/solver/provenance";
import { basisOf } from "@/grading/basis";
import { byClass } from "./classes";
import { StructureGrid } from "./StructureGrid";
import { spotsFromHistory, type HistoryRead, type HistorySpot } from "./fromHistory";
import { deal, EMPTY_TALLY, gradeAt, mixAt, potAt, tallied, toCall, type DrillSpot, type DrillTally, type PloBasis } from "./drill";
import { CAPPED_WORDS, CLEAR_PCT, lossBrief, SCORE_LOSS_WORDS, type Grade } from "@/grading/grade";
import { DEFAULT_SPOT, NO_RAKE_FORM, NO_SAMPLE, requestOf, spotFromParams, spotToParams, type PloSpot } from "./spot";
import { MIN_SAMPLE } from "@/engine/plo/sample";

const inputClass = "h-9 w-full min-w-0 rounded-lg border border-border bg-surface-2 px-2.5 font-mono text-sm";
const buttonClass = "btn-secondary disabled:opacity-40";
const PAGE_ROWS = 50;

const pct = (x: number | null, digits = 1) => (x === null ? "–" : `${(x * 100).toFixed(digits)}%`);
const chips = (x: number | null) => (x === null || Number.isNaN(x) ? "–" : x.toFixed(2));
const handText = (i: number) => handAt(i).map(cardName).join("");

export function stopWords(r: RiverResult): string {
  const said: Record<StopReason, string> = {
    target: `Reached the target of ${r.targetPct}% of the pot.`,
    time: `The time budget ran out short of the ${r.targetPct}% target: these numbers are approximate.`,
    iterations: `The iteration limit came before the ${r.targetPct}% target: these numbers are approximate.`,
    cancelled: `Cancelled: the strategies as they stood${r.exploitability.pct <= r.targetPct ? "" : `, short of the ${r.targetPct}% target, so approximate`}.`,
  };
  return said[r.stop];
}

export function progressWords(p: RiverProgress | null) {
  if (!p) return "Reading the ranges";
  const far = p.exploitabilityPct === null ? "not measured yet" : `${p.exploitabilityPct.toFixed(3)}% of the pot from equilibrium`;
  return `${p.iterations.toLocaleString("en-US")} iterations, ${far}, ${p.seconds.toFixed(1)} s`;
}

/** The solver's stopping rules as typed. */
export interface PloStop {
  target: string;
  seconds: string;
}

export const DEFAULT_STOP: PloStop = { target: String(DEFAULT_TARGET_PCT), seconds: String(DEFAULT_SECONDS) };

/** /plo's last spot in this browser, as its address's query, for a bare /plo (the address wins). */
export const PLO_SPOT_KEY = "lizard.ploSpot.v1";

export interface PloPage {
  spot: PloSpot;
  stop: PloStop;
}

/** /plo's spot and stopping rules as a query: Study's link format (spot.ts) with `target` and `secs`. */
export function pageToParams({ spot, stop }: PloPage): URLSearchParams {
  const q = spotToParams(spot);
  q.set("target", stop.target.trim());
  q.set("secs", stop.seconds.trim());
  return q;
}

const positive = (v: string | null, fallback: string) => (v !== null && v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) > 0 ? v.trim() : fallback);
const capOf = (n: number) => Math.min(Math.max(0, n), MAX_RAISE_CAP);

/** /plo's spot read from a query, or null when it holds none (no board). Out-of-range caps are clamped and a stopping
 * rule that isn't a positive number is the default's; the rest is the solve request's to check, as typed. */
export function pageFromParams(q: URLSearchParams): PloPage | null {
  const spot = spotFromParams(q);
  if (!spot) return null;
  for (const k of ["sizes", "turn", "river"] as const) spot[k] = { ...spot[k], cap: capOf(spot[k].cap) };
  return { spot, stop: { target: positive(q.get("target"), DEFAULT_STOP.target), seconds: positive(q.get("secs"), DEFAULT_STOP.seconds) } };
}

function storedPage(): PloPage | null {
  try {
    const s = localStorage.getItem(PLO_SPOT_KEY);
    return typeof s === "string" ? pageFromParams(new URLSearchParams(s)) : null;
  } catch {
    return null;
  }
}

function storePage(search: string) {
  try {
    localStorage.setItem(PLO_SPOT_KEY, search);
  } catch {
    // (a browser that won't store it opens a bare /plo at the default)
  }
}

export function PloRiverPage() {
  const [params, setParams] = useSearchParams();
  // the address's spot, else this browser's last, else the default
  const [opening, setOpening] = useState<PloPage>(() => pageFromParams(params) ?? storedPage() ?? { spot: DEFAULT_SPOT, stop: DEFAULT_STOP });
  const [gen, setGen] = useState(0);
  // what the page wrote to the address, latest last (a navigation can land after the next edit's)
  const [written, setWritten] = useState<string[]>([]);
  const search = params.toString();

  // every edit goes to the address (replacing it, so Back leaves the page) and to this browser
  const keep = useCallback(
    (spot: PloSpot, stop: PloStop) => {
      const q = pageToParams({ spot, stop }).toString();
      setWritten((w) => (w.at(-1) === q ? w : [...w.filter((x) => x !== q), q].slice(-20)));
      storePage(q);
      if (q !== search) setParams(q, { replace: true });
    },
    [search, setParams],
  );

  // a spot in an address the page didn't write (a link to /plo while on it) opens afresh
  const [seen, setSeen] = useState(search);
  if (search !== seen) {
    setSeen(search);
    const page = written.includes(search) ? null : pageFromParams(params);
    if (page) {
      setOpening(page);
      setGen((g) => g + 1);
    }
  }
  // and a bare one gets the spot back
  const last = written.at(-1);
  useEffect(() => {
    if (last !== undefined && !written.includes(search) && !pageFromParams(new URLSearchParams(search))) setParams(last, { replace: true });
  }, [search, last, written, setParams]);

  return (
    <PloSolver
      key={gen}
      initial={opening.spot}
      initialStop={opening.stop}
      onChange={keep}
      heading={
        <header className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Heads-up PLO4 flop, turn and river solve</h1>
          <p className="text-sm text-muted">Rake only if you type it; earlier streets aren&apos;t solved.</p>
        </header>
      }
    />
  );
}

export interface PloSolverProps {
  heading?: ReactNode;
  /** the spot the form starts on */
  initial?: PloSpot;
  /** solve it as soon as the page opens */
  autoSolve?: boolean;
  /** offer "Start from a hand you played" */
  fromHistory?: boolean;
  /** the stopping rules the form starts on */
  initialStop?: PloStop;
  /** told the spot whenever a solve starts */
  onSolve?: (spot: PloSpot) => void;
  /** told the spot and stopping rules on opening and on every edit */
  onChange?: (spot: PloSpot, stop: PloStop) => void;
  /** more under a solution, given the solution */
  extra?: (result: RiverResult, basis: PloBasis) => ReactNode;
}

/** The PLO solve: its form, the solve in a worker, and the solution under its provenance (the /plo page and Study's PLO). */
export function PloSolver({ heading, initial = DEFAULT_SPOT, initialStop = DEFAULT_STOP, autoSolve = false, fromHistory = true, onSolve, onChange, extra }: PloSolverProps) {
  const [oop, setOop] = useState(initial.oop);
  const [ip, setIp] = useState(initial.ip);
  const [board, setBoard] = useState(initial.board);
  const [pot, setPot] = useState(initial.pot);
  const [stackOop, setStackOop] = useState(initial.stacks[0]);
  const [stackIp, setStackIp] = useState(initial.stacks[1]);
  const [bets, setBets] = useState(initial.sizes.bets);
  const [raises, setRaises] = useState(initial.sizes.raises);
  const [raiseCap, setRaiseCap] = useState(initial.sizes.cap);
  const [allIn, setAllIn] = useState(initial.sizes.allIn);
  const [turnBets, setTurnBets] = useState(initial.turn.bets);
  const [turnRaises, setTurnRaises] = useState(initial.turn.raises);
  const [turnCap, setTurnCap] = useState(initial.turn.cap);
  const [turnAllIn, setTurnAllIn] = useState(initial.turn.allIn);
  const [riverBets, setRiverBets] = useState(initial.river.bets);
  const [riverRaises, setRiverRaises] = useState(initial.river.raises);
  const [riverCap, setRiverCap] = useState(initial.river.cap);
  const [riverAllIn, setRiverAllIn] = useState(initial.river.allIn);
  const [rakePct, setRakePct] = useState((initial.rake ?? NO_RAKE_FORM).pct);
  const [rakeCap, setRakeCap] = useState((initial.rake ?? NO_RAKE_FORM).cap);
  const [sampleTurns, setSampleTurns] = useState((initial.sample ?? NO_SAMPLE).turns);
  const [sampleRivers, setSampleRivers] = useState((initial.sample ?? NO_SAMPLE).rivers);
  const cardCount = parseIds(board)?.length;
  const isTurn = cardCount === 4;
  const isFlop = cardCount === 3;
  const street = isFlop ? "Flop" : isTurn ? "Turn" : "";
  const [fromHand, setFromHand] = useState<string | null>(null);
  const [target, setTarget] = useState(initialStop.target);
  const [seconds, setSeconds] = useState(initialStop.seconds);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<RiverProgress | null>(null);
  const [result, setResult] = useState<RiverResult | null>(null);
  const [cancelledEmpty, setCancelledEmpty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const client = useRef<RiverClient | null>(null);

  useEffect(
    () => () => {
      client.current?.dispose();
      client.current = null;
    },
    [],
  );

  const spot: PloSpot = {
    oop,
    ip,
    board,
    pot,
    stacks: [stackOop, stackIp],
    sizes: { bets, raises, cap: raiseCap, allIn },
    turn: { bets: turnBets, raises: turnRaises, cap: turnCap, allIn: turnAllIn },
    river: { bets: riverBets, raises: riverRaises, cap: riverCap, allIn: riverAllIn },
    ...(rakePct.trim() || rakeCap.trim() ? { rake: { pct: rakePct, cap: rakeCap } } : {}),
    ...(sampleTurns || sampleRivers ? { sample: { turns: sampleTurns, rivers: sampleRivers } } : {}),
  };
  // (on what's typed, not on each render's new objects)
  const typed = JSON.stringify([spot, target, seconds]);
  useEffect(() => {
    onChange?.(spot, { target, seconds });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);

  // the latest run's number: an earlier one's outcome, cancelled by a newer run or an unmount, changes nothing
  const runId = useRef(0);
  const run = async () => {
    const mine = ++runId.current;
    setError(null);
    setResult(null);
    setCancelledEmpty(false);
    setProgress(null);
    const request = requestOf(spot, { targetPct: Number(target), seconds: Number(seconds) });
    if (typeof request === "string") {
      setError(request);
      return;
    }
    onSolve?.(spot);
    const c = (client.current ??= new RiverClient());
    setRunning(true);
    try {
      const outcome = await c.run(request, (p) => mine === runId.current && setProgress(p));
      if (mine !== runId.current) return;
      setResult(outcome.result);
      setCancelledEmpty(outcome.cancelled && !outcome.result);
    } catch (e) {
      if (mine === runId.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === runId.current) {
        setRunning(false);
        setProgress(null);
      }
    }
  };

  // (Study opens a spot solved, as its Hold'em spots open: on the first render's spot, a moment after mounting, so
  // React's development double mount starts it once)
  useEffect(() => {
    if (!autoSolve) return;
    const t = setTimeout(() => void run(), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSolve]);

  return (
    <div className="max-w-3xl space-y-5">
      {heading}

      {fromHistory && <FromHistory
        onUse={(spot, read) => {
          setBoard(spot.board);
          setPot(String(spot.pot));
          setStackOop(String(spot.stacks[0]));
          setStackIp(String(spot.stacks[1]));
          setFromHand(
            `From your hand: the ${spot.street}, ${spot.seats[0]} (OOP) against ${spot.seats[1]} (IP)${spot.hero === null ? `, after you'd folded (you were ${read.heroPos} with ${read.hole})` : `, you ${spot.seats[spot.hero]} with ${read.hole}`}. Board, pot and stacks filled; type the ranges.`,
          );
        }}
      />}
      {fromHand && (
        <p aria-label="From your hand" aria-live="polite" className="text-sm">
          {fromHand}
        </p>
      )}

      <form
        className="space-y-4 panel p-5"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-sm">
          <span className="text-muted">OOP range, acts first</span>
          <input aria-label="OOP range" value={oop} onChange={(e) => setOop(e.target.value)} className={inputClass} spellCheck={false} />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="text-muted">IP range, acts last</span>
          <input aria-label="IP range" value={ip} onChange={(e) => setIp(e.target.value)} className={inputClass} spellCheck={false} />
        </label>
        </div>
        <p className="text-xs text-muted">e.g. AAxx, JT98ds, KQJTss@25, AsKsQhJh, random</p>
        <label className="block space-y-1 text-sm">
          <span className="text-muted">Board, five cards for a river, four for a turn, three for a flop</span>
          <input aria-label="Board" value={board} onChange={(e) => setBoard(e.target.value)} className={inputClass} spellCheck={false} />
        </label>
        <div className="grid grid-cols-3 gap-3 text-sm">
          <label className="min-w-0 space-y-1">
            <span className="text-muted">Pot, bb</span>
            <input aria-label="Pot" inputMode="decimal" value={pot} onChange={(e) => setPot(e.target.value)} className={inputClass} />
          </label>
          <label className="min-w-0 space-y-1">
            <span className="text-muted">OOP stack</span>
            <input aria-label="OOP stack" inputMode="decimal" value={stackOop} onChange={(e) => setStackOop(e.target.value)} className={inputClass} />
          </label>
          <label className="min-w-0 space-y-1">
            <span className="text-muted">IP stack</span>
            <input aria-label="IP stack" inputMode="decimal" value={stackIp} onChange={(e) => setStackIp(e.target.value)} className={inputClass} />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <label className="min-w-0 space-y-1">
            <span className="text-muted">{street ? `${street} bets` : "Bets"}, % of pot</span>
            <input aria-label="Bet sizes" value={bets} onChange={(e) => setBets(e.target.value)} className={inputClass} />
          </label>
          <label className="min-w-0 space-y-1">
            <span className="text-muted">{street ? `${street} raises` : "Raises"}, % of pot</span>
            <input aria-label="Raise sizes" value={raises} onChange={(e) => setRaises(e.target.value)} className={inputClass} />
          </label>
          <label className="min-w-0 space-y-1">
            <span className="text-muted">{street ? `${street} raise cap` : "Raise cap"}</span>
            <select aria-label="Raise cap" value={raiseCap} onChange={(e) => setRaiseCap(Number(e.target.value))} className={inputClass}>
              {Array.from({ length: MAX_RAISE_CAP + 1 }, (_, n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={allIn} onChange={(e) => setAllIn(e.target.checked)} />
          <span>All-in where pot limit allows the whole stack{street ? `, on the ${street.toLowerCase()}` : ""}</span>
        </label>
        {isFlop && (
          <StreetSizes
            street="Turn"
            legend="Every turn after it"
            bets={[turnBets, setTurnBets]}
            raises={[turnRaises, setTurnRaises]}
            cap={[turnCap, setTurnCap]}
            allIn={[turnAllIn, setTurnAllIn]}
            note="Each turn card is solved at these sizes."
          />
        )}
        {(isTurn || isFlop) && (
          <StreetSizes
            street="River"
            legend="Every river after it"
            bets={[riverBets, setRiverBets]}
            raises={[riverRaises, setRiverRaises]}
            cap={[riverCap, setRiverCap]}
            allIn={[riverAllIn, setRiverAllIn]}
            note={"Each river card is solved at these sizes."}
          />
        )}
        <p className="text-xs text-muted">
          Up to {MAX_BET_SIZES} bets and {MAX_RAISE_SIZES} raises; a raise&apos;s % is of the pot after the call.
        </p>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <label className="min-w-0 space-y-1">
            <span className="text-muted">Rake, % of pot</span>
            <input aria-label="Rake" inputMode="decimal" placeholder="none" value={rakePct} onChange={(e) => setRakePct(e.target.value)} className={inputClass} />
          </label>
          <label className="min-w-0 space-y-1">
            <span className="text-muted">Rake cap, bb</span>
            <input aria-label="Rake cap" inputMode="decimal" placeholder="no cap" value={rakeCap} onChange={(e) => setRakeCap(e.target.value)} className={inputClass} />
          </label>
          {isFlop && (
            <label className="min-w-0 space-y-1">
              <span className="text-muted">Turn cards</span>
              <select aria-label="Turn cards" value={sampleTurns} onChange={(e) => setSampleTurns(e.target.value)} className={inputClass}>
                {SAMPLE_CHOICES.map((k) => (
                  <option key={k} value={k}>
                    {k ? `a sample of ${k}` : "every card"}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(isFlop || isTurn) && (
            <label className="min-w-0 space-y-1">
              <span className="text-muted">River cards{isFlop ? ", each turn" : ""}</span>
              <select aria-label="River cards" value={sampleRivers} onChange={(e) => setSampleRivers(e.target.value)} className={inputClass}>
                {SAMPLE_CHOICES.map((k) => (
                  <option key={k} value={k}>
                    {k ? `a sample of ${k}` : "every card"}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="text-xs text-muted">
          Rake comes off every pot as the hand ends, paid by the winner.{isFlop || isTurn ? " A sample solves fewer next cards, spread over ranks and suits, so a wider spot fits; it's a smaller game, labelled approximate, and can be far from the full one." : ""}
        </p>
        {/* (the solver's stopping rules on the Solve button's row) */}
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="w-36 space-y-1" title={`At least ${MIN_TARGET_PCT}%`}>
            <span className="text-muted">Target, % of pot</span>
            <input aria-label="Target exploitability" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} className={inputClass} />
          </label>
          <label className="w-36 space-y-1" title={`Up to ${MAX_SECONDS} s`}>
            <span className="text-muted">Time budget, s</span>
            <input aria-label="Time budget" inputMode="decimal" value={seconds} onChange={(e) => setSeconds(e.target.value)} className={inputClass} />
          </label>
          <button type="submit" disabled={running} className="btn-primary h-9 disabled:opacity-40">
            {isFlop ? "Solve this flop" : isTurn ? "Solve this turn" : "Solve this river"}
          </button>
          {running && (
            <button type="button" className={buttonClass} onClick={() => client.current?.cancel()}>
              Cancel
            </button>
          )}
          {running && (
            <span role="status" className="text-sm text-muted">
              {progressWords(progress)}
            </span>
          )}
        </div>
      </form>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {cancelledEmpty && <p className="text-sm text-muted">Cancelled before there was anything to show.</p>}
      {result && <Results key={result.iterations} result={result} onView={(path) => client.current?.river(path) ?? Promise.resolve(null)} extra={extra} />}
    </div>
  );
}

type Pair<T> = readonly [T, (v: T) => void];

/** the sample sizes offered ("" for every card) */
const SAMPLE_CHOICES = ["", "24", "16", "12", String(MIN_SAMPLE)] as const;

/** The sizes of a street after the first: its bets, raises, raise cap and all-in. */
function StreetSizes({ street, legend, bets, raises, cap, allIn, note }: { street: "Turn" | "River"; legend: string; bets: Pair<string>; raises: Pair<string>; cap: Pair<number>; allIn: Pair<boolean>; note: string }) {
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm text-muted">{legend}</legend>
      <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <label className="min-w-0 space-y-1">
          <span className="text-muted">{street} bets, % of pot</span>
          <input aria-label={`${street} bet sizes`} value={bets[0]} onChange={(e) => bets[1](e.target.value)} className={inputClass} />
        </label>
        <label className="min-w-0 space-y-1">
          <span className="text-muted">{street} raises, % of pot</span>
          <input aria-label={`${street} raise sizes`} value={raises[0]} onChange={(e) => raises[1](e.target.value)} className={inputClass} />
        </label>
        <label className="min-w-0 space-y-1">
          <span className="text-muted">{street} raise cap</span>
          <select aria-label={`${street} raise cap`} value={cap[0]} onChange={(e) => cap[1](Number(e.target.value))} className={inputClass}>
            {Array.from({ length: MAX_RAISE_CAP + 1 }, (_, n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={allIn[0]} onChange={(e) => allIn[1](e.target.checked)} />
        <span>All-in where pot limit allows the whole stack, on the {street.toLowerCase()}</span>
      </label>
      <p className="text-xs text-muted">{note}</p>
    </fieldset>
  );
}

type AskView = (path: ViewPath) => Promise<RiverView | null>;

/** A PLO solve's provenance, from its result. */
export function resultProvenance(result: RiverResult) {
  return ploRiverProvenance({
    stop: result.stop,
    iterations: result.iterations,
    seconds: result.seconds,
    exploitabilityPct: result.exploitability.pct,
    targetPct: result.targetPct,
    sizes: result.sizes,
    ...(result.rake ? { rake: result.rake } : {}),
    ...(result.sample ? { sample: result.sample } : {}),
    ...(result.street === "turn" ? { turn: { riverSizes: result.riverSizes!, rivers: result.rivers! } } : {}),
    ...(result.street === "flop" ? { flop: { turnSizes: result.turnSizes!, riverSizes: result.riverSizes!, turns: result.turns! } } : {}),
  });
}

function Results({ result, onView, extra }: { result: RiverResult; onView: AskView; extra?: PloSolverProps["extra"] }) {
  const [nodeId, setNodeId] = useState(0);
  const node = result.nodes.find((n) => n.id === nodeId) ?? result.nodes[0]!;
  const provenance = useMemo(() => resultProvenance(result), [result]);
  const turn = result.street === "turn";
  const flop = result.street === "flop";
  const later = turn || flop;
  const dropped = result.unmatched.flatMap((x, seat) => (x ? [`${x.toLocaleString("en-US")} ${SEAT_NAMES[seat]} combos left out (blocked).`] : []));
  return (
    <section aria-label={flop ? "Flop solution" : turn ? "Turn solution" : "River solution"} className="min-w-0 space-y-3">
      <ProvenanceBadge p={provenance} />
      <p className="text-sm">
        {stopWords(result)} Exploitability {result.exploitability.pct.toFixed(3)}% of the pot ({result.exploitability.chips.toFixed(3)}bb a matchup).
      </p>
      <p className="text-xs text-muted">
        Board {result.board}
        {turn ? ` and ${result.rivers} river cards` : ""}
        {flop ? ` and ${result.turns} turn cards` : ""}, pot {result.pot}, {result.stack} behind in play, {result.hands[0].length.toLocaleString("en-US")} OOP and {result.hands[1].length.toLocaleString("en-US")} IP combos, {result.iterations.toLocaleString("en-US")} iterations in{" "}
        {result.seconds.toFixed(1)} s, up to {Math.ceil(result.memoryBytes / 1e6)} MB. {dropped.join(" ")}
      </p>
      {result.sample && <p className="text-xs text-muted">{sampleNote(result)}</p>}

      <label className="block space-y-1 text-sm">
        <span className="text-muted">Decision</span>
        <select aria-label="Decision" value={node.id} onChange={(e) => setNodeId(Number(e.target.value))} className={inputClass}>
          {result.nodes.map((n) => (
            <option key={n.id} value={n.id}>
              {decisionWords(n)}
            </option>
          ))}
        </select>
      </label>

      <RangeTable node={node} />
      <ActionTable node={node} />
      <EveryDecision nodes={result.nodes} />
      <ShapeGrid hands={result.hands[node.player]!} start={result.weights[node.player]!} node={node} />
      <ClassTable hands={result.hands[node.player]!} board={result.board} node={node} />
      <ComboTable key={node.id} hands={result.hands[node.player]!} start={result.weights[node.player]!} byEv={later} node={node} />
      {extra?.(result, basisOf(provenance))}
      <Drill result={result} basis={basisOf(provenance)} />
      {later && (
        <After
          next={flop ? "turn" : "river"}
          board={result.board}
          lines={result.closings ?? []}
          cards={flop ? (result.turnCards ?? []) : (result.riverCards ?? [])}
          ask={(closing, card) => onView({ closing, card })}
          onView={onView}
        />
      )}
      <p className="text-xs text-muted">
        EV in bb of the pot of {result.pot}. {result.rake ? `Rake ${result.rake.pct}%${Number.isFinite(result.rake.cap) ? ` up to ${result.rake.cap}bb` : ""} off each pot, so the two EVs add to less than the pot.` : "No rake."}
      </p>
    </section>
  );
}

/** What a sampled solve is, in words: its cards, and that its exploitability is the smaller game's. */
export function sampleNote(r: RiverResult): string {
  const s = r.sample!;
  const parts = [s.turns ? `${s.turns.cards} of ${s.turns.of} turn cards` : "", s.rivers ? `${s.rivers.cards} of ${s.rivers.of} river cards${r.street === "flop" ? " after each turn" : ""}` : ""].filter(Boolean);
  const worst = Math.max(s.turns?.maxError ?? 0, s.rivers?.maxError ?? 0);
  return `Solved on a sample: ${parts.join(" and ")}, spread over ranks and suits. The exploitability above is the sampled game's; a card outside the sample isn't solved. Chance weights are within ${(100 * worst).toFixed(1)}% of exact for every matchup. ${r.street === "turn" ? "A turn's sample isn't measured against every card; on flops, m" : "M"}easured on spots small enough to solve both ways, a sampled flop's strategy gave away 0.8% to 4.2% of the pot in the full game where the ranges are close, and nothing measurable where one is far ahead; two 12-card samples of one wider spot put its value 31% of the pot apart (two of 16, 12.5%). Read it as a sketch.`;
}

const decisionWords = (n: ResultNode) => `${SEAT_NAMES[n.player]} ${n.line ? `after ${n.line}` : "to start"}`;

function RangeTable({ node }: { node: ResultNode }) {
  return (
    <table aria-label="Ranges on this line" className="w-full text-sm">
      <thead className="text-left text-muted">
        <tr>
          <th className="py-1 pr-4 font-normal">Range</th>
          <th className="py-1 font-normal">EV, bb</th>
        </tr>
      </thead>
      <tbody>
        {SEAT_NAMES.map((name, seat) => (
          <tr key={name} className="border-t border-border">
            <td className="py-1 pr-4">{name}</td>
            <td className="py-1">{chips(node.rangeEv[seat]!)}</td>
          </tr>
        ))}
      </tbody>
      <caption className="caption-bottom pt-1 text-left text-xs text-muted">{node.reach > 0 ? `This line comes up in ${pct(node.reach)} of the matchups.` : "The solution never reaches this line."}</caption>
    </table>
  );
}

function ActionTable({ node }: { node: ResultNode }) {
  return (
    <div className="scroll-x">
      <table aria-label="Actions at this decision" className="w-full text-sm">
        <thead className="text-left text-muted">
          <tr>
            <th className="py-1 pr-4 font-normal">{SEAT_NAMES[node.player]} action</th>
            <th className="py-1 pr-4 font-normal">Frequency</th>
            <th className="py-1 font-normal">EV, bb</th>
          </tr>
        </thead>
        <tbody>
          {node.actions.map((a, k) => (
            <tr key={a.token} className="border-t border-border">
              <td className="py-1 pr-4">{a.label}</td>
              <td className="py-1 pr-4">{pct(node.frequency[k]!)}</td>
              <td className="py-1">{chips(node.actionRangeEv[k]!)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EveryDecision({ nodes }: { nodes: readonly ResultNode[] }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted">Every decision, both ranges</summary>
      <ul aria-label="Every decision" className="mt-1 space-y-1">
        {nodes.map((n) => (
          <li key={n.id} className="border-t border-border py-1">
            <span className="block">{decisionWords(n)}</span>
            <span className="block text-xs text-muted">{n.reach > 0 ? `${pct(n.reach)} of matchups: ${n.actions.map((a, k) => `${a.label} ${pct(n.frequency[k]!)}`).join(", ")}` : "never reached"}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** A PLO hand you played (fromHistory.ts): pasted, read, and one of its heads-up streets put in the form. */
function FromHistory({ onUse }: { onUse: (spot: HistorySpot, read: HistoryRead) => void }) {
  const [text, setText] = useState("");
  const [read, setRead] = useState<HistoryRead | string | null>(null);
  const [pick, setPick] = useState(0);
  const got = read && typeof read !== "string" ? read : null;
  return (
    <details className="rounded border border-border p-3 text-sm">
      <summary className="cursor-pointer">Start from a hand you played</summary>
      <div className="mt-2 space-y-2">
        <p className="text-xs text-muted">Paste a PLO4 hand history. Nothing is kept.</p>
        <textarea aria-label="PLO hand history" value={text} onChange={(e) => setText(e.target.value)} rows={5} className={`${inputClass} font-mono text-xs`} spellCheck={false} />
        <button
          type="button"
          className={buttonClass}
          disabled={!text.trim()}
          onClick={() => {
            setRead(spotsFromHistory(text));
            setPick(0);
          }}
        >
          Read the hand
        </button>
        {typeof read === "string" && <p role="alert">{read}</p>}
        {got && (
          <div className="space-y-2">
            <p>
              You were {got.heroPos} with <span className="font-mono">{got.hole}</span>. {got.skipped.join(" ")} {got.warnings.join(" ")}
            </p>
            {got.spots.length === 0 ? (
              <p>No street had two players with chips behind.</p>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-0 space-y-1">
                  <span className="text-muted">Street</span>
                  <select aria-label="Street from the hand" value={pick} onChange={(e) => setPick(Number(e.target.value))} className={inputClass}>
                    {got.spots.map((x, k) => (
                      <option key={x.street} value={k}>
                        {`${x.street[0]!.toUpperCase()}${x.street.slice(1)} ${x.board}: pot ${x.pot}, ${x.seats[0]} ${x.stacks[0]} and ${x.seats[1]} ${x.stacks[1]} behind`}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" className={buttonClass} onClick={() => onUse(got.spots[pick]!, got)}>
                  Use this street
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

/** Practice on the solve (drill.ts): a hand dealt as play brings it, at a decision of the street solved first, your action
 * graded against this combo's mix and EVs in the solve, with a running tally. Every number is the solve's, under its badge. */
function Drill({ result, basis }: { result: RiverResult; basis: PloBasis }) {
  const band = typeof basis === "string" ? basis : basis?.band;
  const [spot, setSpot] = useState<DrillSpot | null>(null);
  const [answer, setAnswer] = useState<Grade | null>(null);
  const [tally, setTally] = useState<DrillTally>(EMPTY_TALLY);
  const [dealt, setDealt] = useState(false);
  // (a new solve starts the practice afresh)
  const [owner, setOwner] = useState(result);
  if (owner !== result) {
    setOwner(result);
    setSpot(null);
    setAnswer(null);
    setTally(EMPTY_TALLY);
    setDealt(false);
  }
  const node = spot ? result.nodes.find((n) => n.id === spot.node) : undefined;
  const first = result.street === "flop" ? "flop" : result.street === "turn" ? "turn" : "river";
  const next = () => {
    setSpot(deal(result.nodes));
    setAnswer(null);
    setDealt(true);
  };
  const choose = (a: number) => {
    if (!node || !spot || answer) return;
    const g = gradeAt(node, spot.combo, a, result.pot, basis);
    setAnswer(g);
    setTally((t) => tallied(t, g));
  };
  const pot = node ? potAt(node, result.pot) : 0;
  const call = node ? toCall(node) : 0;
  const mix = node && spot ? mixAt(node, spot.combo) : [];
  return (
    <section aria-label="Practice this solve" className="space-y-2 rounded border border-border p-3 text-sm">
      <h2 className="font-semibold">Practice this solve</h2>
      <p className="text-xs text-muted">
        Graded against this solve&apos;s mix and EVs{band === "rough" || band === "approximate" ? `; not converged, so no verdict past Inaccuracy short of a clear blunder (${CLEAR_PCT}% of the pot past the noise)` : ""}.
      </p>
      <button type="button" className={buttonClass} onClick={next}>
        {spot ? "Next hand" : "Deal a hand"}
      </button>
      {dealt && spot === null && <p>No decision in this solve is reached by a hand that can be graded.</p>}
      {node && spot && (
        <div className="space-y-2">
          <p aria-label="Your spot">
            You&apos;re {SEAT_NAMES[node.player]} with <span className="font-mono">{handText(result.hands[node.player]![spot.combo]!)}</span> on <span className="font-mono">{result.board}</span>. {node.line ? `${node.line}.` : `First to act on the ${first}.`} Pot {chips(pot)}
            {call > 0 ? `, ${chips(call)} to call` : ""}, {chips(result.stack - node.bets[node.player])} behind.
          </p>
          <div role="group" aria-label="Your action" className="flex flex-wrap gap-2">
            {node.actions.map((a, k) => (
              <button key={a.token} type="button" className={buttonClass} disabled={answer !== null} aria-pressed={answer?.a === k} onClick={() => choose(k)}>
                {a.label}
              </button>
            ))}
          </div>
          {answer && (
            <div role="status" className="space-y-1">
              <p>
                <span className="font-semibold">{answer.verdict}</span>
                {answer.loss > 0 ? `: ${lossBrief(answer)}` : ""}. The solve&apos;s best here is {node.actions[answer.best]!.label}
                {answer.mixed ? ", and this hand mixes" : ""}.
              </p>
              {answer.capped && <p className="text-muted">{answer.capWhy ?? CAPPED_WORDS}</p>}
              {answer.clearWhy && <p className="text-muted">{answer.clearWhy}</p>}
              <table aria-label="This hand in the solve" className="w-full text-sm">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="py-1 pr-4 font-normal">Action</th>
                    <th className="py-1 pr-4 font-normal">Frequency</th>
                    <th className="py-1 font-normal">EV, best play after, bb</th>
                  </tr>
                </thead>
                <tbody>
                  {node.actions.map((a, k) => (
                    <tr key={a.token} className="border-t border-border">
                      <td className="py-1 pr-4">{a.label}</td>
                      <td className="py-1 pr-4">{pct(mix[k]!.freq)}</td>
                      <td className="py-1">{chips(mix[k]!.ev)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {tally.hands > 0 && (
        <p aria-label="Your tally" className="text-xs text-muted">
          {tally.hands} hand{tally.hands === 1 ? "" : "s"}: {tally.ok} Best or Correct, {chips(tally.loss)}bb given up. Not saved. {SCORE_LOSS_WORDS}
        </p>
      )}
    </section>
  );
}

/** The street after one of the solve's closing lines, on one card: the solve's own strategies there, entered with the
 * line's reach, asked of the job that solved it (still in the worker). A flop's turn has a river after it, the same way. */
function After({ next, board, lines, cards, ask, onView }: { next: "turn" | "river"; board: string; lines: readonly { id: number; line: string }[]; cards: readonly string[]; ask: (closing: number, card: string) => Promise<RiverView | null>; onView: AskView }) {
  const [closing, setClosing] = useState(lines[0]?.id ?? -1);
  const [card, setCard] = useState(cards[0] ?? "");
  const [view, setView] = useState<RiverView | null>(null);
  const [missing, setMissing] = useState(false);
  const [nodeId, setNodeId] = useState(0);
  const street = next === "turn" ? "turn" : "river";
  const before = next === "turn" ? "flop" : "turn";
  if (!lines.length || !cards.length) return <p className="text-xs text-muted">{`Every ${before} line ends all-in or folded: no ${street} decision.`}</p>;
  const show = async () => {
    const v = await ask(closing, card);
    setView(v);
    setMissing(!v);
    setNodeId(0);
  };
  const node = view ? (view.nodes.find((n) => n.id === nodeId) ?? view.nodes[0]!) : null;
  const title = `The ${street} after the ${before}`;
  const Street = street === "turn" ? "Turn" : "River";
  return (
    <section aria-label={title} className="min-w-0 space-y-3 border-t border-border pt-3">
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-[1fr_8rem_auto] sm:items-end">
        <label className="min-w-0 space-y-1">
          <span className="text-muted">After</span>
          <select aria-label={`${before === "flop" ? "Flop" : "Turn"} line`} value={closing} onChange={(e) => setClosing(Number(e.target.value))} className={inputClass}>
            {lines.map((c) => (
              <option key={c.id} value={c.id}>
                {c.line}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 space-y-1">
          <span className="text-muted">{Street} card</span>
          <select aria-label={`${Street} card`} value={card} onChange={(e) => setCard(e.target.value)} className={inputClass}>
            {cards.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={buttonClass} onClick={() => void show()}>
          Show this {street}
        </button>
      </div>
      {missing && <p className="text-sm text-muted">That {street} is gone from the worker. Solve again.</p>}
      {view && node && (
        <>
          <p className="text-xs text-muted">
            Board {board} {view.card}: pot {view.pot}, {view.stack} behind.
          </p>
          <label className="block space-y-1 text-sm">
            <span className="text-muted">{Street} decision</span>
            <select aria-label={`${Street} decision`} value={node.id} onChange={(e) => setNodeId(Number(e.target.value))} className={inputClass}>
              {view.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {decisionWords(n)}
                </option>
              ))}
            </select>
          </label>
          <RangeTable node={node} />
          <ActionTable node={node} />
          <ShapeGrid hands={view.hands[node.player]!} start={view.weights[node.player]!} node={node} />
          <ClassTable hands={view.hands[node.player]!} board={`${board}${view.card}`} node={node} />
          <ComboTable key={`${view.closing}:${view.card}:${node.id}`} hands={view.hands[node.player]!} start={view.weights[node.player]!} byEv={street === "turn"} node={node} />
          <p className="text-xs text-muted">
            EV in bb of the {street}&apos;s pot of {view.pot}.
          </p>
          {view.street === "turn" && (
            <After
              key={`${view.closing}:${view.card}`}
              next="river"
              board={`${board} ${view.card}`}
              lines={view.closings ?? []}
              cards={view.riverCards ?? []}
              ask={(turnClosing, river) => onView({ closing: view.closing, card: view.card, turnClosing, river })}
              onView={onView}
            />
          )}
        </>
      )}
    </section>
  );
}

/** The decision's range by hand shape (StructureGrid): pairs and connectedness against suits, each cell's mix, its combos on a pick. */
export function ShapeGrid({ hands, start, node }: { hands: Int32Array; start: Float32Array; node: ResultNode }) {
  return <StructureGrid key={node.id} label="Hand shapes at this decision" whose={`${SEAT_NAMES[node.player]} hands`} hands={hands} weight={node.weight} start={start} actions={node.actions} strategy={node.strategy} ev={node.ev} />;
}

/** The decision's range condensed: its combos by what they hold on the board, strongest first. */
function ClassTable({ hands, board, node }: { hands: Int32Array; board: string; node: ResultNode }) {
  const cards = parseIds(board);
  const rows = cards ? byClass(hands, cards, node) : [];
  if (!rows.length) return null;
  return (
    <div className="scroll-x">
      <table aria-label="Hand classes at this decision" className="w-full text-xs">
        <thead className="text-left align-bottom text-muted">
          <tr>
            <th className="py-1 pr-2 font-normal">{SEAT_NAMES[node.player]} holds</th>
            <th className="py-1 pr-2 font-normal">Share</th>
            {node.actions.map((a) => (
              <th key={a.token} className="py-1 pr-2 font-normal">
                {a.label}
              </th>
            ))}
            <th className="py-1 font-normal">EV, bb</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-border">
              <td className="whitespace-nowrap py-1 pr-2">
                {r.name} <span className="text-muted">({r.combos.toLocaleString("en-US")})</span>
              </td>
              <td className="py-1 pr-2">{pct(r.share)}</td>
              {r.frequency.map((f, k) => (
                <td key={node.actions[k]!.token} className="py-1 pr-2">
                  {pct(f, 0)}
                </td>
              ))}
              <td className="py-1">{chips(r.ev)}</td>
            </tr>
          ))}
        </tbody>
        <caption className="caption-bottom pt-1 text-left text-xs text-muted">
          Each combo by its best hand on this board, two cards from the hand and three from the board{cards!.length === 4 ? ", and a flush draw where two of its suit are on the board" : ""}. Share and mix are by combo weight here, not by matchups, so they can differ a little from the actions above.
        </caption>
      </table>
    </div>
  );
}

function ComboTable({ hands, start, byEv, node }: { hands: Int32Array; start: Float32Array; byEv: boolean; node: ResultNode }) {
  const [find, setFind] = useState("");
  const [shown, setShown] = useState(PAGE_ROWS);
  const n = hands.length;
  const reaching = useMemo(() => {
    const out: number[] = [];
    // a river's game holds the weakest first: strongest first here. A turn has no order of strength: highest EV first
    for (let i = n - 1; i >= 0; i--) if (node.weight[i]! > 0) out.push(i);
    if (byEv) out.sort((a, b) => (Number.isNaN(node.ev[b]!) ? -Infinity : node.ev[b]!) - (Number.isNaN(node.ev[a]!) ? -Infinity : node.ev[a]!));
    return out;
  }, [node, n, byEv]);
  const wanted = find.trim().toLowerCase();
  const rows = useMemo(() => (wanted ? reaching.filter((i) => handText(hands[i]!).toLowerCase().includes(wanted)) : reaching), [reaching, wanted, hands]);
  const visible = rows.slice(0, shown);
  return (
    <div className="min-w-0 space-y-2">
      <label className="block space-y-1 text-sm">
        <span className="text-muted">Find a hand</span>
        <input aria-label="Find a hand" value={find} onChange={(e) => setFind(e.target.value)} className={inputClass} spellCheck={false} />
      </label>
      <p className="text-xs text-muted">
        {SEAT_NAMES[node.player]}: {rows.length.toLocaleString("en-US")} of {n.toLocaleString("en-US")} combos reach this decision{wanted ? " and match" : ""}, {byEv ? "highest EV first" : "strongest first"}. Showing {visible.length.toLocaleString("en-US")}.
      </p>
      <PhoneColumns hidden={["Reach"]}>
        <div className="scroll-x">
          <table aria-label="Combos at this decision" className="w-full text-xs">
            <thead className="text-left align-bottom text-muted">
              <tr>
                <th className="py-1 pr-2 font-normal">Hand</th>
                <th className="phone-col py-1 pr-2 font-normal">Reach</th>
                {node.actions.map((a) => (
                  <th key={a.token} className="py-1 pr-2 font-normal">
                    {a.label}
                  </th>
                ))}
                <th className="py-1 font-normal">EV, bb</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((i) => (
                <tr key={i} className="border-t border-border">
                  <td className="whitespace-nowrap py-1 pr-2">{handText(hands[i]!)}</td>
                  <td className="phone-col py-1 pr-2">{pct(node.weight[i]! / start[i]!, 0)}</td>
                  {node.actions.map((a, k) => (
                    <td key={a.token} className="py-1 pr-2">
                      {pct(node.strategy[k * n + i]!, 0)}
                    </td>
                  ))}
                  <td className="py-1">{chips(node.ev[i]!)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PhoneColumns>
      {rows.length > shown && (
        <button type="button" className={buttonClass} onClick={() => setShown((s) => s + PAGE_ROWS)}>
          Show {Math.min(PAGE_ROWS, rows.length - shown)} more
        </button>
      )}
    </div>
  );
}
