// The New session form: the table's size and stack, your seat, what's played (full hands, preflop only, one kind of pot,
// push/fold or a tournament), in one kind of pot an assumed profile to exploit, the ante, rake and straddle, chips carried
// and your own bet sizes, how your decisions are put to you (WaysFields.tsx), and in a stored game the preflop solve as
// what grades preflop, at its raise sizes if you ask. A change you make goes to `onApply` as soon as the form is whole (a
// typed field once you've paused), so it needs no New session; New session starts again at once. It keeps a setup that
// can start as a saved scenario.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { SaveScenario } from "@/features/saved/SaveScenario";
import {
  describeSetup,
  LIMITS,
  numsOf,
  setupProblems,
  SIZE_STREETS,
  type SizeStreet,
} from "@/features/solve/setup";
import { MAX_PLAYERS, MIN_PLAYERS, seatLabel, seatsOf } from "@/poker/seats";
import {
  ASSUMED,
  AFTER_FLOP,
  EXPLOIT_PROFILES,
  exploitNumbers,
  exploitOf,
  isProfile,
  profileName,
  type ExploitProfile,
} from "./exploit";
import { HAND_GROUPS, handFits, handLabel } from "./handFilter";
import { LIVE_NOTE, LOOSE_NOTE } from "./live";
import { LEVEL_HANDS } from "./tournamentPlay";
import {
  carries,
  hardHand,
  handWorks,
  isPotDrill,
  MAX_STACK,
  MIN_STACK,
  PF_SOLVE_MAX,
  pfBlocked,
  pfSolvable,
  POT_DRILLS,
  PUSH_FOLD_MAX,
  REBUY,
  type SessionOptions,
  type Sizes,
} from "./practice";
import {
  flopsLike,
  TEXTURE_GROUPS,
  type TextureFilter,
  type TextureKey,
} from "./texture";
import {
  draftOf,
  readDraft,
  stageDraft,
  TournamentFields,
} from "./TournamentFields";
import { waysOf, type PlayWays } from "./ways";
import { WaysFields } from "./WaysFields";

/** How many hands hold a preflop decision the stored solve can't grade, at 100bb, playing the charts, by table size: the
 * games at the charts' own raise sizes, lz4 (scripts/pf_practice_coverage.py --chart-sizes, 10,000 hands at 2 to 5 players and
 * 30,000 at 6: 234 of 9,595 hands with a decision, 62 of 9,035, 77 of 9,509, 97 of 9,717, 541 of 29,347; docs/ACCURACY.md
 * section 18.12). At 6 players most are moves the solve never trains (pfGrade.ts untrainedMoves), left to the chart.
 * At 7 to 9 players, the full-ring games (2026-11-26, 10,000 hands each; section 39): 7 and 8 players at 100bb are asked
 * with 3-way flops (655 of 9,839, 654 of 9,899), 9 players at 100bb on the 2-way tree (1,254 of 9,915; 649 of 9,946 at
 * 40bb, where 3-way flops are stored). Either tree leaves out cold calls of a 3-bet, so that spot keeps the chart's grade. */
const PF_UNGRADED: Record<number, string> = {
  2: "about 1 hand in 40",
  3: "about 1 hand in 145",
  4: "about 1 hand in 125",
  5: "about 1 hand in 100",
  6: "about 1 hand in 55",
  7: "about 1 hand in 15",
  8: "about 1 hand in 15",
  9: "about 1 hand in 8",
};

const setTexture = (
  f: TextureFilter,
  key: TextureKey,
  v: string,
): TextureFilter =>
  Object.fromEntries(Object.entries({ ...f, [key]: v }).filter(([, x]) => x));

const ON_WORDS = {
  flop: "read on the flop dealt",
  cards: "read on your two cards",
} as const;

/** ms a typed field waits for the next key before its value goes to `onApply` (a list or a box goes at once) */
export const TYPED_WAIT = 700;

const SIZE_LABEL: Record<SizeStreet, string> = {
  flop: "Flop bets",
  turn: "Turn bets",
  river: "River bets",
  raise: "Raises",
};

export function SetupForm({
  players,
  stack,
  opts,
  tables = 1,
  pending = false,
  onEdit,
  onApply,
  onStart,
}: {
  players: number;
  stack: number;
  opts: SessionOptions;
  /** the tables set now: a filter deals at one */
  tables?: number;
  /** a change applied waits for the hand you've acted in (Room `applySetup`) */
  pending?: boolean;
  /** you've gone to the form: what's typed here goes if it's drawn again for another session */
  onEdit: () => void;
  /** a change of yours, whole: the game from now on, without New session */
  onApply?: (players: number, stack: number, opts: SessionOptions) => void;
  onStart: (players: number, stack: number, opts: SessionOptions) => void;
}) {
  const [p, setP] = useState(players);
  const [s, setS] = useState(String(stack));
  const [seat, setSeat] = useState(opts.seat);
  const [play, setPlay] = useState<string>(
    opts.pushFold
      ? "pushfold"
      : opts.tournament
        ? "tournament"
        : (opts.pot ?? (opts.preflopOnly ? "preflop" : "full")),
  );
  const [profile, setProfile] = useState<ExploitProfile | "">(
    opts.exploit?.profile ?? "",
  );
  const [draft, setDraft] = useState(() => draftOf(opts.tournament, stack));
  const [stop, setStop] = useState(!!opts.tournament && opts.preflopOnly);
  const [board, setBoard] = useState<TextureFilter>(opts.board ?? {});
  const [hand, setHand] = useState(opts.hand ?? "");
  const [ante, setAnte] = useState(opts.ante ? String(opts.ante) : "");
  const [straddle, setStraddle] = useState(opts.straddle);
  const [carry, setCarry] = useState(opts.carry);
  const [opponents, setOpponents] = useState<"gto" | "live">(
    opts.opponents === "live" ? "live" : "gto",
  );
  // (More action: loose opponents and hands worth playing, in place of the Opponents choice)
  const [action, setAction] = useState(opts.opponents === "loose");
  // (on unless chosen off: the solve is preflop's default grade wherever the game is stored)
  const [pfSolve, setPfSolve] = useState(opts.pfSolve ?? true);
  // (a game with no stored solve is solved in this browser only once its box is ticked for it, or the session already
  // does: never carried over from a stored game's default)
  const [pfRunTicked, setPfRunTicked] = useState(opts.pfSolve === true && pfSolvable(players, stack, opts));
  const [pfSizes, setPfSizes] = useState(!!opts.pfSizes);
  // (the note is said once a box is changed: ticked by default, it would put your move below the first screen)
  const [pfSaid, setPfSaid] = useState(false);
  const [rake, setRake] = useState(opts.rake ? String(opts.rake) : "");
  const [ways, setWays] = useState<PlayWays>(() => waysOf(opts));
  const [cap, setCap] = useState(opts.rakeCap ? String(opts.rakeCap) : "");
  const [sizeText, setSizeText] = useState<Record<SizeStreet, string>>(
    () =>
      Object.fromEntries(
        SIZE_STREETS.map((k) => [k, (opts.sizes?.[k] ?? []).join(", ")]),
      ) as Record<SizeStreet, string>,
  );
  // (blank: the engine's own; preflop only has no use for them)
  const parsed = SIZE_STREETS.flatMap((k) =>
    numsOf(sizeText[k]).length ? [[k, numsOf(sizeText[k])] as const] : [],
  );
  const isPF = play === "pushfold";
  const isT = play === "tournament";
  const noFlop = play === "preflop" || isPF || isT;
  const sizes: Sizes | null =
    parsed.length && !noFlop ? Object.fromEntries(parsed) : null;
  const sizeProblems = sizes ? setupProblems(p, { sizes }) : [];
  // (a seat the table size doesn't have moves)
  const seatOk =
    seat === "moves" || seat === "random" || seatsOf(p).includes(seat);
  // (a tournament carries its chips by being played out: knocked-out players, prizes paid, blinds rising)
  const canCarry = isT
    ? (seatOk ? seat : "moves") === "moves" && !stop
    : carries({
        carry: true,
        seat: seatOk ? seat : "moves",
        preflopOnly: play === "preflop",
        pot: isPotDrill(play) ? play : null,
        pushFold: isPF,
      });
  const n = Number(s);
  const a = ante.trim() === "" ? 0 : Number(ante);
  // (to the cent: a part of a cent makes chips at the table)
  const anteOk = Number.isFinite(a) && a >= 0 && a <= LIMITS.ante && Math.abs(a * 100 - Math.round(a * 100)) < 1e-6;
  const rk = rake.trim() === "" ? 0 : Number(rake);
  const rc = cap.trim() === "" ? 0 : Number(cap);
  const rakeOk =
    Number.isFinite(rk) &&
    rk >= 0 &&
    rk <= LIMITS.rakePct &&
    Number.isFinite(rc) &&
    rc >= 0;
  // (a pot-type mode's board filter: the flops of the 22,100 it leaves, none being a filter no flop can meet)
  const boardOn = isPotDrill(play) && Object.values(board).some(Boolean);
  const fits = boardOn ? flopsLike(board).length : null;
  // (the hand filter, as this pot offers it, none being one these flops can't deal)
  const handOn = handWorks(play, hand);
  const handOk =
    !handOn || fits === 0 || handFits(hand, boardOn ? board : null);
  const hard = handOn && isPotDrill(play) ? hardHand(play, hand) : null;
  const pfOk = !isPF || n <= PUSH_FOLD_MAX;
  const most = isT ? PF_SOLVE_MAX : MAX_STACK;
  const tournament = isT ? readDraft(draft, p, n, most) : null;
  const ok =
    Number.isFinite(n) &&
    n >= MIN_STACK &&
    n <= most &&
    anteOk &&
    (isT || rakeOk) &&
    !sizeProblems.length &&
    fits !== 0 &&
    handOk &&
    pfOk &&
    !tournament?.problems.length;
  // (only a kind of pot can be exploited: exploit.ts)
  const exploit = isPotDrill(play) && profile ? exploitOf(profile) : null;
  const game: SessionOptions | null = ok
    ? {
        seat: seatOk ? seat : "moves",
        preflopOnly: play === "preflop" || (isT && stop),
        pot: isPotDrill(play) ? play : null,
        ante: a,
        straddle: straddle && p >= 3 && !isT,
        carry: carry && canCarry,
        sizes,
        rake: isT ? 0 : rk,
        rakeCap: rk && !isT ? rc : 0,
        board: boardOn ? board : null,
        ...(handOn ? { hand } : {}),
        ...(isPF ? { pushFold: true } : {}),
        ...(tournament?.value ? { tournament: tournament.value } : {}),
        ...(exploit ? { exploit } : {}),
        ...(isPotDrill(play)
          ? {}
          : action
            ? { opponents: "loose" as const }
            : opponents === "live"
              ? { opponents: "live" as const }
              : {}),
        ...ways,
      }
    : null;
  // (null with the form unfinished, as there's no game yet to say anything of)
  const pfNo = game && pfBlocked(p, n, game);
  // (no stored solve, but one can be run in this browser: grading/pfDemand.ts from the room)
  const pfRun = !!game && !!pfNo && pfSolvable(p, n, game);
  const pfOn = pfRun ? pfRunTicked : pfSolve;
  // (chosen off is said, so the session keeps it off: an option left out is read as the default; a game solved here is
  // the box ticked or nothing, so a stored game after it keeps its own default)
  const on = game && { ...game, pfSolve: true, ...(pfSizes ? { pfSizes: true } : {}) };
  const setup = game && !pfNo ? (pfSolve ? on : { ...game, pfSolve: false }) : pfRun && pfRunTicked ? on : game;
  // (only a change of yours applies, never the form as first drawn; a typed field once you've paused, so a stack typed as
  // 1, 15, 150 doesn't start three games)
  const changed = useRef(false);
  const typed = useRef(false);
  const apply = useEffectEvent((wp: number, wn: number, wo: SessionOptions) => onApply?.(wp, wn, wo));
  const want = setup ? JSON.stringify([p, n, setup]) : null;
  useEffect(() => {
    if (!changed.current || !want) return;
    const [wp, wn, wo] = JSON.parse(want) as [number, number, SessionOptions];
    const go = () => apply(wp, wn, wo);
    if (!typed.current) return go();
    const t = setTimeout(go, TYPED_WAIT);
    return () => clearTimeout(t);
  }, [want]);
  return (
    <form
      aria-label="New session"
      // (the form says itself what's wrong; the browser's check would refuse a 41.35bb stack, off the arrows' half-blind steps)
      noValidate
      className="flex flex-wrap items-center gap-2 text-sm"
      onFocus={onEdit}
      onChange={(e) => {
        changed.current = true;
        const el = e.target as HTMLElement;
        typed.current = el instanceof HTMLInputElement && el.type !== "checkbox" && el.type !== "radio";
        onEdit();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (setup) onStart(p, n, setup);
      }}
    >
      <label className="flex items-center gap-1">
        <span className="text-muted">Players</span>
        <select
          aria-label="Players"
          value={p}
          onChange={(e) => setP(Number(e.target.value))}
          className="rounded border border-border bg-surface-2 px-1.5 py-1"
        >
          {Array.from(
            { length: MAX_PLAYERS - MIN_PLAYERS + 1 },
            (_, i) => i + MIN_PLAYERS,
          ).map((x) => (
            <option key={x} value={x}>
              {x === 2 ? "Heads-up" : `${x}-max`}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1">
        <span className="text-muted">Stack</span>
        <input
          aria-label="Stack in big blinds"
          type="number"
          min={MIN_STACK}
          max={most}
          step={0.5}
          value={s}
          onChange={(e) => setS(e.target.value)}
          className="w-20 rounded border border-border bg-surface-2 px-1.5 py-1"
        />
        <span className="text-muted">bb</span>
      </label>
      <label className="flex items-center gap-1">
        <span className="text-muted">Your seat</span>
        <select
          aria-label="Your seat"
          value={seatOk ? seat : "moves"}
          onChange={(e) => setSeat(e.target.value)}
          className="rounded border border-border bg-surface-2 px-1.5 py-1"
        >
          <option value="moves">Moves each hand</option>
          <option value="random">Random</option>
          {seatsOf(p).map((x) => (
            <option key={x} value={x}>
              {seatLabel(x, p)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1">
        <span className="text-muted">Play</span>
        <select
          aria-label="Play"
          value={play}
          onChange={(e) => {
            setPlay(e.target.value);
            // (the band is what the mode is, so the stack comes down to it)
            if (e.target.value === "pushfold" && !(n <= PUSH_FOLD_MAX))
              setS(String(PUSH_FOLD_MAX));
          }}
          title={isPotDrill(play) ? POT_DRILLS[play].tip : undefined}
          className="rounded border border-border bg-surface-2 px-1.5 py-1"
        >
          <option value="full">Full hands</option>
          <option value="preflop">Preflop only</option>
          {Object.entries(POT_DRILLS).map(([k, d]) => (
            <option key={k} value={k} title={d.tip}>
              {d.label}
            </option>
          ))}
          <option
            value="pushfold"
            title={`All-in or fold at ${PUSH_FOLD_MAX}bb or less`}
          >
            Push/fold
          </option>
          <option
            value="tournament"
            title="Chip EV or ICM"
          >
            Tournament
          </option>
        </select>
      </label>
      <label className="flex items-center gap-1">
        <span className="text-muted">Exploit</span>
        <select
          aria-label="Exploit"
          aria-describedby="exploit-note"
          value={isPotDrill(play) ? profile : ""}
          disabled={!isPotDrill(play)}
          onChange={(e) =>
            setProfile(isProfile(e.target.value) ? e.target.value : "")
          }
          className="rounded border border-border bg-surface-2 px-1.5 py-1"
        >
          <option value="">No profile: equilibrium</option>
          {EXPLOIT_PROFILES.map((k) => (
            <option key={k} value={k}>
              {profileName(k)} (assumed)
            </option>
          ))}
        </select>
      </label>
      <p
        id="exploit-note"
        className={`text-xs text-muted ${isPotDrill(play) ? "basis-full" : ""}`}
      >
        {exploit
          ? `${profileName(exploit.profile)}: ${exploitNumbers(exploit)}. ${ASSUMED}${exploit.profile === "live" ? ` ${AFTER_FLOP}` : ""} Graded against a re-solve of your play with the profile held at every decision of theirs (in the browser's solver; a one-node best response elsewhere), not equilibrium; live solves.`
          : isPotDrill(play)
            ? ""
            : "Needs a pot drill under Play."}
      </p>
      {isPF && (
        <p
          role={pfOk ? undefined : "alert"}
          className={`basis-full text-xs ${pfOk ? "text-muted" : "text-danger"}`}
        >
          {pfOk
            ? "Push/fold model: graded by frequency, no EVs."
            : `Push/fold is ${MIN_STACK} to ${PUSH_FOLD_MAX}bb: bring the stack down.`}
        </p>
      )}
      {isT && (
        <TournamentFields
          draft={draft}
          onDraft={setDraft}
          stop={stop}
          onStop={setStop}
          players={p}
          stack={s}
          problems={tournament?.problems ?? []}
          playOut={carry && canCarry}
          solvedPreflop={!!game && !pfNo && pfSolve && game.tournament?.model === "icm"}
          solveHere={pfRun && pfRunTicked}
          onStage={(st) => {
            const d = stageDraft(st);
            setP(d.players);
            setS(String(d.stack));
            setAnte(String(d.ante));
            setDraft(d.draft);
          }}
        />
      )}
      {isPotDrill(play) && (
        <fieldset className="flex basis-full flex-wrap items-center gap-2">
          <legend className="sr-only">
            Flop in {POT_DRILLS[play].label.toLowerCase()}
          </legend>
          <span className="text-muted">Flop</span>
          {TEXTURE_GROUPS.map((g) => (
            <select
              key={g.key}
              aria-label={`Flop: ${g.label}`}
              title={g.label}
              value={board[g.key] ?? ""}
              onChange={(e) =>
                setBoard(setTexture(board, g.key, e.target.value))
              }
              className="rounded border border-border bg-surface-2 px-1.5 py-1"
            >
              <option value="">{`${g.label}: any`}</option>
              {Object.entries(g.values).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          ))}
          {fits !== null && (
            <span
              role={fits ? "status" : "alert"}
              className={`text-xs ${fits ? "text-muted" : "text-danger"}`}
            >
              {fits
                ? `${fits.toLocaleString()} of 22,100 flops fit, at one table.`
                : "No flop fits these: widen them."}
            </span>
          )}
        </fieldset>
      )}
      {isPotDrill(play) && (
        <div className="flex basis-full flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">
            <span className="text-muted">Hands</span>
            <select
              aria-label="Hands"
              aria-describedby="hands-note"
              value={handOn ? hand : ""}
              onChange={(e) => setHand(e.target.value)}
              className="rounded border border-border bg-surface-2 px-1.5 py-1"
            >
              <option value="">Any hand</option>
              {HAND_GROUPS.map((g) => (
                <optgroup key={g.label} label={`${g.label}: ${ON_WORDS[g.on]}`}>
                  {g.options
                    .filter((o) => handWorks(play, o.key))
                    .map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          <p id="hands-note" className="min-w-0 flex-1 text-xs text-muted">
            {handOn
              ? `${handLabel(hand)}: ${ON_WORDS[HAND_GROUPS.find((g) => g.options.some((o) => o.key === hand))?.on ?? "flop"]}, one table only.${hard ? ` Rare: about 1 deal in ${hard.toLocaleString("en-US")}.` : ""}`
              : ""}
          </p>
          {handOn && tables > 1 && (
            <p role="status" className="basis-full text-xs text-danger">
              Hand filter works at one table only.
            </p>
          )}
          {!handOk && (
            <p role="alert" className="basis-full text-xs text-danger">
              {`No ${handLabel(hand)} on these flops: widen them.`}
            </p>
          )}
        </div>
      )}
      <label
        className="flex items-center gap-1"
        title={`Each seat's ante, 0–${LIMITS.ante}bb, to the cent`}
      >
        <span className="text-muted">Ante</span>
        <input
          aria-label="Ante"
          type="number"
          inputMode="decimal"
          min={0}
          max={LIMITS.ante}
          step={0.01}
          placeholder="0"
          value={ante}
          onChange={(e) => setAnte(e.target.value)}
          aria-invalid={!anteOk}
          className="w-16 rounded border border-border bg-surface-2 px-1.5 py-1"
        />
        <span className="text-muted">bb</span>
      </label>
      <label
        className="flex items-center gap-1"
        title={
          isT
            ? "A tournament has no rake"
            : `0–${LIMITS.rakePct}% of flop pots, cap in bb`
        }
      >
        <span className="text-muted">Rake</span>
        <input
          aria-label="Rake"
          type="number"
          inputMode="decimal"
          min={0}
          max={LIMITS.rakePct}
          step="any"
          placeholder="0"
          value={rake}
          onChange={(e) => setRake(e.target.value)}
          aria-invalid={!rakeOk}
          disabled={isT}
          className="w-14 rounded border border-border bg-surface-2 px-1.5 py-1"
        />
        <span className="text-muted">% cap</span>
        <input
          aria-label="Rake cap"
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          placeholder="none"
          value={cap}
          onChange={(e) => setCap(e.target.value)}
          aria-invalid={!rakeOk}
          disabled={isT}
          className="w-14 rounded border border-border bg-surface-2 px-1.5 py-1"
        />
        <span className="text-muted">bb</span>
      </label>
      <label
        className="flex items-center gap-1.5"
        title={
          isT
            ? "A tournament has no straddle"
            : p < 3
              ? "A straddle needs 3 or more players"
              : "A 2bb straddle from the first seat, acting last preflop"
        }
      >
        <input
          type="checkbox"
          aria-label="Straddle"
          checked={straddle && p >= 3 && !isT}
          disabled={p < 3 || isT}
          onChange={(e) => setStraddle(e.target.checked)}
        />
        <span className="text-muted">Straddle</span>
      </label>
      <label
        className="flex items-center gap-1.5"
        title={
          isT
            ? canCarry
              ? `Chips carry, blinds rise every ${LEVEL_HANDS} hands`
              : "Needs full hands with your seat moving"
            : canCarry
              ? `Chips carry; rebuy under ${REBUY * 100}%`
              : "Needs full hands with your seat moving"
        }
      >
        <input
          type="checkbox"
          aria-label={isT ? "Play it out" : "Carry chips"}
          checked={carry && canCarry}
          disabled={!canCarry}
          onChange={(e) => setCarry(e.target.checked)}
        />
        <span className="text-muted">
          {isT ? "Play it out" : "Carry chips"}
        </span>
      </label>
      <label
        className="flex items-center gap-1"
        title={
          isPotDrill(play)
            ? "A kind of pot deals its preflop by the equilibrium"
            : LIVE_NOTE
        }
      >
        <span className="text-muted">Opponents</span>
        <select
          aria-label="Opponents"
          value={isPotDrill(play) ? "gto" : opponents}
          disabled={isPotDrill(play) || action}
          onChange={(e) => setOpponents(e.target.value as "gto" | "live")}
          className="rounded border border-border bg-surface-2 px-1.5 py-1"
        >
          <option value="gto">GTO</option>
          <option value="live">Live cash regulars</option>
        </select>
      </label>
      <label
        className="flex items-center gap-1.5"
        title={
          isPotDrill(play)
            ? "A kind of pot deals its preflop by the equilibrium"
            : "Hands worth playing, and loose opponents: more multiway pots"
        }
      >
        <input
          type="checkbox"
          aria-label="More action"
          aria-describedby={action && !isPotDrill(play) ? "action-note" : undefined}
          checked={action && !isPotDrill(play)}
          disabled={isPotDrill(play)}
          onChange={(e) => setAction(e.target.checked)}
        />
        <span className="text-muted">More action</span>
      </label>
      {!isPotDrill(play) && (action || opponents === "live") && (
        <p id="action-note" className="basis-full text-xs text-muted">
          {action ? LOOSE_NOTE : LIVE_NOTE}
        </p>
      )}
      <WaysFields ways={ways} onWays={setWays} />
      {game && (!pfNo || pfRun) && (
        <>
          <label
            className="flex items-center gap-1.5"
            title="Class-level model, not a full solve"
          >
            <input
              type="checkbox"
              aria-label="Grade preflop by the preflop solve"
              aria-describedby="pf-note"
              checked={pfOn}
              onChange={(e) => {
                if (pfRun) setPfRunTicked(e.target.checked);
                else setPfSolve(e.target.checked);
                setPfSaid(true);
              }}
            />
            <span className="text-muted">
              Grade preflop by the preflop solve{pfRun ? " (solved in this browser first)" : ""}
            </span>
          </label>
          {pfRun && (
            <p className="basis-full text-xs text-muted">
              {game?.tournament
                ? // (a tournament's, engine/pf_icm_study.py: docs/ACCURACY.md 44.5 for how long)
                  `No stored solve is of this spot. Ticked, Practice solves its preflop in this browser beside the table, ${game.tournament.model === "icm" ? "in prize equity" : "for chips"} (seconds at 2 to 4 players, about a minute at 5 to 9 players and 10 to 40bb, 2 to 3 minutes at 100bb; kept for next time), and the charts${game.tournament.model === "icm" ? " with a risk premium" : ""} play and grade your preflop until it’s done.`
                : "No stored solve is of this game. Ticked, Practice solves its preflop in this browser beside the table (minutes at 6-max, kept for next time), and the charts grade your preflop until it’s done."}
            </p>
          )}
          {/* (the rest said once a box is changed: the form is above the table, and your move should stay on the first screen) */}
          {pfOn && (
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                aria-label="Offer the solve's raise sizes"
                aria-describedby="pf-note"
                checked={pfSizes}
                onChange={(e) => {
                  setPfSizes(e.target.checked);
                  setPfSaid(true);
                }}
              />
              <span className="text-muted">
                Offer the solve&rsquo;s raise sizes
              </span>
            </label>
          )}
          <p
            id="pf-note"
            hidden={!pfOn || !pfSaid}
            className="basis-full text-xs text-muted"
          >
            Not a full solve.{" "}
            {PF_UNGRADED[p] && game?.tournament?.model !== "icm"
              ? // (a cash grade at 2 to 9 players asks the game stored at the charts' own raise sizes, so the second box
                // moves no button)
                `Spots it can\u2019t answer (${PF_UNGRADED[p]} at 100bb) keep the chart\u2019s grade. Its raise sizes are the charts\u2019 own.`
              : pfSizes
                ? "Your raise uses its size where it answers; those hands leave the flop library (a 3-bet of 12bb, not the chart\u2019s 10bb)."
                : "Spots it can\u2019t answer keep the chart\u2019s grade. Its sizes answer more of them but leave the flop library (a 3-bet of 12bb, not the chart\u2019s 10bb)."}
          </p>
        </>
      )}
      {game && pfNo && !pfRun && (
        <p className="basis-full text-xs text-muted">
          Preflop is graded by the charts here. {pfNo}
        </p>
      )}
      <button
        type="submit"
        disabled={!ok}
        className="rounded border border-border px-2.5 py-1 hover:bg-surface-2 disabled:opacity-40"
      >
        New session
      </button>
      {pending && ok && (
        <span role="status" className="text-xs text-accent">
          {tables > 1 ? "Your change starts once the hands you\u2019re in are over." : "Your change starts with the next hand."}
        </span>
      )}
      <SaveScenario setup={setup && { players: p, stack: n, opts: setup }} />
      <details className="basis-full" open={!!opts.sizes}>
        <summary className="cursor-pointer text-muted">
          Your own bet sizes
          {sizes ? `: ${describeSetup({ sizes }).join(", ")}` : ""}
        </summary>
        <p className="mt-1 text-xs text-muted">
          % of pot, up to {LIMITS.sizes} a street. Sizes off the library solve
          live. Blank: the engine&rsquo;s own.
        </p>
        <div className="mt-1 grid gap-2 sm:grid-cols-2">
          {SIZE_STREETS.map((k) => (
            <label key={k} className="flex items-center gap-2">
              <span className="w-20 shrink-0 text-muted">{SIZE_LABEL[k]}</span>
              <input
                aria-label={SIZE_LABEL[k]}
                placeholder="e.g. 33, 75"
                value={sizeText[k]}
                disabled={noFlop}
                onChange={(e) =>
                  setSizeText({ ...sizeText, [k]: e.target.value })
                }
                className="min-w-0 flex-1 rounded border border-border bg-surface-2 px-1.5 py-1"
              />
              <span className="text-muted">%</span>
            </label>
          ))}
        </div>
        {sizeProblems.length > 0 && (
          <p role="alert" className="mt-1 text-xs text-danger">
            {sizeProblems.join("; ")}
          </p>
        )}
      </details>
    </form>
  );
}
