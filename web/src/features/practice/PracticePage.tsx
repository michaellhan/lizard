// Practice, in three tabs: full hands (here), drills (DrillsPanel.tsx, one flop decision from the library) and combos
// (ComboQuiz.tsx, a combo-counting quiz: exact counts, no solver).
// In full hands each opponent plays its actual hand: from the charts preflop, then from the solver's mix (Advisor.play), or
// by betting rules on a flop or turn with five or more still in. Your options are the solver's actions at your spot, and
// each decision is graded against its answer once you've acted (src/grading/grade.ts: by EV given up where the answer has
// EVs, by frequency on the preflop charts), with the answer's provenance beside it. The session's score is kept in
// IndexedDB (sessions).
// A Room runs the hands (room.ts: the requests, the pace, the session) and FullHands draws its snapshot: one table here
// (OneTable), two to four in MultiTables.tsx, whichever the Room has, as a session above one table comes back on a reload.
// What a hand needs next is flow.ts's, the session's totals session.ts's; the page's parts are in PracticeParts.tsx and
// SetupForm.tsx.
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router";
import { GamePicker } from "@/components/GamePicker";
import { actionColors } from "@/components/actions";
import { gameOf } from "@/engine/registry";
import { bringIntoView } from "@/components/scroll";
import { rowKeys } from "@/components/rowKeys";
import { PlayingCard } from "@/components/PlayingCard";
import { getScenario, scenarioWords, type ScenarioSetup } from "@/data/scenarios";
import { summary } from "@/grading/grade";
import { seatLabel, seatsOf } from "@/poker/seats";
import { useSolver } from "@/solver/useSolver";
import { useSettings } from "@/state/settings";
import { describeSetup } from "@/features/solve/setup";
import { ComboQuiz } from "./ComboQuiz";
import { DrillsPanel } from "./DrillsPanel";
import { MultiTables, TablesBar } from "./MultiTables";
import { handHint, HINT_SOURCE } from "./hint";
import { ariaKeys, keyFor, type Bindings } from "@/features/shortcuts/shortcuts";
import { useBindings } from "@/features/shortcuts/useShortcuts";
import { HintReveal, KeyCap, KeyName, REVEAL_NOTE, RevealedMix } from "./HintReveal";
import { AheadLine, AskAhead, Carried, DecisionView, FallbackMoves, fmt, HandLine, KeepHand, Looking, optionLabel, PlayedForYou, PlayedOut, ReviewMistakes, RunText, ScoreStrip, SeatView, SpotRange, useHandKeys, YourNumber, type RangeLook } from "./PracticeParts";
import { gradedOn, optionsAt } from "./pfGrade";
import { aheadOption, isNextKey, keyHints, optionFromKey, shownOrder } from "./keys";
import { KeysHelp } from "./KeysHelp";
import { boardShown, gameLabel, mixOf, othersPlay, modelled, pfByDefault, pfSolvable, phaseOf, playsOn, potLabel, rangeAt, runKind, seeking, simOf } from "./practice";
import type { PfDemandStatus } from "@/grading/pfDemand";
import { keptNote, PACE, Room, type RoomSnapshot } from "./room";
import { FIRST_OPTS, keyOf, setupKey } from "./session";
import { readSetupLink, SETUP_PARAMS, setupLinkKey, setupLinkName } from "./setupLink";
import { SetupForm } from "./SetupForm";
import { assumedWords, readWords } from "./exploit";
import { answering } from "./TableTile";
import { useHandSounds } from "./sounds";
import { HandPicture } from "@/features/picture/HandPicture";
import { ClockLine } from "./ClockLine";
import { MixForm, type MixKeys } from "./MixForm";
import { acted, asksMix, HUNT_STOPPED, rollAt, waysWords } from "./ways";

export { optionLabel };

/** What the other seats play by: never a solve preflop (but over limpers or callers, the multiway solve's mix, and a stored tournament
 * preset's, practice.ts `pfOptions`), nor on a flop or turn with five or more in, unless somebody limped or called a raise from outside the blinds. */
const OPPONENTS = "Opponents: charts preflop, then the solver\u2019s mix (the multiway solve\u2019s over limpers or callers, rules with 5+ in off its lines).";
const OPPONENTS_STORED = "Opponents: the stored preflop solve\u2019s mix preflop (the charts off its tree), then the solver\u2019s mix (the multiway solve\u2019s over limpers or callers, rules with 5+ in off its lines).";
const opponentsOf = (o: { pfSolve?: boolean; tournament?: { model: string } }) => (o.pfSolve && o.tournament?.model === "icm" ? OPPONENTS_STORED : OPPONENTS);
const LIVE_OPPONENTS = "Opponents: live cash regulars (assumed), the solver\u2019s move changed by hand-set rules; you\u2019re still graded against the equilibrium.";
const LOOSE_OPPONENTS = "Opponents: loose (More action, assumed), the solver\u2019s move changed by hand-set rules; you\u2019re still graded against the equilibrium.";
/** What the Game panel says the other seats play by. */
const opponentsNote = (o: Parameters<typeof othersPlay>[0] & { pfSolve?: boolean }) => {
  const by = othersPlay(o);
  return by === "live" ? LIVE_OPPONENTS : by === "loose" ? LOOSE_OPPONENTS : opponentsOf(o);
};

type Tab = "hands" | "drills" | "combos";
const TABS: readonly { id: Tab; label: string }[] = [
  { id: "hands", label: "Full hands" },
  { id: "drills", label: "Drills" },
  { id: "combos", label: "Combos" },
];

/** `pace`: ms an opponent's move and a new card take at least, so the hand can be followed (0 in tests). `pause`, `guard`:
 * the Room's, above one table (unset: its own). */
// PLO's Practice comes in its own chunk, so no PLO code loads with Hold'em's
const PloPractice = lazy(() => import("./PloPractice").then((m) => ({ default: m.PloPractice })));

/** Practice: Hold'em, or another game the link names (`game`, engine/registry.ts). */
export function PracticePage(props: { pace?: number; pause?: number; guard?: number } = {}) {
  const [params] = useSearchParams();
  if (gameOf(params.get("game")).id === "plo4")
    return (
      <Suspense fallback={<p className="text-sm text-muted">Loading</p>}>
        <PloPractice />
      </Suspense>
    );
  return <HoldemPractice {...props} />;
}

function HoldemPractice({ pace = PACE, pause, guard }: { pace?: number; pause?: number; guard?: number }) {
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const tab: Tab = asked === "drills" || asked === "combos" ? asked : "hands";
  // a hand under way is kept while you drill (its table is mounted once opened, and hidden)
  const [handsOpened, setHandsOpened] = useState(tab === "hands");
  const open = (t: Tab) => {
    if (t === "hands") setHandsOpened(true);
    // (only the tab changes: the drill's spot, decision and filters stay in the address for coming back to Drills)
    setParams((p) => {
      const q = new URLSearchParams(p);
      if (t === "hands") q.delete("tab");
      else q.set("tab", t);
      return q;
    });
  };
  const [help, setHelp] = useState(false);
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  // the page's keys (keys.ts): D between Full hands and Drills (from Combos, Full hands), ? the key list; Esc leaves a
  // field, so the table's keys work again, or closes the list
  useHandKeys(true, (e) => {
    if (e.key === "?") setHelp((h) => !h);
    else if (e.key.toLowerCase() === "d") {
      const t: Tab = tab === "hands" ? "drills" : "hands";
      open(t);
      tabRefs.current[t]?.focus({ preventScroll: true });
    } else if (e.key === "Escape" && help) setHelp(false);
  });
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key === "Escape" && el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) el.blur();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Practice</h1>
        <GamePicker page="practice" current="nlhe" />
        <div role="tablist" aria-label="Practice" onKeyDown={rowKeys("tab", (i) => open(TABS[i]!.id))} className="inline-flex gap-0.5 rounded-lg border border-border bg-surface-2 p-0.5 text-sm">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`practice-tab-${t.id}`}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              aria-selected={tab === t.id}
              tabIndex={tab === t.id ? 0 : -1}
              aria-controls={`practice-panel-${t.id}`}
              onClick={() => open(t.id)}
              className={`rounded-md px-3 py-1 transition-colors ${tab === t.id ? "bg-surface-3 font-medium text-text shadow-xs" : "text-muted hover:text-text"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <SoundSwitch />
        {import.meta.env.VITE_ARENA === "on" && (
          <Link to="/arena" className="text-sm text-accent hover:underline">
            Play a friend
          </Link>
        )}
        <button type="button" aria-expanded={help} onClick={() => setHelp(!help)} className="hidden h-8 items-center rounded-lg border border-border bg-surface-2 px-2.5 text-xs text-muted transition-colors hover:border-control hover:bg-surface-3 hover:text-text sm:inline-flex">
          Keyboard<KeyName id="help" />
        </button>
      </div>
      {help && <KeysHelp onClose={() => setHelp(false)} />}
      {(handsOpened || tab === "hands") && (
        <div role="tabpanel" id="practice-panel-hands" aria-labelledby="practice-tab-hands" hidden={tab !== "hands"}>
          <FullHands pace={pace} pause={pause} guard={guard} active={tab === "hands"} />
        </div>
      )}
      {tab === "drills" && (
        <div role="tabpanel" id="practice-panel-drills" aria-labelledby="practice-tab-drills">
          <DrillsPanel />
        </div>
      )}
      {tab === "combos" && (
        <div role="tabpanel" id="practice-panel-combos" aria-labelledby="practice-tab-combos">
          <ComboQuiz active={!help} />
        </div>
      )}
    </div>
  );
}

/** Practice's sounds on or off (saved with the settings). */
function SoundSwitch() {
  const on = useSettings((s) => s.sounds);
  const set = useSettings((s) => s.set);
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => set({ sounds: !on })}
      className="ml-auto inline-flex h-8 items-center rounded-lg border border-border bg-surface-2 px-2.5 text-xs text-muted transition-colors hover:border-control hover:bg-surface-3 hover:text-text"
      title={on ? "Sounds on: click to mute" : "Sounds off: click to turn on"}
    >
      {on ? "Sound on" : "Sound off"}
    </button>
  );
}

/** `active`: its tab is the one shown (its keys work only then). */
function FullHands({ pace, pause, guard, active }: { pace: number; pause?: number; guard?: number; active: boolean }) {
  const getSolver = useSolver();
  const [room] = useState(() => new Room({ pace, pause, guard, first: FIRST_OPTS }));
  const [params, setParams] = useSearchParams();
  const scenario = params.get("scenario");
  const linked = setupLinkKey(params);
  const [opened, setOpened] = useState<{ ok: boolean; text: string } | null>(null);
  // a link's setup that came with a hand under way, and what it's called, until you've said what to do with it
  const [asking, setAsking] = useState<{ setup: ScenarioSetup; name: string } | null>(null);
  // (as the page commits, before the Room starts: settings load after the first render, and each launch reads the latest)
  useLayoutEffect(() => {
    room.setSolver(getSolver);
    room.setActive(active);
  }, [room, getSolver, active]);
  useEffect(() => {
    room.start();
    return () => room.stop();
  }, [room]);
  const snap = useSyncExternalStore(room.subscribe, room.snapshot);
  const { session, tables } = snap;
  const many = tables.length > 1;

  // A saved scenario's link, or a setup's (setupLink.ts, the Plan page's): the setup starts at one table, as above one Spots
  // and Seat deal in its place, and the link goes from the address, so a reload doesn't start it again. A link can come from
  // anywhere and a session you're in the middle of is yours, so either waits for the kept session to be read, and with a
  // hand under way it asks first.
  const waiting = (linked !== null || !!scenario) && snap.holding;
  useEffect(() => {
    if ((!scenario && linked === null) || waiting) return;
    let alive = true;
    const opening = async () => {
      const kept = scenario ? await getScenario(scenario).catch(() => undefined) : undefined;
      if (!alive) return;
      // (a scenario that says nothing of the grade is graded as the form shows it: by the solve where the game is stored)
      const s = scenario ? kept && { ...kept, opts: pfByDefault(kept.players, kept.stack, kept.opts) } : readSetupLink(new URLSearchParams(linked!));
      const name = kept?.name ?? (s && linked ? setupLinkName(new URLSearchParams(linked)) : undefined) ?? (s ? scenarioWords(s) : "");
      if (s && room.snapshot().underWay) {
        setAsking({ setup: s, name });
      } else {
        if (s) {
          room.setTables(1);
          room.startSession(s.players, s.stack, s.opts);
        }
        setOpened(s ? { ok: true, text: `Started ${name}.` } : { ok: false, text: scenario ? "Saved scenario not found." : "That link's setup can't be played." });
      }
      setParams(
        (p) => {
          const q = new URLSearchParams(p);
          for (const k of ["scenario", ...SETUP_PARAMS]) q.delete(k);
          return q;
        },
        { replace: true },
      );
    };
    void opening();
    return () => {
      alive = false;
    };
  }, [scenario, linked, waiting, room, setParams]);

  const keepRef = useRef<HTMLButtonElement>(null);
  const saidRef = useRef<HTMLParagraphElement>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  const wasAsking = useRef(false);
  // The question takes the focus, on the answer that loses nothing, and gives it back: to where it was, or where that has gone
  // with the tables, to the line saying what happened. (A hand that ended meanwhile has already put it on Next hand.)
  useEffect(() => {
    if (asking) {
      if (!wasAsking.current) cameFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      wasAsking.current = true;
      keepRef.current?.focus();
    } else if (wasAsking.current) {
      wasAsking.current = false;
      if (document.activeElement && document.activeElement !== document.body) return;
      const back = cameFrom.current;
      (back?.isConnected && back !== document.body ? back : saidRef.current)?.focus({ preventScroll: true });
    }
  }, [asking]);
  useEffect(() => room.setOver("link", asking !== null), [room, asking]);
  const answerLink = (replace: boolean) => {
    if (!asking) return;
    const { setup: s, name } = asking;
    if (replace) {
      room.setTables(1);
      room.startSession(s.players, s.stack, s.opts);
    }
    setOpened({ ok: true, text: replace ? `Started ${name}.` : `Kept this session. ${name} wasn't started.` });
    setAsking(null);
  };

  // a press of New session or Tables that brings tables up, for MultiTables to take you to them
  const pressRef = useRef(false);
  // The setup is one form in either of its places, moved as the tables go above one, so what you've typed in it goes with it.
  const [home] = useState(() => {
    const d = document.createElement("div");
    d.className = "contents";
    return d;
  });
  const place = useCallback((at: HTMLElement | null) => void at?.append(home), [home]);
  const tableRef = useRef<HTMLDivElement>(null);
  // E opens the game's setup and takes you to its first field (Esc leaves it, and the table's keys are back)
  const gameRef = useRef<HTMLDetailsElement>(null);
  useHandKeys(active && !asking, (e) => {
    if (e.key.toLowerCase() !== "e" || !gameRef.current) return;
    e.preventDefault();
    gameRef.current.open = true;
    gameRef.current.querySelector<HTMLElement>("input, select, textarea, button:not([disabled])")?.focus();
  });

  // The form is drawn again for a session it didn't set up (a link, a kept session read back), not for one of its own: a
  // change applies as you make it, and a form drawn again under you would lose your place in it.
  const sessionKey = setupKey(session.players, session.stack, session.opts);
  const [fromForm, setFromForm] = useState<string | null>(null);
  const [formFor, setFormFor] = useState({ session: sessionKey, n: 0 });
  if (formFor.session !== sessionKey) setFormFor({ session: sessionKey, n: formFor.n + (sessionKey === fromForm ? 0 : 1) });
  const sum = summary(session.score);
  const setup = (
    <SetupForm
      key={formFor.n}
      players={session.players}
      stack={session.stack}
      opts={session.opts}
      tables={tables.length}
      pending={snap.pending}
      onEdit={() => room.editing()}
      onApply={(p, n, o) => {
        setFromForm(setupKey(p, n, o));
        room.applySetup(p, n, o);
      }}
      onStart={(p, n, o) => {
        setFromForm(setupKey(p, n, o));
        pressRef.current = many;
        room.startSession(p, n, o);
        // (at one table: with the form open on a tablet or laptop, the hand starts below the fold, and the field Enter
        // started it from would keep the table's keys. MultiTables has its own.)
        if (!many) {
          if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
          bringIntoView(tableRef.current);
        }
      }}
    />
  );

  const score = (
    <ScoreStrip session={session} acc={sum.acc} loss={sum.loss} lossPct={sum.lossPct} recheck={snap.recheck}>
      <AheadLine on={snap.ahead.on && snap.stopCost !== "kills"} meter={snap.ahead.meter} />
    </ScoreStrip>
  );

  return (
    <div className="flex flex-col gap-4">
      {opened && (
        <p ref={saidRef} tabIndex={-1} role={opened.ok ? "status" : "alert"} className={`text-sm ${opened.ok ? "text-muted" : "text-danger"}`}>
          {opened.text}
        </p>
      )}
      {asking && (
        <div
          role="alertdialog"
          aria-labelledby="link-ask-title"
          aria-describedby="link-ask-words"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            answerLink(false);
          }}
          className="space-y-2 rounded-lg border border-warn/50 bg-surface p-3 text-sm"
        >
          <h2 id="link-ask-title" className="font-medium">
            A session is under way
          </h2>
          <p id="link-ask-words" className="text-muted">
            Start {asking.name}? The hand in progress is lost.
          </p>
          <div className="flex flex-wrap gap-2">
            <button ref={keepRef} type="button" onClick={() => answerLink(false)} className="btn-primary">
              Keep this session
            </button>
            <button type="button" onClick={() => answerLink(true)} className="btn-secondary">
              Start the new one
            </button>
          </div>
        </div>
      )}
      {/* (one row of controls, the game a line under it, the score a line: the table, your options and your last decision
          on the first screen, and what explains them below it) */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <TablesBar room={room} session={session} count={tables.length} stopCost={snap.stopCost} flops={snap.flops} pressRef={pressRef} />
        <AskAhead stopCost={snap.stopCost} restarts={snap.restarts} />
      {!many && (
        <details ref={gameRef} className="min-w-0 flex-1 basis-72 panel px-3.5 py-2 text-sm open:basis-full">
          <summary className="cursor-pointer font-medium text-text/95">
            Game · {session.players}-max · {session.stack}bb
            {session.opts.pushFold ? " · push/fold" : ""}
            {session.opts.tournament ? ` · ${gameLabel(session.opts.tournament)}` : ""}
            {session.opts.exploit ? ` · exploiting ${assumedWords(session.opts.exploit)}` : ""}
            {session.opts.pfSolve ? ` · preflop graded by the preflop solve${session.opts.pfSizes ? ", at its raise sizes" : ""}` : ""}
            {othersPlay(session.opts) === "live" ? " · live opponents (assumed)" : othersPlay(session.opts) === "loose" ? " · more action (assumed)" : ""}
            {waysWords(session.opts).map((w) => ` · ${w}`).join("")}
          </summary>
          <div ref={place} className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/70 pt-3" />
          <p className="mt-2.5 text-xs text-muted">{opponentsNote(session.opts)}</p>
        </details>
      )}

      {many && (
        <details ref={gameRef} className="min-w-0 flex-1 basis-72 panel px-3.5 py-2 text-sm open:basis-full">
          <summary className="cursor-pointer font-medium text-text/95">Game</summary>
          <div className="mt-3 space-y-2 border-t border-border/70 pt-3">
            <p className="text-xs text-muted">{opponentsNote(session.opts)} Some fields apply at one table only.</p>
            <div ref={place} />
          </div>
        </details>
      )}
      </div>
      {createPortal(setup, home)}

      {snap.keptRead && (
        <p role="status" className="text-sm text-warn">
          {keptNote(snap.keptRead)}
        </p>
      )}
      {snap.pfSolve && session.opts.pfSolve && pfSolvable(session.players, session.stack, session.opts) && <PfSolveLine s={snap.pfSolve} />}

      {/* (while a link is being asked about, a key answers that, not the table) */}
      <div ref={tableRef} className="scroll-mt-14">
        {many ? <MultiTables room={room} snap={snap} active={active && !asking} pressRef={pressRef} side={score} /> : <OneTable room={room} snap={snap} active={active && !asking} side={score} />}
      </div>

      {/* (past sessions are History's: one link there, not a second list) */}
      <p className="px-1 text-xs">
        <Link to="/history" className="text-muted underline hover:text-text">
          All sessions →
        </Link>
      </p>
    </div>
  );
}

/** The options in the order shown, each with its place in the answer's own list and the key drawn on it. */
const keyed = <A extends { action: string; amount_bb?: number | null }>(opts: readonly A[], mine: Bindings) => {
  const order = shownOrder(opts);
  const hints = keyHints(order.map((k) => opts[k]!.action), mine);
  return order.map((k, i) => [opts[k]!, k, hints[i]!] as const);
};

/** Today's page, one table: the seats and board, your move, your last decision, the hand's log and your decisions. */
function OneTable({ room, snap, active, side }: { room: Room; snap: RoomSnapshot; active: boolean; side: ReactNode }) {
  const { session, tables, kept } = snap;
  const { hand, answer, failed, error, last, lastRange, passing, stalled } = tables[0]!;
  const shown = answer && gradedOn(hand, answer);
  const [rangeLook, setRangeLook] = useState<RangeLook>("mix");
  const [retrying, setRetrying] = useState(false);
  const retry = useMemo(() => ({ getClient: room.retryClient, onOpen: setRetrying }), [room]);
  useEffect(() => {
    room.setOver("retry", retrying);
    return () => room.setOver("retry", false);
  }, [room, retrying]);
  const keepAll = useSettings((s) => s.keepHands);
  const setSettings = useSettings((s) => s.set);

  const sim = useMemo(() => simOf(hand), [hand]);
  const phase = useMemo(() => phaseOf(hand, sim), [hand, sim]);
  useHandSounds(hand, passing);
  // an opponent's move under way, or your preflop played for you in a drill; what stopped it, said by seat
  const moving = phase.kind === "villain" || phase.kind === "auto" ? phase : null;
  const alert = error ?? (failed && moving ? `${seatLabel(moving.seat, hand.players)}'s move failed: ${failed}` : null);
  // (one spot of one hand: a hint or a Reveal's table goes as the hand moves on)
  const spotKey = `${hand.seed}|${hand.n}|${hand.shown}|${hand.decisions.length}`;
  // check/fold set ahead (while an opponent thinks, or your answer is on its way): at your turn it checks where that's
  // free and folds to a bet, graded as any decision, until the hand ends or it's turned off. One table's, for this hand
  const handKey = `${hand.seed}|${hand.n}`;
  const [aheadFor, setAheadFor] = useState<string | null>(null);
  const ahead = aheadFor === handKey;
  const live = !hand.result && phase.kind !== "over" && !passing;
  // (answered by frequency, ways.ts: your options are MixForm's, with the keys passed to it, and no pick is set ahead)
  const mixing = asksMix(session.opts, tables.length);
  const mixKeys = useRef<MixKeys | null>(null);
  const canAhead = live && !mixing && !(phase.kind === "hero" && (answer || failed));
  const playedAhead = useRef<string | null>(null);
  useEffect(() => {
    if (!ahead || phase.kind !== "hero" || !answer || retrying || playedAhead.current === spotKey) return;
    const i = aheadOption(optionsAt(hand, answer, sim).map((a) => a.action));
    if (i < 0) return;
    playedAhead.current = spotKey;
    room.choose(i);
  }, [ahead, phase.kind, answer, retrying, spotKey, hand, sim, room]);
  // your range beside the table: at your turn, this spot's (its strategy kept back until you act or reveal); between your
  // turns, your last decision's in this hand
  const here = phase.kind === "hero" && shown ? rangeAt(hand, shown.data, shown.provenance, sim) : null;
  const range = phase.kind === "hero" && shown ? here : acted(hand) ? lastRange : null;
  const rangeProv = here ? (modelled(hand, shown!.provenance) ?? shown!.provenance) : range ? (last?.provenance ?? null) : null;
  const rangeEmpty =
    phase.kind === "hero" && shown
      ? shown.provenance?.source === "rules" || shown.provenance?.source === "equity"
        ? "No range here: this spot's answer is from betting rules or an equity estimate, which keep none."
        : "No range here: this spot's answer has no hand-by-hand grid."
      : phase.kind === "hero" && !failed
        ? "Waiting for this spot's answer…"
        : "Shows at your turn.";

  // keys (keys.ts): 1–9, F, C/X, R/B, A your options; Enter, Space or N the next hand, O runs it out, K keeps the hand in
  // Analyze; G the last decision's range; H and Shift+H are HintReveal's. None under an open retry, whose options look
  // the same and whose press must not play a move here
  const keyable = active && !retrying;
  const bound = useBindings();
  useHandKeys(keyable, (e, tag) => {
    const k = e.key.toLowerCase();
    if (k === "g" && range) return setRangeLook((l) => (l === "mix" ? "weight" : "mix"));
    if (k === "f" && canAhead) return setAheadFor(ahead ? null : handKey);
    if (phase.kind === "hero" && answer && mixing) return mixKeys.current?.(e, tag);
    if (phase.kind === "hero" && answer) {
      const opts = optionsAt(hand, answer, sim);
      const order = shownOrder(opts);
      const i = optionFromKey(e.key, order.map((k) => opts[k]!.action));
      if (i >= 0) room.choose(order[i]!);
    } else if (hand.result && !passing && (phase.kind === "over" || hand.run)) {
      // (Enter or Space on a focused button or link is that control's own)
      if (isNextKey(e.key)) {
        if (k !== "n" && /^(BUTTON|A|SUMMARY)$/.test(tag)) return;
        e.preventDefault();
        room.nextHand();
      } else if (k === "o" && runKind(hand, sim)) room.runOut();
      else if (k === "k" && !stalled && (kept?.key !== keyOf(session, hand) || kept.st === "error")) room.keep();
    }
  });
  // once the hand is over, the next one is a key away
  const nextRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (hand.result && active && !passing) nextRef.current?.focus({ preventScroll: true });
  }, [hand.result, active, passing]);

  // (wide: the table, your move and how it graded on the left, the score and your range on the right; narrow: one under
  // the other)
  const heroKeyed = phase.kind === "hero" && answer && !mixing ? keyed(optionsAt(hand, answer, sim), bound) : [];
  const heroColors = heroKeyed.length > 0 ? actionColors(heroKeyed.map(([a]) => a.action)) : [];
  return (
    <div className="space-y-4 lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start lg:gap-5 lg:space-y-0">
      <div className="min-w-0 space-y-4">
        <section
          aria-label="Table"
          className={`space-y-4 panel bg-[radial-gradient(ellipse_at_top,color-mix(in_srgb,var(--color-accent)_6%,transparent)_0%,transparent_65%)] p-4 ${passing ? "opacity-60" : ""}`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <div role="group" aria-label="Board" className="flex gap-1.5">
              {hand.board.map((c, i) =>
                i < boardShown(hand) ? (
                  <PlayingCard key={i} card={c} />
                ) : (
                  <span key={i} aria-hidden className="inline-block h-11 w-8 shrink-0 rounded-md border border-border/60 bg-bg/45" />
                ),
              )}
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-surface-2 px-3 py-1 text-sm">
              <span className="text-xs text-muted">Pot</span>
              <span className="font-mono font-semibold tabular-nums">{fmt(sim.pot)}bb</span>
            </div>
            <span className="flex-1" />
            <span className="text-xs text-muted">
              Hand {hand.n + 1} · {hand.players === 2 ? "heads-up" : `${hand.players}-max`} · {hand.stack}bb
              {hand.ante ? ` · ante ${hand.ante}` : ""}
              {hand.straddle ? " · straddle" : ""}
              {hand.pushFold ? " · push/fold" : ""}
              {hand.tournament ? ` · ${gameLabel(hand.tournament)}` : ""}
              {hand.exploit ? ` · exploiting ${assumedWords(hand.exploit)}` : ""}
              {hand.opponents === "loose" ? " · more action" : hand.opponents === "live" ? " · live opponents" : ""}
              {hand.rake ? ` · rake ${hand.rake.pct}%${hand.rake.cap ? ` (cap ${hand.rake.cap}bb)` : ""}` : ""}
              {hand.sizes ? ` · your sizes: ${describeSetup({ sizes: hand.sizes }).join(", ")}` : ""}
            </span>
          </div>
          <ul
            className={`grid gap-2.5 ${
              hand.players <= 2
                ? "grid-cols-2"
                : hand.players === 3
                  ? "grid-cols-3"
                  : hand.players <= 4
                    ? "grid-cols-2 sm:grid-cols-4"
                    : hand.players <= 6
                      ? "grid-cols-3 sm:grid-cols-6"
                      : hand.players <= 8
                        ? "grid-cols-2 sm:grid-cols-4"
                        : "grid-cols-3 sm:grid-cols-5"
            }`}
          >
            {seatsOf(hand.players).map((p) => (
              <SeatView key={p} hand={hand} sim={sim} p={p} />
            ))}
          </ul>
          <HandLine hand={hand} />
          {hand.stacks && !hand.tournament && <Carried hand={hand} sim={sim} onReset={() => room.nextHand(true)} />}
          {hand.tournament && playsOn(session.opts) && <PlayedOut hand={hand} sim={sim} onRestart={() => room.nextHand(true)} />}
        </section>

        <section aria-label="Your move" className="space-y-3 panel p-4">
          {alert && (
            <div role="alert" className="rounded border border-danger/40 bg-danger/10 px-2 py-1 text-sm text-danger">
              {alert}{" "}
              {moving && (
                <button type="button" className="underline" onClick={() => room.retry()}>
                  Try again
                </button>
              )}
              {moving && failed && (
                // (their move, not yours: it goes in the hand's line and never in your decisions)
                <button type="button" className="ml-3 underline" onClick={() => room.playOn()}>
                  Play on: {seatLabel(moving.seat, hand.players)} checks or calls (not a solve)
                </button>
              )}
            </div>
          )}
          {passing && <Looking passed={session.passed ?? 0} />}
          {!passing && <PlayedForYou hand={hand} />}
          {seeking(hand) && !alert && !passing && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted">
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />
              Dealing {potLabel(hand.pot!)}: the preflop is played for you
              {hand.tries ? ` (deal ${hand.tries + 1})` : ""}…
            </p>
          )}
          {phase.kind === "villain" && !alert && !passing && !seeking(hand) && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted">
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />
              {seatLabel(phase.seat, hand.players)} is thinking…
            </p>
          )}
          {phase.kind === "deal" && !passing && <p className="text-sm text-muted">Dealing the {phase.street}…</p>}
          {canAhead && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <button
                type="button"
                aria-pressed={ahead}
                aria-keyshortcuts={keyable ? ariaKeys("fold", bound) : undefined}
                onClick={() => setAheadFor(ahead ? null : handKey)}
                className={`rounded-md border px-3 py-1 ${ahead ? "border-accent bg-accent/15 text-text" : "border-border bg-surface-2 text-muted hover:bg-surface-3 hover:text-text"}`}
              >
                <span aria-hidden className="mr-1.5 text-xs text-faint">
                  {keyFor("fold", bound)}
                </span>
                Check/fold
              </button>
              <span className="text-xs text-muted">
                {ahead ? "On: at your turn this checks when it's free and folds to a bet, graded as usual." : "Set it now, so you needn't wait for your turn."}
              </span>
            </div>
          )}
          {phase.kind === "hero" && !answer && !failed && !passing && (
            <p role="status" className="flex items-center gap-2 text-sm">
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />
              {answering(sim, hand)}…
            </p>
          )}
          {phase.kind === "hero" && answer && snap.clock && !hand.revealed && <ClockLine key={`clock|${spotKey}`} room={room} clock={snap.clock} />}
          {phase.kind === "hero" && answer && mixing && <MixForm key={`mix|${spotKey}`} options={optionsAt(hand, answer, sim)} keysRef={mixKeys} onAnswer={(f) => room.answerMix(f)} />}
          {phase.kind === "hero" && answer && !mixing && session.opts.rng && <YourNumber n={rollAt(hand)} to={session.opts.rng} />}
          {phase.kind === "hero" && answer && !mixing && (
            <div role="group" aria-label="Your options" className="flex flex-wrap gap-2">
              {heroKeyed.map(([a, k, hint], idx) => (
                <button
                  key={a.action}
                  type="button"
                  onClick={() => room.choose(k)}
                  className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-3.5 py-2 text-sm font-medium transition-colors hover:border-control hover:bg-surface-3"
                >
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: heroColors[idx] }} />
                  <KeyCap>{hint}</KeyCap>
                  <span>{optionLabel(a.action, a.amount_bb)}</span>
                </button>
              ))}
            </div>
          )}
          {phase.kind === "hero" && !passing && (
            <HintReveal
              key={spotKey}
              keys={keyable}
              hint={() => handHint(hand, sim)}
              source={HINT_SOURCE}
              onReveal={answer ? () => room.reveal() : null}
              revealed={
                hand.revealed && answer ? (
                  <RevealedMix mix={mixOf(shown!.data)} provenance={modelled(hand, shown!.provenance) ?? shown!.provenance} labelOf={(a) => optionLabel(a.action, a.amount)} note={`${shown!.pfWhy ? `${shown!.provenance?.source === "limped-solve" ? "Multiway solve's answer, not the preflop solve's" : "Chart's answer, not the solve's"}: ${shown!.pfWhy} ` : ""}${REVEAL_NOTE}`} />
                ) : null
              }
            />
          )}
          {phase.kind === "hero" && failed && (
            <div className="space-y-2 text-sm">
              <p role="alert" className="text-danger">
                No answer to grade this spot against: {failed}{" "}
                <button type="button" className="underline" onClick={() => room.retry()}>
                  Ask again
                </button>
              </p>
              <FallbackMoves hand={hand} onMove={(a) => room.ungraded(a)} />
            </div>
          )}
          {hand.result && !passing && (phase.kind === "over" || hand.run) && (
            <div className="flex flex-wrap items-center gap-3">
              {stalled && <p className="basis-full text-sm text-warn">{HUNT_STOPPED}</p>}
              <p role="status" className="text-sm">
                {hand.result.folded
                  ? "You folded"
                  : hand.result.cut
                    ? hand.pushFold
                      ? "You see the flop: a push/fold hand stops here"
                      : "You see the flop: preflop only, the hand stops here"
                    : hand.result.net > 0
                      ? "You won"
                      : hand.result.net < 0
                        ? "You lost"
                        : "You broke even"}
                {hand.result.net !== 0 && (
                  <span className="font-mono">
                    {hand.result.folded ? " · −" : " "}
                    {fmt(Math.abs(hand.result.net))}bb
                  </span>
                )}
                {hand.result.says && <span className="text-muted"> · {hand.result.says}</span>}
                <RunText hand={hand} sim={sim} />
              </p>
              {readWords(hand) && <p className="basis-full text-xs text-muted">{readWords(hand)}</p>}
              {runKind(hand, sim) && (
                <button
                  type="button"
                  onClick={() => room.runOut()}
                  title={
                    runKind(hand, sim) === "played"
                      ? "Others play on; your result stays"
                      : "Show all cards"
                  }
                  className="btn-secondary"
                >
                  {runKind(hand, sim) === "played" ? "Run it out" : "Show hands"}
                  <KeyName id="runout" />
                </button>
              )}
              <button ref={nextRef} type="button" onClick={() => room.nextHand()} className="btn-primary">
                Next hand
                <KeyName id="next" />
              </button>
              {!stalled && (
                <KeepHand
                  kept={kept?.key === keyOf(session, hand) ? kept : null}
                  all={keepAll}
                  onKeep={() => room.keep()}
                  onAll={(all) => {
                    setSettings({ keepHands: all });
                    if (all && kept?.key !== keyOf(session, hand)) room.keep();
                  }}
                />
              )}
              {!stalled && <HandPicture key={`picture|${hand.seed}|${hand.n}`} of={{ kind: "practice", hand }} />}
            </div>
          )}
        </section>

        {/* (how your last decision graded, right under where you made it; then your recent decisions, folded to a line) */}
        {last && <DecisionView d={last} players={hand.players} spot={session.review.find((e) => e.d === last)} />}
        {session.review.length > 0 && <ReviewMistakes review={session.review} retry={retry} />}
      </div>

      {/* (the score and your range, pinned beside the table on a wide window) */}
      <aside aria-label="Your results" className="min-w-0 space-y-3 lg:sticky lg:top-16">
        {side}
        <SpotRange
          key={range ? `${spotKey}|${range.label}|${range.cls}` : "none"}
          r={range}
          provenance={rangeProv}
          strategy={!here || !!hand.revealed}
          look={rangeLook}
          onLook={setRangeLook}
          empty={rangeEmpty}
        />
      </aside>
    </div>
  );
}

const aboutMin = (secs: number) => (secs < 90 ? `${Math.max(5, Math.round(secs / 5) * 5)} s` : `${Math.round(secs / 60)} min`);

/** Where the session's preflop solve run in this browser stands (room.ts `pfSolve`, grading/pfDemand.ts): what grades
 * your preflop until it's done, and why where it can't be. */
function PfSolveLine({ s }: { s: PfDemandStatus }) {
  const said =
    s.state === "solving"
      ? `Solving this game\u2019s preflop in this browser for the grade (${s.label}): ${Math.round(s.fraction * 100)}%, ${aboutMin(s.secs)} in${s.estimate > 0 ? ` of about ${aboutMin(s.estimate)}` : ""}. Until it\u2019s done your preflop is graded by the charts; it\u2019s kept in this browser for next time.`
      : s.state === "ready"
        ? `This game\u2019s preflop is solved in this browser (${s.label}): your preflop decisions are graded by it, by EV, where it holds the spot. The class-level model, not a full solve.`
        : `This game\u2019s preflop wasn\u2019t solved${s.why ? `: ${s.why}` : ""}. Your preflop is graded by the charts.`;
  return (
    <p role="status" aria-label="Preflop solve" className="text-xs text-muted">
      {said}
    </p>
  );
}
