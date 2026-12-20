// History: lifetime totals by kind and every session kept in this browser, by day, newest first; under a closed Breakdown,
// Practice's finished hands by pot type (features/history/history.ts), and decisions by street, by seat, by pot and over
// time (progress.ts). Each table or list says once what graded it, and a row graded otherwise says its own; nothing here
// is solved anew.
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { bb, pct } from "@/components/actions";
import { allSessions, type SessionRecord } from "@/data/db";
import { listMistakes } from "@/data/mistakes";
import { TrendChart } from "@/features/analyze/SessionsPanel";
import { dueQueue } from "@/features/review/schedule";
import { byDay, GRADE_WAYS, KINDS, kindLabel, kindTotals, kindUnit, potTotals, rowOf, sourcesText, WAY_HEADS, type GradeWay, type SessionKind, type SessionRow, type Split, type WayTally } from "./history";
import { BASIS_WORDS, MIN_SHARE, shareText, splitTotals, streetTotals, trends, type Basis, type BasisTrend, type SplitTotals } from "./progress";

const isKind = (k: string | null): k is SessionKind => KINDS.some((x) => x.id === k);
const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(Math.round(x * 100) / 100)}`;
const lossText = (bbPer: number | null, pctPer: number | null, unit = "bb") => (bbPer == null ? "–" : `${bb(bbPer)}${unit}${pctPer == null ? "" : ` · ${pctPer.toFixed(1)}% pot`}`);
/** What the history's EV lost counts, and since when (grade.ts scored, the score's rule). */
const HISTORY_LOSS_WORDS = "Since 2026-11-18 it counts only what a decision below Correct gave up past its answer's noise, so a stretch before then reads higher.";
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const okText = (ok: number, n: number) => (!n ? "–" : pct(ok / n, 0));
/** A way's figures for a session's row, a line of their own: the share Best or Correct, then (graded by EV) what a
 * decision lost; the words the columns' heads say are kept for a screen reader. */
function WayLine({ way, t, unit }: { way: GradeWay; t: WayTally; unit: string }) {
  return (
    <span className="block">
      <span className="text-muted">{WAY_HEADS[way]}:</span> {okText(t.ok, t.n)} of {t.n}
      <span className="sr-only"> Best or Correct</span>
      {way !== "freq" && (
        <>
          {` · ${lossText(t.loss / t.n, t.lossPct / t.n, unit)}`}
          <span className="sr-only"> lost per decision</span>
        </>
      )}
    </span>
  );
}
/** The session list's columns, wide: when, what kind, the setup, how many, how they graded, and the net; set once on
 * the list, and every day and row below takes them (a subgrid), so the columns line up down the page. */
const COLS = "xl:grid xl:grid-cols-[3.5rem_6rem_minmax(0,1fr)_auto_auto_auto] xl:gap-x-4";
const ROW = "xl:col-span-full xl:grid xl:grid-cols-subgrid";
/** The ways any of these totals used: a column for each, the preflop solve's only where it graded. */
const waysIn = (rows: readonly Split[]) => GRADE_WAYS.filter((w) => rows.some((r) => r.ways[w]));
/** A way's figures in a totals table. */
function WayCells({ row, ways, unit }: { row: Split; ways: readonly GradeWay[]; unit: string }) {
  return ways.map((w) => {
    const t = row.ways[w];
    return (
      <td key={w} className="py-0.5 pr-4">
        {!t ? "–" : `${t.n < MIN_SHARE ? shareText(t.ok, t.n) : `${shareText(t.ok, t.n)} of ${t.n}`}${w === "freq" ? "" : ` · ${lossText(t.loss / t.n, t.lossPct / t.n, unit)}`}`}
      </td>
    );
  });
}
/** The provenance most of these rows share (by its sources' names), said once for the table or list. */
function commonOf<T>(rows: readonly T[], key: (r: T) => string): string | null {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(key(r), (counts.get(key(r)) ?? 0) + 1);
  let best: string | null = null;
  let most = 0;
  for (const [k, n] of counts) if (n > most) [best, most] = [k, n];
  return best;
}
/** A totals row's sources, named without their counts: what `commonOf` compares. */
const namesOf = (r: { sources: Record<string, number> }) => sourcesText(r.sources, false);
/** A table's one provenance line, under it: the common source, and that a row graded otherwise names its own. */
function AgainstCaption({ common, mixed }: { common: string | null; mixed: boolean }) {
  if (common == null) return null;
  return (
    <caption className="caption-bottom pt-1 text-left text-xs text-muted">
      Graded against: {common}.{mixed ? " A row graded otherwise names its own." : ""}
    </caption>
  );
}
/** A row's own provenance, beside its name, only where it isn't the table's. */
function RowAgainst({ r, common }: { r: { sources: Record<string, number> }; common: string | null }) {
  return namesOf(r) === common ? null : <span className="block text-xs normal-case text-muted">Graded against: {sourcesText(r.sources)}</span>;
}

/** The kinds the seat and pot rates read, as the street table does; a leak drill's are counted beside them. */
const SPLIT_KINDS: readonly SessionKind[] = ["practice", "drill", "analysis"];

/** An exploit session's net over the hands the profile played, in its row. */
function readNetText(r: SessionRow["readNet"]): string {
  if (!r) return "no net (kept before the opponent played the profile)";
  const off = r.off ? `, ${r.off} left out` : "";
  return r.hands ? `net ${signed(r.net)}bb against the profile over ${many(r.hands, "hand")}${off}` : `no hand the profile played throughout${off}`;
}

export function HistoryPage() {
  const [sessions, setSessions] = useState<SessionRecord[] | null>(null);
  const [mistakes, setMistakes] = useState<{ kept: number; due: number } | null>(null);
  const [params, setParams] = useSearchParams();
  const kind = isKind(params.get("kind")) ? (params.get("kind") as SessionKind) : null;

  useEffect(() => {
    let alive = true;
    void allSessions()
      .then((xs) => alive && setSessions(xs))
      .catch(() => alive && setSessions([]));
    void listMistakes()
      .then(({ list }) => alive && setMistakes({ kept: list.length, due: dueQueue(list, Date.now()).length }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const totals = useMemo(() => kindTotals(sessions ?? []), [sessions]);
  const pots = useMemo(() => potTotals(sessions ?? []), [sessions]);
  const streets = useMemo(() => streetTotals(sessions ?? []), [sessions]);
  const lines = useMemo(() => trends(sessions ?? []), [sessions]);
  const shown = useMemo(() => (sessions ?? []).filter((s) => !kind || s.kind === kind), [sessions, kind]);
  const seats = useMemo(() => splitTotals(shown, "seat"), [shown]);
  const potSplit = useMemo(() => splitTotals(shown, "pot"), [shown]);
  const days = useMemo(() => byDay(shown.map(rowOf)), [shown]);
  const against = useMemo(() => commonOf(days.flatMap((d) => d.rows), (r) => r.against), [days]);

  const setKind = (k: string) =>
    setParams(
      (p) => {
        const q = new URLSearchParams(p);
        if (isKind(k)) q.set("kind", k);
        else q.delete("kind");
        return q;
      },
      { replace: true },
    );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">History</h1>
        {mistakes != null && mistakes.kept > 0 && (
          <p className="mt-0.5 text-sm">
            <Link to="/progress" className="text-accent hover:underline">
              {many(mistakes.kept, "mistake")} kept for review, {mistakes.due} due →
            </Link>
          </p>
        )}
      </div>

      {sessions == null ? (
        <p className="text-sm text-muted">Reading the sessions kept here…</p>
      ) : !sessions.length ? (
        <p className="panel p-5 text-sm text-muted">
          No sessions yet. Play some in <Link to="/practice" className="text-accent hover:underline">Practice</Link>.
        </p>
      ) : (
        <>
          <Lifetime totals={totals} />
          {/* (the rest of the figures, folded: closed until asked for) */}
          <details className="space-y-4">
            <summary className="cursor-pointer">
              <h2 className="inline text-lg font-semibold">Breakdown</h2>
            </summary>
            <div className="mt-3 space-y-6">
              <PotTypes pots={pots} />
              <Streets t={streets} />
              {sessions.some((s) => SPLIT_KINDS.includes(s.kind)) && <Splits seat={seats} pot={potSplit} kind={kind} setKind={setKind} />}
              <Trends lines={lines} />
            </div>
          </details>
          <section aria-label="Sessions" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">Sessions</h2>
              <KindSelect label="Show" kind={kind} setKind={setKind} />
            </div>
            <p className="text-xs text-muted">
              Each session: its decisions Best or Correct, and what one lost where graded by EV (bb · % of the pot).
              {against != null && (
                <>
                  {" "}
                  <span>Graded against: {against}.{days.some((d) => d.rows.some((r) => r.against !== against)) ? " A session graded otherwise names its own." : ""}</span>
                </>
              )}
            </p>
            {!days.length && <p className="text-sm text-muted">No {kind ? kindLabel(kind).toLowerCase() : "session"} kept yet.</p>}
            {/* (one panel, a day a block; wide, every row on the same columns under one head) */}
            {days.length > 0 && (
              <div className={`panel divide-y divide-border px-3 ${COLS}`}>
                <div aria-hidden className={`hidden py-1.5 text-xs text-muted ${ROW}`}>
                  <span>Time</span>
                  <span>Kind</span>
                  <span>Setup</span>
                  <span>Played</span>
                  <span>Best or Correct · EV lost a decision</span>
                  <span>Net</span>
                </div>
                {days.map((d) => (
                  <section key={d.key} aria-label={d.label} className={`py-2 ${ROW}`}>
                    <h3 className="text-sm font-medium xl:col-span-full">{d.label}</h3>
                    <ul className={`divide-y divide-border/60 ${ROW}`}>
                      {d.rows.map((r) => (
                        <SessionItem key={r.id} r={r} common={against} />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/** The page's one filter, `kind` in the URL: said where it's used. */
function KindSelect({ label, kind, setKind }: { label: string; kind: SessionKind | null; setKind: (k: string) => void }) {
  return (
    <label className="text-sm">
      <span className="text-muted">{label}</span>{" "}
      <select value={kind ?? ""} onChange={(e) => setKind(e.target.value)} className="h-8 rounded-lg border border-border bg-surface-2 px-2">
        <option value="">Every kind</option>
        {KINDS.map((k) => (
          <option key={k.id} value={k.id}>
            {k.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** `common`: the list's provenance; a session graded otherwise says its own, under its setup. Wide, on the list's
 * columns; narrow, the setup on a line and the figures under it. */
function SessionItem({ r, common }: { r: SessionRow; common: string | null }) {
  const time = new Date(r.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const build = r.kind === "build";
  const played = build ? null : [r.hands != null ? many(r.hands, "hand") : null, many(r.n, "decision")].filter(Boolean).join(" · ");
  const net = r.kind === "practice" ? (r.net == null ? "no net (preflop only)" : `net ${signed(r.net)}bb`) : r.kind === "exploit" ? readNetText(r.readNet) : null;
  return (
    <li className={`flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-1.5 text-sm ${ROW}`}>
      <span className="text-xs tabular-nums text-muted">{time}</span>
      <span>
        <span className="rounded bg-surface-2 px-1.5 text-xs">{kindLabel(r.kind)}</span>
      </span>
      <span className="min-w-0 flex-[1_1_14rem]">
        {r.what}
        {r.to && (
          <>
            {" "}
            <Link to={r.to.href} className="whitespace-nowrap text-xs underline">
              {r.to.label}
            </Link>
          </>
        )}
        {r.aside && <span className="block text-xs text-muted">{r.aside}</span>}
        {r.against !== common && (r.n > 0 || !r.aside) && <span className="block text-xs text-muted">Graded against: {r.graded}</span>}
      </span>
      {/* (narrow: the figures start a line of their own; on a phone the net beside the count, the grades under them) */}
      <span aria-hidden className="basis-full xl:hidden" />
      <span className="whitespace-nowrap text-muted">{played}</span>
      <span className="min-w-0 flex-[1_1_14rem] max-sm:order-1 max-sm:basis-full xl:whitespace-nowrap">
        {build ? (
          <span className="block">{[r.acc == null ? null : `${pct(r.acc)} accurate${r.byCombo ? ", by combo" : ""}`, r.buildLoss == null ? null : `${r.buildLoss.toFixed(3)}bb a combo`].filter(Boolean).join(" · ")}</span>
        ) : (
          GRADE_WAYS.map((w) => r.split.ways[w] && <WayLine key={w} way={w} t={r.split.ways[w]} unit={kindUnit(r.kind)} />)
        )}
        {r.split.apart > 0 && !build && <span className="block text-muted">{r.split.apart} not told apart by how {r.split.apart === 1 ? "it was" : "they were"} graded</span>}
      </span>
      <span className="tabular-nums xl:whitespace-nowrap">{net}</span>
    </li>
  );
}

function Lifetime({ totals }: { totals: ReturnType<typeof kindTotals> }) {
  const ways = waysIn(totals);
  const apart = totals.reduce((a, t) => a + t.apart, 0);
  return (
    <section aria-label="Lifetime totals" className="space-y-1">
      <h2 className="text-lg font-semibold">Lifetime</h2>
      <div className="scroll-x" role="group" aria-label="Totals by kind, scrolls sideways" tabIndex={0}>
        <table className="text-left text-sm" aria-label="Totals by kind">
          <thead className="text-xs text-muted">
            <tr>
              <th className="py-0.5 pr-4 font-normal">Kind</th>
              <th className="py-0.5 pr-4 font-normal">Sessions</th>
              <th className="py-0.5 pr-4 font-normal">Decisions</th>
              {ways.map((w) => (
                <th key={w} className="py-0.5 pr-4 font-normal">
                  {WAY_HEADS[w]}
                </th>
              ))}
              <th className="py-0.5 pr-4 font-normal">Hands · net</th>
            </tr>
          </thead>
          <tbody>
            {totals.map((t) =>
              t.kind === "build" ? (
                <tr key={t.kind}>
                  <td className="py-0.5 pr-4 font-sans">{kindLabel(t.kind)}</td>
                  <td className="py-0.5 pr-4">{t.sessions}</td>
                  <td className="py-0.5 pr-4 font-sans" colSpan={ways.length + 2}>
                    {t.acc == null ? "–" : `${pct(t.acc)} accurate on average`}
                    {t.buildLoss == null ? "" : ` · ${t.buildLoss.toFixed(3)}bb a combo lost on average`}
                  </td>
                </tr>
              ) : (
                <tr key={t.kind}>
                  <td className="py-0.5 pr-4 font-sans">{kindLabel(t.kind)}</td>
                  <td className="py-0.5 pr-4">{t.sessions}</td>
                  <td className="py-0.5 pr-4">{t.n}</td>
                  <WayCells row={t} ways={ways} unit={kindUnit(t.kind)} />
                  <td className="py-0.5 pr-4">{t.kind === "practice" ? `${t.hands}${t.played ? ` · ${signed(t.net)}bb over ${t.played}` : ""}` : t.hands ? String(t.hands) : "–"}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {apart > 0 && <p className="text-xs text-muted">{many(apart, "decision")} from before grades were kept apart: not in these figures.</p>}
      {totals.some((t) => t.kind === "tournament" || t.kind === "tournament-chips") && <p className="text-xs text-muted">Tournaments each have their own row, in no other totals.</p>}
      {totals.some((t) => t.kind === "exploit") && <p className="text-xs text-muted">Exploit sessions have their own row, in no other totals.</p>}
    </section>
  );
}

function Streets({ t }: { t: ReturnType<typeof streetTotals> }) {
  if (!t.rows.length && !t.apartDecisions && !t.leakDecisions) return null;
  const common = commonOf(t.rows, namesOf);
  return (
    <section aria-label="Decisions by street" className="space-y-1">
      <h3 className="text-base font-semibold">Decisions by street</h3>
      {t.rows.length > 0 && (
        <div className="scroll-x" role="group" aria-label="Totals by street, scrolls sideways" tabIndex={0}>
          <table className="text-left text-sm" aria-label="Totals by street">
            <AgainstCaption common={common} mixed={t.rows.some((r) => namesOf(r) !== common)} />
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-0.5 pr-4 font-normal">Street</th>
                <th className="py-0.5 pr-4 font-normal">Decisions</th>
                <th className="py-0.5 pr-4 font-normal">Best or Correct</th>
                <th className="py-0.5 pr-4 font-normal">Graded by EV</th>
                <th className="py-0.5 pr-4 font-normal">EV lost per decision</th>
              </tr>
            </thead>
            <tbody>
              {t.rows.map((r) => (
                <tr key={`${r.street}|${r.basis ?? ""}`}>
                  <td className="py-0.5 pr-4 font-sans capitalize">
                    {r.street}
                    {r.basis && <span className="normal-case text-muted"> {r.basis === "ev" ? "by EV" : "by frequency"}</span>}
                    <RowAgainst r={r} common={common} />
                  </td>
                  <td className="py-0.5 pr-4">{r.n}</td>
                  <td className="py-0.5 pr-4">{shareText(r.ok, r.n)}</td>
                  <td className="py-0.5 pr-4">{r.ne}</td>
                  <td className="py-0.5 pr-4">{r.ne ? lossText(r.loss / r.ne, r.lossPct / r.ne) : "none: by frequency"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {t.apartDecisions > 0 && (
        <p className="text-xs text-muted">
          {many(t.apartDecisions, "decision")} in {many(t.apartSessions, "earlier session")}: not split.
        </p>
      )}
      {t.leakDecisions > 0 && <p className="text-xs text-muted">{many(t.leakDecisions, "leak drill decision")}: not split.</p>}
    </section>
  );
}

const SPLITS = { seat: { title: "By seat", head: "Seat", word: "seat" }, pot: { title: "By pot type", head: "Pot", word: "pot type" } };

function SplitTable({ t, basis }: { t: SplitTotals; basis: Basis }) {
  const { title, head } = SPLITS[t.by];
  const name = `${title}: ${BASIS_WORDS[basis]}`;
  const common = commonOf(t[basis], namesOf);
  return (
    <div className="space-y-0.5">
      <h5 className="text-xs font-medium text-muted">{BASIS_WORDS[basis]}</h5>
      {/* (focusable, so the keys scroll what doesn't fit a phone) */}
      <div className="scroll-x" role="group" aria-label={`${name}, scrolls sideways`} tabIndex={0}>
        <table className="text-left text-sm" aria-label={name}>
          <AgainstCaption common={common} mixed={t[basis].some((r) => namesOf(r) !== common)} />
          <thead className="text-xs text-muted">
            <tr>
              <th className="py-0.5 pr-4 font-normal">{head}</th>
              <th className="py-0.5 pr-4 font-normal">Decisions</th>
              <th className="py-0.5 pr-4 font-normal">Best or Correct</th>
              {basis === "ev" && <th className="py-0.5 pr-4 font-normal">EV lost per decision</th>}
            </tr>
          </thead>
          <tbody>
            {t[basis].map((r) => (
              <tr key={r.name}>
                <td className="py-0.5 pr-4 font-sans">
                  {r.name}
                  <RowAgainst r={r} common={common} />
                </td>
                <td className="py-0.5 pr-4">{r.n}</td>
                <td className="py-0.5 pr-4">{shareText(r.ok, r.n)}</td>
                {basis === "ev" && <td className="py-0.5 pr-4">{lossText(r.loss / r.ne, r.lossPct / r.ne)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SplitBlock({ t }: { t: SplitTotals }) {
  const { title, word } = SPLITS[t.by];
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-medium">{title}</h4>
      {t.ev.length > 0 && <SplitTable t={t} basis="ev" />}
      {t.freq.length > 0 && <SplitTable t={t} basis="freq" />}
      {!t.ev.length && !t.freq.length && <p className="text-sm text-muted">No decision here keeps its {word}.</p>}
      {t.notKept > 0 && (
        <p className="text-xs text-muted">
          {word[0]!.toUpperCase() + word.slice(1)} not kept: {many(t.notKept, "decision")} in {many(t.notKeptSessions, "session")}.
        </p>
      )}
    </div>
  );
}

function Splits({ seat, pot, kind, setKind }: { seat: SplitTotals; pot: SplitTotals; kind: SessionKind | null; setKind: (k: string) => void }) {
  return (
    <section aria-label="Rates by seat and pot type" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold">Rates by seat and pot type</h3>
        <KindSelect label="Rates from" kind={kind} setKind={setKind} />
      </div>
      {kind && kind !== "practice" && kind !== "drill" ? (
        <p className="text-sm text-muted">{kindLabel(kind)}: not split by seat or pot.</p>
      ) : (
        <div className="grid items-start gap-4 *:min-w-0 2xl:grid-cols-2">
          <SplitBlock t={seat} />
          <SplitBlock t={pot} />
        </div>
      )}
      {(!kind || kind === "practice" || kind === "drill") && seat.leakDecisions > 0 && <p className="text-xs text-muted">{many(seat.leakDecisions, "leak drill decision")}: not split.</p>}
    </section>
  );
}

function Trends({ lines }: { lines: BasisTrend[] }) {
  if (!lines.length) return null;
  const end = (t: BasisTrend) => {
    if (!t.line) return null;
    const last = t.blocks.at(-1)!;
    const before = t.blocks.slice(0, -1).reduce((a, b) => ({ n: a.n + b.n, ok: a.ok + b.ok }), { n: 0, ok: 0 });
    return `Last stretch: ${shareText(last.ok, last.n)} of ${last.n}, against ${shareText(before.ok, before.n)} of ${before.n} before. ${t.change ? `${t.change}.` : "No clear change."}`;
  };
  return (
    <section aria-label="Over time" className="space-y-3">
      <h3 className="text-base font-semibold">Over time</h3>
      {lines.map((t) => (
        <div key={t.basis} className="space-y-1 text-sm">
          {t.line ? (
            <TrendChart
              basis={BASIS_WORDS[t.basis]}
              points={t.blocks}
              about="share in the mix, 95% band"
            />
          ) : (
            <>
              <h4 className="font-medium">{BASIS_WORDS[t.basis]}</h4>
              <p className="text-muted">
                No line yet. {t.why} {shareText(t.blocks.reduce((a, b) => a + b.ok, 0), t.n)} Best or Correct over those.
              </p>
            </>
          )}
          {end(t) && <p>{end(t)}</p>}
          {t.basis === "ev" && t.line && (
            <p className="text-xs text-muted">
              EV lost per decision by stretch, oldest first: {t.blocks.map((b) => `${(b.lossPct / b.ne).toFixed(1)}%`).join(", ")} of the pot. {HISTORY_LOSS_WORDS}
            </p>
          )}
          <p className="text-xs text-muted">
            {many(t.n, "decision")} in {many(t.sessions, "session")}. Graded against: {sourcesText(t.sources)}.
          </p>
        </div>
      ))}
    </section>
  );
}

function PotTypes({ pots }: { pots: ReturnType<typeof potTotals> }) {
  if (!pots.rows.length && !pots.without) return null;
  const ways = waysIn(pots.rows);
  const apart = pots.rows.reduce((a, t) => a + t.apart, 0);
  return (
    <section aria-label="Full hands by pot type" className="space-y-1">
      <h3 className="text-base font-semibold">Full hands by pot type</h3>
      {pots.rows.length > 0 && (
        <div className="scroll-x">
          <table className="text-left text-sm" aria-label="Totals by pot type">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-0.5 pr-4 font-normal">Pot</th>
                <th className="py-0.5 pr-4 font-normal">Hands</th>
                <th className="py-0.5 pr-4 font-normal">Decisions</th>
                {ways.map((w) => (
                  <th key={w} className="py-0.5 pr-4 font-normal">
                    {WAY_HEADS[w]}
                  </th>
                ))}
                <th className="py-0.5 pr-4 font-normal">Net</th>
              </tr>
            </thead>
            <tbody>
              {pots.rows.map((t) => (
                <tr key={t.pot}>
                  <td className="py-0.5 pr-4 font-sans">{t.pot}</td>
                  <td className="py-0.5 pr-4">{t.hands}</td>
                  <td className="py-0.5 pr-4">{t.n}</td>
                  <WayCells row={t} ways={ways} unit="bb" />
                  <td className="py-0.5 pr-4">{t.played ? `${signed(t.net)}bb over ${t.played}` : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {apart > 0 && <p className="text-xs text-muted">{many(apart, "decision")} from before grades were kept apart: not in these.</p>}
      {pots.without > 0 && (
        <p className="text-xs text-muted">
          {many(pots.without, "earlier session")} ({many(pots.withoutHands, "hand")}): not split.
        </p>
      )}
    </section>
  );
}
