// Analyze: it opens on importing a session (ImportPanel.tsx), with the sessions kept listed under it (SessionViews.tsx), each
// opening as a review of its own (`sess`), Hold'em and PLO hands together. "All hands" looks at every Hold'em hand at once.
// Hand histories are read by the classic importer's port (hh/), kept in IndexedDB once each (data/hands.ts), under one row
// of filters in the URL that every report follows (FilterBar.tsx), and each hand replayed street by street with every
// decision of yours opening in Study; your decisions graded against the
// stored preflop solve or else the charts, and the flop library, or by triage or a solve (GradingPanel.tsx), each grade shown
// with what it stands on;
// your sittings and how the grades moved across them (SessionsPanel.tsx).
import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { GamePicker } from "@/components/GamePicker";
import { gameOf } from "@/engine/registry";
import { listPloHands, type PloHandRecord } from "@/data/ploHands";
import { bringIntoView } from "@/components/scroll";
import { PlayingCard } from "@/components/PlayingCard";
import { VerdictTag } from "@/components/VerdictTag";
import { recentSessions, type DecisionRecord, type HandRecord } from "@/data/db";
import { listDecisions, listHands, putDecisions, putHandNotes, PRACTICE_SITE } from "@/data/hands";
import { readTags } from "@/data/saved";
import type { Verdict } from "@/grading/grade";
import { finalSim, importHand, type ReplayedHand } from "@/hh/replay";
import { seatLabel, seatsOf } from "@/poker/seats";
import type { Move, Street } from "@/poker/table";
import { asideWords, filterHands, filterKey, HAND_FILTERS, lostByHand, STREETS, studyLinkAt, withMyHand } from "./analyze";
import { CLASSIC_SITE } from "./classic";
import { decisionNote } from "./DecisionTables";
import { FilterBar } from "./FilterBar";
import { GradePanel, GradeReport, type GradeHandle, type GradeProgress } from "./GradingPanel";
import { ImportBanner, ImportPanel, Imports, type Result } from "./ImportPanel";
import { leakParam, parseLeakParam } from "./leakDrill";
import { MissCards } from "./MissCards";
import { LeakDrill } from "./LeakDrillPanel";
import { decisionId, fillEarlier, lacksEarlier } from "./grading";
import { isGraded, isOk, lostByKind, missesOf, VERDICTS } from "./report";
import { exploitImports, exploitsApartNote, inSess, isEquilibriumHand, sessionsOf } from "./sessions";
import { SessionsPanel } from "./SessionsPanel";
import { BackHome, newestFirst, SessionHeader, SessionList, useGradedByHand } from "./SessionViews";
import { StatsPanel } from "./StatsPanel";
import { WinningsPanel } from "./WinningsPanel";
import { LIMITS } from "@/features/solve/setup";
import { handOut } from "@/features/review/fromAnalyze";
import { ADD_RULE } from "@/features/review/schedule";
import { AddToReview } from "./AddToReview";
import { HandPicture } from "@/features/picture/HandPicture";
import { PhoneColumns } from "@/components/PhoneColumns";
import { useWins } from "./useWins";
import { signed, type HandWin } from "./winnings";

/** hands listed before "Show all" */
export const ROW_LIMIT = 200;
/** the most listed at a press: tens of thousands of rows of cards would hold the page */
const ROW_STEP = 1000;
const NO_LOST: ReadonlyMap<string, number> = new Map();
const NO_EXPLOITS: ReadonlySet<string> = new Set();
const NO_HANDS: HandRecord[] = [];
const fmt = (x: number) => String(Math.round(x * 100) / 100);
const cardsOf = (s: string) => s.match(/../g) ?? [];
// each move said of another seat, and of you
const SAY: Record<string, [string, string]> = {
  fold: ["folds", "fold"],
  check: ["checks", "check"],
  call: ["calls", "call"],
  bet: ["bets", "bet"],
  raise: ["raises to", "raise to"],
  "all-in": ["goes all-in", "go all-in"],
};

// PLO's Analyze comes in its own chunk, so no PLO code loads with Hold'em's
const PloAnalyze = lazy(() => import("./PloAnalyze").then((m) => ({ default: m.PloAnalyze })));
const PloHandsTable = lazy(() => import("./PloAnalyze").then((m) => ({ default: m.PloHandsTable })));

/** Analyze: Hold'em, or another game the link names (`game`, engine/registry.ts). */
export function AnalyzePage(props: { rowLimit?: number } = {}) {
  const [params] = useSearchParams();
  if (gameOf(params.get("game")).id === "plo4")
    return (
      <Suspense fallback={<p className="text-sm text-muted">Loading</p>}>
        <PloAnalyze />
      </Suspense>
    );
  return <HoldemAnalyze {...props} />;
}

/** Everything kept that this page reads. */
async function readKept() {
  const [hands, decisions, exploits, plo] = await Promise.all([listHands(), listDecisions(), recentSessions("exploit", Infinity).then(exploitImports), listPloHands()]);
  return { hands, decisions, exploits, plo };
}
/** Every sitting, the exploit sessions' hands apart (they count nowhere). */
const sitsOf = (hands: readonly HandRecord[], exploits: ReadonlySet<string>, plo: readonly PloHandRecord[]) => sessionsOf(exploits.size ? hands.filter((h) => !exploits.has(h.importId)) : hands, plo);

function HoldemAnalyze({ rowLimit = ROW_LIMIT }: { rowLimit?: number }) {
  const [params, setParams] = useSearchParams();
  const [hands, setHands] = useState<HandRecord[] | null>(null);
  const [plo, setPlo] = useState<readonly PloHandRecord[]>([]);
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  // (the `game` filter's: a kept hand doesn't say it was an exploit session's)
  const [exploits, setExploits] = useState(NO_EXPLOITS);
  const [n, setN] = useState(0);
  const reload = () => setN((x) => x + 1);
  useEffect(() => {
    let alive = true;
    const ctl = new AbortController();
    void readKept().then(({ hands: h, decisions: d, exploits: x, plo: o }) => {
      if (!alive) return;
      setHands(h);
      setPlo(o);
      setDecisions(d);
      setExploits(x);
      // grades kept before they carried what you'd done earlier in the hand get it from their histories, once, and are
      // saved so: the rows that need it (VPIP, PFR, the check-raise, the river barrel against the answer) count them too
      if (d.some(lacksEarlier))
        void fillEarlier(d, new Map(h.map((x) => [x.id, x])), { signal: ctl.signal }).then((filled) => {
          if (!alive || !filled.length) return;
          void putDecisions(filled);
          const by = new Map(filled.map((x) => [x.id, x]));
          setDecisions((prev) => prev.map((x) => by.get(x.id) ?? x));
        });
    });
    return () => {
      alive = false;
      ctl.abort();
    };
  }, [n]);
  // graded decisions as they come (null: all forgotten)
  const onGraded = (ds: DecisionRecord[] | null) =>
    setDecisions((prev) => {
      if (!ds) return [];
      const m = new Map(prev.map((d) => [d.id, d]));
      for (const d of ds) m.set(d.id, d);
      return [...m.values()];
    });

  const id = params.get("hand");
  const drillParam = params.get("drill");
  const drill = useMemo(() => parseLeakParam(drillParam), [drillParam]);
  const open = id ? hands?.find((h) => h.id === id) : undefined;
  // (the filters apply to every report. Grading adds decisions hand by hand: what counts them follows at its own pace)
  const later = useDeferredValue(decisions);
  const lost = useMemo(() => lostByHand(later), [later]);
  const key = filterKey(params);
  const filters = useMemo(() => new URLSearchParams(key), [key]);
  // (the same hands, the same array, while the filters stand: opening a hand, or a grade, recounts nothing)
  const lostFor = filters.get("lost") ? lost : NO_LOST;
  const shown = useMemo(() => (hands ? filterHands(hands, filters, lostFor, exploits) : null), [hands, filters, lostFor, exploits]);
  const shownById = useMemo(() => new Map(shown?.map((h) => [h.id, h])), [shown]);
  const lossesShown = useMemo(() => lostByKind(later, shownById), [later, shownById]);
  // (an exploit session's hands stay listed and count nowhere: sessions.ts exploitsApartNote)
  const played = useMemo(() => (hands && exploits.size ? hands.filter((h) => !exploits.has(h.importId)) : hands), [hands, exploits]);
  // (what a leak is made of, as its drill deals: a tournament hand's decisions are in no leak)
  const leakHands = useMemo(() => played?.filter((h) => isEquilibriumHand(h, exploits)), [played, exploits]);
  const counted = useMemo(() => (shown && exploits.size ? shown.filter((h) => !exploits.has(h.importId)) : shown), [shown, exploits]);
  const countedById = useMemo(() => new Map(counted?.map((h) => [h.id, h])), [counted]);
  const losses = useMemo(() => lostByKind(later, countedById), [later, countedById]);
  const graded = useMemo(() => later.reduce((n, d) => n + Number(isGraded(d)), 0), [later]);
  const openDecisions = useMemo(() => (open ? decisions.filter((d) => d.handId === open.id) : []), [open, decisions]);
  const [result, setResult] = useState<Result | null>(null);
  const set = (o: Record<string, string | null>) =>
    setParams(
      (p) => {
        const q = new URLSearchParams(p);
        for (const [k, v] of Object.entries(o)) if (v) q.set(k, v);
        else q.delete(k);
        // (the last filter cleared, or the hand closed, stays among all the hands: the import page is the bare link's)
        if (isHome(q)) q.set("tab", tabOf(p));
        return q;
      },
      { replace: true },
    );

  // ---- one session (`sess`): its hands, what they won and what's graded, whatever the filters inside it
  const sess = params.get("sess");
  // (in the order played, as Your sessions' line and its latest third are read; and newest first, as they're listed)
  const inOrder = useMemo(() => (hands ? sitsOf(hands, exploits, plo) : []), [hands, exploits, plo]);
  const sits = useMemo(() => newestFirst(inOrder), [inOrder]);
  const place = sess ? sits.findIndex((s) => s.key === sess) : -1;
  const sit = place < 0 ? undefined : sits[place];
  const inSession = useMemo(() => (sess && played ? played.filter(inSess(sess)) : NO_HANDS), [sess, played]);
  const ploShown = useMemo(() => (sess ? plo.filter(inSess(sess)) : []), [sess, plo]);
  const wins = useWins(inSession);
  const gradedBy = useGradedByHand(later);
  const tally = useMemo(() => {
    const t = { total: 0, graded: 0, missed: 0 };
    for (const h of inSession) {
      const g = gradedBy.get(h.id);
      t.total += h.decisions;
      t.graded += g?.graded ?? 0;
      t.missed += g?.missed ?? 0;
    }
    return t;
  }, [inSession, gradedBy]);
  // (the order the session's hands are listed in, which Previous and Next follow)
  const [sort, setSort] = useState<HandSort>("new");
  const ordered = useMemo(() => (shown && sess ? sortHands(shown, sort, wins, lost, gradedBy) : shown), [shown, sess, sort, wins, lost, gradedBy]);
  const grader = useRef<GradeHandle>(null);
  const [grading, setGrading] = useState<GradeProgress | null>(null);

  // ---- after an import: straight to the session it's of, or the list, where it's of several
  const [fresh, setFresh] = useState<ReadonlySet<string>>(NO_EXPLOITS);
  const onImported = (ids: ReadonlySet<string>) =>
    void readKept().then((k) => {
      setHands(k.hands);
      setPlo(k.plo);
      setDecisions(k.decisions);
      setExploits(k.exploits);
      const met = sitsOf(k.hands, k.exploits, k.plo).filter((s) => s.hands.some((h) => ids.has(h.id)) || s.plo.some((h) => ids.has(h.id)));
      setFresh(new Set(met.map((s) => s.key)));
      if (met.length === 1) setParams(new URLSearchParams({ sess: met[0]!.key }));
    });

  const tab = tabIn(tabOf(params), sess !== null, inSession.length > 0 || !ploShown.length, ploShown.length > 0);
  // (the grading panel stays once it's been opened, so a run goes on while you read the hands)
  const gradeFor = sess ?? "all";
  const [gradeSeen, setGradeSeen] = useState<string | null>(null);
  if (tab === "grades" && gradeSeen !== gradeFor) setGradeSeen(gradeFor);
  const total = useMemo(() => played?.reduce((n, h) => n + h.decisions, 0) ?? 0, [played]);
  // (worst first, the hands the filters show: what "Review your misses" deals, a card at a time)
  const misses = useMemo(() => missesOf(later.filter((d) => countedById.has(d.handId))), [later, countedById]);
  const missed = misses.length;
  const miss = params.get("miss");
  const go = (t: Tab) => set({ tab: t === "hands" && sess ? null : t });
  const at = open && ordered ? ordered.findIndex((h) => h.id === open.id) : -1;

  const detail = open && (
              <HandDetail
                hand={open}
                decisions={openDecisions}
                exploits={exploits}
                prev={at > 0 ? ordered![at - 1]!.id : undefined}
                next={at >= 0 ? ordered![at + 1]?.id : undefined}
                onStep={(to) => set({ hand: to })}
                onSaved={(h) => setHands((prev) => prev && prev.map((x) => (x.id === h.id ? h : x)))}
                onClose={() => {
                  // (back to the row's button that opened it, or, not listed now, the page's main)
                  const opener = [...document.querySelectorAll<HTMLElement>("[data-open-hand]")].find((b) => b.dataset.openHand === open.id);
                  (opener ?? document.getElementById("main"))?.focus();
                  set({ hand: null });
                }}
              />
  );

  if (hands === null || shown === null)
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">Analyze</h1>
        <p className="text-sm text-muted">Reading the hands kept here…</p>
      </div>
    );
  const banner = result && <ImportBanner r={result} onClose={() => setResult(null)} />;

  if (isHome(params) || !(hands.length || plo.length))
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-semibold tracking-tight">Analyze</h1>
        <ImportPanel onImported={onImported} setResult={setResult} />
        {banner}
        {sits.length > 0 && (
          <section aria-label="Your sessions" className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <h2 className="text-lg font-semibold">Review a session</h2>
              <span className="flex-1" />
              {hands.length > 0 && (
                <Link to="/analyze?tab=hands" className="text-sm underline underline-offset-2">
                  All hands together
                </Link>
              )}
              {plo.length > 0 && (
                <Link to="/analyze?game=plo4" className="text-sm underline underline-offset-2">
                  All PLO hands
                </Link>
              )}
            </div>
            <SessionList sits={sits} decisions={later} fresh={fresh} />
          </section>
        )}
        {(hands.length > 0 || plo.length > 0) && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">Manage or delete imports</summary>
            <div className="mt-2">
              <Imports hands={hands} plo={plo} onChange={reload} />
            </div>
          </details>
        )}
      </div>
    );

  const gradePanel = (sess ? inSession.length > 0 : !!played?.length) && (sess || gradeSeen === gradeFor) && (
    <div hidden={tab !== "grades" || miss !== null}>
      <GradePanel key={gradeFor} handle={grader} hands={sess ? counted! : played!} decisions={decisions} onGraded={onGraded} onRunning={setGrading} forget={!sess} />
    </div>
  );
  return (
    <div className="space-y-4">
      {sess ? (
        <SessionHeader
          sess={sess}
          s={sit}
          hands={hands}
          older={place < 0 ? undefined : sits[place + 1]}
          newer={place < 0 ? undefined : sits[place - 1]}
          wins={wins}
          {...tally}
          grading={grading}
          reviewing={miss !== null}
          onGrade={() => {
            go("grades");
            grader.current?.start();
          }}
          onReview={() => set({ miss: "1", hand: null })}
          onClear={() => {
            document.getElementById("main")?.focus();
            set({ sess: null });
          }}
        />
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <BackHome />
            <span className="flex-1" />
            <GamePicker page="analyze" current="nlhe" />
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-2xl font-semibold">All hands</h1>
            <Overview hands={hands.length} total={total} graded={graded} missed={missed} go={go} reviewing={miss !== null} onReview={() => set({ miss: "1", hand: null })} />
          </div>
        </div>
      )}
      {miss === null && banner}
      {miss === null && <TabBar tab={tab} tabs={sess ? tabsOf(inSession.length > 0 || !ploShown.length, ploShown.length > 0) : ALL_TABS} go={go} />}
      {/* (one place in the page whatever's shown, so a run goes on through the tabs and the misses) */}
      {gradePanel}
      {miss !== null ? (
        <>
          <MissCards misses={misses} byId={countedById} k={Number(miss) - 1 || 0} setK={(k) => set({ miss: String(k + 1) })} onClose={() => set({ miss: null, hand: null })} />
          {detail}
        </>
      ) : (
          <div role="tabpanel" id={`analyze-${tab}`} aria-labelledby={`analyze-tab-${tab}`} className="space-y-4">
            {tab !== "plo" && (
              <FilterBar
                hands={sess ? inSession : hands}
                shown={sess ? counted! : shown}
                graded={sess ? tally.graded : graded}
                gradedShown={lossesShown.reduce((n, k) => n + k.graded, 0)}
                params={params}
                set={set}
                inSession={sess !== null}
              />
            )}
            {leakHands && counted && drill && <LeakDrill key={leakParam(drill)} leak={drill} decisions={decisions} hands={counted.filter((h) => isEquilibriumHand(h, exploits))} kept={leakHands} onClose={() => set({ drill: null })} />}
            {tab !== "plo" && detail}
            {tab !== "plo" && id && !open && <p className="text-sm text-muted">That hand isn't kept in this browser (deleted, or imported in another).</p>}
            {tab === "hands" && ordered && (
              <>
                {sess && inSession.length > 1 && <SortBar sort={sort} setSort={setSort} graded={tally.graded > 0} />}
                {sess ? (
                  <HandsTable hands={inSession} shown={ordered} set={set} rowLimit={rowLimit} of={{ wins, graded: gradedBy, decisions: later, lost }} open={id} />
                ) : (
                  <HandsTable hands={hands} shown={ordered} set={set} rowLimit={rowLimit} open={id} />
                )}
                {counted && counted.length < shown.length && <p className="text-sm text-muted">{exploitsApartNote(shown.length - counted.length)}</p>}
              </>
            )}
            {tab === "plo" && (
              <section aria-label="PLO hands" className="space-y-2">
                <p className="text-sm text-muted">Open a hand to see how it was played. A heads-up street is graded on a solve you run in Study; preflop and the rest aren&rsquo;t graded.</p>
                <Suspense fallback={<p className="text-sm text-muted">Loading</p>}>
                  <PloHandsTable hands={ploShown} />
                </Suspense>
              </section>
            )}
            {tab === "grades" && played && counted && <GradeReport decisions={later} hands={counted} of={sess ? inSession.length : played.length} exploits={exploits} />}
            {tab === "results" && counted && (counted.length > 0 ? <WinningsPanel hands={counted} of={sess ? inSession.length : (played?.length ?? hands.length)} losses={losses} /> : <Nothing />)}
            {tab === "stats" && counted && (counted.length > 0 ? <StatsPanel hands={counted} of={sess ? inSession.length : (played?.length ?? hands.length)} /> : <Nothing />)}
            {tab === "sessions" &&
              played &&
              (played.length > 0 ? (
                <SessionsPanel hands={played} sits={inOrder} decisions={decisions} params={params} lost={lost} exploits={exploits} onPick={(key) => set({ sess: key, tab: null, hand: null })} />
              ) : (
                <Nothing />
              ))}
          </div>
      )}
    </div>
  );
}

// The views of all the hands, or of one session, one at a time, in the URL (`tab`; Hands when it's absent, the grades when
// a leak drill is open). `import` is the page the bare link opens.
const TABS = [
  ["hands", "Hands"],
  ["plo", "PLO"],
  ["grades", "Grades & leaks"],
  ["results", "Results"],
  ["stats", "Stats"],
  ["sessions", "Sessions"],
] as const;
export type Tab = (typeof TABS)[number][0] | "import";
export const tabOf = (p: URLSearchParams): Tab => {
  const t = p.get("tab");
  return t === "import" || TABS.some(([k]) => k === t) ? (t as Tab) : p.get("drill") ? "grades" : "hands";
};
type TabList = readonly (typeof TABS)[number][];
const ALL_TABS: TabList = TABS.filter(([k]) => k !== "plo");
/** A session's: PLO where it has some, and nothing of Hold'em's where it has none. (How the sessions compare is the
 * Sessions tab of all the hands.) */
const tabsOf = (holdem: boolean, plo: boolean): TabList => TABS.filter(([k]) => (k === "plo" ? plo : holdem && k !== "sessions"));
/** The tab shown: one a link names that isn't there falls back to the first there is. */
const tabIn = (t: Tab, session: boolean, holdem: boolean, plo: boolean): Tab => {
  const list = session ? tabsOf(holdem, plo) : ALL_TABS;
  return list.some(([k]) => k === t) ? t : list[0]![0];
};

/** The bare link, or the import box named: no hand, drill, filter or view asked for. */
function isHome(p: URLSearchParams): boolean {
  const t = p.get("tab");
  return t ? t === "import" : !["hand", "drill", "miss", ...HAND_FILTERS].some((k) => p.get(k));
}

function TabBar({ tab, tabs, go }: { tab: Tab; tabs: TabList; go: (t: Tab) => void }) {
  const at = tabs.findIndex(([k]) => k === tab);
  const key = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : step ? (at + step + tabs.length) % tabs.length : -1;
    if (to < 0) return;
    e.preventDefault();
    go(tabs[to]![0]);
    document.getElementById(`analyze-tab-${tabs[to]![0]}`)?.focus();
  };
  return (
    <div role="tablist" aria-label="Analyze views" onKeyDown={key} className="scroll-x flex gap-1 border-b border-border/80">
      {tabs.map(([k, label]) => (
        <button
          key={k}
          id={`analyze-tab-${k}`}
          type="button"
          role="tab"
          aria-selected={k === tab}
          aria-controls={`analyze-${k}`}
          tabIndex={k === tab ? 0 : -1}
          onClick={() => go(k)}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors ${k === tab ? "border-accent font-medium text-text" : "border-transparent text-muted hover:border-border hover:text-text"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** What's here and the one thing to do next: grade, then review what the grades found. */
type Act = { label: string; to?: string; act?: () => void };
function Overview({ hands, total, graded, missed, go, reviewing, onReview }: { hands: number; total: number; graded: number; missed: number; go: (t: Tab) => void; reviewing: boolean; onReview: () => void }) {
  const next: Act = !graded
    ? { label: "Grade your decisions", act: () => go("grades") }
    : missed
      ? { label: `Review ${missed.toLocaleString()} ${missed === 1 ? "miss" : "misses"}`, act: onReview }
      : { label: "Import a new session", to: "/analyze" };
  const main = "ml-auto btn-primary";
  return (
    <section aria-label="Overview" className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
      <span className="tabular-nums">
        {hands.toLocaleString()} {hands === 1 ? "hand" : "hands"} · {graded ? `${graded.toLocaleString()} of ${total.toLocaleString()} decisions graded` : "none graded yet"}
        {graded > 0 && (
          <>
            {" · "}
            <span title="Inaccuracy, Mistake or Blunder">
              {missed.toLocaleString()} outside the mix
            </span>
          </>
        )}
      </span>
      {!reviewing &&
        (next.to ? (
          <Link to={next.to} className={main}>
            {next.label}
          </Link>
        ) : (
          <button type="button" onClick={next.act} className={main}>
            {next.label}
          </button>
        ))}
    </section>
  );
}

function Nothing() {
  return <p className="text-sm text-muted">None of the hands the filters show counts here.</p>;
}

type HandSort = "new" | "swing" | "worst";
type GradedBy = ReadonlyMap<string, { graded: number; missed: number }>;

/** A session's hands in the order asked for: as played (the latest first), by what they won or lost, or the costliest of
 * your decisions first (the EV given up, then the number outside the mix). Ties stay as played. */
function sortHands(hands: HandRecord[], by: HandSort, wins: ReadonlyMap<string, HandWin> | null, lost: ReadonlyMap<string, number>, graded: GradedBy): HandRecord[] {
  if (by === "new") return hands;
  const size = (h: HandRecord) => Math.abs(wins?.get(h.id)?.net ?? 0);
  if (by === "swing") return [...hands].sort((a, b) => size(b) - size(a));
  return [...hands].sort((a, b) => (lost.get(b.id) ?? 0) - (lost.get(a.id) ?? 0) || (graded.get(b.id)?.missed ?? 0) - (graded.get(a.id)?.missed ?? 0));
}

function SortBar({ sort, setSort, graded }: { sort: HandSort; setSort: (s: HandSort) => void; graded: boolean }) {
  const opts: [HandSort, string][] = [["new", "Latest first"], ["swing", "Biggest wins and losses"], ...(graded ? ([["worst", "Worst plays"]] as [HandSort, string][]) : [])];
  return (
    <div role="group" aria-label="Order of the hands" className="segmented inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg border border-border bg-surface-2 p-0.5 text-sm">
      {opts.map(([k, label]) => (
        <button key={k} type="button" aria-pressed={sort === k} onClick={() => setSort(k)} className={`whitespace-nowrap rounded-md px-3 py-1 transition-colors ${sort === k ? "bg-surface-3 font-medium text-text shadow-xs" : "text-muted hover:text-text"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** What a session's rows add: each hand's result, and the worst of your decisions in it. */
interface SessionCols {
  wins: ReadonlyMap<string, HandWin> | null;
  graded: GradedBy;
  decisions: readonly DecisionRecord[];
  lost: ReadonlyMap<string, number>;
}

/** The worst verdict in each hand graded. */
function useWorst(of: SessionCols | undefined): ReadonlyMap<string, Verdict> {
  const ds = of?.decisions;
  return useMemo(() => {
    const m = new Map<string, Verdict>();
    for (const d of ds ?? []) {
      if (!isGraded(d)) continue;
      const v = d.verdict as Verdict;
      const was = m.get(d.handId);
      if (!was || VERDICTS.indexOf(v) > VERDICTS.indexOf(was)) m.set(d.handId, v);
    }
    return m;
  }, [ds]);
}

function HandsTable({
  hands,
  shown,
  set,
  rowLimit,
  of,
  open,
}: {
  hands: HandRecord[];
  /** the hands the filters show */
  shown: HandRecord[];
  set: (o: Record<string, string | null>) => void;
  rowLimit: number;
  /** in one session's review */
  of?: SessionCols;
  /** the hand open above */
  open: string | null;
}) {
  const [limit, setLimit] = useState(rowLimit);
  const worst = useWorst(of);
  if (!hands.length) return <p className="panel p-3 text-sm text-muted">No Hold&rsquo;em hands here.</p>;
  const listed = shown.slice(0, limit);
  const rest = shown.length - listed.length;
  // (a session's seat, pot type and pot give way on a phone to what it won and how it was played)
  const less = of ? "phone-col " : "";
  const result = (h: HandRecord) => {
    const net = of?.wins?.get(h.id)?.net;
    return net == null ? <span className="text-muted">{of?.wins ? "–" : "…"}</span> : <span className={net >= 0.05 ? "text-accent" : net <= -0.05 ? "text-danger-soft" : ""}>{signed(net)}</span>;
  };
  const wrap = (table: ReactNode) => (of ? <PhoneColumns hidden={["Your seat", "Pot type", "Pot"]}>{table}</PhoneColumns> : table);
  return (
    <section aria-label="Hands" className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <h2 className="text-lg font-semibold">Hands</h2>
        <span className="text-muted">
          {shown.length.toLocaleString()} of {hands.length.toLocaleString()}
        </span>
      </div>
      {/* (a row opens its hand: a click anywhere on it, or its Played button from the keyboard, whose press reaches the
          row too) */}
      {wrap(
        <div className="scroll-x overflow-hidden rounded-xl border border-border bg-surface">
          <table className="w-full text-sm">
            <thead className="bg-surface-2/80 text-left">
              <tr>
                <th className="px-3 py-2">Played</th>
                <th className={`${less}px-3 py-2`}>Your seat</th>
                <th className="px-3 py-2">Cards</th>
                <th className="px-3 py-2">Board</th>
                <th className={`${less}px-3 py-2`}>Pot type</th>
                <th className={`${less}px-3 py-2 text-right`}>Pot (bb)</th>
                {of && (
                  <>
                    <th className="px-3 py-2 text-right">Won (bb)</th>
                    <th className="px-3 py-2">Your play</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {listed.map((h) => (
                <tr key={h.id} aria-label={`Hand ${h.number || h.id}`} aria-current={h.id === open || undefined} onClick={() => set({ hand: h.id })} className={`cursor-pointer ${h.id === open ? "bg-surface-3" : ""}`}>
                  <td className="px-2 py-1 text-xs">
                    <button
                      type="button"
                      data-open-hand={h.id}
                      aria-label={h.played ? `Open the hand played ${h.played}` : "Open the hand"}
                      className="whitespace-nowrap text-left underline decoration-border underline-offset-2 hover:decoration-current"
                    >
                      {(of ? h.played.slice(11) : h.played) || "–"}
                    </button>
                    {(h.tags?.length || h.note) && (
                      <span className="mt-0.5 flex flex-wrap gap-1">
                        {h.tags?.map((t) => (
                          <span key={t} className="rounded bg-surface-2 px-1 text-xs">
                            {t}
                          </span>
                        ))}
                        {h.note && <span className="text-xs text-muted" title={h.note}>note</span>}
                      </span>
                    )}
                  </td>
                  <td className={`${less}px-2 py-1`}>
                    {seatLabel(h.hero, h.players)} <span className="text-xs text-muted">of {h.players}</span>
                  </td>
                  <td className="px-2 py-1">
                    <span className="flex gap-0.5">
                      {cardsOf(h.hole).map((c) => (
                        <PlayingCard key={c} card={c} size="sm" />
                      ))}
                    </span>
                  </td>
                  <td className="px-2 py-1">
                    <span className="flex gap-0.5">
                      {cardsOf(h.board).map((c) => (
                        <PlayingCard key={c} card={c} size="sm" />
                      ))}
                    </span>
                  </td>
                  <td className={`${less}whitespace-nowrap px-2 py-1`}>{h.potType}</td>
                  <td className={`${less}px-2 py-1 text-right tabular-nums`}>{fmt(h.pot)}</td>
                  {of && (
                    <>
                      <td className="whitespace-nowrap px-2 py-1 text-right tabular-nums">{h.tournament !== undefined ? <span className="text-muted">chips</span> : result(h)}</td>
                      <td className="whitespace-nowrap px-2 py-1">
                        {worst.has(h.id) ? <VerdictTag v={worst.get(h.id)!} /> : <span className="text-xs text-muted">not graded</span>}
                        {(of.lost.get(h.id) ?? 0) > 0 && <span className="ml-1 text-xs text-muted">−{fmt(of.lost.get(h.id)!)}bb</span>}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )}
      {!shown.length && <p className="text-sm text-muted">No hand kept matches these filters.</p>}
      {rest > 0 && (
        <p className="text-sm text-muted">
          {listed.length.toLocaleString()} of {shown.length.toLocaleString()} hands listed{of ? "" : ", the latest played first"}.{" "}
          <button type="button" onClick={() => setLimit(limit + ROW_STEP)} className="underline">
            {rest <= ROW_STEP ? `Show all ${shown.length.toLocaleString()} hands` : `Show ${ROW_STEP.toLocaleString()} more`}
          </button>
        </p>
      )}
    </section>
  );
}

function HandDetail({
  hand,
  decisions,
  exploits,
  prev,
  next,
  onStep,
  onSaved,
  onClose,
}: {
  hand: HandRecord;
  decisions: DecisionRecord[];
  exploits: ReadonlySet<string>;
  /** the hands above and below it in the list */
  prev: string | undefined;
  next: string | undefined;
  onStep: (id: string) => void;
  onSaved: (h: HandRecord) => void;
  onClose: () => void;
}) {
  const graded = useMemo(() => new Map(decisions.map((d) => [d.id, d])), [decisions]);
  const box = useRef<HTMLElement>(null);
  // (opened from the table below it: brought into view, with the keyboard where its row's button had it, and not on a link's first load)
  useEffect(() => {
    bringIntoView(box.current);
    if (document.activeElement?.closest("[data-open-hand]")) box.current?.focus({ preventScroll: true });
  }, [hand.id]);
  const r = useMemo((): ReplayedHand | string => {
    try {
      return importHand(hand.text);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [hand.text]);
  if (typeof r === "string")
    return (
      <section ref={box} tabIndex={-1} aria-label="Hand" className="panel p-3 text-sm">
        <p role="alert">This hand can't be read again: {r}</p>
      </section>
    );
  const h = r.hand;
  const sim = finalSim(r);
  const out = handOut(hand, exploits);
  const misses = decisions.some((d) => isGraded(d) && !isOk(d));
  const stacks = Object.entries(r.setup.stacks);
  const even = stacks.every(([, v]) => v === stacks[0]![1]);
  return (
    <section ref={box} tabIndex={-1} aria-label="Hand" className="scroll-mt-16 space-y-3 panel p-3 text-sm">
      <div className="flex flex-wrap items-start gap-2">
        <div className="space-y-0.5">
          <h2 className="text-lg font-semibold">
            {hand.site} hand{hand.number ? ` #${hand.number}` : ""}
          </h2>
          <p className="text-muted">
            {[hand.played, `${h.players}-handed`, `big blind ${hand.bb}`, h.tournament ? `tournament ${h.tournament.name ?? h.tournament.id ?? ""}` : null, h.ante ? `${fmt(h.ante)}bb ante` : null, h.straddle ? `${seatsOf(h.players)[0]} straddles` : null]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <span className="flex-1" />
        {(prev ?? next) && (
          <>
            <button type="button" aria-label="Previous hand" disabled={!prev} onClick={() => onStep(prev!)} className="btn-secondary h-7 px-2.5 text-xs disabled:opacity-40">
              ‹ Previous
            </button>
            <button type="button" aria-label="Next hand" disabled={!next} onClick={() => onStep(next!)} className="btn-secondary h-7 px-2.5 text-xs disabled:opacity-40">
              Next ›
            </button>
          </>
        )}
        <button type="button" onClick={onClose} className="btn-secondary h-7 px-2.5 text-xs">
          Close
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span>
          You are <b>{seatLabel(h.hero, h.players)}</b> with
        </span>
        <span className="flex gap-0.5">
          {h.hole.map((c) => (
            <PlayingCard key={c} card={c} size="sm" />
          ))}
        </span>
        <span className="text-muted">
          {even ? `${fmt(h.stack)}bb stacks` : `you ${fmt(h.stack)}bb; ${stacks.filter(([p]) => p !== h.hero).map(([p, v]) => `${seatLabel(p, h.players)} ${fmt(v)}`).join(", ")}`}
        </span>
      </div>
      <ol className="space-y-2">
        {STREETS.map((st) => (
          <StreetRow key={st} r={r} street={st} graded={(i) => graded.get(decisionId(hand.id, st, i))} hand={out ? null : hand} />
        ))}
      </ol>
      <p className="text-muted">
        Pot {fmt(sim.pot)}bb ({hand.end}).
        {hand.site === PRACTICE_SITE ? ` Played in Practice${hand.playedFor ? ", preflop from the charts" : ""}.` : hand.site === CLASSIC_SITE ? " From the older gto-solver site." : ""}
        {decisions.length ? "" : " Not graded yet."}
        {hand.revealed?.length ? ` ${asideWords(hand)}` : ""}
        {h.ante > LIMITS.ante && ` Ante over ${LIMITS.ante}bb: doesn't open in Study.`}
        {h.tournament && " Tournament hand: chips, no ICM; “with prizes” opens Tournaments."}
      </p>
      {misses && <p className="text-xs text-muted">{out ?? ADD_RULE}</p>}
      {r.warnings.length > 0 && (
        <ul className="list-disc pl-5 text-xs text-muted" aria-label="Warnings">
          {r.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <HandPicture key={hand.id} of={{ kind: "analyze", hand, replayed: r, decisions }} />
      </div>
      <HandNotes key={`notes|${hand.id}`} hand={hand} onSaved={onSaved} />
    </section>
  );
}

/** Your tags and note on a kept hand: searchable, a tag filters the table, both kept in the backup. */
function HandNotes({ hand, onSaved }: { hand: HandRecord; onSaved: (h: HandRecord) => void }) {
  const [edit, setEdit] = useState(false);
  const [tags, setTags] = useState((hand.tags ?? []).join(", "));
  const [note, setNote] = useState(hand.note ?? "");
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    const h = await putHandNotes(hand.id, readTags(tags), note).catch(() => undefined);
    if (!h) return setErr("Not saved: this browser keeps nothing here, or the hand was deleted.");
    setErr(null);
    setEdit(false);
    onSaved(h);
  };
  if (edit)
    return (
      <div aria-label="Your tags and note" role="group" className="space-y-1">
        <input aria-label="Tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Tags, separated by commas" className="w-full rounded border border-border bg-surface-2 px-2 py-1" />
        <textarea aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="A note on this hand" className="w-full rounded border border-border bg-surface-2 px-2 py-1" />
        <div className="flex gap-2">
          <button type="button" onClick={() => void save()} className="rounded bg-accent px-3 py-1 font-medium text-bg">
            Save
          </button>
          <button
            type="button"
            onClick={() => {
              setTags((hand.tags ?? []).join(", "));
              setNote(hand.note ?? "");
              setEdit(false);
            }}
            className="rounded border border-border px-3 py-1 hover:bg-surface-2"
          >
            Cancel
          </button>
        </div>
        {err && <p role="alert" className="text-danger">{err}</p>}
      </div>
    );
  return (
    <div aria-label="Your tags and note" role="group" className="flex flex-wrap items-center gap-2">
      {hand.tags?.map((t) => (
        <span key={t} className="rounded bg-surface-2 px-1.5 py-0.5 text-xs">
          {t}
        </span>
      ))}
      {hand.note && <p className="w-full whitespace-pre-wrap">{hand.note}</p>}
      <button type="button" onClick={() => setEdit(true)} className="rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2">
        {hand.tags?.length || hand.note ? "Edit tags and note" : "Add tags or a note"}
      </button>
    </div>
  );
}

const NEW_CARDS: Record<Street, [number, number]> = { preflop: [0, 0], flop: [0, 3], turn: [3, 4], river: [4, 5] };

/** `hand`: the kept hand, where its decisions can go to Review. */
function StreetRow({ r, street, graded, hand }: { r: ReplayedHand; street: Street; graded: (i: number) => DecisionRecord | undefined; hand: HandRecord | null }) {
  const h = r.hand;
  const moves = r.lines[street];
  const cards = h.board.slice(...NEW_CARDS[street]);
  if (street !== "preflop" && !cards.length && !moves.length) return null;
  const say = (m: Move) => {
    const you = m.pos === h.hero;
    return `${you ? "You" : seatLabel(m.pos, h.players)} ${SAY[m.action]?.[you ? 1 : 0] ?? m.action}${m.to !== undefined ? ` ${fmt(m.to)}` : ""}`;
  };
  return (
    <li aria-label={street} className="space-y-1">
      <div className="flex items-center gap-2">
        <span className="w-14 text-xs uppercase text-muted">{street}</span>
        {cards.map((c) => (
          <PlayingCard key={c} card={c} size="sm" />
        ))}
      </div>
      {moves.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 pl-16">
          {moves.map((m, i) => {
            const you = m.pos === h.hero;
            const spot = you ? studyLinkAt(r, street, i, hand?.setup) : null;
            const link = spot ? withMyHand(spot, hand?.hole) : null;
            const d = you ? graded(i) : undefined;
            return (
              <li key={i} className={you ? "font-semibold" : "text-muted"}>
                {say(m)}
                {d && (
                  <span role="group" className="ml-1 inline-flex items-center gap-1 font-normal" aria-label={`Grade of ${street} decision ${i + 1}`} title={decisionNote(d)}>
                    {isGraded(d) ? <VerdictTag v={d.verdict as Verdict} /> : <span className="text-xs text-muted">not graded</span>}
                    {d.evLossBb != null && d.evLossBb > 0 && <span className="text-xs text-muted">−{d.roughEv ? "≈" : ""}{fmt(d.evLossBb)}bb</span>}
                    {street === "preflop" && isGraded(d) && (d.source === "preflop-solve" || d.source === "charts" || d.source === "limped-solve") && <span className="text-xs text-muted">{d.source === "charts" ? "charts" : d.source === "limped-solve" ? "limped-pot solve" : "preflop solve"}</span>}
                    {hand && isGraded(d) && !isOk(d) && <AddToReview d={d} hand={hand} r={r} name={`${street} decision ${i + 1}`} />}
                  </span>
                )}
                {link && (
                  <>
                    {" "}
                    <Link to={link} className="text-xs font-normal underline" aria-label={`Study ${street} decision ${i + 1}`}>
                      Study
                    </Link>
                    {h.tournament && (
                      <>
                        {" "}
                        <Link to={link.replace(/^\/study\?/, "/tournaments?")} className="text-xs font-normal underline" aria-label={`Set up ${street} decision ${i + 1} as a tournament`}>
                          with prizes
                        </Link>
                      </>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
