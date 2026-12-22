// The parts of Practice's full hands: the score, a seat, chips carried, your moves where a spot has no answer, your
// last decision and your range at it, the hand's log, keeping a hand, and Review mistakes with stepping back through
// your decisions. Each draws what it's given: the hand and the session stay with the page. And the keys' rules, which
// each view of the hand keeps.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { PlayingCard } from "@/components/PlayingCard";
import { ProvenanceBadge } from "@/components/ProvenanceBadge";
import { VerdictTag } from "@/components/VerdictTag";
import { actionFills, bb, pct } from "@/components/actions";
import { ActionLegend, RangeMatrix } from "@/components/RangeMatrix";
import { cellWays, GRADE_WAYS, sourcesText, WAY_HEADS, wayFigures } from "@/features/history/history";
import { CAPPED_WORDS, lossWords, SCORE_LOSS_WORDS, whoOf, whyText } from "@/grading/grade";
import { seatLabel } from "@/poker/seats";
import { behind, legal, STREETS, type Move, type Sim } from "@/poker/table";
import type { GetClient } from "@/features/review/retry";
import { describe as describeProvenance, evUnit, sourceLabel } from "@/solver/provenance";
import type { Provenance, StopCost } from "@/solver/types";
import { useSettings } from "@/state/settings";
import { ASK_AHEAD, meterLine, type AheadMeter } from "./ahead";
import { reviewedText } from "./copyForAi";
import { ExplainButton } from "@/explain/ExplainButton";
import { fromReviewed } from "@/explain/request";
import { exploitNote } from "./exploit";

const many = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
import { takenByField } from "./keys";
import { pfWords } from "./pfGrade";
import { keyHeard } from "@/features/shortcuts/useShortcuts";
import { CopyForAi, KeyName, MixTable, REVEAL_NOTE } from "./HintReveal";
import { chipsAfter, optionLabel, runEnd, sayMove, setupOf, shownCards, simOf, type Decision, type HandTournament, type PracticeHand, type RangeAt } from "./practice";
import { RECHECK_WORDS, recheckLine, recheckNote, recheckWords, type RecheckStatus } from "./recheck";
import { mistakes, recent, type Reviewed } from "./review";
import { LEVEL_HANDS, leftOf, levelOf } from "./tournamentPlay";
import { sessionUnit, type Kept, type PracticeSession } from "./session";
import { retrySpot, SessionRetry } from "./SessionRetry";
import { autoWords, gradedByWords, MIX_EV_RULE, MIX_RULE, mixLossText, mixRead, mixScoreText, mixSums, rollHint, rollRead, timeoutWords, type Roll } from "./ways";

export const fmt = (x: number) => String(Math.round(x * 100) / 100);
export { optionLabel };
export const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${fmt(Math.abs(x))}`;

/** A key as the handlers know it: the default one of the action it's bound to (features/shortcuts). */
export type HandKey = { key: string; preventDefault: () => void };

/** Keys for a view of the hand while its tab is shown, `tag` being what's focused (the latest handler, read through a ref:
 * the listener stays, and it's set as the page commits, so a key pressed once the new options show never reaches the last
 * spot's handler). A held key doesn't repeat into the next spot; a modifier, or typing in a field, is someone else's
 * (keys.ts `takenByField`). */
export function useHandKeys(active: boolean, onKey: (e: HandKey, tag: string) => void): void {
  const handler = useRef(onKey);
  useLayoutEffect(() => {
    handler.current = onKey;
  });
  useEffect(() => {
    if (!active) return;
    const on = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName ?? "";
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || takenByField(e)) return;
      handler.current({ key: keyHeard(e, "practice"), preventDefault: () => e.preventDefault() }, tag);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [active]);
}

/** The finished hand kept in Analyze (graded there as an imported hand), or a button to keep it; and keeping
 * every hand. */
export function KeepHand({ kept, all, onKeep, onAll }: { kept: Kept | null; all: boolean; onKeep: () => void; onAll: (all: boolean) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      {kept?.st === "kept" ? (
        <p aria-live="polite">
          {kept.had ? "Already kept" : "Kept"} in Analyze ·{" "}
          <Link to={`/analyze?hand=${encodeURIComponent(kept.id)}`} className="underline">
            Open it there
          </Link>
        </p>
      ) : (
        <button
          type="button"
          disabled={kept?.st === "saving"}
          onClick={onKeep}
          className="btn-secondary disabled:opacity-50"
        >
          {kept?.st === "saving" ? "Keeping…" : "Keep in Analyze"}
          <KeyName id="keep" />
        </button>
      )}
      {kept?.st === "error" && (
        <p role="alert" className="text-danger">
          Not kept: {kept.message}
        </p>
      )}
      <label className="flex items-center gap-1.5 text-muted">
        <input type="checkbox" checked={all} onChange={(e) => onAll(e.target.checked)} />
        Keep every hand
      </label>
    </div>
  );
}

/** What a tournament session's numbers are, under its score. */
export const tournamentNote = (t: Pick<HandTournament, "model">) =>
  t.model === "icm"
    ? "Tournament, ICM: EVs in chips of prize equity, kept apart."
    : "Tournament, chip EV: EVs in bb of chips, kept apart.";

/** A grade with no EV, in words: what it went by, and why there's none. */
export function byFrequency(p: Provenance | null | undefined): string {
  if (p?.source === "library-turn") return "Graded by frequency: no EV stored.";
  if (p?.source === "push-fold") return "Graded by push/fold frequency: no EVs.";
  if (p?.source === "limped-solve") return "Graded by the multiway solve's frequency: an action here has no EV.";
  if (p?.evIn === "chips") return "Graded by frequency: rule EVs are chips, not prize equity.";
  return "Graded by chart frequency: charts have no EVs.";
}

/** The score in one line, and what it rests on folded under it (the sources it was graded against on the fold's own line;
 * how the two ways of grading preflop split, the game's notes and `children`, the ask-ahead meter, inside): the numbers stay
 * on the first screen beside the table, and where they come from is a line under them. */
export function ScoreStrip({ session, acc, loss, lossPct, recheck, children }: { session: PracticeSession; acc: number; loss: number | null; lossPct: number | null; recheck?: RecheckStatus; children?: ReactNode }) {
  const s = session.score;
  // (graded more than one way, a single rate or EV figure would add unlike things: each way gets its own, as in History)
  const ways = cellWays(Object.values(session.cells ?? {}));
  const split = GRADE_WAYS.filter((w) => ways[w]);
  // (`line`: a way's figures take a line of their own, under their label where the two don't fit beside each other)
  const item = (label: string, value: string, line = false) => (
    <div className={line ? "col-span-full flex flex-wrap items-baseline justify-between gap-x-2 border-t border-border/60 pt-2" : "space-y-0.5"}>
      <div className="whitespace-nowrap text-[11px] font-medium text-muted">{label}</div>
      <div className={`font-mono font-semibold tabular-nums ${line ? "text-[0.8125rem]" : "text-sm"}`}>{value}</div>
    </div>
  );
  const mixes = mixSums(session.mixes);
  const notes = [
    (mixes.solved || mixes.unsolved) && `Mixes scored against: ${sourcesText(Object.fromEntries(Object.entries(session.mixes!).map(([k, c]) => [k, c.n])))}. ${MIX_RULE} ${MIX_EV_RULE} No grade counts them.`,
    session.opts.pfSolve && pfWords(session.cells),
    session.opts.tournament && tournamentNote(session.opts.tournament),
    session.opts.exploit && exploitNote(session.opts.exploit),
    session.opts.exploit && !!session.read?.off && `${many(session.read.off, "hand")} left out of Net against the profile.`,
    !!session.rolls && `You took the action your number pointed to at ${session.rolls.hit} of ${many(session.rolls.n, "graded decision")}. No grade goes by the number.`,
    !!session.timeouts && `${timeoutWords(session.timeouts)}: checked or folded for you, and in no grade, total or streak.`,
    !!session.auto && `${autoWords(session.auto, session.passed ?? 0)}: in no grade, total or streak${session.passed ? ", and those hands aren't counted" : ""}.`,
    !!session.revealed && `${session.revealed} revealed decision${session.revealed === 1 ? "" : "s"} not graded.`,
    s.ne > 0 && SCORE_LOSS_WORDS,
    !!recheck && (recheck.on || recheck.done > 0 || recheck.failed > 0) && RECHECK_WORDS,
  ].filter((x): x is string => !!x);
  const rechecking = recheck && recheckLine(recheck);
  return (
    <section aria-label="Score" className="space-y-3 panel p-3.5 text-sm">
      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3 lg:grid-cols-2">
        {item("Hands", String(session.hands))}
        {item("Decisions graded", String(s.n))}
        {split.length > 1 ? (
          split.map((w) => <Fragment key={w}>{item(WAY_HEADS[w], wayFigures(w, ways[w]!, sessionUnit(session.opts)), true)}</Fragment>)
        ) : (
          <>
            {item("Best or correct", s.n ? pct(acc, 0) : "–")}
            {item("EV lost per decision", loss == null ? "–" : `${bb(loss)}${sessionUnit(session.opts)} · ${lossPct!.toFixed(1)}% pot`)}
          </>
        )}
        {item("Streak", `${s.streak} (best ${s.best})`)}
        {mixes.solved && item("Mix score", mixScoreText(mixes.solved))}
        {mixes.unsolved && item("Mix score, not a solve", mixScoreText(mixes.unsolved))}
        {!!mixes.solved?.ne && item("EV lost per mix", mixLossText(mixes.solved, sessionUnit(session.opts)))}
        {!!session.timeouts && item("Out of time", String(session.timeouts))}
        {!!session.auto && item("Played for you", String(session.auto))}
        {session.rolls && item("By your number", `${session.rolls.hit} of ${session.rolls.n}`)}
        {!session.opts.preflopOnly && !session.opts.tournament && !session.opts.exploit && item("Net", `${signed(session.net)}bb`)}
        {session.opts.exploit && item("Net against the profile", session.read?.hands ? `${signed(session.read.net)}bb · ${many(session.read.hands, "hand")}` : "–")}
      </div>
      {/* (always there and one line high, so nothing under it moves as the first grade or look-ahead comes in) */}
      <details className="border-t border-border/70 pt-2.5 text-xs text-muted">
        <summary className="cursor-pointer transition-colors hover:text-text">
          {s.n > 0 ? `Graded against: ${sourcesText(session.sources)}` : "Nothing graded yet"}
          {rechecking && <span role="status"> · {rechecking}</span>}
        </summary>
        <div className="mt-1.5 space-y-1">
          {notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
          {children}
        </div>
      </details>
    </section>
  );
}

/** Asking ahead, by the mode picker: a wrong guess has to be taken back, so a browser where a stop would end the solver
 * can't have it, and says so in words, as a phone has no tooltip. Nor can a page where a stop has ended one (`restarts`).
 * The box gives focus back once set: on it the page's keys don't work. */
export function AskAhead({ stopCost, restarts }: { stopCost: StopCost | null; restarts: number }) {
  const saved = useSettings((s) => s.askAhead);
  const set = useSettings((s) => s.set);
  const kills = stopCost === "kills";
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-sm">
      <label
        className="flex items-center gap-1.5"
        title="Solve likely next spots while you think"
      >
        <input
          type="checkbox"
          aria-label="Ask ahead"
          checked={!kills && (saved ?? ASK_AHEAD)}
          disabled={kills}
          onChange={(e) => {
            set({ askAhead: e.target.checked });
            e.currentTarget.blur();
          }}
        />
        <span className="text-muted">Ask ahead</span>
      </label>
      {kills && <span className="text-xs text-muted">Off: this browser can&rsquo;t stop a solve.</span>}
      {!kills && restarts > 0 && <span className="text-xs text-muted">Off: the solver had to restart.</span>}
    </div>
  );
}

/** How asking ahead has gone, under the score, once it has run: since the Room began, which is this page opening, as it
 * isn't kept with the session and New session leaves it. While it's on its room is kept, a phone's being three lines, or the
 * page would move as the first look-ahead goes out, just as the options you're about to press have come up. */
export function AheadLine({ on, meter }: { on: boolean; meter: AheadMeter }) {
  if (!on && !meter.asked) return null;
  return meter.asked > 0 ? <p>Asking ahead: {meterLine(meter)}</p> : null;
}

function RetryOpener({ back, onClick }: { back: boolean; onClick: () => void }) {
  const b = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (back) b.current?.focus();
  }, [back]);
  return (
    <button ref={b} type="button" onClick={onClick} className="btn-secondary">
      Retry this decision
    </button>
  );
}

/** Your decisions this session (review.ts): the last few, newest first, or your biggest mistakes once asked for,
 * each opening its spot and verdict. `retry`, at one table: Previous and Later step through all of them, and any can be
 * retried; `onOpen` says when a retry is open, as the table's keys would play a real move under it. */
/** One entry of the list and another for the same decision: its hand, table, street, Study line and move (the move made,
 * not the answer's name for it, which a re-check's answer can name otherwise). */
const sameSpot = (a: Reviewed, b: Reviewed) =>
  a.n === b.n && a.table === b.table && a.d.street === b.d.street && a.d.study === b.d.study && a.d.move.action === b.d.move.action && Math.abs((a.d.move.to ?? 0) - (b.d.move.to ?? 0)) < 1e-6;

export function ReviewMistakes({ review, retry }: { review: Reviewed[]; retry?: { getClient: GetClient; onOpen: (open: boolean) => void } }) {
  // (folded to one quiet line until opened: the table and your range come first)
  const [unfolded, setUnfolded] = useState(false);
  const [open, setOpen] = useState(false);
  // (the one open, by itself: the list moves on past REVIEW_KEEP)
  const [pick, setPick] = useState<Reviewed | null>(null);
  const [retrying, setRetrying] = useState<Reviewed | null>(null);
  // the one a retry was just closed on: its button takes the keyboard back
  const [closed, setClosed] = useState<Reviewed | null>(null);
  const onOpen = retry?.onOpen;
  useEffect(() => {
    onOpen?.(retrying !== null);
    return () => onOpen?.(false);
  }, [retrying, onOpen]);
  // (an entry re-checked at Fast is a new one in the list: what's open stays open as the same spot, now Fast's)
  const now = (x: Reviewed | null) => (x ? (review.find((e) => e === x) ?? review.find((e) => sameSpot(e, x)) ?? x) : null);
  const [picked, retried, back] = [now(pick), now(retrying), now(closed)];
  const bad = mistakes(review);
  const xs = open ? bad : recent(review);
  const at = picked ? review.indexOf(picked) : -1;
  const show = (e: Reviewed | null) => {
    setPick(e);
    setRetrying(null);
  };
  const detail = (e: Reviewed) => (
    <div className="space-y-2 pl-2">
      <p className="flex flex-wrap items-center gap-1 text-muted">
        {seatLabel(e.seat, e.players)}
        {e.board.length > 0 && (
          <>
            {" · "}
            {e.board.map((c) => (
              <PlayingCard key={c} card={c} size="sm" />
            ))}
          </>
        )}
        {` · ${e.line}`}
      </p>
      <DecisionView d={e.d} players={e.players} title={e.table ? `Table ${e.table}, hand ${e.n}, ${e.d.street}` : `Hand ${e.n}, ${e.d.street}`} spot={e} />
      {retry &&
        (retried === e ? (
          // (keyed by what the grade stands on too: a re-check landing under an open retry starts it again, asked at Fast, as a
          // pick graded on Quick's answer would sit beside Fast's grade)
          <SessionRetry key={`${e.n}|${e.d.study}|${e.d.provenance?.mode ?? ""}|${e.d.quick ? "rechecked" : ""}`} e={e} getClient={retry.getClient} onClose={() => {
            setRetrying(null);
            setClosed(e);
          }} />
        ) : retrySpot(e) ? (
          <RetryOpener back={back === e} onClick={() => setRetrying(e)} />
        ) : (
          <p className="text-xs text-muted">Can&rsquo;t retry: spot not kept.</p>
        ))}
    </div>
  );
  return (
    <section aria-label="Your decisions" className="text-sm">
      <details open={unfolded} onToggle={(e) => setUnfolded(e.currentTarget.open)}>
        <summary className="cursor-pointer px-1 text-xs text-muted hover:text-text">
          Recent decisions · {many(review.length, "decision")}
          {bad.length > 0 ? ` · ${many(bad.length, "mistake")}` : ""}
        </summary>
        <div className="mt-2 space-y-2 panel p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">
          {open ? (
            <>
              Your biggest mistakes <span className="text-muted">· last {review.length} decisions</span>
            </>
          ) : (
            "Recent decisions"
          )}
        </h2>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${open ? "Hide" : "Review"} mistakes${bad.length ? ` (${bad.length})` : ""}`}
          onClick={() => setOpen(!open)}
          className="rounded-md border border-border px-3 py-1.5 hover:bg-surface-2"
        >
          {open ? "Hide mistakes" : "Review mistakes"}
          {bad.length > 0 && <span className="ml-2 rounded-full bg-surface-3 px-1.5 font-mono text-xs">{bad.length}</span>}
        </button>
      </div>
      <Link to="/progress" className="text-xs underline">
        All mistakes in Review
      </Link>
      {retry && (
        <div role="group" aria-label="Step through your decisions" className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={at === 0} onClick={() => show(review[at < 0 ? review.length - 1 : at - 1] ?? null)} className="rounded-md border border-border px-3 py-1.5 hover:bg-surface-2 disabled:opacity-50">
            Previous
          </button>
          <button type="button" disabled={at < 0 || at === review.length - 1} onClick={() => show(review[at + 1] ?? null)} className="rounded-md border border-border px-3 py-1.5 hover:bg-surface-2 disabled:opacity-50">
            Later
          </button>
          <span className="text-xs text-muted">{at >= 0 ? `Decision ${at + 1} of ${review.length}` : `Last ${review.length} graded decision${review.length === 1 ? "" : "s"}`}</span>
        </div>
      )}
      {picked && !xs.some((x) => x.e === picked) && detail(picked)}
      {xs.length === 0 ? (
        <p className="text-muted">No mistakes in your last {review.length} decisions so far.</p>
      ) : (
        <ul className="space-y-1">
          {xs.map(({ e, i }) => {
            const g = e.d.grade!;
            const p = e.d.provenance;
            return (
              <li key={i} className="space-y-2">
                <button
                  type="button"
                  aria-expanded={picked === e}
                  onClick={() => show(picked === e ? null : e)}
                  className={`flex w-full flex-wrap items-center gap-2 rounded-md border px-2 py-1 text-left hover:bg-surface-2 ${picked === e ? "border-accent" : "border-border"}`}
                >
                  <span className="font-mono text-xs text-muted">
                    {e.table ? `Table ${e.table} · ` : ""}Hand {e.n} · {e.d.street}
                  </span>
                  <span className="flex gap-0.5">
                    {e.hole.map((c) => (
                      <PlayingCard key={c} card={c} size="sm" />
                    ))}
                  </span>
                  <span className="font-mono">{e.d.chose}</span>
                  <VerdictTag v={g.verdict} />
                  {recheckWords(e.d) && <span className="text-xs text-muted">{recheckWords(e.d)}</span>}
                  <span className="font-mono text-xs">{g.byEv ? (g.loss > 0.005 ? `${bb(g.loss)}${evUnit(p)} lost${g.ok ? " (not counted)" : ""}` : "no EV lost") : `played ${pct(e.d.mix[g.a]?.freq ?? 0)}`}</span>
                  {p && (
                    <span className="text-xs text-muted" title={describeProvenance(p)}>
                      {p.approximate && "≈ "}
                      {sourceLabel(p.source)}
                    </span>
                  )}
                </button>
                {picked === e && detail(e)}
              </li>
            );
          })}
        </ul>
      )}
        </div>
      </details>
    </section>
  );
}

/** After your fold: the run-out under way, or how it ended (your result stays as at your fold). */
export function RunText({ hand, sim }: { hand: PracticeHand; sim: Sim }) {
  if (hand.run !== "played") return null;
  const end = runEnd(hand, sim);
  const who = (p: string) => seatLabel(p, hand.players);
  return (
    <span className="text-muted">
      {" · "}
      {!end ? "running it out…" : end.says ? `run out: ${end.says}` : `run out: ${end.winners.map(who).join(" and ")} took the pot`}
    </span>
  );
}

/** Chips carried: your stack as the hand started (and as it ended), who rebought, and Reset stacks (between hands). */
export function Carried({ hand, sim, onReset }: { hand: PracticeHand; sim: Sim; onReset: () => void }) {
  const start = hand.stacks![hand.hero]!;
  const re = (hand.rebuys ?? []).map((p) => (p === hand.hero ? "you" : seatLabel(p, hand.players)));
  const names = re.length > 2 ? `${re.slice(0, -1).join(", ")} and ${re.at(-1)}` : re.join(" and ");
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
      <span>
        Chips carried: your stack <span className="font-mono text-text">{fmt(start)}bb</span>
        {hand.result && (
          <>
            {" "}
            → <span className="font-mono text-text">{fmt(chipsAfter(hand, sim)[hand.hero]!)}bb</span>
          </>
        )}
        {names && ` · ${names} rebought to ${hand.stack}bb`}
      </span>
      <button
        type="button"
        onClick={onReset}
        disabled={!hand.result}
        title={`Every seat back to ${hand.stack}bb`}
        className="rounded border border-border px-2 py-0.5 hover:bg-surface-2 disabled:opacity-40"
      >
        Reset stacks
      </button>
    </div>
  );
}

/** A tournament played out: the level, the players left and the prizes, your chips, what happened since the last
 * hand, and a way to start it over. */
export function PlayedOut({ hand, sim, onRestart }: { hand: PracticeHand; sim: Sim; onRestart: () => void }) {
  const t = hand.tournament!;
  const left = leftOf(hand.players, t);
  const paid = t.model === "icm" ? (t.payouts?.length ?? 0) : 0;
  const into = (t.played ?? 0) % LEVEL_HANDS;
  return (
    <div className="space-y-1 text-xs text-muted" aria-label="The tournament">
      {!!t.news?.length && (
        <ul aria-live="polite" className="space-y-0.5 text-text">
          {t.news.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          Level {levelOf(t) + 1}, hand {into + 1} of {LEVEL_HANDS} · {left} left{paid ? (paid >= left ? ", all paid" : `, ${paid} paid`) : ""} · your stack{" "}
          <span className="font-mono text-text">{fmt(hand.stacks![hand.hero]!)}bb</span>
          {hand.result && (
            <>
              {" "}
              → <span className="font-mono text-text">{fmt(chipsAfter(hand, sim)[hand.hero]!)}bb</span>
            </>
          )}
          {t.bounty?.format === "mystery" ? (
            <>
              {" "}· mystery envelopes left <span className="font-mono text-text">{t.bounty.envelopes?.length ?? 0}</span>
              {t.bounty.envelopes?.length ? (
                <>
                  {" "}(average <span className="font-mono text-text">{fmt(t.bounty.envelopes.reduce((x, y) => x + y, 0) / t.bounty.envelopes.length)}</span>)
                </>
              ) : null}
              , drawn by you <span className="font-mono text-text">{fmt(t.won ?? 0)}</span>
            </>
          ) : (
            t.bounty && (
              <>
                {" "}· your bounty <span className="font-mono text-text">{fmt(t.bounty.seats[hand.hero] ?? 0)}</span>, bounties collected{" "}
                <span className="font-mono text-text">{fmt(t.won ?? 0)}</span>
              </>
            )
          )}
          </span>
        <button
          type="button"
          onClick={onRestart}
          disabled={!hand.result}
          className="rounded border border-border px-2 py-0.5 hover:bg-surface-2 disabled:opacity-40"
        >
          Start over
        </button>
      </div>
    </div>
  );
}

export function SeatView({ hand, sim, p }: { hand: PracticeHand; sim: Sim; p: string }) {
  const t = setupOf(hand);
  const you = p === hand.hero;
  const folded = !sim.active.has(p);
  const cards = shownCards(hand, p, sim);
  const bet = sim.cur?.bets[p] ?? 0;
  const won = (runEnd(hand, sim) ?? hand.result)?.pays[p];
  const toAct = !hand.result && sim.toAct === p;
  return (
    <li
      aria-label={`${seatLabel(p, hand.players)}${you ? " (you)" : ""}`}
      aria-current={toAct ? "true" : undefined}
      className={`flex flex-col justify-between gap-1.5 rounded-xl border px-2.5 py-2 text-xs transition-colors ${
        toAct
          ? "border-accent bg-surface-2/85 ring-1 ring-accent/35"
          : you
            ? "border-border/90 bg-surface-2/65"
            : "border-border/80 bg-bg/35"
      } ${folded && !you ? "opacity-45" : ""}`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="flex items-center gap-1.5 font-semibold">
          <span>{seatLabel(p, hand.players)}</span>
          {you && <span className="rounded bg-accent/15 px-1 py-0.5 text-[10px] font-semibold text-accent">you</span>}
        </span>
        {/* (once the hand is over, the stack with what it collected: what the next hand starts from) */}
        <span className="font-mono text-muted tabular-nums">{fmt(behind(t, sim, p) + (won ?? 0))}</span>
      </div>
      <div className="flex gap-1">
        {folded && !you && !cards ? (
          <span className="text-muted">folded</span>
        ) : (
          // (your own cards a size up and lifted off the seat, and not dimmed when you fold: you look at them first)
          (cards ?? [null, null]).map((c, i) => <PlayingCard key={i} card={c} size={you ? "lg" : "sm"} raised={you} />)
        )}
      </div>
      <div className="h-4 font-mono tabular-nums">
        {/* (the pot it took, chips in included: the hand's line says what it won or lost over them) */}
        {won ? <span className="font-medium text-accent">collected {fmt(won)}</span> : bet > 0 ? <span className="text-text/90">bet {fmt(bet)}</span> : sim.allin.has(p) && !folded ? <span className="text-warn">all-in</span> : folded && you ? <span className="text-muted">folded</span> : ""}
      </div>
    </li>
  );
}

/** Your random number at this decision (ways.ts), by your options, with how to read it. */
export function YourNumber({ n, to }: Roll) {
  return (
    <p role="status" aria-label="Random number" className="text-xs text-muted">
      Your number <span className="mx-0.5 rounded border border-accent px-1.5 py-0.5 font-mono text-base font-semibold text-text">{n}</span> {rollHint(to)}
    </p>
  );
}

/** A hand going by in a session of close decisions only (ways.ts): what's being looked for, and, not read out at each, how
 * many have gone. */
export function Looking({ passed }: { passed: number }) {
  return (
    <p className="flex items-center gap-2 text-sm text-muted">
      <span aria-hidden className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />
      <span role="status">Looking for a close decision…</span>
      {passed > 0 && <span className="text-xs">{many(passed, "hand")} gone by so far</span>}
    </p>
  );
}

/** Your moves in this hand that were played for you as not close, each with what answered it. */
export function PlayedForYou({ hand }: { hand: PracticeHand }) {
  const moves = hand.decisions.filter((d) => d.auto);
  if (!moves.length) return null;
  return (
    <p className="text-xs text-muted">
      Played for you, as not close: {moves.map((d) => `${d.street} ${optionLabel(d.chose, d.mix.find((a) => a.action === d.chose)?.amount)} (${d.provenance ? sourceLabel(d.provenance.source) : "no source kept"})`).join(", ")}.
    </p>
  );
}

/** Your moves where the spot has no answer: fold, check or call, the smallest bet or raise, all-in (not graded). */
export function FallbackMoves({ hand, onMove }: { hand: PracticeHand; onMove: (a: { action: string; to?: number }) => void }) {
  const sim = simOf(hand);
  const lg = legal(setupOf(hand), sim);
  if (!lg) return null;
  const btn = (label: string, a: { action: string; to?: number }) => (
    <button key={label} type="button" onClick={() => onMove(a)} className="btn-secondary">
      {label}
    </button>
  );
  const facing = lg.toCall > 1e-9;
  return (
    <div role="group" aria-label="Moves without a grade" className="flex flex-wrap items-center gap-2">
      <span className="text-muted">Play on without a grade:</span>
      {facing && btn("fold", { action: "fold" })}
      {btn(facing ? `call ${fmt(lg.toCall)}` : "check", { action: facing ? "call" : "check" })}
      {lg.canRaise && lg.minTo < lg.allInTo && btn(`${facing || (sim.cur?.curBet ?? 0) > 0 ? "raise to" : "bet"} ${fmt(lg.minTo)}`, { action: "raise", to: lg.minTo })}
      {lg.canRaise && btn(`all-in ${fmt(lg.allInTo)}`, { action: "all-in" })}
    </div>
  );
}

/** `spot`: where it was taken, for Copy for AI, on a graded decision. */
// (`players` is no longer read; kept so callers outside Practice stay unchanged)
export function DecisionView({ d, title = "Your last decision", spot, children }: { d: Omit<Decision, "move">; players?: number; title?: string; spot?: Reviewed; children?: ReactNode }) {
  const g = d.grade;
  // (a stored turn keeps no hand's EV, so there's no column of dashes to read as if one had been left out)
  const label = (a: { action: string; amount?: number }) => optionLabel(a.action, a.amount);
  const rolled = rollRead(d, label);
  const mixed = mixRead(d, label, evUnit(d.provenance));
  const hasEv = d.provenance?.source !== "library-turn" && d.provenance?.source !== "push-fold" && d.provenance?.evIn !== "chips" && d.mix.some((a) => a.ev != null);
  return (
    <section aria-label={title === "Your last decision" ? "Last decision" : title} className="space-y-2.5 panel p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">{title}</h2>
        {g ? (
          <VerdictTag v={g.verdict} />
        ) : d.answered?.score !== undefined ? (
          <span className="rounded border border-border px-1.5 py-0.5 text-xs">
            Mix score <span className="font-mono">{d.answered.score}</span> of 100
          </span>
        ) : (
          <span className="text-xs text-muted">Not graded{d.timedOut ? ": time ran out" : d.revealed ? ": you revealed the answer first" : d.offProfile ? ": no best response came back here" : ""}</span>
        )}
        <span>
          {d.street}: {d.answered ? "you answered by frequency" : d.timedOut ? "played for you, " : "you took "}
          {!d.answered && <span className="font-mono">{d.chose}</span>}
          {g && g.a !== g.best && d.mix[g.best] && (
            <>
              ; {whoOf(d.provenance?.source).replace(/^The /, "the ")}&rsquo;s best was <span className="font-mono">{d.mix[g.best]!.action}</span>
            </>
          )}
        </span>
        {d.provenance && <ProvenanceBadge p={d.provenance} short />}
      </div>
      {g && d.quick && (
        <p className="text-xs text-muted">
          <span className="font-medium">{recheckWords(d)}.</span> {recheckNote(d)}
        </p>
      )}
      {g && !d.quick && d.recheckFailed !== undefined && <p className="text-xs text-muted">{recheckNote(d)}</p>}
      {d.revealed && (
        <p role="status" className="text-muted">
          {REVEAL_NOTE}
        </p>
      )}
      {d.offProfile && (
        <p className="text-muted">
          No best response to the profile here: not counted.
        </p>
      )}
      {g && d.pfWhy && <p className="text-muted">{d.provenance?.source === "limped-solve" ? "Multiway solve’s grade, not the preflop solve’s" : "Chart’s grade, not the solve’s"}: {d.pfWhy}</p>}
      {!g && d.answered && d.pfWhy && <p className="text-muted">Scored against the {d.provenance?.source === "limped-solve" ? "multiway solve, not the preflop solve" : "chart, not the solve"}: {d.pfWhy}</p>}
      {g && d.mix.length > 0 && (
        <p>
          {whyText(
            g,
            d.mix.map((a) => optionLabel(a.action, a.amount)),
            d.mix.map((a) => a.freq),
            whoOf(d.provenance?.source),
          )}
        </p>
      )}
      {g && (
        <p className="text-muted">
          {g.byEv ? lossWords(g, d.pot, evUnit(d.provenance), d.mix[g.a]?.rough || d.mix[g.best]?.rough ? "≈" : "") : byFrequency(d.provenance)}
          {g.mixed && " This hand mixes actions here."}
        </p>
      )}
      {g?.capped && <p className="text-muted">{g.capWhy ?? CAPPED_WORDS}</p>}
      {rolled && (
        <p aria-label="Your number">
          {rolled.says}
          {g && <span className="text-muted"> {gradedByWords(g)}</span>}
        </p>
      )}
      {mixed && (
        <div aria-label="Your mix" role="group" className="space-y-1">
          <p>
            {mixed.yours} {mixed.score} {mixed.ev}
          </p>
          <p className="text-muted">
            {d.answered?.score !== undefined && `${MIX_RULE} `}
            {mixed.drawn} That move isn&rsquo;t graded.
          </p>
        </div>
      )}
      {d.mix.length > 0 && <MixTable mix={d.mix} hasEv={hasEv} labelOf={label} chose={d.answered || d.timedOut ? undefined : d.chose} yours={d.answered?.f} unit={evUnit(d.provenance)} />}
      {children}
      {g && spot && <CopyForAi key={`${spot.n}|${d.study}|${d.chose}`} text={() => reviewedText(spot)} />}
      {g && spot && <ExplainButton key={`explain|${spot.n}|${d.study}|${d.chose}`} request={() => fromReviewed(spot)} />}
      {d.study && (
        <p>
          <Link to={`/study?${d.study}`} className="text-accent hover:underline">
            Open this spot in Study →
          </Link>
          {(d.provenance?.source === "best-response" || d.provenance?.source === "profile-solve") && <span className="text-xs text-muted"> (at equilibrium)</span>}
        </p>
      )}
    </section>
  );
}

const SUIT_GLYPHS: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
/** "AhKd" as "A♥K♦" */
const comboText = (c: string) => c.replace(/([shdc])/g, (s) => SUIT_GLYPHS[s] ?? s);
const mixWords = (mix: readonly { a: string; f: number }[]) => {
  const shown = mix.filter((x) => x.f >= 0.0005);
  return shown.length ? shown.map((x) => `${x.a} ${pct(x.f)}`).join(", ") : "no frequency given";
};

/** The picked cell's mix in words, after its name. The cell is a class's average over its combos in the range, and your
 * own combo can play otherwise (a blocker, a backdoor): on your class both are said, and which one your decision is
 * graded on ("AKo, all combos: … · your A♥K♦: … (graded on this)"). */
export function cellTail(r: RangeAt, sel: string, mix: readonly { a: string; f: number }[]): string {
  const all = mix.length ? mixWords(mix) : "not in your range here";
  if (sel !== r.cls || !r.own) return `: ${all}`;
  return `, all combos: ${all} · your ${comboText(r.own.combo)}: ${mixWords(r.own.mix)} (graded on this)`;
}
export const cellWords = (r: RangeAt, sel: string, mix: readonly { a: string; f: number }[]): string => `${sel}${cellTail(r, sel, mix)}`;

/** The picked cell's words, its name in the grid's type. */
const CellLine = ({ r, sel, mix }: { r: RangeAt; sel: string; mix: readonly { a: string; f: number }[] }) => (
  <>
    <span className="font-mono">{sel}</span>
    {cellTail(r, sel, mix)}
  </>
);

/** Your whole range at your last decision, as the same answer plays it (the badge above): each hand's mix, yours
 * picked; a hand picked says its mix in words. Shown once asked for (kept from decision to decision). */
export function RangeView({ r, open, onToggle }: { r: RangeAt; open: boolean; onToggle: (open: boolean) => void }) {
  const [sel, setSel] = useState<string>(r.cls);
  const colors = actionFills(r.grid.actions);
  const cell = r.grid.cells[sel];
  const mix = cell ? r.grid.actions.map((a, i) => ({ a, f: cell.f[i] ?? 0 })).filter((x) => x.f >= 0.0005) : [];
  return (
    <details open={open} onToggle={(e) => onToggle(e.currentTarget.open)} className="space-y-2">
      <summary className="cursor-pointer text-accent">{r.label}</summary>
      <ActionLegend cells={r.grid.cells} actions={r.grid.actions} colors={colors} />
      <div className="max-w-md">
        <RangeMatrix cells={r.grid.cells} actions={r.grid.actions} colors={colors} selected={sel} onSelect={setSel} caption={r.label} />
      </div>
      <p className="text-xs">
        <CellLine r={r} sel={sel} mix={mix} />
        {cell && cell.w < 0.999 && <span className="text-muted"> · {pct(cell.w)} of its combos in the range</span>}
      </p>
    </details>
  );
}

export type RangeLook = "weight" | "mix";

/** Your range, always beside the table. At your turn: the hands you hold here (each class shaded by its share of combos
 * still in your range), yours ringed, and not the answer's mix, which would give the spot away; once you've acted or
 * revealed, the mix as well (`strategy`). Between your turns it stays on your last decision's. `empty`: why there's none. */
export function SpotRange({ r, provenance, strategy, look, onLook, empty }: { r: RangeAt | null; provenance: Provenance | null; strategy: boolean; look: RangeLook; onLook: (l: RangeLook) => void; empty: string }) {
  const [sel, setSel] = useState<string | null>(r?.cls ?? null);
  // (the weights alone, with no action in a cell's label either: a reader's label would say the mix too)
  const weights = useMemo(() => (r ? Object.fromEntries(Object.entries(r.grid.cells).map(([k, c]) => [k, { w: c.w, f: [] as number[] }])) : {}), [r]);
  if (!r) {
    return (
      <section aria-label="Your range" className="space-y-1.5 panel p-3.5 text-sm">
        <h2 className="font-medium">Your range</h2>
        <p className="text-xs text-muted">{empty}</p>
      </section>
    );
  }
  const mixOn = strategy && look === "mix";
  const colors = actionFills(r.grid.actions);
  const pick = sel ?? r.cls;
  const cell = r.grid.cells[pick];
  const mix = cell ? r.grid.actions.map((a, i) => ({ a, f: cell.f[i] ?? 0 })).filter((x) => x.f >= 0.0005) : [];
  const tab = (l: RangeLook, label: string, off = false) => {
    const on = (l === "mix") === mixOn;
    return (
      <button
        type="button"
        aria-pressed={on}
        disabled={off}
        title={off ? "Shows once you've acted (or revealed the answer)" : undefined}
        onClick={() => onLook(l)}
        className={`rounded-md px-2.5 py-1 transition-colors disabled:opacity-45 ${on ? "bg-surface-3 font-medium text-text shadow-xs" : "text-muted hover:text-text"}`}
      >
        {label}
      </button>
    );
  };
  return (
    <section aria-label="Your range" className="space-y-2.5 panel p-3.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">Your range</h2>
        <span className="flex-1" />
        <div role="group" aria-label="Range view" className="inline-flex gap-0.5 rounded-lg border border-border bg-surface-2 p-0.5 text-xs">
          {tab("weight", "Hands")}
          {tab("mix", "Strategy", !strategy)}
        </div>
      </div>
      <p className="text-xs text-muted">{r.label.replace(/^Your range · /, "")}</p>
      {mixOn ? (
        <ActionLegend cells={r.grid.cells} actions={r.grid.actions} colors={colors} />
      ) : (
        <p className="text-xs text-muted">Each hand filled to how much of it is still in your range{strategy ? "" : "; the strategy shows once you act"}.</p>
      )}
      {mixOn ? (
        <RangeMatrix cells={r.grid.cells} actions={r.grid.actions} colors={colors} selected={pick} onSelect={setSel} caption={r.label} />
      ) : (
        <RangeMatrix cells={weights} actions={[]} colors={[]} view="weight" selected={pick} onSelect={setSel} caption={r.label} />
      )}
      <p className="text-xs">
        {mixOn && cell && cell.w > 0 ? (
          <CellLine r={r} sel={pick} mix={mix} />
        ) : (
          <>
            <span className="font-mono">{pick}</span>
            {pick === r.cls && " (your hand's class)"}: {!cell || cell.w <= 0 ? "not in your range here" : `${pct(cell.w)} of its combos in your range`}
          </>
        )}
        {mixOn && cell && cell.w > 0 && cell.w < 0.999 && <span className="text-muted"> · {pct(cell.w)} of its combos in the range</span>}
      </p>
      {/* (under the grid: what produced it, by name, its whole description a click away) */}
      {provenance && <ProvenanceBadge p={provenance} short />}
    </section>
  );
}

/** The hand so far, a street a line, under the seats: who folded, called, bet and raised, and to how much. Preflop, the folds
 * before anyone came in are one phrase ("UTG, HJ, CO fold"). */
export function HandLine({ hand }: { hand: PracticeHand }) {
  const say = (m: Move) => sayMove(m, hand.hero, hand.players) + (m.to !== undefined ? "bb" : "");
  const out = [0, 3, 4, 5];
  const movesOf = (ms: Move[], st: string): string[] => {
    if (st !== "preflop") return ms.map(say);
    const lead = ms.findIndex((m) => m.action !== "fold");
    const folds = ms.slice(0, lead < 0 ? ms.length : lead);
    const who = folds.map((m) => (m.pos === hand.hero ? "you" : seatLabel(m.pos, hand.players)));
    const head = !folds.length ? [] : folds.length === 1 ? [say(folds[0]!)] : [`${who.join(", ")} fold`];
    return [...head, ...ms.slice(folds.length).map(say)];
  };
  const rows = STREETS.filter((_, i) => hand.shown >= out[i]!)
    .map((st, i) => ({
      st,
      // (the street's own cards: the flop's three, then one each)
      cards: hand.board.slice(i <= 1 ? 0 : out[i - 1], out[i]).join(" "),
      moves: movesOf(hand.lines[st], st),
    }))
    .filter((r) => r.moves.length);
  if (!rows.length) return null;
  return (
    <ol aria-label="Actions so far" className="space-y-0.5 text-sm">
      {rows.map((r) => (
        <li key={r.st}>
          <span className="text-muted capitalize">{r.st}</span>
          {r.cards && <span className="font-mono text-muted"> {r.cards}</span>}
          <span className="text-muted">: </span>
          {r.moves.join(", ")}
        </li>
      ))}
    </ol>
  );
}
