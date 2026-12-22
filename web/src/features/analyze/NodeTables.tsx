// Your play at each node against the answer's (nodes.ts), as GTO Wizard's reports lay it out: preflop, your frequencies by
// seat, the charts' and the preflop solve's in tables of their own; after the flop, each spot's fold, check or call and bet
// or raise, and, when chosen, each spot by board (spotBoards.ts: the flop's texture, the turn card, the river card). A cell
// opens its decisions, your misses worst first. Every table says what answered it.
import { Fragment, useMemo, useState } from "react";
import type { DecisionRecord, HandRecord } from "@/data/db";
import { TEXTURE_GROUPS, type TextureKey } from "@/features/practice/texture";
import { DecisionList } from "./DecisionTables";
import { cellDecisions, MIN_MARK, pfCellTest, seatGrid, spotCellTest, spotTable, type Cell, type GridRow, type SpotRow } from "./nodes";
import { CLS_WORDS, MIN_READ } from "./report";
import { splitClasses, splitSpots, splitTest, SPLIT_ORDER, SPLITS, type BoardSplit } from "./spotBoards";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const MARK = { over: "▲", under: "▼" } as const;
const MARK_WORDS = { over: "over the answer beyond chance", under: "under the answer beyond chance" } as const;

type Open = { id: string; title: string; test: (d: DecisionRecord) => boolean };

function CellButton({ c, what, id, open, onOpen }: { c: Cell | null; what: string; id: string; open: string | null; onOpen: (id: string | null) => void }) {
  if (!c) return <span className="text-muted">—</span>;
  const words = `${what}: you ${pct(c.you)}, the answer ${pct(c.gto)} for the same hands, ${c.n.toLocaleString()} ${c.n === 1 ? "decision" : "decisions"}${c.mark ? `, ${MARK_WORDS[c.mark]}` : ""}${c.n < MIN_READ ? ", few" : ""}`;
  return (
    <button
      type="button"
      aria-label={words}
      title={words}
      aria-expanded={open === id}
      onClick={() => onOpen(open === id ? null : id)}
      className={`whitespace-nowrap rounded px-1 tabular-nums hover:bg-surface-2 ${c.mark ? "font-medium text-warn" : ""} ${open === id ? "bg-surface-2" : ""}`}
    >
      {pct(c.you)}
      <span className="text-muted"> / {pct(c.gto)}</span>
      {c.mark && <span aria-hidden="true"> {MARK[c.mark]}</span>}
      <span className={`ml-1 text-xs ${c.n < MIN_READ ? "text-muted" : "text-faint"}`}>{c.n}</span>
    </button>
  );
}

function SeatGrid({ title, label, solve, grid, open, onOpen }: { title: string; label: string; solve: boolean; grid: ReturnType<typeof seatGrid>; open: string | null; onOpen: (o: Open | null) => void }) {
  const pick = (r: GridRow, seat?: string) => (id: string | null) =>
    onOpen(id ? { id, title: `${r.label}${seat ? ` · ${seat}` : ""} (${label})`, test: pfCellTest(r.label, solve, seat) } : null);
  return (
    <div className="space-y-1">
      <h4 className="font-medium">{title}</h4>
      <div className="relative scroll-x">
        <table aria-label={title} className="min-w-full text-left">
          <thead className="text-xs text-muted">
            <tr>
              <th scope="col" className="pr-3 font-normal">Frequency</th>
              {grid.seats.map((s) => (
                <th key={s} scope="col" className="pr-2 font-normal">
                  {s}
                </th>
              ))}
              <th scope="col" className="pr-2 font-normal">Every seat</th>
            </tr>
          </thead>
          <tbody>
            {grid.rows.map((r) => (
              <tr key={r.label} aria-label={r.label} className="border-t border-border">
                <th scope="row" className="pr-3 font-normal">
                  {r.label}
                </th>
                {grid.seats.map((s) => (
                  <td key={s} className="pr-2">
                    <CellButton c={r.bySeat[s] ?? null} what={`${r.label}, ${s}`} id={`${solve}|${r.label}|${s}`} open={open} onOpen={pick(r, s)} />
                  </td>
                ))}
                <td className="pr-2">
                  <CellButton c={r.all} what={`${r.label}, every seat`} id={`${solve}|${r.label}|`} open={open} onOpen={pick(r)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const SELECT = "rounded border border-border bg-surface-2 px-1 py-0.5";
const nDecisions = (n: number) => `${n.toLocaleString()} ${n === 1 ? "decision" : "decisions"}`;
/** What a split reads, in words, and the spots it leaves unsplit. */
const SPLIT_WORDS: Record<BoardSplit, { what: string; not: string | null }> = {
  flop: { what: "each spot after the flop, then its decisions by their flop's", not: null },
  turn: { what: "each turn and river spot, then its decisions by what the turn card did to the flop", not: "Flop spots come before the turn card, so they aren't here." },
  river: { what: "each river spot, then its decisions by what the river card did to the turn's board", not: "Flop and turn spots come before the river card, so they aren't here." },
};

/** A spot table's row: its count, its three cells (each opening its decisions) and the EV given up per decision. */
function SpotCells({ r, what, id, open, onOpen }: { r: SpotRow; what: string; id: string; open: string | null; onOpen: (id: string | null) => void }) {
  return (
    <>
      <td className="pr-3 text-right tabular-nums">{r.n.toLocaleString()}</td>
      {(["fold", "passive", "aggr"] as const).map((cls) => (
        <td key={cls} className="pr-2">
          <CellButton c={r[cls]} what={`${what}, ${CLS_WORDS[cls]}`} id={`${id}|${cls}`} open={open} onOpen={onOpen} />
        </td>
      ))}
      <td className="pr-2 text-right tabular-nums">{r.avg == null ? "—" : `${r.avg}bb (${r.ev.toLocaleString()} by EV)`}</td>
    </>
  );
}

function SpotHead({ first }: { first: string }) {
  return (
    <thead className="text-xs text-muted">
      <tr>
        <th scope="col" className="pr-3 font-normal">{first}</th>
        <th scope="col" className="pr-3 text-right font-normal">Decisions</th>
        <th scope="col" className="pr-2 font-normal">Fold</th>
        <th scope="col" className="pr-2 font-normal">Check or call</th>
        <th scope="col" className="pr-2 font-normal">Bet or raise</th>
        <th scope="col" className="pr-2 text-right font-normal">EV given up per decision</th>
      </tr>
    </thead>
  );
}

/** After the flop, each spot against what answered it; split by board when chosen (worked out only then). */
function SpotTable({ ds, byId, spots, open, onOpen }: { ds: readonly DecisionRecord[]; byId: ReadonlyMap<string, HandRecord>; spots: SpotRow[]; open: string | null; onOpen: (o: Open | null) => void }) {
  const [by, setBy] = useState<BoardSplit | null>(null);
  const [group, setGroup] = useState<TextureKey>("hi");
  const split = useMemo(() => (by ? splitSpots(ds, byId, by, group) : null), [ds, byId, by, group]);
  // (a split row's open decisions close with the split that drew them)
  const close = () => open?.startsWith("split|") && onOpen(null);
  const spotPick = (key: string) => (id: string | null) => onOpen(id ? { id, title: key, test: spotCellTest(key) } : null);
  const classes = by ? splitClasses(by, group) : [];
  const groupLabel = TEXTURE_GROUPS.find((g) => g.key === group)!.label;
  const splitName = by === "flop" ? `the flop's ${groupLabel.toLowerCase()}` : by ? `the ${SPLITS[by].label.toLowerCase()}` : "";
  return (
    <div className="space-y-1">
      <h4 className="font-medium">After the flop, each spot against what answered it</h4>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <label className="flex items-center gap-1">
          <span className="text-muted">Split by board</span>
          <select aria-label="Split by board" value={by ?? ""} onChange={(e) => (setBy((e.target.value || null) as BoardSplit | null), close())} className={SELECT}>
            <option value="">None</option>
            {SPLIT_ORDER.map((b) => (
              <option key={b} value={b}>
                {SPLITS[b].label}
              </option>
            ))}
          </select>
        </label>
        {by === "flop" && (
          <label className="flex items-center gap-1">
            <span className="text-muted">Texture</span>
            <select aria-label="Flop texture by" value={group} onChange={(e) => (setGroup(e.target.value as TextureKey), close())} className={SELECT}>
              {TEXTURE_GROUPS.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {by && (
        <p role="note" aria-label="What the split reads" className="text-xs text-muted">
          Split by {splitName}: {SPLIT_WORDS[by].what}
          {by === "flop" ? ` ${groupLabel.toLowerCase()}` : ", each card in the first of these that holds"}. {classes.map((c) => `${c.label}: ${c.means}`).join("; ")}. The
          spot&apos;s own row, in bold, is all of its decisions; each row under it is its decisions on that board, against what answered them, as the spot&apos;s are.
          {SPLIT_WORDS[by].not ? ` ${SPLIT_WORDS[by].not}` : ""}
        </p>
      )}
      {!split ? (
        <div className="relative scroll-x">
          <table aria-label="After the flop, each spot" className="min-w-full text-left">
            <SpotHead first="Spot" />
            <tbody>
              {spots.map((r) => (
                <tr key={r.key} aria-label={r.key} className="border-t border-border">
                  <th scope="row" className="pr-3 font-normal">
                    {r.key}
                  </th>
                  <SpotCells r={r} what={r.key} id={`spot|${r.key}`} open={open} onOpen={spotPick(r.key)} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : split.spots.length === 0 ? (
        <p className="text-muted">No {split.by === "river" ? "river spot" : split.by === "turn" ? "turn or river spot" : "spot after the flop"} here to split.</p>
      ) : (
        <div className="relative scroll-x">
          <table aria-label={`After the flop, each spot by ${splitName}`} className="min-w-full text-left">
            <SpotHead first={`Spot, then ${splitName}`} />
            <tbody>
              {split.spots.map(({ spot, rows }) => (
                <Fragment key={spot.key}>
                  <tr aria-label={spot.key} className="border-t border-border font-medium">
                    <th scope="row" className="pr-3 font-medium">
                      {spot.key}
                    </th>
                    <SpotCells r={spot} what={spot.key} id={`spot|${spot.key}`} open={open} onOpen={spotPick(spot.key)} />
                  </tr>
                  {rows.map((r) => {
                    const name = `${spot.key} · ${r.cls.label}`;
                    const pick = (id: string | null) => onOpen(id ? { id, title: `${name} (${SPLITS[split.by].label.toLowerCase()})`, test: splitTest(byId, split.by, split.group, spot.key, r.cls.key) } : null);
                    return (
                      <tr key={r.cls.key} aria-label={name} className="text-sm">
                        <th scope="row" className="pl-4 pr-3 font-normal" title={r.cls.means}>
                          {r.cls.label}
                        </th>
                        <SpotCells r={r} what={name} id={`split|${split.by}|${split.group}|${spot.key}|${r.cls.key}`} open={open} onOpen={pick} />
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {split && split.left.length > 0 && (
        <p role="group" aria-label="Left out of the split" className="text-xs text-muted">
          Left out of the split: {split.left.map((l) => `${nDecisions(l.n)} because ${l.why}`).join("; ")}.
        </p>
      )}
    </div>
  );
}

/** Your play at each node of these decisions against the answer's. */
export function NodeTables({ ds, byId }: { ds: readonly DecisionRecord[]; byId: ReadonlyMap<string, HandRecord> }) {
  const charts = useMemo(() => seatGrid(ds, false), [ds]);
  const solve = useMemo(() => seatGrid(ds, true), [ds]);
  const spots = useMemo(() => spotTable(ds), [ds]);
  const [open, setOpen] = useState<Open | null>(null);
  const shown = useMemo(() => (open ? cellDecisions(ds, open.test) : []), [ds, open]);
  if (!charts.rows.length && !solve.rows.length && !spots.length) return null;
  return (
    <div role="group" aria-label="Your play at each node" className="space-y-3">
      <p className="text-xs text-muted">
        Each cell is your share of an action, then the answer&apos;s share of it for the same hands at the same decisions, and how many decisions. {MARK.over} over the
        answer or {MARK.under} under it: beyond chance at 95% for that cell alone, with {MIN_MARK} decisions or more, so about one marked cell in twenty is chance. The
        leaks are held to a stricter bar. A cell opens its decisions, your misses worst first.
      </p>
      {charts.rows.length > 0 && <SeatGrid title={`Preflop by seat, against the charts (by frequency, not a solve)${ds.some((d) => d.source === "limped-solve") ? " and, over limpers or callers, the multiway solve" : ""}`} label="charts" solve={false} grid={charts} open={open?.id ?? null} onOpen={setOpen} />}
      {solve.rows.length > 0 && <SeatGrid title="Preflop by seat, against the preflop solve (a class-level model, not a full solve)" label="preflop solve" solve grid={solve} open={open?.id ?? null} onOpen={setOpen} />}
      {spots.length > 0 && <SpotTable ds={ds} byId={byId} spots={spots} open={open?.id ?? null} onOpen={setOpen} />}
      {open && shown.length > 0 && <DecisionList title={open.title} ds={shown} byId={byId} />}
    </div>
  );
}
