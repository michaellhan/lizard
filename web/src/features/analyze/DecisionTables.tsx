// The report's tables and lists of graded decisions: a table of groups, each row with its count, its share in the mix
// with a 95% interval and the decisions behind it, a row graded more than one way having those a way under it; the
// decisions themselves, each a link to its hand.
import { ExplainButton } from "@/explain/ExplainButton";
import { fromDecision } from "@/explain/request";
import { Fragment, useId, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { VerdictTag } from "@/components/VerdictTag";
import type { DecisionRecord, HandRecord } from "@/data/db";
import { GRADE_WAYS, WAY_HEADS, WAY_WORDS } from "@/features/history/history";
import { justPast, MIX, type Verdict } from "@/grading/grade";
import type { BreakRow } from "./breakdown";
import { worstFirst } from "./breakdown";
import { withParams } from "./leakDrill";
import { topOf } from "./MissCards";
import { isGraded, MIN_READ, type Group, type Tally } from "./report";
import { wilson } from "./stats";
import { flagged } from "./triage";

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const bbs = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100) / 100}bb`);

/** A rate's 95% interval, and "few" under the sample a rate can be read from. */
export function RangeCell({ k, n }: { k: number; n: number }) {
  if (!n) return <>—</>;
  const [lo, hi] = wilson(k, n);
  return (
    <>
      {pct(lo)}–{pct(hi)}
      {n < MIN_READ && <span className="ml-1 text-xs text-muted">few</span>}
    </>
  );
}

// (the words a row's "stands on" cell has room for: each still says what the number is)
const SHORT: Record<string, string> = {
  "Preflop charts (by frequency, not a solve)": "Charts, by frequency",
  "Push/fold model (by frequency, not a solve)": "Push/fold model",
  "Limped-pot solve (sampled, approximate)": "Limped-pot solve",
};
/** What a row's answers stand on, each with its count, in the words a cell has room for. */
export const basesText = (bases: readonly { basis: string; n: number }[]) => bases.map((b) => `${SHORT[b.basis] ?? b.basis} ${b.n.toLocaleString()}`).join(" · ");
const standsOn = (r: BreakRow) => basesText(r.bases);

type Row = Group & Partial<Pick<BreakRow, "bases">>;

/** A tally's figures, from its share to its EV lost: one kind of EV, as a tally of both is drawn a way (Group `ways`). */
function Figures({ t, ev }: { t: Tally; ev?: boolean }) {
  const [n, avg, avgPct] = t.ev ? [t.ev, t.avg, t.avgPct] : [t.pfEv, t.pfAvg, t.pfAvgPct];
  return (
    <>
      <td className="pr-3 text-right tabular-nums">{pct(t.graded ? t.ok / t.graded : null)}</td>
      <td className="whitespace-nowrap pr-3 tabular-nums">
        <RangeCell k={t.ok} n={t.graded} />
      </td>
      <td className="pr-3 text-right tabular-nums">{(t.by.Mistake + t.by.Blunder).toLocaleString()}</td>
      {ev && <td className="pr-3 text-right tabular-nums">{n.toLocaleString()}</td>}
      {ev && <td className="pr-3 text-right tabular-nums">{n ? `${bbs(avg)} (${avgPct}%)` : "—"}</td>}
    </>
  );
}

export function GroupTable({
  title,
  first,
  rows,
  ds,
  keyOf,
  byId,
  ev,
  noUngraded,
}: {
  title: string;
  first: string;
  rows: readonly Row[];
  /** the decisions behind the rows, and each one's row */
  ds: readonly DecisionRecord[];
  keyOf: (d: DecisionRecord) => string | null | undefined;
  byId: ReadonlyMap<string, HandRecord>;
  ev?: boolean;
  noUngraded?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const on = rows.find((r) => r.key === open);
  const behind = useMemo(() => (on ? worstFirst(ds.filter((d) => keyOf(d) === on.key)) : []), [on, ds, keyOf]);
  const list = useId();
  const stands = rows.some((r) => r.bases);
  return (
    <div className="space-y-1">
      <h3 className="font-semibold">{title}</h3>
      <div className="relative scroll-x">
        <table aria-label={title} className="min-w-full text-left">
          <thead className="text-xs text-muted">
            <tr>
              <th scope="col" className="pr-3 font-normal">{first}</th>
              <th scope="col" className="pr-3 text-right font-normal">Graded</th>
              <th scope="col" className="pr-3 text-right font-normal">In the mix</th>
              <th scope="col" className="whitespace-nowrap pr-3 font-normal">95% range</th>
              <th scope="col" className="pr-3 text-right font-normal">Mistakes</th>
              {ev && <th scope="col" className="pr-3 text-right font-normal">By EV</th>}
              {ev && <th scope="col" className="pr-3 text-right font-normal">EV lost per decision</th>}
              {!noUngraded && <th scope="col" className="pr-3 text-right font-normal">Not graded</th>}
              {stands && <th scope="col" className="pr-3 font-normal">Stands on</th>}
              <th scope="col" className="font-normal">
                <span className="sr-only">Decisions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const split = GRADE_WAYS.filter((w) => r.ways?.[w]);
              return (
                <Fragment key={r.key}>
                  <tr aria-label={r.key} className="border-t border-border align-top">
                    <th scope="row" className="pr-3 font-normal">{r.key}</th>
                    <td className="pr-3 text-right tabular-nums">{r.graded.toLocaleString()}</td>
                    {r.ways ? (
                      <td colSpan={ev ? 5 : 3} className="pr-3 text-xs text-muted">
                        A figure for each way
                      </td>
                    ) : (
                      <Figures t={r} ev={ev} />
                    )}
                    {!noUngraded && <td className="pr-3 text-right tabular-nums">{(r.n - r.graded).toLocaleString()}</td>}
                    {stands && <td rowSpan={split.length + 1} className="min-w-40 pr-3 text-xs text-muted">{standsOn(r as BreakRow)}</td>}
                    <td className="text-right">
                      <button
                        type="button"
                        aria-expanded={open === r.key}
                        aria-controls={open === r.key ? list : undefined}
                        aria-label={`Decisions: ${r.key}`}
                        onClick={() => setOpen(open === r.key ? null : r.key)}
                        className="rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2"
                      >
                        Decisions
                      </button>
                    </td>
                  </tr>
                  {split.map((w) => {
                    const t = r.ways![w]!;
                    return (
                      <tr key={w} aria-label={`${r.key}, ${WAY_WORDS[w]}`} className="align-top">
                        <th scope="row" className="pl-3 pr-3 font-normal text-muted">{WAY_HEADS[w]}</th>
                        <td className="pr-3 text-right tabular-nums">{t.graded.toLocaleString()}</td>
                        <Figures t={t} ev={ev} />
                        {!noUngraded && <td />}
                        <td />
                      </tr>
                    );
                  })}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {on && (
        <div id={list}>
          <DecisionList title={on.key} ds={behind} byId={byId} />
        </div>
      )}
    </div>
  );
}

const LIST_MAX = 50;

export function DecisionList({ title, ds, byId }: { title: string; ds: readonly DecisionRecord[]; byId: ReadonlyMap<string, HandRecord> }) {
  const [params] = useSearchParams();
  return (
    <div className="space-y-1">
      <h3 className="font-semibold">{title}</h3>
      <ul aria-label={title} className="space-y-1">
        {ds.slice(0, LIST_MAX).map((d) => {
          const h = byId.get(d.handId);
          return (
            <li key={d.id}>
              <div className="flex flex-wrap items-center gap-x-2">
                {isGraded(d) && <VerdictTag v={d.verdict as Verdict} />}
                <span>
                  {d.pos} {h?.hole ?? ""} {d.street}: {d.action}
                  {d.situation ? ` (${d.situation})` : ""}
                </span>
                <span className="text-muted">{decisionBrief(d)}</span>
                <Link to={withParams(params, { hand: d.handId })} className="text-xs underline">
                  Hand {h?.number || ""}
                </Link>
              </div>
              {/* (what graded it named on the fold's line; the whole note, its caveats and its solve's figures, inside) */}
              <details className="text-xs text-muted">
                <summary className="cursor-pointer hover:text-text">{sourceBrief(d)}</summary>
                <p className="mt-0.5">{decisionNote(d)}</p>
                {isGraded(d) && !!d.mix?.length && <ExplainButton request={() => fromDecision(d, h)} />}
              </details>
            </li>
          );
        })}
      </ul>
      {ds.length > LIST_MAX && <p className="text-xs text-muted">The first {LIST_MAX} of {ds.length.toLocaleString()}.</p>}
    </div>
  );
}

/** The EV a graded decision lost, in words: as measured, and how much of it the verdict counts (a grade kept since
 * 2026-11-18 keeps the answer's noise: within it, or part of the hand's mix, nothing; past it, the excess). */
function lostWords(d: DecisionRecord): string {
  const head = `${d.roughEv ? "≈" : ""}${bbs(d.evLossBb)} lost (${d.lossPct}% of the pot)`;
  if (!d.basis && d.noise === undefined) return head;
  if (d.verdict === "Best" || d.verdict === "Correct")
    return `${head}, ${d.verdict === "Correct" && Math.round((d.freq ?? 0) * 1000) / 1000 >= MIX ? "part of the hand's mix" : justPast(d.evLossBb ?? 0, d.noise) ? "just past the answer's noise, too little to grade" : "within the answer's noise"}, not counted`;
  return d.noise && d.past !== undefined ? `${head}, ${bbs(d.past)} past the answer's noise` : head;
}

/** The answer's best in words: the grade's (by EV, of the actions within its noise the most played) since 2026-11-18, and
 * the top EV, that the EV lost is measured against, where that's another action; before, the most frequent. */
function bestWords(d: DecisionRecord, word: string): string {
  if (!d.best || d.best === d.matched) return "";
  const kept = !!d.basis || d.noise !== undefined;
  const top = kept ? topOf(d)?.[0] : undefined;
  return `, ${kept ? "best" : word} ${d.best} ${pct(d.bestFreq)}${top && top !== d.best && top !== (d.matched ?? d.action) ? ` (top EV ${top})` : ""}`;
}

/** A decision on one line: the EV it lost (or the answer's frequency where nothing weighs EV) and the answer's best. */
export function decisionBrief(d: DecisionRecord): string {
  if (!isGraded(d)) return `not graded: ${d.why ?? ""}`;
  const best = bestWords(d, "best");
  if (d.evLossBb != null && d.evLossBb > 0) return `${lostWords(d)}${best}`;
  return `the answer ${d.matched ?? d.action} ${pct(d.freq)}${best}`;
}

/** What graded a decision, in short (its first part, ≈ where approximate), and whether it's flagged: the fold's line. */
export function sourceBrief(d: DecisionRecord): string {
  if (!isGraded(d)) return "Why";
  const label = d.source === "charts" ? "≈ Preflop charts, by frequency (not a solve)" : `${/approximate/.test(d.label ?? "") ? "≈ " : ""}${(d.label ?? "").split(" · ")[0]}`;
  return `${label}${d.read ? " · checked at Fast" : ""}${flagged(d) ? " · flagged" : ""}`;
}

/** A graded decision in brief: what the answer does with your hand, and what it stands on. */
export function decisionNote(d: DecisionRecord): string {
  if (!isGraded(d)) return `not graded: ${d.why ?? ""}`;
  const parts = [`the answer ${d.matched ?? d.action} ${pct(d.freq)}${bestWords(d, "most often")}`];
  if (d.evLossBb != null) parts.push(d.evLossBb > 0 ? lostWords(d) : "no EV lost");
  if (d.roughEv) parts.push("a move the range almost never takes, so its EV is rough");
  if (d.capped) parts.push(d.capWhy ? d.capWhy.replace(/\.$/, "") : "a rough solve can't condemn a line, so this stops at Inaccuracy");
  if (d.clearWhy) parts.push(d.clearWhy.replace(/\.$/, ""));
  if (d.note) parts.push(d.note);
  if (d.pfWhy) parts.push(`not by the preflop solve here: ${d.pfWhy}`);
  if (d.off) parts.push(d.off);
  parts.push(d.source === "charts" ? "preflop charts, by frequency (not a solve)" : d.label);
  if (d.read) parts.push(`checked at Fast: the read said ${d.read.verdict}${d.read.label ? `, from ${d.read.label}` : ""}`);
  if (d.notChecked !== undefined) parts.push(`Fast couldn't grade it (${d.notChecked})`);
  if (flagged(d)) parts.push("flagged: worth checking at Fast");
  return parts.join(" · ");
}
