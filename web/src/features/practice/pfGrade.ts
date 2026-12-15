// A preflop decision graded by the stored preflop solve (solver/gto/pf_study.py), a session's choice, in place of the
// charts' frequency grade. The solve is an equilibrium of a simplified game: 169 hand classes and one size at each raise.
// Your buttons stay the chart's and the opponents go on playing the charts, so turning this on changes no move, only the
// grade. A cash grade at 2 to 9 players asks the game stored at the charts' own raise sizes (pfStored.ts PF_CHART_TREE,
// since 2026-11-17; 7 to 9 players, the full-ring games, since 2026-11-26), so the charts' raises stay on its tree; a line leaves it where the solve has folded your class, or
// rarely goes there.
//
// So whether a decision is graded by EV is settled at the spot, before you choose, and never by what you chose: `pfRead`
// answers only where the solve's node is this very spot, the same chips in and the same options at the same sizes, with a
// class of yours still in its range, and every option one the solve learned an EV for (`untrainedMoves`: a move its range
// never makes there has none, and a spot with one is the chart's whichever you choose). Anywhere else the decision keeps the chart's frequency grade under the chart's own
// label, and `pfWhy` says why in words. A size is never mapped onto the solve's: an EV of raising to 12bb isn't one of
// raising to 10bb. docs/ACCURACY.md has how often each happens, by scripts/pf_practice_coverage.py.
//
// A session can go the other way (`pfSizes`, its own tick box): at a spot the solve would grade but for your raise's size,
// the button is offered at the solve's size, so it's the move that changes, not the EV. The opponents still play the charts,
// and that raise is no longer the chart's, so the hand leaves the flop library, whose lines are kept by size.
//
// Analyze asks the same of a kept hand (`pfReadAt`), so a decision has one grade. A site's hand had no buttons, so what can
// be asked of it is the move it made (`pfPlayed`).
import { kindOf } from "@/components/actions";
import { classOf } from "@/engine/nlhe/cards";
import { behind, recordOf, type Move, type Sim, type TableSetup } from "@/poker/table";
import type { AdvisorActionStat, AdvisorResponse, AdvisorState } from "@/solver/protocol";
import { sourceOf } from "@/solver/provenance";
import { CHART_SOURCES } from "@/grading/grade";
import type { Provenance, SolveResult } from "@/solver/types";
import { bb } from "@/components/actions";
import type { GradeCell } from "@/features/history/history";
import { shareText } from "@/features/history/progress";
import { optionsOf, setupOf, simOf, type Decision, type PracticeHand } from "./practice";

/** What the worker answered at the node, or why it didn't: `failed`, the request failed; `unsolved`, the game has no
 * finished solve to read (grading/pfDemand.ts: not solved yet, past the time budget, too big for a browser), in words. */
export type PfAsked = SolveResult | { failed: string } | { unsolved: string };
/** The chart's answer at your spot, and the solve's where the hand is graded by it. */
export type HeldAnswer = SolveResult & { pf?: PfAsked };

/** What every grade from the solve is labelled with: it's no full solve, and it's said at the table and at a retry alike. */
export const PF_MODEL = "equilibrium of a simplified class-level preflop game, not a full solve";
/** ...and a grade of a class the solve's range doesn't hold at the node (engine/offrange.py `off_range`), besides. */
export const PF_OFF_PATH = "off the solve's path: it folds your hand's class before here, so these are that class's own EVs against the solve's play, its best response after (docs/ACCURACY.md section 41)";

/** the size the engine calls one (pf_study.Solve.walk), and a chip's width in the pot */
const SIZE_EPS = 0.051;
const CHIP_EPS = 0.011;

/** How far a site's raise may be from the solve's size, as a share of the solve's, and still be read at it: the line's
 * raises before your decision (the worker's walk plays each at the solve's size and says so) and your own raise. Only a
 * site's hand (`pfPlayed`): Practice's table plays the solve's own sizes. Set where reading a line at the solve's sizes
 * grades a decision as reading it at its own does, near enough: scripts/pf/size_tolerance.py, docs/ACCURACY.md
 * section 41.5. */
export const PF_SIZE_TOL = 0.1;

/** A raise of the line read at the solve's size: whose, the hand's size and the solve's, in bb. */
type Moved = { who: string; want: number; to: number };
const MOVED = /^(.+)'s raise to ([\d.]+)bb is played as the solve's size, ([\d.]+)bb$/;
const offBy = (m: Moved) => Math.abs(m.want / m.to - 1);
const short = (x: number) => String(Math.round(x * 100) / 100);
/** The words a grade read at the solve's sizes carries in its label. */
export const PF_SIZES_READ = "read at the solve's raise sizes";
const sizesRead = (moved: readonly Moved[]) =>
  `${PF_SIZES_READ}: ${moved.map((m) => `${m.who === "you" ? "your" : `${m.who}'s`} raise to ${short(m.want)}bb as ${short(m.to)}bb`).join(", ")}, each within ${Math.round(PF_SIZE_TOL * 100)}% of it (docs/ACCURACY.md section 41.5)`;

const chart = (why: string) => ({ why });
const sizes = (xs: readonly { action: string; to?: number | null }[]) => xs.map((x) => (typeof x.to === "number" ? `${x.action} ${x.to}bb` : x.action)).join(", ");

/** A failure's reason in words: a Python error's own message, not the traceback or the line that raised it. */
export function plainReason(text: string): string {
  const lines = text.trim().split("\n").map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1] ?? text;
  const m = /(?:^|\s)(?:[A-Za-z_.]*(?:Error|Exception)): (.+)$/.exec(last);
  return (m ? m[1]! : last).replace(/[.\s]+$/, "");
}

type NodeRead = { node: AdvisorResponse; provenance: Provenance; f: number[]; ev: number[]; offPath?: true; moved: Moved[] } | { why: string };

/** A class's EVs where the solve's range doesn't hold it (engine/offrange.py): the class, one per move in the node's
 * order, its best response as its frequencies; or why there are none. */
type OffRange = { cls?: unknown; f?: unknown; ev?: unknown; none?: unknown };
const numbers = (x: unknown, n: number): x is number[] => Array.isArray(x) && x.length === n && x.every((v) => typeof v === "number" && Number.isFinite(v));

/** A move the solve's range all but never makes at a node it plays (under this share of the range)... */
export const UNTRAINED_SHARE = 0.005;
/** ...has no EV to grade by where even its strongest hand loses this many bb or more by it, against folding... */
export const UNTRAINED_LOSS = 0.5;
/** ...or, by a call or a raise that isn't all-in, wins less than this share of the pot, and more than this share of it less
 * than by its best move (docs/ACCURACY.md section 51.6). */
export const UNTRAINED_POT = 0.1;

/** The moves at a node whose EVs the solve never learned, each with the strongest hand's EV of it. The stored solve keeps
 * no play after a move its range never makes (pf_study.pack: every hand the player never brings to a node folds there,
 * and the seats behind it never trained against it), so such a move's EV is of folding to whatever comes next: 3-betting
 * AA over a 40bb open read as losing the 7.5bb for AA as for 72o. Where those seats did learn a little in the solve's first
 * iterations, it needn't be a loss: a small blind that never limps, at some final tables, has AA's limp winning nothing. A
 * move a few hands of the range make, as AA trapping, has the EVs of the hands that make it, and its strongest hand wins by
 * it: that one stays, as does a call only AA makes near a satellite's bubble, where little can be won. Nothing here depends
 * on the move you choose: if any of the node's moves is one of these, the whole spot is the chart's. */
export function untrainedMoves(node: AdvisorResponse): { action: string; amount_bb?: number; ev: number; top: string }[] {
  const names = node.grid?.actions ?? [];
  const fold = names.indexOf("fold");
  const rel = (ev: readonly number[], i: number) => ev[i]! - (fold >= 0 ? ev[fold]! : 0);
  let top: [string, readonly number[]] | null = null;
  let best = -Infinity;
  for (const [cls, c] of Object.entries(node.grid?.cells ?? {})) {
    if (!c.ev || c.ev.length !== names.length || c.ev.some((x) => typeof x !== "number")) continue;
    const m = Math.max(...c.ev.map((_, i) => rel(c.ev!, i)));
    if (m > best) [best, top] = [m, [cls, c.ev]];
  }
  if (!top) return [];
  const [cls, ev] = top;
  const pot = typeof node.pot_bb === "number" ? node.pot_bb : 0;
  const unlearned = (action: string, i: number) =>
    rel(ev, i) <= -UNTRAINED_LOSS || (action !== "all-in" && rel(ev, i) < UNTRAINED_POT * pot && best - rel(ev, i) > UNTRAINED_POT * pot);
  return (node.actions ?? []).flatMap((a, i) => {
    if (a.action === "fold" || names[i] !== a.action || typeof a.freq !== "number" || a.freq >= UNTRAINED_SHARE || !unlearned(a.action, i)) return [];
    return [{ action: a.action, ...(typeof a.amount_bb === "number" ? { amount_bb: a.amount_bb } : {}), ev: rel(ev, i), top: cls }];
  });
}

/** Why a node with moves the solve never learned is graded by the chart, in words. */
function untrainedWhy(moves: ReturnType<typeof untrainedMoves>): string {
  const what = moves.map((m) => sizes([{ action: m.action, to: m.amount_bb }]));
  const list = what.length > 1 ? `${what.slice(0, -1).join(", ")} or ${what.at(-1)}` : what[0]!;
  const m = moves[0]!;
  const gets = m.ev <= -0.05 ? `losing ${bb(-m.ev, 1)}bb` : m.ev < 0.05 ? "winning nothing" : `winning only ${bb(m.ev, 1)}bb`;
  return moves.length > 1
    ? `The solve never plays ${list} here, so its EVs for them are untrained: it has even ${m.top} ${gets} by ${what[0]}.`
    : `The solve never plays ${list} here, so its EV for it is untrained: it has even ${m.top} ${gets} by it.`;
}

/** The solve's answer for this class at the node asked, or why there's none to grade by. Nothing here reads the table.
 * `tol`: how far a raise on the line may be from the solve's size and still be read at it (PF_SIZE_TOL; none but a
 * site's hand's). */
function readNode(asked: PfAsked | undefined, seat: string, hole: string, tol = 0): NodeRead {
  if (!asked) return chart("The preflop solve wasn't asked here.");
  if ("failed" in asked) return chart(`The preflop solve couldn't be read: ${plainReason(asked.failed)}.`);
  if ("unsolved" in asked) return chart(asked.unsolved);
  const { data: node, provenance } = asked;
  if (node.error) return chart(`The solve's tree doesn't hold this line: ${String(node.error).replace(/[.]?$/, ".")}`);
  if (node.study === "pf_none" && typeof node.reason === "string") return chart(`The preflop solve can't take this game: ${node.reason}.`);
  if (node.study !== "node" || provenance.source !== "preflop-solve") return chart("The preflop solve has no decision here.");
  // (a game solved in this browser reads as a stored one once finished: grading/pfDemand.ts; a tournament's too, solved
  // in prize equity by engine/pf_icm_study.py, since W18)
  const st = node.pf_solve as { stored?: unknown; done?: unknown } | undefined;
  if (st?.done !== true) return chart(st?.stored === true ? "The answer wasn't the stored preflop solve." : "The preflop solve of this game hasn't finished, so its numbers can still move.");
  if (node.actor !== seat) return chart("The solve's tree has another seat to act here.");
  const notes = (node.notes ?? []).filter((n) => n.includes("played as the solve's size"));
  const moved = notes.map((n): Moved | null => {
    const x = MOVED.exec(n);
    return x ? { who: x[1]!, want: Number(x[2]), to: Number(x[3]) } : null;
  });
  const far = notes.find((_, i) => !moved[i] || !(moved[i]!.to > 0) || offBy(moved[i]!) > tol + 1e-9);
  if (far) return chart(`The line has left the solve's sizes: ${far}${tol > 0 ? `, past the ${Math.round(tol * 100)}% a raise is read within` : ""}.`);
  if (node.rough) return chart("This is a line the solve rarely plays, so its EVs here are rough.");
  const untrained = untrainedMoves(node);
  if (untrained.length) return chart(untrainedWhy(untrained));
  const cls = classOf(hole);
  const cell = node.grid?.cells[cls];
  if (!cell) {
    // (the class's own EVs off the solve's path, where the worker could work them out: engine/offrange.py)
    const off = (node.off_range ?? null) as OffRange | null;
    const n = node.grid?.actions?.length ?? -1;
    if (off && off.cls === cls && off.none === undefined && numbers(off.f, n) && numbers(off.ev, n))
      return { node, provenance: { ...provenance, approximate: true, approximateLabel: `${PF_MODEL}; ${PF_OFF_PATH}` }, f: off.f, ev: off.ev, offPath: true, moved: moved as Moved[] };
    const why = off && off.cls === cls && typeof off.none === "string" ? `, and its EVs for it here can't be read: ${off.none}` : ", so it holds no EV for it";
    return chart(`The solve has folded ${cls} from this seat by here${why}.`);
  }
  const { f, ev } = cell;
  if (!ev || ev.some((x) => typeof x !== "number")) return chart("The solve holds no EV for your hand's class here.");
  return { node, provenance: { ...provenance, approximate: true, approximateLabel: PF_MODEL }, f, ev, moved: moved as Moved[] };
}

/** Each of your options' place among the node's actions: null unless they're the same options, kind and size, both ways
 * (`anySize`: kind only, where your raise is about to take the node's size). */
function lineUp(moves: readonly { action: string; to?: number | null }[], actions: readonly AdvisorActionStat[], anySize = false): number[] | null {
  if (moves.length !== actions.length) return null;
  const at = moves.map((m) => actions.findIndex((a) => a.action === m.action && (anySize || m.action !== "raise" || Math.abs((m.to ?? NaN) - (a.amount_bb ?? NaN)) <= SIZE_EPS)));
  return at.includes(-1) || new Set(at).size !== at.length ? null : at;
}

/** The charts' play beside the solve's, where both answer the spot: each option's frequency in the charts (null for a move
 * they don't name), and whose they are ("charts" or "push-fold"). A move they play 10% or more the solve can't condemn
 * (grade.ts CHART_PARTS). */
export type ChartPlay = { freqs: readonly (number | null)[]; source?: string };

/** The solve's answer as your options': yours in their order and with their names, its numbers for your class, and where
 * the charts answer the spot too, their frequency of each (`chart_freq`, read into the grade's basis: grading/basis.ts). */
const asOptions = (read: Extract<NodeRead, { node: unknown }>, options: readonly Pick<AdvisorActionStat, "action" | "amount_bb">[], at: readonly number[], chart?: ChartPlay | null): AdvisorResponse => {
  // (not where the solve pays prize equity: a tournament's charts are chips' with a risk premium)
  const c = chart && read.provenance.evIn !== "prize" && CHART_SOURCES.has(chart.source ?? "charts") && chart.freqs.length === options.length && chart.freqs.some((x) => typeof x === "number") ? chart : null;
  return {
    ...read.node,
    actions: options.map((o, i) => ({ action: o.action, ...(typeof o.amount_bb === "number" ? { amount_bb: o.amount_bb } : {}), freq: read.f[at[i]!]!, ev_bb: read.ev[at[i]!]!, ...(c ? { chart_freq: c.freqs[i] ?? null } : {}) })),
    ...(c?.source ? { chart_source: c.source } : {}),
  };
};

/** A raise of any size, an all-in among them: what the charts' and the solve's aggressive moves are matched as. */
const AGGRESSIVE = new Set(["raise", "bet", "all-in"]);
const passive = (name: string) => (AGGRESSIVE.has(kindOf(name)) ? null : kindOf(name));

/** The charts' frequency of each of a spot's moves, from the charts' answer there (`chart`), where the moves are the
 * solve's own (a drill, a site's hand, a retry of a decision kept before the charts were): a fold, check or call by its
 * kind (0 where the charts don't name it); a raise by its size (within SIZE_EPS), or where the charts and the moves each
 * have one raise, that one (the charts' raise to 10bb for the solve's to 12bb, as a session's `pfSizes` offers it); null
 * where that leaves it unmatched. Null where the charts gave no frequencies. */
export function chartFreqs(chart: AdvisorResponse | null | undefined, moves: readonly Pick<AdvisorActionStat, "action" | "amount_bb">[]): ChartPlay | null {
  const opts = optionsOf(chart);
  if (!chart || !opts.length || opts.some((o) => typeof o.freq !== "number" || !Number.isFinite(o.freq))) return null;
  const source = sourceOf(chart);
  if (!CHART_SOURCES.has(source)) return null;
  const raises = opts.filter((o) => passive(o.action) === null);
  const ours = moves.filter((m) => passive(m.action) === null).length;
  // (an all-in and a sized raise are different moves: the charts' jam, where their 3-bet would commit the stack, is no
  // frequency of the solve's 10bb 3-bet)
  const jam = (name: string) => kindOf(name) === "all-in";
  const freqs = moves.map((m) => {
    const k = passive(m.action);
    if (k !== null) return opts.filter((o) => passive(o.action) === k).reduce((x, o) => x + o.freq!, 0);
    if (!raises.length) return 0;
    if (raises.length === 1 && ours === 1 && jam(raises[0]!.action) === jam(m.action)) return raises[0]!.freq!;
    const sized = raises.filter((o) => jam(o.action) === jam(m.action) && typeof o.amount_bb === "number" && typeof m.amount_bb === "number" && Math.abs(o.amount_bb - m.amount_bb) <= SIZE_EPS);
    return sized.length === 1 ? sized[0]!.freq! : null;
  });
  return { freqs, source };
}

export type PfRead = { data: AdvisorResponse; provenance: Provenance } | { why: string };

/** A decision as the solve's read needs it, from a hand at the table or kept. `ownSizes`: the session's `pfSizes`. */
export interface PfSpot {
  hero: string;
  hole: string;
  sim: Sim;
  table: TableSetup;
  ownSizes?: boolean;
  /** the session's `pfOptions`: where the solve reads the spot, your options are the solve's own */
  ownOptions?: boolean;
}

/** The chips in aren't the tree's, in words; null where they are. An all-in with no size is walked onto the tree's raise
 * with no note: the chips are what tell. A tournament's tree plays a jam no one still in can call to the deepest of them
 * (`uncalled_bb`, off the table's pot), and a call for more than you have is your all-in, on the table as on the tree.
 * `dev`: where the line's raises were read at the solve's sizes, the farthest off (a share of the solve's): each level of
 * chips in the pot, and the bet you face and your own, is then that far from the tree's at most, besides a size the walk
 * calls the same (SIZE_EPS), and the chips are checked that far. `slip`: the farthest off, bb, of the raises it calls the
 * same (a raise to 10.21bb on the tree's 10.25bb): with none read at another size, that much a player. */
function chipsOff({ sim, hero, table }: PfSpot, node: AdvisorResponse, dev = 0, slip = 0): string | null {
  const cur = sim.cur?.curBet ?? 0, mine = sim.cur?.bets[hero] ?? 0;
  const toCall = Math.min(cur - mine, behind(table, sim, hero));
  const pot = sim.pot - (typeof node.uncalled_bb === "number" ? node.uncalled_bb : 0);
  const potEps = dev > 0 ? dev * Math.max(pot, node.pot_bb ?? 0) + SIZE_EPS * table.players : CHIP_EPS + slip * table.players;
  const callEps = dev > 0 ? dev * (cur + mine) * (1 + dev) + 2 * SIZE_EPS : CHIP_EPS + 2 * slip;
  if (Math.abs((node.pot_bb ?? NaN) - pot) <= potEps && Math.abs((node.to_call_bb ?? NaN) - toCall) <= callEps) return null;
  return `The chips in aren't the solve's: the pot is ${sim.pot}bb here and ${node.pot_bb}bb on its tree.`;
}

/** The solve's grade at a spot, as an answer `decide` takes, or why it's the chart's. `res`: the chart's answer. */
export function pfReadAt(spot: PfSpot, res: AdvisorResponse, asked: PfAsked | undefined): PfRead {
  const read = readNode(asked, spot.hero, spot.hole);
  if ("why" in read) return read;
  const { node } = read;
  const off = chipsOff(spot, node);
  if (off) return chart(off);
  // (a tournament preset's options are the solve's own, priced by prize equity, where the charts are chips' with a risk
  // premium: they aren't set beside it)
  if (spot.ownOptions) {
    const acts = node.actions ?? [];
    return { data: asOptions(read, acts, acts.map((_, i) => i)), provenance: read.provenance };
  }
  const options = optionsOf(res);
  // (your options are the charts' own, so each one's frequency is theirs: grade.ts CHART_PARTS)
  const play: ChartPlay = { freqs: options.map((o) => (typeof o.freq === "number" ? o.freq : null)), source: sourceOf(res) };
  const moves = options.map((a) => recordOf(spot.table, spot.sim, { action: kindOf(a.action), to: typeof a.amount_bb === "number" ? a.amount_bb : undefined, clamp: true }));
  const table = moves.flatMap((m) => (typeof m === "string" ? [] : [m]));
  const whole = table.length === moves.length;
  const at = whole ? lineUp(table, node.actions ?? []) : null;
  if (at) return { data: asOptions(read, options, at, play), provenance: read.provenance };
  const own = whole && spot.ownSizes ? lineUp(table, node.actions ?? [], true) : null;
  if (own) return { data: asOptions(read, options.map((o, i) => (kindOf(o.action) === "raise" ? { ...o, amount_bb: node.actions![own[i]!]!.amount_bb } : o)), own, play), provenance: read.provenance };
  const its = (node.actions ?? []).map((a) => ({ action: a.action, to: a.amount_bb }));
  return chart(`The solve's options aren't yours here: you have ${sizes(table)}, and it has ${sizes(its)}.`);
}

/** A hand at the table's spot (`pfReadAt`). */
export function pfRead(h: PracticeHand, res: AdvisorResponse, asked: PfAsked | undefined, sim: Sim = simOf(h)): PfRead {
  return pfReadAt({ hero: h.hero, hole: h.hands[h.hero]!.join(""), sim, table: setupOf(h), ownSizes: h.pfSizes, ownOptions: h.pfOptions }, res, asked);
}

/** A site's hand: no buttons were offered, so there are no options to line up, and what the solve can say of it is the move
 * made. It reads where the node is this spot and holds that move. A site's raises are seldom the solve's sizes (a 2.2bb
 * open, an 11bb 3bet where the solve's is 10bb), so a raise within PF_SIZE_TOL of the solve's, on the line or yours, is
 * read at the solve's size and the label says so (PF_SIZES_READ); one farther off leaves the decision with the chart: an
 * EV of a raise to 12bb isn't one of a raise to 8bb. `res`: the charts' answer at the spot, whose frequencies are set
 * beside the solve's (chartFreqs). `line` (grading/pfLineSizes.ts): what the walk says nothing of, the line's all-ins at
 * other stacks than the game's, read within the same tolerance, and how far off its raises are of those it calls the same. */
export function pfPlayed(spot: PfSpot, m: Move, asked: PfAsked | undefined, res?: AdvisorResponse, line: { allins?: readonly Moved[]; slip?: number } = {}): PfRead {
  const got = readNode(asked, spot.hero, spot.hole, PF_SIZE_TOL);
  if ("why" in got) return got;
  const read = { ...got, moved: [...got.moved, ...(line.allins ?? []).filter((a) => a.who !== "you" && offBy(a) <= PF_SIZE_TOL + 1e-9)] };
  const { node } = read;
  const off = chipsOff(spot, node, Math.max(0, ...read.moved.map(offBy)), Math.min(line.slip ?? 0, SIZE_EPS));
  if (off) return chart(off);
  const actions = node.actions ?? [];
  const same = actions.filter((a) => a.action === m.action);
  const its = () => sizes(actions.map((a) => ({ action: a.action, to: a.amount_bb })));
  let moved = read.moved;
  if (!lineUp([m], same)) {
    // (your raise near the solve's one raise: read at its size, as the line's are)
    const near = m.action === "raise" && same.length === 1 && typeof m.to === "number" && typeof same[0]!.amount_bb === "number" && same[0]!.amount_bb > 0 ? { who: "you", want: m.to, to: same[0]!.amount_bb } : null;
    // (worded apart from the refusals kept before the tolerance, which a run asks again: grading.ts answeredIds)
    if (!near) return chart(`The solve has no move of that kind here: you played ${sizes([m])}, and it has ${its()}.`);
    if (offBy(near) > PF_SIZE_TOL + 1e-9) return chart(`The solve has no such move here: you played ${sizes([m])}, and it has ${its()}, past the ${Math.round(PF_SIZE_TOL * 100)}% a raise is read within.`);
    moved = [...moved, near];
  }
  const provenance = moved.length ? { ...read.provenance, approximateLabel: `${read.provenance.approximateLabel ?? PF_MODEL}; ${sizesRead(moved)}` } : read.provenance;
  return { data: asOptions(read, actions, actions.map((_, i) => i), chartFreqs(res, actions)), provenance };
}

/** A drill's spot (PreflopDrill): its options are the node's own, so all there is to read is the node and your class.
 * `res`: the charts' answer for your hand there, whose frequencies are set beside the solve's (chartFreqs). */
export function pfNodeRead(asked: PfAsked | undefined, seat: string, hole: string, res?: AdvisorResponse): PfRead {
  const read = readNode(asked, seat, hole);
  if ("why" in read) return read;
  const actions = read.node.actions ?? [];
  if (!actions.length) return chart("The solve has no actions here.");
  return { data: asOptions(read, actions, actions.map((_, i) => i), chartFreqs(res, actions)), provenance: read.provenance };
}

/** What a decision at this spot is graded on: the solve's answer where it reads, else the chart's, with why. */
export function gradedOn(h: PracticeHand, held: HeldAnswer, sim: Sim = simOf(h)): Pick<SolveResult, "data" | "provenance"> & { pfWhy?: string } {
  if (!h.pfSolve || sim.current !== "preflop") return held;
  const read = pfRead(h, held.data, held.pf, sim);
  return "why" in read ? { data: held.data, provenance: held.provenance, pfWhy: read.why } : read;
}

/** Your options at a spot: the answer's, at the solve's sizes where the session offers them, or the solve's own in a stored
 * tournament preset (`pfOptions`). */
export function optionsAt(h: PracticeHand, held: HeldAnswer | null | undefined, sim: Sim = simOf(h)): AdvisorActionStat[] {
  return held ? optionsOf(h.pfSizes || h.pfOptions ? gradedOn(h, held, sim).data : held.data) : [];
}

/** A retry of a decision graded by the solve: the same read, of the answer asked now, against the options and pot kept with
 * the decision. Anything it can't answer the same way it refuses, in words: a retry never falls back to the charts, as the
 * first grade was the solve's. `play`: the charts' play kept with the decision (its basis), set beside the solve's again. */
export function pfAgain(asked: SolveResult, state: Pick<AdvisorState, "hero" | "hole">, kept: Decision["mix"] | undefined, pot: number, play?: ChartPlay | null): PfRead {
  const read = readNode(asked, state.hero ?? "", state.hole ?? "");
  if ("why" in read) return read;
  const options = (kept ?? read.node.actions ?? []).map((a) => ("amount_bb" in a ? a : { action: a.action, ...(a.amount !== undefined ? { amount_bb: a.amount } : {}) }));
  if (Math.abs((read.node.pot_bb ?? NaN) - pot) > CHIP_EPS) return chart(`The solve's pot here is ${read.node.pot_bb}bb now, and it was ${pot}bb.`);
  const at = lineUp(options.map((o) => ({ action: kindOf(o.action), to: o.amount_bb })), read.node.actions ?? []);
  return at ? { data: asOptions(read, options, at, play), provenance: read.provenance } : chart("The solve's options here aren't the ones you had.");
}

/** A session's preflop decisions by what graded them, in words, each basis on its own: null with none graded. */
export function pfWords(cells: Record<string, GradeCell> | undefined): string | null {
  const pre = Object.values(cells ?? {}).filter((c) => c.street === "preflop");
  const add = (cs: GradeCell[]) => cs.reduce((a, c) => ({ n: a.n + c.n, ok: a.ok + c.ok, loss: a.loss + c.loss }), { n: 0, ok: 0, loss: 0 });
  const solve = add(pre.filter((c) => c.byEv)), charts = add(pre.filter((c) => !c.byEv));
  if (!solve.n && !charts.n) return null;
  const a = `${solve.n} by the preflop solve, by EV${solve.n ? ` (${shareText(solve.ok, solve.n)} Best or Correct, ${bb(solve.loss / solve.n)}bb lost a decision)` : ""}`;
  const b = `${charts.n} by the charts, by frequency, no EV${charts.n ? ` (${shareText(charts.ok, charts.n)} Best or Correct)` : ""}`;
  return `Preflop so far: ${a}; ${b}.`;
}
