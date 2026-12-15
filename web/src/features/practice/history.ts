// A hand played in Practice written as a hand history, so Analyze keeps it as it keeps an imported hand (the
// classic page keeps each table hand in My hands, hands.js). The layout is PokerStars' under Lizard's own header
// (the parser reads it as a site it doesn't name: "generic"); the record is marked as Practice's. The seats are named
// by position and you are "You"; every seat has a "Dealt to" line, so the seats still to act when you folded are
// dealt in. Only what the table showed is written: the board as far as it was dealt, an opponent's cards where it
// reached a showdown, who collected what (nothing after your fold unless the others ran it out, or after the preflop
// in a preflop-only hand: the hand isn't played out). A hand dealt to a pot has your preflop in it as a move like any
// other, drawn from the charts: the history says so, and its record is marked, so Analyze doesn't take those moves for yours.
import type { HandRecord, SetAside } from "@/data/db";
import { PRACTICE_SITE } from "@/data/hands";
import { heroDecisions, recordOf } from "@/features/analyze/analyze";
import { sessionImport } from "@/features/analyze/sessions";
import { importHand } from "@/hh/replay";
import { seatsOf } from "@/poker/seats";
import { noLines, simulate, toCallOf, withMove, NEED, STREETS, type Move, type Sim, type Street, type TableSetup } from "@/poker/table";
import { prizesOf, rakeSetup, runEnd, setupOf, shownCards, type PracticeHand } from "./practice";

export { PRACTICE_SITE };
/** your name in the history */
export const YOU = "You";

const EPS = 1e-9;
const amt = (x: number) => String(Math.round(x * 100) / 100);
const two = (x: number) => String(x).padStart(2, "0");
const stamp = (d: Date) =>
  `${d.getFullYear()}/${two(d.getMonth() + 1)}/${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;

/** The hand's number: the session's start and the hand's place in it ("L1793700000000-4"). */
export const practiceNumber = (h: Pick<PracticeHand, "n">, startedAt: number) => `L${startedAt}-${h.n + 1}`;

/** One move as a history writes it: what a call or bet adds, a raise's size and total, "and is all-in". */
function moveText(m: Move, sim: Sim, street: Street, t: TableSetup): string {
  const info = sim.streets[street]!;
  const mine = info.bets[m.pos] ?? 0;
  // (the street total that puts every chip in)
  const cap = (t.stacks[m.pos] ?? 0) - (sim.invested[m.pos] ?? 0);
  const all = (to: number) => (to >= cap - EPS ? " and is all-in" : "");
  if (m.action === "fold") return "folds";
  if (m.action === "check") return "checks";
  // (a call: what the table takes, no more than the all-in players facing it have in)
  const to = m.action === "all-in" ? cap : m.action === "call" ? mine + toCallOf(t, sim, m.pos) : m.to!;
  if (m.action === "call" || to <= info.curBet + EPS) return `calls ${amt(to - mine)}${all(to)}`;
  if (info.curBet <= EPS) return `bets ${amt(to)}${all(to)}`;
  return `raises ${amt(to - info.curBet)} to ${amt(to)}${all(to)}`;
}

/** The finished hand (its `result` set) as a hand history. `at`: when it was played. */
export function practiceHistory(h: PracticeHand, startedAt: number, at: Date): string {
  return handHistory(h, { site: PRACTICE_SITE, number: practiceNumber(h, startedAt), at });
}

/** A hand written as Practice's are, under another site's header (the classic app's hands, features/analyze/classic.ts):
 * `setup` gives each seat's stack, and the ante and straddle posted (Practice's own). Without a `result` nothing is
 * settled. */
export function handHistory(h: PracticeHand, head: { site: string; number: string; at: Date }, t: TableSetup = setupOf(h)): string {
  const pos = seatsOf(h.players);
  const name = (p: string) => (p === h.hero ? YOU : p);
  // (a blind as the table takes it: no more than the seat has after its ante, all-in where that's all; none with nothing
  // left, but for the straddle, which the table still plays: "posts straddle 0 and is all-in" keeps it in the hand read back)
  const posted = (p: string, what: string, blind: number): string[] => {
    const stack = t.stacks[p] ?? h.stack;
    const had = stack - Math.min(t.ante ?? 0, stack);
    const x = Math.max(0, Math.min(blind, had));
    return x > EPS || what === "straddle" ? [`${name(p)}: posts ${what} ${amt(x)}${x >= had - EPS ? " and is all-in" : ""}`] : [];
  };
  const button = h.players === 2 ? "SB" : "BTN";
  const out = [
    `${head.site} Hand #${head.number}: Hold'em No Limit (0.5/1) - ${stamp(head.at)}`,
    `Table '${head.site}' ${h.players}-max Seat #${pos.indexOf(button) + 1} is the button`,
    ...pos.map((p, i) => `Seat ${i + 1}: ${name(p)} (${amt(t.stacks[p] ?? h.stack)} in chips)`),
    ...(t.ante ? pos.map((p) => `${name(p)}: posts the ante ${amt(Math.min(t.ante!, t.stacks[p] ?? h.stack))}`) : []),
    ...posted("SB", "small blind", t.smallBlind ?? 0.5),
    ...posted("BB", "big blind", 1),
    ...(t.straddle && h.players >= 3 ? posted(pos[0]!, "straddle", 2) : []),
    "*** HOLE CARDS ***",
    ...pos.map((p) => (p === h.hero ? `Dealt to ${YOU} [${h.hands[p]!.join(" ")}]` : `Dealt to ${p}`)),
  ];
  const board = h.board.slice(0, h.shown);
  let lines = noLines();
  for (const s of STREETS) {
    if (h.shown < NEED[s]) break;
    if (s === "flop") out.push(`*** FLOP *** [${board.slice(0, 3).join(" ")}]`);
    if (s === "turn") out.push(`*** TURN *** [${board.slice(0, 3).join(" ")}] [${board[3]}]`);
    if (s === "river") out.push(`*** RIVER *** [${board.slice(0, 4).join(" ")}] [${board[4]}]`);
    for (const m of h.lines[s]) {
      out.push(`${name(m.pos)}: ${moveText(m, simulate(t, lines, NEED[s]), s, t)}`);
      lines = withMove(lines, s, m);
    }
    // (the bet nobody matched, back to its bettor as the street closes: the table leaves it out of the pot)
    const back = simulate(t, lines, h.shown).streets[s]?.returned;
    for (const [p, x] of Object.entries(back ?? {})) out.push(`Uncalled bet (${amt(x)}) returned to ${name(p)}`);
  }
  const sim = simulate(t, h.lines, h.shown);
  const res = h.result;
  // (after your fold, a run-out played to its end is settled as it went)
  const run = h.run === "played" ? runEnd(h, sim) : null;
  const end = res && !res.folded && !res.cut ? res : run;
  if (end) {
    const shows = pos.filter((p) => sim.active.has(p) && sim.active.size > 1 && shownCards(h, p, sim));
    if (shows.length) out.push("*** SHOW DOWN ***", ...shows.map((p) => `${name(p)}: shows [${h.hands[p]!.join(" ")}]`));
    for (const p of pos) if ((end.pays[p] ?? 0) > EPS) out.push(`${name(p)} collected ${amt(end.pays[p]!)} from pot`);
  }
  out.push("*** SUMMARY ***");
  if (end) out.push(`Total pot ${amt(Object.values(end.pays).reduce((a, b) => a + b, 0) + (end.rake ?? 0))} | Rake ${amt(end.rake ?? 0)}`);
  if (board.length) out.push(`Board [${board.join(" ")}]`);
  if (res?.folded) out.push(run ? `${YOU} folded: the others played the rest of the hand by their strategies.` : `${YOU} folded: the rest of the hand wasn't played.`);
  if (res?.cut) out.push("Preflop only: the hand stopped as the preflop closed.");
  if (h.pot) out.push("Preflop played for you from the charts: those moves aren't yours.");
  return out.join("\n") + "\n";
}

/** Your decisions that aren't for grading, by where Analyze finds them, the street and the move's index on that street's
 * line (your moves on a street are your decisions there, in order: only a preflop played for you has others, and it has no
 * decisions), each with why: made after Reveal, drawn from the frequencies you gave, or made for you, as
 * time ran out or it wasn't a close one. */
function setAside(h: Pick<PracticeHand, "hero" | "lines" | "decisions">): [string, "reveal" | SetAside][] {
  return STREETS.flatMap((s) => {
    const mine = h.lines[s].flatMap((m, i) => (m.pos === h.hero ? [i] : []));
    return h.decisions
      .filter((d) => d.street === s)
      .flatMap((d, k): [string, "reveal" | SetAside][] => {
        const why = d.auto ? "auto" : d.timedOut ? "time" : d.answered ? "mix" : d.revealed ? "reveal" : null;
        return why && mine[k] !== undefined ? [[`${s}|${mine[k]}`, why]] : [];
      });
  });
}

/** Where Analyze finds the decisions it doesn't grade. */
export const revealedMoves = (h: Parameters<typeof setAside>[0]): string[] => setAside(h).map(([k]) => k);

/** The finished hand as Analyze keeps it: under Practice's site, kept with the session's other hands. */
export function practiceRecord(h: PracticeHand, session: { id: string; startedAt: number }, at: Date): HandRecord {
  const text = practiceHistory(h, session.startedAt, at);
  const replayed = importHand(text);
  const aside = setAside(h);
  const other = aside.filter((x): x is [string, SetAside] => x[1] !== "reveal");
  const r = recordOf(text, replayed, {
    id: sessionImport(session.id),
    name: `Practice, ${new Date(session.startedAt).toLocaleString()}`,
    at: at.getTime(),
  });
  return {
    ...r,
    id: `${PRACTICE_SITE}|${r.number}|${r.hole}`,
    site: PRACTICE_SITE,
    bb: "1bb",
    ...(h.result?.cut ? { end: "preflop only" } : {}),
    // (Analyze's money totals leave a tournament's out: these chips were no cash game's)
    ...(h.tournament ? { tournament: "Practice" } : {}),
    // (the one list says what isn't graded, and the other why, where it isn't Reveal: a build that knows only the first
    // grades none of them either)
    ...(aside.length ? { revealed: aside.map(([k]) => k) } : {}),
    ...(other.length ? { ungraded: Object.fromEntries(other) } : {}),
    // (what the history can't say, for its Study links, and whether its raises were offered at the preflop solve's sizes,
    // which Analyze reads a spot by)
    // (and a prize-equity hand's prizes, which the history can't say: Analyze asks its answers in prize equity too, and
    // grades its preflop by a stored solve where its game is one)
    // (and a chip EV hand's being one, as its stacks are then the game: Analyze grades its preflop as Practice does)
    ...(h.sizes || h.rake || h.pfSizes || h.pfOptions || prizesOf(h) || h.tournament?.model === "chips"
      ? {
          setup: {
            ...(h.sizes ? { sizes: h.sizes } : {}),
            ...rakeSetup(h),
            ...(h.pfSizes ? { pfSizes: true as const } : {}),
            ...(h.pfOptions ? { pfOptions: true as const } : {}),
            ...(prizesOf(h) ? { tournament: prizesOf(h) } : {}),
            ...(h.tournament?.model === "chips" ? { chipEv: true as const } : {}),
          },
        }
      : {}),
    ...(h.pot ? { playedFor: "preflop" as const, decisions: heroDecisions(replayed).filter((d) => d.street !== "preflop").length } : {}),
  };
}
