// The sessions history (ROADMAP Phase 1, "The history page lists sessions by date with totals by pot type"): every
// session kept in this browser (data/db.ts `sessions`) of each kind, Practice's full hands and drills, Analyze's leak
// drills and Study's range builds, read into rows and lifetime totals; and Practice's finished hands by pot type. A
// Practice session keeps its pot types (`byPot`) and what graded its decisions (`sources`) from 2026-11-03 on: earlier
// sessions have neither, and are counted as such. Records are read defensively: any field may be missing.
import type { SessionRecord } from "@/data/db";
import { POT_NAMES } from "@/data/shapes";
import { boardWords } from "@/data/scenarios";
import { potType } from "@/features/analyze/analyze";
import { profileName } from "@/features/practice/exploit";
import { handLabel, isHandKey } from "@/features/practice/handFilter";
import { isPotDrill, POT_DRILLS } from "@/features/practice/practice";
import { isTextureFilter } from "@/features/practice/texture";
import { autoWords, mixScoreText, mixSums, readWays as setupWays, timeoutWords, waysWords } from "@/features/practice/ways";
import { describeLock, type Lock } from "@/features/study/locks";
import { fromSearch } from "@/features/study/studyState";
import { scored, type Grade } from "@/grading/grade";
import { spotVersion } from "@/grading/version";
import { describeTournament } from "@/features/tournaments/tournament";
import { PRIZE_UNIT, sourceLabel } from "@/solver/provenance";
import type { ResultSource } from "@/solver/types";
import { cellsOf, keptCells } from "./progress";

export type SessionKind = SessionRecord["kind"];

export const KINDS: readonly { id: SessionKind; label: string }[] = [
  { id: "practice", label: "Full hands" },
  { id: "tournament", label: "Tournaments in prize equity" },
  { id: "tournament-chips", label: "Tournaments in chip EV" },
  { id: "exploit", label: "Exploiting an assumed profile" },
  { id: "drill", label: "Drills" },
  { id: "analysis", label: "Leak drills" },
  { id: "build", label: "Range builds" },
];
export const kindLabel = (k: SessionKind) => KINDS.find((x) => x.id === k)?.label ?? k;

/** A Practice session of full hands: a cash game's, or a tournament's, whose EVs and chips go in no other kind's totals. */
const isTournamentKind = (k: SessionKind) => k === "tournament" || k === "tournament-chips";
/** What a kind's EVs are in. */
export const kindUnit = (k: SessionKind) => (k === "tournament" ? PRIZE_UNIT : "bb");

/** One pot type's finished hands in Practice: their decisions graded, of them Best or Correct, the EV lost over those
 * graded by EV (bb and % of the pot), and the net over the hands played out (`played`; none preflop only). */
export interface PotTally {
  hands: number;
  n: number;
  ok: number;
  ne: number;
  loss: number;
  lossPct: number;
  played: number;
  net: number;
  /** the same decisions by how they were graded: a hand finished before this was kept has none */
  ways?: Ways;
}

/** How a decision was graded, for a total. Graded by EV and by frequency are never one share; and the preflop solve's EV
 * lost, on a simplified game, is never added to the bb a postflop solve loses. So a total has a figure a way. */
export type GradeWay = "ev" | "solve" | "freq";
export const GRADE_WAYS: readonly GradeWay[] = ["ev", "solve", "freq"];
export const WAY_HEADS: Record<GradeWay, string> = { ev: "By EV", solve: "By the preflop solve", freq: "By frequency" };
export const WAY_WORDS: Record<GradeWay, string> = { ev: "by EV", solve: "by the preflop solve", freq: "by frequency" };
export interface WayTally {
  n: number;
  ok: number;
  /** EV lost, bb and % of the pot: none by frequency */
  loss: number;
  lossPct: number;
}
export type Ways = Partial<Record<GradeWay, WayTally>>;
/** A total's decisions a way, and those that can't be told apart (`apart`): they're in no share and no EV lost. */
export interface Split {
  ways: Ways;
  apart: number;
}

export const wayOf = (byEv: boolean, source: string | undefined): GradeWay => (!byEv ? "freq" : source === "preflop-solve" ? "solve" : "ev");

function addWay(w: Ways | undefined, way: GradeWay, t: WayTally): Ways {
  const b = w?.[way];
  return { ...w, [way]: { n: (b?.n ?? 0) + t.n, ok: (b?.ok ?? 0) + t.ok, loss: (b?.loss ?? 0) + t.loss, lossPct: (b?.lossPct ?? 0) + t.lossPct } };
}

const mergeWays = (a: Ways, b: Ways): Ways => GRADE_WAYS.reduce((w, way) => (b[way] ? addWay(w, way, b[way]) : w), a);
export const mergeSplit = (a: Split, b: Split): Split => ({ ways: mergeWays(a.ways, b.ways), apart: a.apart + b.apart });
const waysCount = (w: Ways) => GRADE_WAYS.reduce((n, way) => n + (w[way]?.n ?? 0), 0);

/** A tally's way less one decision's (a re-checked grade taken out: features/practice/recheck.ts); a way it isn't in
 * stays as it is, and one left empty goes. */
function takeWay(w: Ways | undefined, way: GradeWay, t: WayTally): Ways | undefined {
  const b = w?.[way];
  if (!w || !b || b.n < t.n) return w;
  const { [way]: _gone, ...rest } = w;
  void _gone;
  return b.n === t.n ? rest : { ...w, [way]: { n: b.n - t.n, ok: Math.max(0, b.ok - t.ok), loss: Math.max(0, b.loss - t.loss), lossPct: Math.max(0, b.lossPct - t.lossPct) } };
}

/** What a tally reads of a grade. Its EV lost is what the score counts (grade.ts scored): since 2026-11-18 only what a
 * decision below Correct gave up past its answer's noise; a tally kept before counted every decision's whole loss. */
type Counted = Pick<Grade, "ok" | "loss" | "lossPct" | "byEv"> & Partial<Pick<Grade, "past" | "pastPct">>;

/** A grade added to its way, for a tally that keeps no cells (a leak drill's). */
export const addGradeWay = (w: Ways | undefined, g: Counted, source: string | undefined): Ways => addWay(w, wayOf(g.byEv, source), { n: 1, ok: g.ok ? 1 : 0, ...scored(g) });

/** Ways as kept, read defensively: one whose counts don't stand isn't one. */
export function readWays(x: unknown): Ways {
  const kept = obj(x);
  let out: Ways = {};
  for (const way of GRADE_WAYS) {
    const t = obj(kept?.[way]);
    if (t && num(t.n) > 0 && num(t.ok) >= 0 && num(t.ok) <= num(t.n)) out = addWay(out, way, { n: num(t.n), ok: num(t.ok), loss: num(t.loss), lossPct: num(t.lossPct) });
  }
  return out;
}

/** A tally's split: what it kept a way. A tally kept before ways were still splits where every decision went one way, and
 * from before the preflop solve could grade, so its EV is a postflop answer's; otherwise what's left stands apart. */
export function tallySplit(x: Record<string, unknown>): Split {
  const ways = readWays(x.ways);
  const n = num(x.n), ne = num(x.ne);
  const rest = n - waysCount(ways);
  if (rest <= 0) return { ways, apart: 0 };
  if (waysCount(ways)) return { ways, apart: rest };
  if (ne === 0) return { ways: { freq: { n, ok: num(x.ok), loss: 0, lossPct: 0 } }, apart: 0 };
  if (ne === n) return { ways: { ev: { n, ok: num(x.ok), loss: num(x.loss), lossPct: num(x.lossPct) } }, apart: 0 };
  return { ways: {}, apart: n };
}

/** A kept session's decisions a way, from its cells where it kept them. */
/** Grade cells by how they were graded. */
export const cellWays = (cells: readonly GradeCell[]): Ways => cells.reduce<Ways>((w, c) => addWay(w, wayOf(c.byEv, c.source), { n: c.n, ok: c.ok, loss: c.byEv ? c.loss : 0, lossPct: c.byEv ? c.lossPct : 0 }), {});

/** One way's figures in a short space, for a score beside the table: a rate of its own, and EV lost where there is one. */
export const wayFigures = (way: GradeWay, t: WayTally, unit: string) => `${Math.round((100 * t.ok) / t.n)}% of ${t.n}${way === "freq" ? "" : ` · ${(t.loss / t.n).toFixed(2)}${unit} lost · ${(t.lossPct / t.n).toFixed(1)}% pot`}`;

export function sessionSplit(s: SessionRecord): Split {
  const m = s.meta ?? {};
  if (s.kind === "build") return { ways: {}, apart: 0 };
  if (s.kind === "analysis") return tallySplit({ ...(obj(m.score) ?? {}), ways: m.ways });
  const cells = s.kind === "drill" ? cellsOf(s) : keptCells(s);
  const n = num(s.decisions);
  if (!cells?.length) return tallySplit({ n, ok: m.ok, ne: m.graded, loss: s.evLossBb, lossPct: m.lossPct });
  const ways = cellWays(cells);
  return { ways, apart: Math.max(0, n - waysCount(ways)) };
}

export const POT_ORDER = POT_NAMES;

export const emptyTally = (): PotTally => ({ hands: 0, n: 0, ok: 0, ne: 0, loss: 0, lossPct: 0, played: 0, net: 0 });
const round2 = (x: number) => Math.round(x * 100) / 100;

type SeatMove = { pos: string; action: string; to?: number };

/** A Practice hand's pot as its preflop went while you were in it, named as Analyze names pot types; "Unopened" where
 * nobody raised or called (it folded to you and you folded, or the blinds were left to you). */
export function handPot(preflop: readonly SeatMove[], sim: { streets: { preflop?: { nRaises: number } } }): string {
  const raises = sim.streets.preflop?.nRaises ?? 0;
  if (raises) return potType(raises);
  return preflop.some((m) => m.action === "call") ? "Limped" : "Unopened";
}

/** The pot of a preflop line that's already settled, a library spot's. */
export const linePot = (preflop: readonly SeatMove[]) => handPot(preflop, { streets: { preflop: { nRaises: preflop.filter((m) => m.action === "raise" || m.action === "bet" || m.action === "all-in").length } } });

/** A finished hand added to its pot type's tally: its graded decisions, and its net (null preflop only). */
export function addHandToPot(t: PotTally | undefined, grades: readonly ((Counted & { source?: string }) | null)[], net: number | null): PotTally {
  const out = { ...(t ?? emptyTally()) };
  out.hands++;
  for (const g of grades) {
    if (!g) continue;
    out.n++;
    if (g.ok) out.ok++;
    const lost = scored(g);
    if (g.byEv) {
      out.ne++;
      out.loss += lost.loss;
      out.lossPct += lost.lossPct;
    }
    out.ways = addWay(out.ways, wayOf(g.byEv, g.source), { n: 1, ok: g.ok ? 1 : 0, ...lost });
  }
  if (net != null) {
    out.played++;
    out.net = round2(out.net + net);
  }
  return out;
}

/** A finished hand's pot tally with one of its decisions graded again (a Quick grade re-checked at Fast,
 * features/practice/recheck.ts): its count, share and EV lost moved from `was` to `now`, as though it had been graded
 * `now` from the first. Its hands and net don't move. */
export function regradePot(t: PotTally, was: Counted & { source?: string }, now: Counted & { source?: string }): PotTally {
  const [a, b] = [scored(was), scored(now)];
  const out = { ...t, ok: Math.max(0, t.ok - (was.ok ? 1 : 0)) + (now.ok ? 1 : 0), ne: Math.max(0, t.ne - (was.byEv ? 1 : 0)) + (now.byEv ? 1 : 0) };
  out.loss = Math.max(0, t.loss - (was.byEv ? a.loss : 0) + (now.byEv ? b.loss : 0));
  out.lossPct = Math.max(0, t.lossPct - (was.byEv ? a.lossPct : 0) + (now.byEv ? b.lossPct : 0));
  if (t.ways) {
    const taken = takeWay(t.ways, wayOf(was.byEv, was.source), { n: 1, ok: was.ok ? 1 : 0, ...a });
    out.ways = taken === t.ways ? t.ways : addWay(taken, wayOf(now.byEv, now.source), { n: 1, ok: now.ok ? 1 : 0, ...b });
  }
  return out;
}

/** Where a graded decision was made: your seat in that hand, and its pot as it stood when you decided, your own move
 * not yet in it (`handPot` on the hand before the move). So an open is Unopened, facing an open is SRP and facing a 3-bet
 * is a 3bet pot; from the flop on it's the pot the preflop made. */
export interface CellAt {
  seat: string;
  pot: string;
}

/** Decisions graded alike: on a street, against one source, by EV or by frequency, and from the same day on at one seat
 * in one pot. A Practice session keeps these from 2026-11-05 on, so its totals can be split and neither basis is
 * averaged into the other (progress.ts). */
export interface GradeCell {
  street: string;
  source: string;
  byEv: boolean;
  /** where it was made: a cell kept before these has neither, and none is made up for it */
  seat?: string;
  pot?: string;
  n: number;
  ok: number;
  /** EV lost, bb and % of the pot: only ever summed where `byEv` */
  loss: number;
  lossPct: number;
  /** how many stand on each version (grading/version.ts, a spot's without its flop): those not counted here, every one
   * in a cell kept before versions were, are unknown */
  versions?: Record<string, number>;
}

/** A graded decision added to its cell. */
export function addCell(cells: Record<string, GradeCell> | undefined, street: string, source: ResultSource | undefined, g: Counted, version?: string, at?: CellAt): Record<string, GradeCell> {
  const src = source ?? "unknown";
  const lost = scored(g);
  const key = `${street}|${src}|${g.byEv ? "ev" : "freq"}${at ? `|${at.seat}|${at.pot}` : ""}`;
  const c = cells?.[key] ?? { street, source: src, byEv: g.byEv, ...at, n: 0, ok: 0, loss: 0, lossPct: 0 };
  return { ...cells, [key]: { ...c, n: c.n + 1, ok: c.ok + (g.ok ? 1 : 0), loss: c.loss + lost.loss, lossPct: c.lossPct + lost.lossPct, ...(version || c.versions ? { versions: addVersion(c.versions, version) } : {}) } };
}

/** The cells less one graded decision, as `addCell` put it in (a Quick grade re-checked at Fast,
 * features/practice/recheck.ts); null where it isn't in them, so nothing is put in its place. */
export function dropCell(cells: Record<string, GradeCell> | undefined, street: string, source: ResultSource | undefined, g: Counted, version?: string, at?: CellAt): Record<string, GradeCell> | null {
  const src = source ?? "unknown";
  const key = `${street}|${src}|${g.byEv ? "ev" : "freq"}${at ? `|${at.seat}|${at.pot}` : ""}`;
  const c = cells?.[key];
  if (!cells || !c || c.n < 1) return null;
  const { [key]: _gone, ...rest } = cells;
  void _gone;
  if (c.n === 1) return rest;
  const lost = scored(g);
  const k = version ? spotVersion(version) : null;
  const versions = c.versions && k && (c.versions[k] ?? 0) > 0 ? (c.versions[k] === 1 ? Object.fromEntries(Object.entries(c.versions).filter(([v]) => v !== k)) : { ...c.versions, [k]: c.versions[k]! - 1 }) : c.versions;
  return { ...cells, [key]: { ...c, n: c.n - 1, ok: Math.max(0, c.ok - (g.ok ? 1 : 0)), loss: Math.max(0, c.loss - lost.loss), lossPct: Math.max(0, c.lossPct - lost.lossPct), ...(versions ? { versions } : {}) } };
}

/** A grade counted under its version; one with none, as it was. */
export function addVersion(kept: Record<string, number> | undefined, version: string | undefined): Record<string, number> {
  if (!version) return kept ?? {};
  const k = spotVersion(version);
  return { ...kept, [k]: (kept?.[k] ?? 0) + 1 };
}

/** A graded decision counted under what answered it. */
export const addSource = (s: Partial<Record<ResultSource, number>>, src: ResultSource | undefined): Partial<Record<ResultSource, number>> => {
  const k = src ?? "unknown";
  return { ...s, [k]: (s[k] ?? 0) + 1 };
};

/** The counts by source less one decision's; where its source isn't counted, null, so nothing is put in its place. */
export const dropSource = (s: Partial<Record<ResultSource, number>>, src: ResultSource | undefined): Partial<Record<ResultSource, number>> | null => {
  const k = src ?? "unknown";
  const n = s[k] ?? 0;
  if (n < 1) return null;
  if (n > 1) return { ...s, [k]: n - 1 };
  const { [k]: _gone, ...rest } = s;
  void _gone;
  return rest;
};

const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
const str = (x: unknown) => (typeof x === "string" ? x : "");
const obj = (x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);

/** What answered a source's numbers, in words, the approximate ones said so. */
export const sourceWords = (s: string) => {
  const label = s in SOURCE_SET ? sourceLabel(s as ResultSource) : s;
  return s === "charts" || s === "limped-solve" || s === "library-turn" ? `${label} (approximate)` : label;
};
const SOURCE_SET: Record<ResultSource, true> = {
  library: true,
  "library-turn": true,
  instant: true,
  live: true,
  charts: true,
  "limped-solve": true,
  "preflop-solve": true,
  "push-fold": true,
  "best-response": true,
  "node-lock": true,
  "profile-solve": true,
  "plo-river": true,
  rules: true,
  equity: true,
  unknown: true,
};

const VIEW_WORDS: Record<string, string> = { oop: "first to act", ip: "after a check", vsbet: "facing a bet", ipvsbet: "in position facing a bet" };

export interface SessionRow {
  id: string;
  kind: SessionKind;
  at: number;
  /** what was practised */
  what: string;
  /** decisions graded (range builds: 1, the range) */
  n: number;
  /** the decisions a way (range builds: none, scored by accuracy): no share or EV runs across them */
  split: Split;
  /** full hands: hands played, and net over them (null preflop only) */
  hands?: number;
  net?: number | null;
  /** full hands' decisions that no grade counts (practice/ways.ts), in words: what the mixes scored and against what, and
   * how many ran out of time or were played for you as not close */
  aside?: string;
  /** exploit sessions: the net over the hands where every move of the opponent's after the flop was the profile's, and
   * the hands left out; null for one kept before 2026-11-10, when the opponent played the equilibrium (exploit.ts) */
  readNet?: { hands: number; net: number; off: number } | null;
  /** range builds: the range's accuracy by hand class, and its EV lost a combo (bb) */
  acc?: number | null;
  /** a range build scored combo by combo, not by hand class */
  byCombo?: boolean;
  buildLoss?: number | null;
  /** what the grades are against */
  graded: string;
  /** the same without the counts: alike for every row graded alike, so a list can say it once */
  against: string;
  /** where it opens again */
  to?: { href: string; label: string };
}

/** What graded a Practice session's decisions: the count by source where the session kept it (`counts` false: the
 * sources alone, most first). */
export function sourcesText(sources: Record<string, unknown> | null, counts = true): string {
  if (!sources) return "Not kept: played before Lizard kept what graded each decision";
  const xs = Object.entries(sources).filter(([, n]) => num(n) > 0);
  if (!xs.length) return "No decision graded";
  return xs
    .sort((a, b) => num(b[1]) - num(a[1]))
    .map(([s, n]) => (counts ? `${sourceWords(s)} ${num(n)}` : sourceWords(s)))
    .join(", ");
}
/** A row's provenance from its kept sources: with the counts, and without. */
const gradedBy = (sources: Record<string, unknown> | null) => ({ graded: sourcesText(sources), against: sourcesText(sources, false) });
/** A row's provenance that has no counts. */
const said = (text: string) => ({ graded: text, against: text });

/** A session's mixes scored, those against a solve apart from those that weren't, each with what they were against. */
function mixesText(kept: unknown): string {
  const t = Object.fromEntries(Object.entries(obj(kept) ?? {}).flatMap(([k, c]) => (obj(c) && num(obj(c)!.n) ? [[k, obj(c)!]] : [])));
  const sums = mixSums(Object.fromEntries(Object.entries(t).map(([k, c]) => [k, { n: num(c.n), score: num(c.score), ne: num(c.ne), loss: num(c.loss), lossPct: num(c.lossPct) }])));
  const by = sourcesText(Object.fromEntries(Object.entries(t).map(([k, c]) => [k, c.n])));
  const parts = [sums.solved && mixScoreText(sums.solved), sums.unsolved && `${mixScoreText(sums.unsolved)} not a solve`].filter(Boolean);
  return parts.length ? `Mix score ${parts.join(", ")} (${by})` : "";
}

/** A kept session as a row of the history. */
export function rowOf(s: SessionRecord): SessionRow {
  const m = s.meta ?? {};
  const aside = [mixesText(m.mixes), num(m.timeouts) ? timeoutWords(num(m.timeouts)) : "", num(m.auto) ? autoWords(num(m.auto), num(m.passed)) : ""].filter(Boolean).join(" · ");
  const base = { id: s.id, kind: s.kind, at: num(s.startedAt), n: num(s.decisions), split: sessionSplit(s), ...(aside ? { aside } : {}) };
  // (how a full-hands session's decisions were put to you, practice/ways.ts)
  const ways = waysWords(setupWays(m) ?? {}).map((w) => ` · ${w}`).join("");
  if (isTournamentKind(s.kind)) {
    const t = obj(m.tournament);
    const game = t && s.kind === "tournament" ? describeTournament({ payouts: Array.isArray(t.payouts) ? t.payouts.filter((x): x is number => typeof x === "number") : [], ...(obj(t.field) ? { field: t.field as { players: number; avg: number } } : {}) }) : [];
    const stacks = Object.entries(obj(t?.stacks) ?? {}).map(([p, v]) => `${p} ${num(v)}`).join(", ");
    const what = [`${num(m.players) || "?"} players`, ...(stacks ? [`stacks ${stacks}`] : []), ...game, ...(num(m.ante) ? [`ante ${num(m.ante)}`] : []), ...(m.preflopOnly ? ["stops at the flop"] : []), ...(m.carry ? ["played out"] : []), ...(m.seat && m.seat !== "moves" ? [`seat ${str(m.seat)}`] : [])].join(" · ") + ways;
    return { ...base, what, hands: num(m.hands), ...gradedBy(obj(m.sources)) };
  }
  if (s.kind === "exploit") {
    const read = obj(m.exploit);
    const numbers = read && obj(read.lock) ? describeLock(read.lock as Lock) : "";
    const what = [`${profileName(read?.profile)} (assumed${numbers ? `: ${numbers}` : ""})`, `${num(m.players) || "?"} players`, `${num(m.stack) || "?"}bb`, ...(isPotDrill(m.pot) ? [POT_DRILLS[m.pot].label.toLowerCase()] : [])].join(" · ") + ways;
    // (no plain net: only the hands the profile played count, apart; a session from before it did has none)
    const r = obj(m.read);
    return { ...base, what, hands: num(m.hands), readNet: r ? { hands: num(r.hands), net: num(r.net), off: num(r.off) } : null, ...gradedBy(obj(m.sources)) };
  }
  if (s.kind === "practice") {
    const kind = `${isPotDrill(m.pot) ? ` · ${POT_DRILLS[m.pot].label.toLowerCase()}` : m.pushFold ? " · push/fold" : m.preflopOnly ? " · preflop only" : ""}${m.pfSolve ? ` · preflop graded by the preflop solve${m.pfSizes ? ", at its raise sizes" : ""}` : ""}${m.opponents === "live" ? " · live opponents (assumed)" : m.opponents === "loose" ? " · more action (assumed)" : ""}`;
    const game = `${num(m.ante) ? ` · ante ${num(m.ante)}` : ""}${m.straddle ? " · straddle" : ""}${m.carry ? " · chips carried" : ""}${m.sizes ? " · your own sizes" : ""}${num(m.rake) ? ` · rake ${num(m.rake)}%` : ""}`;
    // (a filter picks what's dealt, so a session under one is said to be)
    const dealt = [...(isTextureFilter(m.board) ? boardWords(m.board) : []), ...(isHandKey(m.hand) ? [handLabel(m.hand).toLowerCase()] : [])].map((w) => ` · ${w}`).join("");
    const what = `${num(m.players) || "?"} players · ${num(m.stack) || "?"}bb${game}${kind}${dealt}${m.seat && m.seat !== "moves" ? ` · seat ${str(m.seat)}` : ""}${ways}`;
    return {
      ...base,
      what,
      hands: num(m.hands),
      net: m.preflopOnly ? null : num(m.net),
      ...gradedBy(obj(m.sources)),
    };
  }
  if (s.kind === "drill") {
    const spot = str(m.spot), view = str(m.view);
    return {
      ...base,
      what: `${str(m.label) || spot || "A library spot"}${VIEW_WORDS[view] ? `, ${VIEW_WORDS[view]}` : ""}${m.street === "turn" ? " on the turn" : ""}`,
      // (an any-spot session keeps what graded each decision: it can be the stored flop, a stored turn, a live solve or
      // the preflop solve)
      ...(obj(m.sources) ? gradedBy(obj(m.sources)) : said(m.street === "turn" ? "Stored turn from the flop library (by how often, in 5% steps)" : "Precomputed solution (the flop library)")),
      // (an any-spot session, spot "any", is drilled again as any spot)
      ...(spot === "any" ? { to: { href: "/practice?tab=drills", label: "Drill it again" } } : spot ? { to: { href: `/practice?tab=drills&spot=${encodeURIComponent(spot)}${m.street === "turn" ? "&street=turn" : ""}${view ? `&view=${encodeURIComponent(view)}` : ""}`, label: "Drill it again" } } : {}),
    };
  }
  if (s.kind === "analysis") {
    const leak = str(m.leak);
    const done = Array.isArray(m.done) ? m.done.length : 0;
    // (a row sits under the day it was started: a drill resumed since says its own day)
    const last = num(s.endedAt) ? `, ${new Date(num(s.endedAt)).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : "";
    return {
      ...base,
      what: `Leak: ${str(m.label) || leak || "?"}${num(m.total) ? ` · ${done} of ${num(m.total)} done when last drilled${last}` : ""}`,
      ...said("Analyze's answers to your own decisions: the preflop charts by frequency (not a solve) preflop, after the flop what answered each one, said in the drill"),
      ...(leak ? { to: { href: `/analyze?drill=${encodeURIComponent(leak)}`, label: "Open the drill" } } : {}),
    };
  }
  const line = str(m.line);
  const src = str(m.source);
  const h = line ? fromSearch(line) : null;
  const table = h ? `${h.players === 2 ? "HU" : `${h.players}-max`} ${h.stack}bb` : "";
  const node = str(m.label) || (str(m.street) === "preflop" || (h && !h.preflop.length) ? "first in" : "");
  return {
    ...base,
    what: [table, node, m.actor ? `${str(m.actor)}'s range` : ""].filter(Boolean).join(" · ") || "A node",
    n: 1,
    acc: typeof m.acc === "number" ? m.acc : null,
    byCombo: m.graded === "combo",
    buildLoss: typeof m.evLossBb === "number" ? m.evLossBb : null,
    ...said(src ? `${sourceWords(src)}${m.approximate && src !== "charts" && src !== "limped-solve" && src !== "library-turn" ? " (approximate)" : ""}` : "Not kept"),
    ...(line ? { to: { href: `/study?${line}`, label: "Open the node in Study" } } : {}),
  };
}

export interface KindTotal extends Split {
  kind: SessionKind;
  sessions: number;
  n: number;
  /** full hands: hands, and net over the sessions played out */
  hands: number;
  played: number;
  net: number;
  /** range builds: mean accuracy and EV lost a combo, over the builds that have them */
  acc: number | null;
  buildLoss: number | null;
}

/** Lifetime totals of each kind kept (in KINDS' order; kinds with no session left out). */
export function kindTotals(sessions: readonly SessionRecord[]): KindTotal[] {
  const out: KindTotal[] = [];
  for (const { id } of KINDS) {
    const ss = sessions.filter((s) => s.kind === id);
    if (!ss.length) continue;
    const t: KindTotal = { kind: id, sessions: ss.length, n: 0, ways: {}, apart: 0, hands: 0, played: 0, net: 0, acc: null, buildLoss: null };
    const accs: number[] = [], losses: number[] = [];
    for (const s of ss) {
      const r = rowOf(s);
      if (id === "build") {
        if (r.acc != null) accs.push(r.acc);
        if (r.buildLoss != null) losses.push(r.buildLoss);
        t.n += 1;
        continue;
      }
      t.n += r.n;
      const both = mergeSplit(t, r.split);
      t.ways = both.ways;
      t.apart = both.apart;
      if (isTournamentKind(id) || id === "exploit") t.hands += r.hands ?? 0;
      if (id === "practice") {
        t.hands += r.hands ?? 0;
        if (r.net != null) {
          t.played += r.hands ?? 0;
          t.net = round2(t.net + r.net);
        }
      }
    }
    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    t.acc = mean(accs);
    t.buildLoss = mean(losses);
    out.push(t);
  }
  return out;
}

export interface PotRow extends Split {
  pot: string;
  hands: number;
  n: number;
  played: number;
  net: number;
}

/** Practice's finished hands by pot type, over the sessions that kept them; and the sessions (and their hands) that
 * didn't, played before pot types were kept. */
export function potTotals(sessions: readonly SessionRecord[]): { rows: PotRow[]; without: number; withoutHands: number } {
  const m = new Map<string, Omit<PotRow, "pot">>();
  let without = 0, withoutHands = 0;
  for (const s of sessions) {
    if (s.kind !== "practice") continue;
    const byPot = obj(s.meta?.byPot);
    if (!byPot) {
      if (num(s.meta?.hands)) {
        without++;
        withoutHands += num(s.meta?.hands);
      }
      continue;
    }
    for (const [pot, raw] of Object.entries(byPot)) {
      const x = obj(raw);
      if (!x) continue;
      const t = m.get(pot) ?? { hands: 0, n: 0, played: 0, net: 0, ways: {}, apart: 0 };
      m.set(pot, {
        hands: t.hands + num(x.hands),
        n: t.n + num(x.n),
        played: t.played + num(x.played),
        net: round2(t.net + num(x.net)),
        ...mergeSplit(t, tallySplit(x)),
      });
    }
  }
  const rank = (p: string) => (POT_ORDER.includes(p) ? POT_ORDER.indexOf(p) : POT_ORDER.length);
  const rows = [...m].map(([pot, t]) => ({ pot, ...t })).sort((a, b) => rank(a.pot) - rank(b.pot) || a.pot.localeCompare(b.pot));
  return { rows, without, withoutHands };
}

const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/** Rows grouped by the local day they started, newest day first, each day's newest first. */
export function byDay(rows: readonly SessionRow[]): { key: string; label: string; rows: SessionRow[] }[] {
  const out: { key: string; label: string; rows: SessionRow[] }[] = [];
  for (const r of [...rows].sort((a, b) => b.at - a.at)) {
    const key = dayKey(r.at);
    let g = out.at(-1);
    if (!g || g.key !== key) {
      g = { key, label: new Date(r.at).toLocaleDateString(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric" }), rows: [] };
      out.push(g);
    }
    g.rows.push(r);
  }
  return out;
}
