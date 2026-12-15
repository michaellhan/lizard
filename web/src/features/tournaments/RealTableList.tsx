// The real final tables on the Tournaments page (realTables.ts): each event's last table as its live report published it,
// with its source, opening in Study or Practice on the stored preflop solve of its first hand, or filling in the form.
// Folded until wanted, as the page is a form first. What the engine plays that the table didn't is said beside the table
// (its small blind, an ante's rounding) and, where it's every table's, above the list.
import { Link } from "react-router";
import { PF_ICM_STORED } from "@/features/practice/pfIcmStored";
import { realTableLink } from "@/features/practice/setupLink";
import { storedSpotLink } from "./FinalTableSet";
import { levelWords, moneyWords, REAL_TABLE_SET, REAL_TABLES, realAverage, realPositions, realTableDiffers, type RealTable } from "./realTables";
import type { StagePreset } from "./tournament";

const STORED = new Set(PF_ICM_STORED);
const OPEN = "rounded border border-accent bg-accent/15 px-2 py-0.5 text-xs hover:bg-accent/25";
const BTN = "rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2";

const READ = [...new Set(REAL_TABLES.map((t) => t.source.read))].sort();
const one = (x: number) => (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10);
const ordinal = (n: number) => `${n}${["th", "st", "nd", "rd"][n] ?? "th"}`;
const list = (xs: readonly number[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** How the button was found, in words: stated, or from the positions the report gives. */
function buttonWords(t: RealTable): string {
  const hands = [...new Set(t.hands.map(([h]) => h))];
  return `The button was seat ${t.button} in the first hand, from the positions the report gives in hand${hands.length > 1 ? "s" : ""} ${list(hands)}`;
}

function Row({ t, st, onSetUp }: { t: RealTable; st: StagePreset; onSetUp: (st: StagePreset) => void }) {
  const differs = realTableDiffers(t);
  const seats = realPositions(t);
  const bbs = seats.map((s) => s.bb);
  return (
    <li className="space-y-1 py-2" aria-label={st.name}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">
          {t.event} {t.year}
        </span>
        <span className="text-xs text-muted">
          {t.online ? "online" : "live"}, {t.buyIn}
        </span>
        <span className="ml-auto flex gap-1.5">
          <Link to={storedSpotLink(st)} className={OPEN} aria-label={`Study ${st.name}`} title={STORED.has(st) ? "Its preflop solve, stored" : "Not built on the current game yet: Study solves it live"}>
            Study
          </Link>
          <Link to={realTableLink(t.id)} className={OPEN} aria-label={`Practice ${st.name}`} title="Hands dealt at this table, your seat moving">
            Practice
          </Link>
          <button type="button" onClick={() => onSetUp(st)} className={BTN} aria-label={`Set up ${st.name}`} title="Fill in the form below">
            Set up
          </button>
        </span>
      </div>
      <p className="text-xs text-muted">
        {seats.length} left, {one(realAverage(t))}bb average ({one(Math.min(...bbs))} to {one(Math.max(...bbs))}bb), at {levelWords(t)}.{" "}
        <a href={t.source.url} target="_blank" rel="noreferrer" className="underline hover:text-text">
          {t.source.title}
        </a>
      </p>
      {differs && <p className="text-xs text-muted">{differs}</p>}
      <details className="text-xs">
        <summary className="cursor-pointer text-muted">Stacks and prizes</summary>
        <div className="mt-1 flex flex-wrap gap-x-8 gap-y-2">
          <table>
            <caption className="sr-only">Stacks, {st.name}</caption>
            <thead className="text-left text-muted">
              <tr>
                <th className="pr-3 font-normal">Position</th>
                <th className="pr-3 text-right font-normal">bb</th>
                <th className="text-right font-normal">Chips</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {seats.map((s) => (
                <tr key={s.seat}>
                  <td className="pr-3">{s.pos}</td>
                  <td className="pr-3 text-right">{s.bb}</td>
                  <td className="text-right">{s.chips.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table>
            <caption className="sr-only">Prizes, {st.name}</caption>
            <thead className="text-left text-muted">
              <tr>
                <th className="pr-3 font-normal">Place</th>
                <th className="text-right font-normal">Prize</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {t.prizes.map((p, i) => (
                <tr key={i}>
                  <td className="pr-3">{ordinal(i + 1)}</td>
                  <td className="text-right">{moneyWords(t, p)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-1 text-muted">
          {t.start === "table" ? "The final table's first hand" : `The last day's first hand, ${seats.length} left`}, {t.entries.toLocaleString("en-US")} entries. {buttonWords(t)}.
          {t.prizesUrl && (
            <>
              {" "}
              Prizes from{" "}
              <a href={t.prizesUrl} target="_blank" rel="noreferrer" className="underline hover:text-text">
                the event&rsquo;s page
              </a>
              .
            </>
          )}
        </p>
      </details>
    </li>
  );
}

export function RealTableList({ onSetUp }: { onSetUp: (st: StagePreset) => void }) {
  const built = REAL_TABLE_SET.filter((st) => STORED.has(st)).length;
  const years = REAL_TABLES.map((t) => t.year);
  return (
    <details className="min-w-0 panel px-4 py-3">
      <summary className="cursor-pointer font-medium">
        Real final tables
        <span className="text-sm font-normal text-muted">
          : {REAL_TABLES.length} from {Math.min(...years)} to {Math.max(...years)}, {built === REAL_TABLES.length ? "each" : built} with its preflop stored
        </span>
      </summary>
      <div className="mt-2 space-y-2">
        <p className="text-xs text-muted">
          Each event&rsquo;s last table as PokerNews&rsquo;s live report published it (read {READ.join(", ")}): every seat&rsquo;s chips, the blinds and ante, and the posted prizes, whatever a deal paid later. Stacks are in big blinds at that blind level. Seats are positions; the source says who sat where.
        </p>
        <p className="text-xs text-muted">
          Preflop is solved in prize equity on the calibrated class-level model (approximate), a big-blind ante taken as each seat&rsquo;s share of 1bb. Flops are solved live.
        </p>
        <ul aria-label="Real final tables" className="divide-y divide-border text-sm">
          {REAL_TABLES.map((t, i) => (
            <Row key={t.id} t={t} st={REAL_TABLE_SET[i]!} onSetUp={onSetUp} />
          ))}
        </ul>
      </div>
    </details>
  );
}
