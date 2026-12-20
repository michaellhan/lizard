// A session (sessions.ts) as Analyze opens on it: the list under the import box, the newest first, each opening as a
// review of its own; and the heading of that review, which says when it was, what it won, what's graded and the one thing
// to do next. A session's Hold'em and PLO hands are counted together here and named apart.
import { useMemo, useState } from "react";
import { Link } from "react-router";
import type { DecisionRecord, HandRecord } from "@/data/db";
import type { PloHandRecord } from "@/data/ploHands";
import type { GradeProgress } from "./GradingPanel";
import { playOf } from "./omaha";
import { isGraded, isOk } from "./report";
import { clockOf, durOf, inSess, parseSess, sessWords, type HandKind, type Sitting } from "./sessions";
import { useWins } from "./useWins";
import { signed, type HandWin } from "./winnings";

/** sessions listed before "Show all" */
const LIST = 20;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** The link that opens a session's review. */
export const sessionLink = (key: string) => `/analyze?${new URLSearchParams({ sess: key })}`;

const DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const time = (t: number) => clockOf(t).slice(11);
/** When a session was, by the hands' own clock: "Sat, Dec 19, 2026, 01:56 to 06:39". */
export function whenWords({ first, last }: Pick<Sitting, "first" | "last">): string {
  if (!first) return "Undated";
  const [a, b] = [DAY.format(first), DAY.format(last)];
  if (time(first) === time(last) && a === b) return `${a}, ${time(first)}`;
  const next = a !== b && DAY.format(first + 86_400_000) === b;
  return `${a}, ${time(first)} to ${time(last)}${a === b ? "" : next ? " the next day" : ` on ${b}`}`;
}

const stakesOf = (s: Sitting) => [...new Set(s.hands.map((h) => h.bb))].slice(0, 3);
function whatWords(s: Sitting): string {
  const kind = s.kind === "cash" ? " cash" : s.kind === "tour" ? ` tournament${s.tournament ? ` ${s.tournament}` : ""}` : "";
  const bb = stakesOf(s);
  return [`${s.site}${kind}`, bb.length && s.kind !== "tour" ? `big blind ${bb.join(", ")}` : "", s.first ? durOf(s.last - s.first) : ""].filter(Boolean).join(" · ");
}
export function handsWords(s: { hands: readonly unknown[]; plo: readonly unknown[] }): string {
  if (!s.plo.length) return plural(s.hands.length, "hand");
  if (!s.hands.length) return plural(s.plo.length, "PLO hand");
  return `${plural(s.hands.length + s.plo.length, "hand")}: ${s.hands.length.toLocaleString()} Hold'em, ${s.plo.length.toLocaleString()} PLO`;
}

// (a hand's text never changes under its id)
const nets = new Map<string, number | null>();
const ploNet = (h: PloHandRecord): number | null => {
  if (!nets.has(h.id)) nets.set(h.id, playOf(h)?.net ?? null);
  return nets.get(h.id)!;
};

/** What a session won in bb, over both games, and how many hands don't say; null where none does, or it's a tournament's
 * chips. */
export function wonIn(s: Sitting, wins: ReadonlyMap<string, HandWin>): { net: number; holdem: number; plo: number; left: number } | null {
  if (s.kind === "tour") return null;
  let left = 0;
  const add = (xs: (number | null | undefined)[]) => xs.reduce<number>((t, x) => (x == null ? (left++, t) : t + x), 0);
  const holdem = add(s.hands.map((h) => wins.get(h.id)?.net));
  const plo = add(s.plo.map(ploNet));
  return left === s.hands.length + s.plo.length ? null : { net: holdem + plo, holdem, plo, left };
}

const tone = (x: number) => (x >= 0.05 ? "text-accent" : x <= -0.05 ? "text-danger-soft" : "");
function Won({ s, wins }: { s: Sitting; wins: ReadonlyMap<string, HandWin> | null }) {
  if (s.kind === "tour") return <span className="text-muted">Chips, not added up</span>;
  if (!wins) return <span className="text-muted">Adding up…</span>;
  const w = wonIn(s, wins);
  if (!w) return <span className="text-muted">No result in the history</span>;
  return (
    <>
      <span className={`font-semibold tabular-nums ${tone(w.net)}`}>{signed(w.net)}bb</span>
      {w.left > 0 && <span className="text-xs text-muted"> ({plural(w.left, "hand")} left out)</span>}
    </>
  );
}

/** Each hand's graded decisions and the ones outside the mix. */
export function useGradedByHand(decisions: readonly DecisionRecord[]): ReadonlyMap<string, { graded: number; missed: number }> {
  return useMemo(() => {
    const m = new Map<string, { graded: number; missed: number }>();
    for (const d of decisions) {
      if (!isGraded(d)) continue;
      const x = m.get(d.handId) ?? { graded: 0, missed: 0 };
      x.graded++;
      if (!isOk(d)) x.missed++;
      m.set(d.handId, x);
    }
    return m;
  }, [decisions]);
}

const KINDS: [HandKind, string][] = [
  ["cash", "Cash"],
  ["tour", "Tournaments"],
  ["practice", "Practice"],
];

/** Every session kept, the latest first: each a link to its review. `fresh`: those the last import brought or met. */
export function SessionList({ sits, decisions, fresh }: { sits: readonly Sitting[]; decisions: readonly DecisionRecord[]; fresh: ReadonlySet<string> }) {
  const [kind, setKind] = useState<HandKind | null>(null);
  const [all, setAll] = useState(false);
  const kinds = KINDS.filter(([k]) => sits.some((s) => s.kind === k));
  const on = kind && kinds.some(([k]) => k === kind) ? kind : null;
  const rows = useMemo(() => newestFirst(on ? sits.filter((s) => s.kind === on) : sits), [sits, on]);
  const listed = useMemo(() => (all ? rows : rows.slice(0, LIST)), [rows, all]);
  const toRead = useMemo(() => listed.flatMap((s) => (s.kind === "tour" ? [] : s.hands)), [listed]);
  const wins = useWins(toRead);
  const graded = useGradedByHand(decisions);
  return (
    <div className="space-y-2">
      {kinds.length > 1 && (
        <div role="group" aria-label="Kind of session" className="segmented flex w-fit max-w-full gap-1 overflow-x-auto rounded-lg border border-border p-1 text-sm">
          {([[null, "All"], ...kinds] as [HandKind | null, string][]).map(([k, label]) => (
            <button key={label} type="button" aria-pressed={on === k} onClick={() => setKind(k)} className={`whitespace-nowrap rounded px-2.5 py-1 ${on === k ? "bg-surface-3 font-medium" : "text-muted hover:text-text"}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      <ul aria-label="Sessions to review" className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
        {listed.map((s) => (
          <li key={s.key}>
            <SessionRow s={s} wins={wins} graded={graded} fresh={fresh.has(s.key)} />
          </li>
        ))}
      </ul>
      {rows.length > listed.length && (
        <button type="button" onClick={() => setAll(true)} className="rounded border border-border px-3 py-1 text-sm hover:bg-surface-2">
          Show all {rows.length.toLocaleString()} sessions
        </button>
      )}
    </div>
  );
}

export const newestFirst = (sits: readonly Sitting[]): Sitting[] => [...sits].sort((a, b) => (a.first ? 0 : 1) - (b.first ? 0 : 1) || b.first - a.first || (a.key < b.key ? -1 : 1));

function SessionRow({ s, wins, graded, fresh }: { s: Sitting; wins: ReadonlyMap<string, HandWin> | null; graded: ReadonlyMap<string, { graded: number; missed: number }>; fresh: boolean }) {
  let [n, missed] = [0, 0];
  for (const h of s.hands) {
    const g = graded.get(h.id);
    if (g) [n, missed] = [n + g.graded, missed + g.missed];
  }
  const ploGraded = s.plo.filter((h) => Object.keys(h.grades ?? {}).length).length;
  return (
    <Link to={sessionLink(s.key)} className="grid grid-cols-[1fr_auto] items-start gap-x-4 gap-y-0.5 px-3 py-2.5 text-sm outline-offset-[-2px] hover:bg-surface-2">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-medium">
        <span>{whenWords(s)}</span>
        {fresh && <span className="whitespace-nowrap rounded bg-accent/20 px-1.5 py-0.5 text-xs font-medium text-accent">Just imported</span>}
      </span>
      <span className="text-right">
        <Won s={s} wins={wins} />
      </span>
      <span className="min-w-0 text-muted">
        {whatWords(s)} · {handsWords(s)}
      </span>
      <span className="text-right tabular-nums text-muted">
        {n ? (missed ? plural(missed, "miss", "misses") : "No misses") : ploGraded ? `${ploGraded} PLO graded` : "Not graded"}
      </span>
    </Link>
  );
}

/** The heading of one session's review, or what became of a link with no session behind it. */
export function SessionHeader({
  sess,
  s,
  hands,
  older,
  newer,
  wins,
  total,
  graded,
  missed,
  grading,
  reviewing,
  onGrade,
  onReview,
  onClear,
}: {
  sess: string;
  s: Sitting | undefined;
  /** every hand kept: what a broken link's range now holds */
  hands: readonly HandRecord[];
  older: Sitting | undefined;
  newer: Sitting | undefined;
  wins: ReadonlyMap<string, HandWin> | null;
  /** its Hold'em decisions, those graded, and those outside the mix */
  total: number;
  graded: number;
  missed: number;
  grading: GradeProgress | null;
  reviewing: boolean;
  onGrade: () => void;
  onReview: () => void;
  onClear: () => void;
}) {
  const step = (to: Sitting | undefined, label: string, name: string) =>
    to ? (
      <Link to={sessionLink(to.key)} aria-label={`${name} session, ${whenWords(to)}`} className="rounded border border-border px-2 py-1 hover:bg-surface-2">
        {label}
      </Link>
    ) : null;
  const w = s && wins ? wonIn(s, wins) : null;
  return (
    <header className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <BackHome />
        <span className="flex-1" />
        {step(older, "‹ Older", "Older")}
        {step(newer, "Newer ›", "Newer")}
      </div>
      {!s ? (
        <Missing sess={sess} hands={hands} onClear={onClear} />
      ) : (
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <section aria-label="Session summary" className="min-w-0 space-y-1">
            <h1 className="text-2xl font-semibold">{whenWords(s)}</h1>
            <p className="text-sm text-muted">
              {whatWords(s)} · {handsWords(s)}
            </p>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <p>
              <span className="text-muted">Won </span>
              <Won s={s} wins={wins} />
              {w && s.hands.length > 0 && s.plo.length > 0 && (
                <span className="text-muted">
                  {" "}
                  (Hold{"'"}em {signed(w.holdem)}, PLO {signed(w.plo)})
                </span>
              )}
            </p>
            {s.hands.length > 0 && (
              <p className="tabular-nums text-muted">
                {grading
                  ? grading.game
                    ? `${graded.toLocaleString()} of ${total.toLocaleString()} decisions graded · solving preflop game ${grading.game.k} of ${grading.game.n} for the rest`
                    : `Grading hand ${grading.k.toLocaleString()} of ${grading.n.toLocaleString()}`
                  : graded
                    ? `${graded.toLocaleString()} of ${total.toLocaleString()} decisions graded · ${missed.toLocaleString()} outside the mix`
                    : `${plural(total, "decision")}, none graded yet`}
              </p>
            )}
            </div>
          </section>
            {s.hands.length > 0 && !reviewing && (missed > 0 || (!graded && !grading)) && (
              <button type="button" onClick={missed > 0 ? onReview : onGrade} className="rounded bg-accent px-3 py-1.5 font-medium text-bg sm:ml-auto">
                {missed > 0 ? `Review ${plural(missed, "miss", "misses")}` : "Grade this session"}
              </button>
            )}
        </div>
      )}
    </header>
  );
}

export function BackHome() {
  return (
    <Link to="/analyze" className="rounded border border-border px-2 py-1 hover:bg-surface-2">
      ‹ Import &amp; sessions
    </Link>
  );
}

/** A `sess` link with no session behind it: the hands now in its range, or none. */
function Missing({ sess, hands, onClear }: { sess: string; hands: readonly HandRecord[]; onClear: () => void }) {
  const n = useMemo(() => hands.filter(inSess(sess)).length, [hands, sess]);
  return (
    <>
      <h1 className="text-2xl font-semibold">Session</h1>
      <p role="status" aria-label="Session not found" className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <span>{!parseSess(sess) ? "That session can't be read." : n ? `Changed: ${plural(n, "hand")} kept in that time, ${sessWords(sess)}.` : `Not kept here: ${sessWords(sess)}.`}</span>
        <button type="button" onClick={onClear} className="rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2">
          All sessions
        </button>
      </p>
    </>
  );
}
