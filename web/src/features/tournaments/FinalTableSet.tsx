// The presolved sets on the Tournaments page: the final-table set (players left, average stack, shape of the stacks,
// payout structure, and the game: prize equity, a PKO's bounties, or chip EV) and the satellite set; set the form up with
// a spot or open its preflop solve in Study (engine/pf_icm_stored.py; tournament.ts). The coverage is said in full, as
// it's all there is, and a spot not built on the current game says so (Study then solves it live).
import { useState } from "react";
import { PF_ICM_STORED } from "@/features/practice/pfIcmStored";
import {
  freshHand,
  toSearch,
  type StudyHand,
} from "@/features/study/studyState";
import { seatsOf } from "@/poker/seats";
import {
  BOUNTY_FT_WIDE,
  BOUNTY_HEADS_FT,
  BOUNTY_SET,
  CHIP_SET,
  chipName,
  FINAL_TABLE_SET,
  FT_COVERAGE,
  FT_PAY_KEYS,
  FT_PAYS,
  FT_SHAPES,
  FT_WIDE_DEPTHS,
  FT_WIDE_PLAYERS,
  finalTableName,
  ftShapes,
  ftShapeWords,
  HEAD_WORDS,
  MYSTERY_FT,
  MYSTERY_SET,
  presetAnte,
  SAT_DEPTHS,
  SAT_PLAYERS,
  SATELLITE_SET,
  satelliteName,
  type FtPay,
  type FtShape,
  type HeadPattern,
  type StagePreset,
  type TournamentBounty,
} from "./tournament";

/** A stored spot opened in Study on its preflop solve: the table's stack the biggest, the seats with fewer chips their own,
 * the preset's ante, prizes and bounties, as the Tournaments form sets it up (one prize: chip EV). */
export function storedSpotHand(st: StagePreset): StudyHand {
  const top = Math.max(...st.stacks);
  const own = Object.fromEntries(
    seatsOf(st.players).flatMap((p, i) =>
      st.stacks[i] !== top ? [[p, st.stacks[i]!]] : [],
    ),
  );
  const ante = presetAnte(st);
  return {
    ...freshHand(st.players, top),
    setup: {
      ...(Object.keys(own).length ? { stacks: own } : {}),
      ...(ante ? { ante } : {}),
      tournament: {
        payouts: st.payouts,
        ...(st.field ? { field: st.field } : {}),
        ...(st.bounty ? { bounty: storedSpotBounty(st) } : {}),
      },
    },
    pf: "solver",
  };
}

/** A stored spot's bounties as the engine is asked them (engine/pf_icm_stored.py request): every head the same, or each
 * seat's own (`heads`), the other tables' average `each`; mystery, the money in the envelopes left and how many (one a
 * knockout still to come). */
export function storedSpotBounty(st: StagePreset): TournamentBounty {
  const b = st.bounty!;
  if (b.format === "mystery") {
    const left = st.players + (st.field?.players ?? 0) - 1;
    return { format: b.format, pool: Math.round(b.each * left * 100) / 100, left };
  }
  if (b.heads)
    return {
      format: b.format,
      seats: Object.fromEntries(seatsOf(st.players).map((p, i) => [p, b.heads![i]!])),
      field: b.each,
    };
  return { format: b.format, each: b.each, field: b.each };
}

export const storedSpotLink = (st: StagePreset) =>
  `/study?${toSearch(storedSpotHand(st))}`;

const STORED = new Set(PF_ICM_STORED);

const SEL = "rounded-md border border-border bg-surface-2 px-2 py-1 text-sm min-w-0 max-w-full";
const BTN =
  "rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2 disabled:opacity-40";
const OPEN =
  "rounded border border-accent bg-accent/15 px-2 py-0.5 text-xs hover:bg-accent/25 disabled:opacity-40";

const PATTERNS = ["stack", "short", "button"] as const satisfies readonly HeadPattern[];
const GAMES = [
  "prizes",
  "pko2.5",
  "pko5",
  ...PATTERNS.map((p) => `heads-${p}` as const),
  "mystery2.5",
  "mystery5",
  "chips",
] as const;
type Game = (typeof GAMES)[number];
const GAME_WORDS: Record<Game, string> = {
  prizes: "prize equity",
  "pko2.5": "PKO, 2.5 a head",
  pko5: "PKO, 5 a head",
  "heads-stack": `PKO, 2.5 a head on average, ${HEAD_WORDS.stack}`,
  "heads-short": `PKO, ${HEAD_WORDS.short}`,
  "heads-button": `PKO, ${HEAD_WORDS.button}`,
  "mystery2.5": "mystery, 2.5 an envelope",
  mystery5: "mystery, 5 an envelope",
  chips: "chip EV",
};
const words = (xs: readonly (string | number)[], unit = "") =>
  xs.length < 2
    ? `${xs.join("")}${unit}`
    : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}${unit}`;
const SHAPE_LIST = words(FT_SHAPES.map(ftShapeWords));
/** Where each game is stored, in words (what the set holds when a choice isn't in it). */
const GAME_COVERAGE: Record<Game, string> = {
  prizes: "on every choice here",
  "pko2.5": `on Lizard's structure, ${BOUNTY_FT_WIDE.players[0]} to ${BOUNTY_FT_WIDE.players.at(-1)} left, ${words(BOUNTY_FT_WIDE.depths, "bb")} average, with ${SHAPE_LIST}`,
  pko5: `on Lizard's structure, ${BOUNTY_FT_WIDE.players[0]} to ${BOUNTY_FT_WIDE.players.at(-1)} left, ${words(BOUNTY_FT_WIDE.depths, "bb")} average, with ${SHAPE_LIST}`,
  "heads-stack": `on Lizard's structure at ${words(BOUNTY_HEADS_FT.players)} left, ${words(BOUNTY_HEADS_FT.depths, "bb")} average, with the chip leader on the button or the short stack in the big blind`,
  "heads-short": `on Lizard's structure at ${words(BOUNTY_HEADS_FT.players)} left, ${words(BOUNTY_HEADS_FT.depths, "bb")} average, with the short stack in the big blind`,
  "heads-button": `on Lizard's structure at ${words(BOUNTY_HEADS_FT.players)} left, ${words(BOUNTY_HEADS_FT.depths, "bb")} average, with equal stacks`,
  "mystery2.5": `on Lizard's structure at ${words(MYSTERY_FT.players)} left, ${words(MYSTERY_FT.depths, "bb")} average, with ${SHAPE_LIST}`,
  mystery5: `on Lizard's structure at ${words(MYSTERY_FT.players)} left, ${words(MYSTERY_FT.depths, "bb")} average, with ${SHAPE_LIST}`,
  chips: `with no payouts (pick Lizard's structure), ${words(FT_SHAPES.map(ftShapeWords))} (heads-up: either seat short)`,
};

const ALL = [...FINAL_TABLE_SET, ...BOUNTY_SET, ...SATELLITE_SET, ...CHIP_SET];
const BY_NAME = new Map(ALL.map((p) => [p.name, p]));
const byName = (name: string) => BY_NAME.get(name) ?? null;

/** A game's spot name on a final-table spot's. */
function gameName(base: string, game: Game): string {
  if (game === "prizes") return base;
  if (game === "chips") return chipName(base);
  if (game === "pko2.5" || game === "pko5") return `${base}, PKO ${game === "pko5" ? 5 : 2.5} a head`;
  if (game === "mystery2.5" || game === "mystery5") return `${base}, mystery ${game === "mystery5" ? 5 : 2.5} an envelope`;
  return `${base}, PKO ${BOUNTY_HEADS_FT.each} a head, ${HEAD_WORDS[game.slice(6) as HeadPattern]}`;
}

/** The final-table spot for these choices, or why the set has none. */
export function finalTableChoice(
  players: number,
  avg: number,
  shape: FtShape,
  pay: FtPay,
  game: Game,
): { spot: StagePreset | null; why?: string } {
  const spot = byName(gameName(finalTableName(players, avg, shape, pay), game));
  if (spot) return { spot };
  return { spot: null, why: `${GAME_WORDS[game]} is stored ${GAME_COVERAGE[game]}` };
}

function Actions({
  st,
  onSetUp,
  onOpen,
  why,
}: {
  st: StagePreset | null;
  onSetUp: (st: StagePreset) => void;
  onOpen: (st: StagePreset) => void;
  why?: string;
}) {
  const built = !!st && STORED.has(st);
  return (
    <>
      <button
        type="button"
        disabled={!st}
        onClick={() => st && onSetUp(st)}
        className={BTN}
      >
        Set up
      </button>
      <button
        type="button"
        disabled={!st}
        onClick={() => st && onOpen(st)}
        className={OPEN}
        title={
          st && !built
            ? "Not built on the current game yet: Study solves it live"
            : undefined
        }
      >
        {built || !st ? "Open its preflop solve" : "Solve it in Study"}
      </button>
      {why && (
        <span className="text-xs text-danger">Not in the set: {why}.</span>
      )}
    </>
  );
}

export function FinalTableSet({
  onSetUp,
  onOpen,
}: {
  onSetUp: (st: StagePreset) => void;
  onOpen: (st: StagePreset) => void;
}) {
  const [players, setPlayers] = useState<number>(6);
  const [avg, setAvg] = useState<number>(20);
  const [shape, setShape] = useState<FtShape>("equal");
  const [pay, setPay] = useState<FtPay>("");
  const [game, setGame] = useState<Game>("prizes");
  const [sp, setSp] = useState<number>(4);
  const [seatsPaid, setSeatsPaid] = useState<number>(3);
  const [sd, setSd] = useState<number>(15);
  const [ss, setSs] = useState<FtShape>("equal");
  const { spot: st, why } = finalTableChoice(players, avg, shape, pay, game);
  const sat = byName(satelliteName(sp, seatsPaid, sd, ss));
  const satSeats = [sp - 1, sp - 2].filter((k) => k >= 2);
  const built = (set: readonly StagePreset[]) =>
    set.filter((p) => STORED.has(p)).length;
  const shapes = ftShapes(players);
  return (
    <>
      <div
        className="space-y-1 text-sm"
        role="group"
        aria-label="Final-table set"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted text-xs">Final-table set (stored):</span>
          <select
            aria-label="Players left"
            className={SEL}
            value={players}
            onChange={(e) => {
              const n = Number(e.target.value);
              setPlayers(n);
              // (a seat's shape the new table hasn't: equal stacks)
              if (!ftShapes(n).includes(shape)) setShape("equal");
            }}
          >
            {FT_WIDE_PLAYERS.map((n) => (
              <option key={n} value={n}>
                {n} left
              </option>
            ))}
          </select>
          <select
            aria-label="Average stack"
            className={SEL}
            value={avg}
            onChange={(e) => setAvg(Number(e.target.value))}
          >
            {FT_WIDE_DEPTHS.map((d) => (
              <option key={d} value={d}>
                {d}bb average
              </option>
            ))}
          </select>
          <select
            aria-label="Stacks"
            className={SEL}
            value={shape}
            onChange={(e) => setShape(e.target.value as FtShape)}
          >
            {shapes.map((s) => (
              <option key={s} value={s}>
                {ftShapeWords(s)}
              </option>
            ))}
          </select>
          <select
            aria-label="Payout structure (final-table set)"
            className={SEL}
            value={pay}
            onChange={(e) => setPay(e.target.value as FtPay)}
          >
            {FT_PAY_KEYS.map((k) => (
              <option key={k} value={k} title={FT_PAYS[k].about}>
                {k
                  ? `${k} (WSOP Online, as posted on 2026-11-17)`
                  : "Lizard's 9-paid structure"}
              </option>
            ))}
          </select>
          <select
            aria-label="Game (final-table set)"
            className={SEL}
            value={game}
            onChange={(e) => setGame(e.target.value as Game)}
          >
            {GAMES.map((g) => (
              <option key={g} value={g}>
                {GAME_WORDS[g]}
              </option>
            ))}
          </select>
          <Actions st={st} why={why} onSetUp={onSetUp} onOpen={onOpen} />
        </div>
        {st && (
          <p className="text-xs text-muted">
            Stacks{" "}
            {seatsOf(st.players)
              .map((p, i) => `${p} ${st.stacks[i]}`)
              .join(" · ")}
            bb{st.payouts.length > 1 ? `; prizes ${st.payouts.join("/")}` : ""}
            {st.bounty?.heads
              ? `; heads ${seatsOf(st.players)
                  .map((p, i) => `${p} ${st.bounty!.heads![i]}`)
                  .join(" · ")}`
              : ""}
            {st.bounty?.format === "mystery"
              ? `; ${st.players - 1} envelopes of ${st.bounty.each} on average left, one a knockout`
              : ""}
            .{" "}
            {pay ? `${FT_PAYS[pay].about}. ` : ""}
          </p>
        )}
        <p className="text-xs text-muted">
          {FT_COVERAGE}. Also stored: PKO bounties of 2.5 or 5 a head on
          Lizard's structure at {BOUNTY_FT_WIDE.players[0]} to{" "}
          {BOUNTY_FT_WIDE.players.at(-1)} left ({words(BOUNTY_FT_WIDE.depths, "bb")}{" "}
          average), unequal PKO heads and mystery bounties at{" "}
          {words(MYSTERY_FT.players)} left, and stage presets with bounties (
          {BOUNTY_SET.length} bounty spots, {MYSTERY_SET.length} of them
          mystery), {SATELLITE_SET.length} satellite spots (N equal seats for
          N+1 or N+2 left), and {CHIP_SET.length} chip EV spots; built on the
          current game: {built(FINAL_TABLE_SET)} final-table,{" "}
          {built(BOUNTY_SET)} bounty, {built(SATELLITE_SET)} satellite and{" "}
          {built(CHIP_SET)} chip EV spots. Preflop only, solved once on the
          calibrated class-level model (approximate; bounties by the
          proportional model); every flop is solved live.
        </p>
      </div>
      <div
        className="flex flex-wrap items-center gap-1.5 text-sm"
        role="group"
        aria-label="Satellite set"
      >
        <span className="text-muted text-xs">Satellite set (stored):</span>
        <select
          aria-label="Players left (satellite)"
          className={SEL}
          value={sp}
          onChange={(e) => {
            const n = Number(e.target.value);
            setSp(n);
            if (![n - 1, n - 2].includes(seatsPaid) || seatsPaid < 2)
              setSeatsPaid(n - 1);
          }}
        >
          {SAT_PLAYERS.map((n) => (
            <option key={n} value={n}>
              {n} left
            </option>
          ))}
        </select>
        <select
          aria-label="Seats paid"
          className={SEL}
          value={seatsPaid}
          onChange={(e) => setSeatsPaid(Number(e.target.value))}
        >
          {satSeats.map((k) => (
            <option key={k} value={k}>
              {k} seats
            </option>
          ))}
        </select>
        <select
          aria-label="Average stack (satellite)"
          className={SEL}
          value={sd}
          onChange={(e) => setSd(Number(e.target.value))}
        >
          {SAT_DEPTHS.map((d) => (
            <option key={d} value={d}>
              {d}bb average
            </option>
          ))}
        </select>
        <select
          aria-label="Stacks (satellite)"
          className={SEL}
          value={ss}
          onChange={(e) => setSs(e.target.value as FtShape)}
        >
          {FT_SHAPES.map((s) => (
            <option key={s} value={s}>
              {ftShapeWords(s)}
            </option>
          ))}
        </select>
        <Actions st={sat} onSetUp={onSetUp} onOpen={onOpen} />
      </div>
    </>
  );
}
