// One of several tables in Practice (MultiTables.tsx): its number, hand and seat, what it's doing, the board and pot,
// your cards large, a two-line chip for each seat rather than an oval, and at its foot your last verdict, short enough that
// four tiles and the dock fit a laptop's window. A tile
// never holds your options: there's one dock, for the table in front, so a press can't land on a table you weren't
// reading. Its state is said in words beside its colour, here and on the phone's tabs, and a verdict always says what
// answered it, on one line, since a phone has no tooltip. From `sm` a tile's height doesn't follow its hand (the dock
// sits under the tiles, so a tile growing would move your options under the mouse, with no change of table for the
// press guard to see): each row keeps to its height, a seat's chip to two lines, and the foot is always there.
import type { CSSProperties } from "react";
import { PlayingCard } from "@/components/PlayingCard";
import { bb } from "@/components/actions";
import { handName, rank7 } from "@/poker/evaluate";
import { seatLabel, seatsOf } from "@/poker/seats";
import { behind, type Sim } from "@/poker/table";
import { describe as describeProvenance, evUnit, sourceLabel } from "@/solver/provenance";
import { fmt, signed } from "./PracticeParts";
import { boardShown, needsIndex, phaseOf, potLabel, runEnd, seeking, setupOf, shownCards, simOf, type Decision, type HandResult, type PracticeHand } from "./practice";
import { recheckWords } from "./recheck";
import type { RoomTable } from "./room";
import { useHandSounds } from "./sounds";
import { HUNT_MAX } from "./ways";

/** A hand's end in a line. */
export function resultLine(r: HandResult): string {
  if (r.cut) return "You see the flop";
  const net = `${signed(r.net)}bb`;
  if (r.folded) return r.net ? `You folded ${net}` : "You folded";
  return r.net > 0 ? `You win ${net}` : r.net < 0 ? `You lose ${net}` : "You break even";
}

/** A decision in a line, as a tile's foot and the phone's say it: the verdict's own word, the street, your move, what it
 * gave up, and what answered, `≈` where that's approximate. `title`: the whole of the answer's provenance. */
export function verdictLine(d: Decision): { text: string; title?: string } {
  const g = d.grade;
  const p = d.provenance;
  const source = p ? `${p.approximate ? "≈ " : ""}${describeProvenance(p).split(" · ")[0]}` : sourceLabel("unknown");
  if (!g && d.answered?.score !== undefined) return { text: `Mix score ${d.answered.score} of 100 · ${d.street} · ${source}`, ...(p ? { title: describeProvenance(p) } : {}) };
  if (d.auto) return { text: `Played for you, not close · ${d.street} · ${d.chose} · ${source}`, ...(p ? { title: describeProvenance(p) } : {}) };
  if (d.timedOut) return { text: `Time ran out · ${d.street} · ${d.chose}, not graded` };
  if (!g) return { text: `Not graded · ${d.street} · ${d.chose}` };
  const gave = !g.byEv ? "by frequency" : g.loss > 0.005 ? `−${bb(g.loss)}${evUnit(p)}` : "no EV lost";
  const again = recheckWords(d);
  return { text: `${g.verdict} · ${d.street} · ${d.chose} · ${gave} · ${source}${again ? ` · ${again}` : ""}`, ...(p ? { title: describeProvenance(p) } : {}) };
}

/** What a table is doing, for its tile, its tab and the dock. `place`: its place in the queue, where there is one. */
export interface TableState {
  tone: "wait" | "think" | "seek" | "over" | "fail";
  text: string;
  spin: boolean;
  place: number;
}

/** What your spot is waiting on, by what will answer it (provenance.ts's `sourceOf`): only the rest is a solve. */
export const answering = (sim: Sim, h: Pick<PracticeHand, "pushFold" | "tournament">) =>
  sim.current === "preflop" ? (h.pushFold ? "Reading the push/fold model" : h.tournament ? "Asking the engine" : "Reading the chart") : sim.current !== "river" && sim.active.size >= 5 ? "Reading the betting rules" : "Solving your spot";

export function stateOf(t: RoomTable, i: number, queue: readonly number[]): TableState {
  const { hand: h, failed } = t;
  const sim = simOf(h);
  const ph = phaseOf(h, sim);
  const moving = ph.kind === "villain" || ph.kind === "auto" ? ph : null;
  const state = (tone: TableState["tone"], text: string, spin = false, place = 0): TableState => ({ tone, text, spin, place });
  if (t.spent) return state("fail", t.error ?? "Nothing more to deal.");
  if (failed) return state("fail", moving ? `${seatLabel(moving.seat, h.players)}'s move failed: ${failed}` : `No answer to grade this spot against: ${failed}`);
  if (t.passing) return state("seek", "Looking for a close decision…", true);
  if (t.stalled) return state("over", `No close decision in ${HUNT_MAX} hands`);
  if (h.result) return state("over", resultLine(h.result));
  if (needsIndex(h)) return state("seek", "Loading the flop library…", true);
  if (seeking(h)) return state("seek", `Dealing ${potLabel(h.pot!)}…`, true);
  const q = queue.indexOf(i);
  if (q >= 0) return state("wait", "Your turn", false, queue.length > 1 ? q + 1 : 0);
  if (ph.kind === "hero") return state("think", `${answering(sim, h)}…`, true);
  return state("think", moving ? `${seatLabel(moving.seat, h.players)} is thinking…` : "Dealing…", true);
}

const EDGE: Record<TableState["tone"], string> = {
  wait: "border-warn/45",
  think: "border-border",
  seek: "border-border opacity-60",
  over: "border-border",
  fail: "border-danger",
};

export const Spinner = () => <span aria-hidden className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-accent" />;

/** A seat in two lines, whatever it's doing, so a tile keeps its height: its stack, then what it has in, or its shown
 * cards and what it collected. */
function SeatChip({ hand, sim, p }: { hand: PracticeHand; sim: Sim; p: string }) {
  const you = p === hand.hero;
  const folded = !sim.active.has(p);
  const cards = you ? null : shownCards(hand, p, sim);
  const bet = sim.cur?.bets[p] ?? 0;
  const won = (runEnd(hand, sim) ?? hand.result)?.pays[p];
  const toAct = !hand.result && sim.toAct === p;
  const says = won ? `wins ${fmt(won)}` : folded ? "folded" : sim.allin.has(p) ? "all-in" : bet > 0 ? `bet ${fmt(bet)}` : "";
  return (
    <li
      aria-label={`${seatLabel(p, hand.players)}${you ? " (you)" : ""}`}
      aria-current={toAct ? "true" : undefined}
      className={`h-9 overflow-hidden whitespace-nowrap rounded-md border px-1.5 text-xs leading-4 transition-colors ${toAct ? "border-accent bg-surface-2" : "border-border/80"} ${you ? "bg-surface-3" : ""} ${folded ? "opacity-45" : ""}`}
    >
      <span className="flex justify-between gap-1">
        <span className={`font-medium ${you ? "text-accent" : ""}`}>{seatLabel(p, hand.players)}</span>
        <span className="font-mono text-muted">{fmt(behind(setupOf(hand), sim, p) + (won ?? 0))}</span>
      </span>
      <span className="flex items-center gap-1 font-mono">
        {cards?.map((c) => <PlayingCard key={c} card={c} size="xs" />)}
        <span title={says || undefined} className={`min-w-0 truncate ${won ? "text-accent" : folded ? "text-muted" : ""}`}>
          {says}
        </span>
      </span>
    </li>
  );
}

/** How many seats a row holds: one row up to five, else two, and on a narrow tile three to a row (two of four). */
const seatCols = (n: number) => ({ "--seats": n <= 5 ? n : Math.ceil(n / 2), "--seats-narrow": n === 4 ? 2 : Math.min(n, 3) }) as CSSProperties;

/** `i`: its place, from 0. `front`: it's the table in front (on a phone the only one drawn). */
export function TableTile({ i, t, state, front, onPick, onRetry }: { i: number; t: RoomTable; state: TableState; front: boolean; onPick: () => void; onRetry: () => void }) {
  const h = t.hand;
  useHandSounds(h, t.passing);
  const sim = simOf(h);
  const out = h.board.slice(0, h.shown);
  const made = out.length >= 3 && !h.result?.folded ? handName(rank7([...h.hands[h.hero]!, ...out])) : null;
  const decided = h.decisions.at(-1);
  const verdict = decided && verdictLine(decided);
  const charted = !!h.pot && h.shown >= 3;
  const trouble = state.tone === "fail" ? state.text : t.error;
  return (
    <section
      id={`practice-table-${i}`}
      aria-label={`Table ${i + 1}`}
      aria-current={front ? "true" : undefined}
      onClick={onPick}
      className={`@container space-y-2 rounded-xl border bg-surface p-3 text-sm transition-colors ${front ? "border-accent ring-1 ring-accent/50" : EDGE[state.tone]} ${front && state.tone === "seek" ? "opacity-60" : ""} ${front ? "" : "hidden sm:block"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 sm:flex-nowrap">
        {/* (a click anywhere on the tile picks it: this is the keyboard's way there) */}
        <button type="button" className="shrink-0 font-medium hover:underline">
          Table {i + 1} · #{h.n + 1} · {seatLabel(h.hero, h.players)}
        </button>
        {state.tone !== "fail" && (
          <span className="flex min-w-0 items-center gap-1.5 text-xs">
            {state.spin && <Spinner />}
            <span title={state.text} className="min-w-0 sm:truncate">
              {state.text}
            </span>
            {state.place > 0 && (
              <span title="Your place in the queue" className="rounded-full bg-warn/15 px-1.5 font-mono text-warn">
                {state.place}
              </span>
            )}
          </span>
        )}
      </div>
      {/* (your cards, the board, then the pot and your made hand: one line, the last pair under the cards on a narrow tile) */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div role="group" aria-label="Your cards" className="flex gap-1">
          {h.hands[h.hero]!.map((c) => (
            <PlayingCard key={c} card={c} size="lg" />
          ))}
        </div>
        <div role="group" aria-label="Board" className="flex gap-1">
          {h.board.map((c, k) => (k < boardShown(h) ? <PlayingCard key={k} card={c} /> : <span key={k} aria-hidden className="inline-block h-12 w-[2.125rem] rounded-md border border-border/60 bg-bg/45" />))}
        </div>
        <div className="flex min-w-0 basis-full items-baseline gap-x-3 whitespace-nowrap @sm:flex-1 @sm:basis-0 @sm:flex-col">
          <span>
            <span className="text-muted">Pot </span>
            <span className="font-mono">{fmt(sim.pot)}bb</span>
          </span>
          {made && (
            <span title={made} className="max-w-full truncate text-xs text-muted">
              {made}
            </span>
          )}
        </div>
      </div>
      <ul aria-label="Seats" style={seatCols(h.players)} className="grid grid-cols-[repeat(var(--seats-narrow),minmax(0,1fr))] gap-1 @sm:grid-cols-[repeat(var(--seats),minmax(0,1fr))]">
        {seatsOf(h.players).map((p) => (
          <SeatChip key={p} hand={h} sim={sim} p={p} />
        ))}
      </ul>
      {/* (lines held from `sm`, with their gap, as a tile growing would move the dock: on a narrow tile three, a verdict's two
          and the charted one; on a wide one, where a verdict fits a line, two. Or in their place what went wrong and its
          Retry, in as many. The dock and the tooltip have it whole) */}
      <div className="space-y-0.5 text-xs sm:min-h-12.5 sm:@sm:min-h-8.5">
        {trouble ? (
          <div role="alert" className="text-danger">
            <p title={trouble} className="sm:line-clamp-2 sm:@sm:line-clamp-1">
              {trouble}
            </p>
            {state.tone === "fail" && (
              <button
                type="button"
                className="underline"
                onClick={(e) => {
                  // (not a pick: you may be asking again in passing)
                  e.stopPropagation();
                  onRetry();
                }}
              >
                Retry
              </button>
            )}
          </div>
        ) : (
          <>
            {verdict && (
              <p title={verdict.title} className={`sm:line-clamp-2 ${charted ? "sm:@sm:line-clamp-1" : ""}`}>
                {verdict.text}
              </p>
            )}
            {charted && <p className="text-muted">≈ Preflop from the charts, not solved</p>}
          </>
        )}
      </div>
    </section>
  );
}
