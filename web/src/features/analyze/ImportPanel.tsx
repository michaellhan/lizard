// Bringing hands into Analyze: pasted, files or a folder picked or dropped anywhere on the page, the sample, a screenshot,
// or the classic app's; what came of it; and the imports kept, each deletable with its hands.
import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { About } from "@/components/About";
import type { HandRecord } from "@/data/db";
import { addHands, deleteImport, importsOf, type ImportSummary } from "@/data/hands";
import { importTooBig } from "@/data/limits";
import { addPloHands, deletePloImport, type PloHandRecord } from "@/data/ploHands";
import { newId } from "@/data/saved";
import { HH_SITES } from "@/hh/parse";
import { filesName, hhFiles, prepare, SKIP_TEXT, type Prepared, type SkipKind } from "./analyze";
import { classicRecords, readClassicHands, type ClassicImport } from "./classic";
import { droppedFiles, entriesOf, type PickedFile } from "./dropped";
import { SAMPLE_NAME, sampleFiles } from "./samples";

// (the screenshot reader in its own chunk; the OCR loads only when a picture is read)
const ScreenshotImport = lazy(() => import("./screenshot/ScreenshotImport").then((m) => ({ default: m.ScreenshotImport })));

export interface Result {
  name: string;
  prep: Prepared;
  /** null: this browser keeps nothing (IndexedDB unavailable) */
  kept: { added: number; existing: number } | null;
  /** the PLO hands', where there were any */
  plo?: { added: number; existing: number };
}

/** The last import's result, wherever the page is, until closed. */
export function ImportBanner({ r, onClose }: { r: Result; onClose: () => void }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-accent/40 bg-surface p-3">
      <div className="min-w-0 flex-1">
        <ImportResult r={r} />
      </div>
      <button type="button" onClick={onClose} aria-label="Close the import result" className="rounded px-1 text-muted hover:text-text">
        ✕
      </button>
    </div>
  );
}

const holdsFiles = (dt: DataTransfer) => dt.files?.length > 0 || [...(dt.types ?? [])].includes("Files") || [...(dt.items ?? [])].some((i) => i.kind === "file" || typeof i.webkitGetAsEntry === "function");

type ClassicResult = { none: true } | { none?: undefined; from: string; read: number; imported: ClassicImport; kept: { added: number; existing: number } | null };

/** `onImported`: the ids of the hands read that are kept now, new or not: the page opens the session they're of. */
export function ImportPanel({ onImported, setResult }: { onImported: (ids: ReadonlySet<string>) => void; setResult: (r: Result | null) => void }) {
  const [text, setText] = useState("");
  const [classic, setClassic] = useState<ClassicResult | null>(null);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const folder = useRef<HTMLInputElement>(null);
  // (a screenshot of a hand to a spot in Study: its own panel, opened by a link, ?from=screenshot)
  const [params, setParams] = useSearchParams();
  const shot = params.get("from") === "screenshot";
  const showShot = (on: boolean) =>
    setParams((p) => {
      const q = new URLSearchParams(p);
      // (`from` is a date filter elsewhere: the tab says this is the import box's)
      if (on) {
        q.set("tab", "import");
        q.set("from", "screenshot");
      } else {
        q.delete("tab");
        q.delete("from");
      }
      return q;
    });
  useEffect(() => {
    // (React has no prop for it)
    folder.current?.setAttribute("webkitdirectory", "");
  }, []);

  const run = async (files: { name: string; text: string }[], name: string) => {
    setError(null);
    setResult(null);
    setBusy({ done: 0, total: 0 });
    try {
      const imp = { id: newId(), name, at: Date.now() };
      const prep = await prepare(files, imp, (done, total) => setBusy({ done, total }));
      const kept = prep.hands.length ? await addHands(prep.hands) : { added: 0, existing: 0 };
      const plo = prep.omaha && (await addPloHands(prep.omaha));
      setResult({ name, prep, kept, ...(plo ? { plo } : {}) });
      const ids = new Set([...(kept ? prep.hands : []), ...(prep.omaha ?? [])].map((h) => h.id));
      if (ids.size) onImported(ids);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  // the classic app's My hands in this browser, read only (classic.ts)
  const fromClassic = async () => {
    setError(null);
    setResult(null);
    setClassic(null);
    setBusy({ done: 0, total: 0 });
    try {
      const got = await readClassicHands();
      if (!got || !got.recs.length) {
        setClassic({ none: true });
        return;
      }
      const imported = classicRecords(got.recs, Date.now());
      const kept = imported.hands.length ? await addHands(imported.hands) : { added: 0, existing: 0 };
      setClassic({ from: got.from, read: got.recs.length, imported, kept });
      // (it says what it brought here, under the button: the sessions below list it)
      if (kept?.added) onImported(new Set());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const readFiles = async (list: Iterable<PickedFile> | null) => {
    const all = [...(list ?? [])];
    const picked = hhFiles(all);
    if (!picked.length) {
      setError(all.length ? `None of the ${all.length} files is a hand history (.txt, .xml, .log, .hh, or PokerNow's .json).` : "No files picked.");
      return;
    }
    const big = importTooBig(picked.reduce((n, f) => n + (f.size ?? 0), 0), "Import the files a few at a time.");
    if (big) {
      setError(big);
      return;
    }
    const files = await Promise.all(picked.map(async (f) => ({ name: f.webkitRelativePath || f.name, text: await f.text() })));
    await run(files, filesName(picked));
  };
  const drop = useEffectEvent((e: DragEvent) => {
    // (the screenshot box takes its own drops)
    if (e.defaultPrevented || !e.dataTransfer || !holdsFiles(e.dataTransfer)) return;
    e.preventDefault();
    setOver(false);
    if (busy) return;
    // (a dropped folder is read through: its entries are taken now, while the drop lasts)
    const entries = entriesOf(e.dataTransfer);
    const files = [...e.dataTransfer.files];
    void droppedFiles(entries, files)
      .then(readFiles)
      .catch((x: unknown) => setError(`The dropped folder couldn't be read: ${x instanceof Error ? x.message : String(x)}`));
  });
  // a history copied from anywhere, or a file copied in the Finder, pasted with no field focused (a field's paste is its own)
  const pasteAnywhere = useEffectEvent((e: ClipboardEvent) => {
    if (e.defaultPrevented || busy || shot || !e.clipboardData) return;
    const files = [...e.clipboardData.files];
    if (files.length) {
      e.preventDefault();
      void readFiles(files);
      return;
    }
    const t = e.target;
    if (t instanceof Element && t.closest("input, textarea, [contenteditable]")) return;
    const pasted = e.clipboardData.getData("text/plain");
    if (pasted.trim()) void run([{ name: "pasted", text: pasted }], "Pasted hands");
  });
  // dropped anywhere on the page: a near miss would otherwise leave Lizard for the file
  useEffect(() => {
    const overIt = (e: DragEvent) => {
      if (!e.dataTransfer || !holdsFiles(e.dataTransfer)) return;
      e.preventDefault();
      setOver(true);
    };
    const left = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const dropped = (e: DragEvent) => drop(e);
    const pasted = (e: ClipboardEvent) => pasteAnywhere(e);
    window.addEventListener("dragover", overIt);
    window.addEventListener("dragleave", left);
    window.addEventListener("drop", dropped);
    window.addEventListener("paste", pasted);
    return () => {
      window.removeEventListener("dragover", overIt);
      window.removeEventListener("dragleave", left);
      window.removeEventListener("drop", dropped);
      window.removeEventListener("paste", pasted);
    };
  }, []);

  const picker = (main: boolean) =>
    `cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${main ? "btn-primary" : "btn-secondary"}`;
  return (
    <>
    <section aria-label="Import" className="space-y-4 panel p-4 sm:p-5">
      <div className={`space-y-4 rounded-xl border border-dashed p-5 transition-colors sm:p-6 ${over ? "border-accent bg-accent/5" : "border-border/90 bg-bg/40"}`}>
        <div className="flex items-start gap-3">
          <span aria-hidden className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-surface-2 text-accent">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
          </span>
          <div className="space-y-1">
            <h2 className="text-lg font-semibold tracking-tight">{over ? "Drop to import" : "Import a session"}</h2>
            <p className="text-sm text-muted">Choose its file, drop it anywhere on this page, or paste the hands. Hold&rsquo;em and PLO together are fine.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className={picker(true)}>
            Choose files…
            <input
              type="file"
              multiple
              accept=".txt,.xml,.log,.hh,.json,text/plain,application/json"
              aria-label="Choose hand-history files"
              className="sr-only"
              disabled={!!busy}
              onChange={(e) => void readFiles(e.target.files).then(() => (e.target.value = ""))}
            />
          </label>
          <label className={picker(false)}>
            Choose a folder…
            <input
              ref={folder}
              type="file"
              multiple
              aria-label="Choose a folder of hand histories"
              className="sr-only"
              disabled={!!busy}
              onChange={(e) => void readFiles(e.target.files).then(() => (e.target.value = ""))}
            />
          </label>
          <button type="button" aria-pressed={shot} onClick={() => showShot(!shot)} className="btn-secondary">
            From a screenshot…
          </button>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void sampleFiles().then((f) => run(f, SAMPLE_NAME))}
            className="btn-secondary disabled:opacity-40"
          >
            Try sample hands
          </button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <textarea
            aria-label="Paste hand histories"
            placeholder="Or paste hands here"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={text ? 6 : 2}
            spellCheck={false}
            className="w-full min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-3 py-2 font-mono text-xs placeholder:text-faint"
          />
          <button
            type="button"
            disabled={!text.trim() || !!busy}
            onClick={() => void run([{ name: "pasted", text }], "Pasted hands").then(() => setText(""))}
            className={`w-fit whitespace-nowrap disabled:opacity-40 ${text.trim() ? "btn-primary" : "btn-secondary"}`}
          >
            Import pasted hands
          </button>
        </div>
        <p className="text-xs text-muted">{HH_SITES.join(", ")}.</p>
      </div>
      {busy && (
        <p role="status" className="text-sm">
          Reading hands{busy.total ? `: ${busy.done.toLocaleString()} of ${busy.total.toLocaleString()}` : "…"}
        </p>
      )}
      <About label="Used the older gto-solver site in this browser?">
        <p>
          <button type="button" disabled={!!busy} onClick={() => void fromClassic()} className="rounded border border-border px-2 py-0.5 text-text hover:bg-surface-2 disabled:opacity-40">
            Import its My hands
          </button>{" "}
          Tags and notes come along; grades don&rsquo;t.
        </p>
      </About>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {classic && <ClassicResultLine r={classic} />}
    </section>
    {shot && (
      <Suspense fallback={<p className="text-sm text-muted">Loading the screenshot reader…</p>}>
        <ScreenshotImport onClose={() => showShot(false)} />
      </Suspense>
    )}
    </>
  );
}

function ClassicResultLine({ r }: { r: ClassicResult }) {
  if (r.none) return <p role="status" className="text-sm">The older gto-solver site keeps no hands in this browser.</p>;
  const left = Object.entries(r.imported.skipped);
  const n = (x: number, one: string, many = `${one}s`) => `${x.toLocaleString()} ${x === 1 ? one : many}`;
  return (
    <p role="status" className="text-sm">
      From the older gto-solver site ({r.from}): {n(r.read, "hand")} read; {n(r.kept?.added ?? 0, "hand")} imported
      {r.kept?.existing ? `, ${n(r.kept.existing, "hand")} already here` : ""}
      {left.length ? `; left out: ${left.map(([why, k]) => `${why} (${k})`).join(", ")}` : ""}.
    </p>
  );
}

// (each file's count; past a few files, folded away like the unreadable hands)
const FEW_FILES = 8;
function FileList({ files }: { files: NonNullable<Prepared["files"]> }) {
  const list = (
    <ul className="text-xs text-muted">
      {files.map((f, i) => (
        <li key={i}>
          {f.name}: {f.total} read, {f.hands} to keep
        </li>
      ))}
    </ul>
  );
  if (files.length <= FEW_FILES) return list;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer">Each file ({files.length.toLocaleString()})</summary>
      <div className="mt-1">{list}</div>
    </details>
  );
}

function ImportResult({ r }: { r: Result }) {
  const { prep, kept } = r;
  const skips = (Object.entries(prep.skipped) as [SkipKind, number][]).filter(([, v]) => v > 0);
  return (
    <div role="status" aria-label="Import result" className="space-y-1 text-sm">
      <p>
        {r.name}: {prep.total.toLocaleString()} {prep.total === 1 ? "hand" : "hands"} read, {prep.hands.length.toLocaleString()} to keep
        {kept && prep.hands.length > 0 ? ` (${kept.added.toLocaleString()} new, ${kept.existing.toLocaleString()} already kept from an earlier import)` : ""}.
        {kept === null && " This browser isn't keeping data (private browsing, or storage turned off), so nothing was kept."}
      </p>
      {skips.length > 0 && <p className="text-muted">Skipped: {skips.map(([k, v]) => `${v} ${SKIP_TEXT[k]}`).join(", ")}.</p>}
      {prep.omaha && (
        <p>
          {prep.omaha.length.toLocaleString()} PLO {prep.omaha.length === 1 ? "hand" : "hands"} too
          {r.plo ? ` (${r.plo.added.toLocaleString()} new${r.plo.existing ? `, ${r.plo.existing.toLocaleString()} already kept` : ""})` : ""}, under PLO in {prep.omaha.length === 1 ? "its" : "their"} session.
        </p>
      )}
      {prep.files && <FileList files={prep.files} />}
      {prep.errors.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer">Unreadable hands ({prep.errors.length})</summary>
          <ul className="mt-1 space-y-0.5">
            {prep.errors.slice(0, 20).map((e, i) => (
              <li key={i}>
                {e.file ? `${e.file}, ` : ""}hand {e.n}
                {e.number ? ` (#${e.number})` : ""}: {e.msg}
              </li>
            ))}
            {prep.errors.length > 20 && <li>…and {prep.errors.length - 20} more</li>}
          </ul>
        </details>
      )}
    </div>
  );
}

export function Imports({ hands, plo, onChange }: { hands: HandRecord[]; plo: readonly PloHandRecord[]; onChange: () => void }) {
  const imports = useMemo(() => importsOf(hands, plo), [hands, plo]);
  const [usage, setUsage] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void navigator.storage
      ?.estimate?.()
      .then((e) => alive && setUsage(e.usage ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [hands]);
  const chars = imports.reduce((a, b) => a + b.chars, 0);
  return (
    <section aria-label="Imports" className="space-y-2">
            <p className="text-xs text-muted">
        {(hands.length + plo.length).toLocaleString()} hands kept, {mb(chars)} of history text
        {usage != null ? `; Lizard uses ${mb(usage)} of this browser's storage in all` : ""}.
      </p>
      <ul className="space-y-1">
        {imports.map((i) => (
          <ImportRow key={i.id} imp={i} onChange={onChange} />
        ))}
      </ul>
    </section>
  );
}
const mb = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} kB` : `${(bytes / 1e6).toFixed(1)} MB`);

function ImportRow({ imp, onChange }: { imp: ImportSummary; onChange: () => void }) {
  const [arm, setArm] = useState(false);
  const n = imp.hands + imp.plo;
  const drop = async () => {
    if (imp.hands) await deleteImport(imp.id);
    if (imp.plo) await deletePloImport(imp);
    onChange();
  };
  return (
    <li className="flex flex-wrap items-center gap-2 rounded border border-border bg-surface px-2 py-1 text-sm">
      <span className="font-medium">{imp.name}</span>
      <span className="text-muted">
        {n.toLocaleString()} {n === 1 ? "hand" : "hands"}
        {imp.plo > 0 && imp.hands > 0 ? ` (${imp.plo.toLocaleString()} PLO)` : ""}, imported {new Date(imp.at).toLocaleString()}
      </span>
      <span className="flex-1" />
      {arm ? (
        <>
          <button type="button" onClick={() => void drop()} className="rounded border border-danger/60 px-2 py-0.5 text-danger hover:bg-danger/10">
            Delete {n} {n === 1 ? "hand" : "hands"}
            {imp.annotated > 0 && `, ${imp.annotated} with your tags or note`}
          </button>
          <button type="button" onClick={() => setArm(false)} className="rounded border border-border px-2 py-0.5">
            Keep
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setArm(true)} className="rounded border border-border px-2 py-0.5 hover:bg-surface-2">
          Delete this import
        </button>
      )}
    </li>
  );
}

