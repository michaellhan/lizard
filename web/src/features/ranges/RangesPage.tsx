// Range editor: paint classes into a range at a chosen weight, or paste solver-format text; save it under a name
// (kept in this browser, listed on the Saved page; `?range=<id>` opens a saved one). Grading a painted strategy
// against a solution is Study's range builder (✎ Build).
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { RangeMatrix } from "@/components/RangeMatrix";
import type { SavedRange } from "@/data/db";
import { NOT_SAVED, getRange, listRanges, newId, putRange, stored } from "@/data/saved";
import { formatRange, parseRange, rangeCombos, type ClassWeights } from "./rangeText";

/** The range on the board as you left it, kept in this browser so the page opens on it, saved or not. */
export const DRAFT_KEY = "lizard.rangeDraft.v1";
const START = "22+,A2s+,K9s+,QTs+,JTs,ATo+,KJo+";

function readDraft(): { weights: ClassWeights; name: string } {
  try {
    const x = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") as { text?: unknown; name?: unknown } | null;
    if (x && typeof x.text === "string") {
      const r = parseRange(x.text);
      if (!r.unknown.length) return { weights: r.weights, name: typeof x.name === "string" ? x.name : "" };
    }
  } catch {
    // (unreadable: the starting range)
  }
  return { weights: parseRange(START).weights, name: "" };
}

export function RangesPage() {
  const [params, setParams] = useSearchParams();
  const [draft] = useState(readDraft);
  const [weights, setWeights] = useState<ClassWeights>(draft.weights);
  const [brush, setBrush] = useState(1);
  const [text, setText] = useState("");
  const [unknown, setUnknown] = useState<string[]>([]);
  // single combos in the last text applied, each read as its share of its class
  const [combosRead, setCombosRead] = useState<string[]>([]);
  const [saved, setSaved] = useState<SavedRange[]>([]);
  const [name, setName] = useState(draft.name);
  const [msg, setMsg] = useState<string | null>(null);
  const [n, setN] = useState(0);
  // the class last painted, said with what it did to the range
  const [painted, setPainted] = useState<string | null>(null);
  const openId = params.get("range");

  useEffect(() => {
    let alive = true;
    void listRanges().then((r) => alive && setSaved(r));
    return () => {
      alive = false;
    };
  }, [n]);

  // a saved range opened by link (the Saved page's "Open in Ranges")
  useEffect(() => {
    if (!openId) return;
    let alive = true;
    void getRange(openId).then((r) => {
      if (!alive) return;
      // (opening is done once: off the address, so opening the same range again reverts to it, and the bar's link back
      // here, app/lastSearch.ts, brings the range as you left it rather than this one opened afresh)
      setParams(
        (p) => {
          const q = new URLSearchParams(p);
          q.delete("range");
          return q;
        },
        { replace: true },
      );
      if (!r) return setMsg("That saved range isn't in this browser.");
      setWeights(parseRange(r.text).weights);
      setName(r.name);
      setText("");
      setMsg(`Opened “${r.name}”.`);
    });
    return () => {
      alive = false;
    };
  }, [openId, setParams]);

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ text: formatRange(weights), name }));
    } catch {
      // (a browser that won't store it opens on the starting range)
    }
  }, [weights, name]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatRange(weights));
      setMsg("Copied the range text.");
    } catch {
      setMsg("Couldn't copy here. Select the range text and copy it by hand.");
    }
  };

  const save = async () => {
    const nm = name.trim();
    if (!nm) return;
    const t = Date.now();
    // (looked up in the store, not the list shown: that may not have caught up with a save just made)
    const same = (await listRanges()).find((r) => r.name === nm);
    const r: SavedRange = { id: same?.id ?? newId(), name: nm, text: formatRange(weights), combos: rangeCombos(weights), note: same?.note ?? "", createdAt: same?.createdAt ?? t, updatedAt: t };
    if (!(await stored(() => putRange(r)))) {
      setMsg(NOT_SAVED);
      return;
    }
    setMsg(same ? `Updated “${nm}”.` : `Saved “${nm}” in this browser.`);
    setN((x) => x + 1);
  };

  const cells = useMemo(
    () => Object.fromEntries(Object.entries(weights).map(([c, w]) => [c, { w, f: [1] }])),
    [weights],
  );
  const combos = rangeCombos(weights);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Ranges</h1>
        <p className="mt-0.5 text-sm text-muted">Click to paint at the brush weight; again to clear.</p>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:items-start">
        <div className="space-y-3 panel p-4">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="tabular-nums">
              <b className="font-semibold">{combos.toFixed(1)}</b> combos · {((combos / 1326) * 100).toFixed(1)}% of hands
            </span>
            <label className="flex items-center gap-2">
              <span className="text-muted">Brush</span>
              <input type="range" min={0.05} max={1} step={0.05} value={brush} onChange={(e) => setBrush(Number(e.target.value))} aria-label="Brush weight" aria-valuetext={`${Math.round(brush * 100)}%`} />
              <span className="w-10 font-mono tabular-nums">{Math.round(brush * 100)}%</span>
            </label>
            <button type="button" className="btn-secondary ml-auto h-7 px-2.5 text-xs" onClick={() => setWeights({})}>
              Clear
            </button>
          </div>
          <RangeMatrix
            cells={cells}
            actions={[]}
            colors={[]}
            view="weight"
            onSelect={(cls) => {
              setPainted(cls);
              setWeights((w) => {
                const next = { ...w };
                if (Math.abs((next[cls] ?? 0) - brush) < 1e-6) delete next[cls];
                else next[cls] = brush;
                return next;
              });
            }}
            caption="Range being edited"
          />
          <p aria-live="polite" className="sr-only">
            {painted ? `${painted} ${weights[painted] ? `at ${Math.round(weights[painted] * 100)}%` : "out of the range"}. ${combos.toFixed(1)} combos in the range.` : ""}
          </p>
        </div>
        <div className="space-y-3 panel p-4">
          <label className="block text-sm font-semibold" htmlFor="range-text">
            Range text
          </label>
          <textarea
            id="range-text"
            className="h-44 w-full rounded-lg border border-border bg-surface-2 p-2.5 font-mono text-xs"
            value={text || formatRange(weights)}
            onChange={(e) => setText(e.target.value)}
            aria-invalid={unknown.length > 0}
            aria-describedby={unknown.length > 0 ? "range-text-error" : undefined}
          />
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                const r = parseRange(text || formatRange(weights));
                setWeights(r.weights);
                setUnknown(r.unknown);
                setCombosRead(r.combos);
                setText("");
              }}
            >
              Apply text
            </button>
            <button type="button" className="btn-secondary" onClick={() => void copy()}>
              Copy
            </button>
          </div>
          {unknown.length > 0 && (
            <p id="range-text-error" role="alert" className="text-xs text-warn">
              Not understood: {unknown.join(", ")}
            </p>
          )}
          {combosRead.length > 0 && (
            <p className="text-xs text-muted">
              Single combos ({combosRead.slice(0, 4).join(", ")}
              {combosRead.length > 4 ? "…" : ""}) are kept as their share of the class.
            </p>
          )}
          <form
            aria-label="Save range"
            className="space-y-2.5 border-t border-border/70 pt-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <label className="block text-sm font-semibold" htmlFor="range-name">
              Save this range
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="range-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name, e.g. UTG open 100bb"
                className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-3 text-sm"
              />
              <button type="submit" disabled={!name.trim()} className="btn-primary disabled:opacity-40">
                Save
              </button>
            </div>
            {saved.length > 0 && (
              <select
                aria-label="Open a saved range"
                className="h-9 w-full rounded-lg border border-border bg-surface-2 px-2.5 text-sm"
                value=""
                onChange={(e) => e.target.value && setParams({ range: e.target.value })}
              >
                <option value="">Open a saved range…</option>
                {saved.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.combos.toFixed(1)} combos
                  </option>
                ))}
              </select>
            )}
            <p role="status" className="text-xs text-muted">
              {msg}
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}
