// Screenshot to spot: a picture of a hand that's over, or of a table being studied, read in this browser (cards by their
// shapes and colours, cards.ts; numbers and words by Tesseract's OCR, text.ts and ocr.ts) into a form prefilled with what
// was read, each field marked read, to check, or not read. The betting is one of the lines that fit the chips (line.ts),
// its actions marked read, worked out or assumed. Confirmed, it opens the spot in Study or Solve by the same link
// Analyze's decisions use. Review only: nothing here captures a screen, watches a window or sits over a table, and the
// image never leaves the browser. Its own chunk (AnalyzePage loads it lazily), so neither the reader nor the OCR loads
// with Analyze.
import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { About } from "@/components/About";
import { PlayingCard } from "@/components/PlayingCard";
import { parseCards } from "@/engine/nlhe/cards";
import { SEATS, seatLabel } from "@/poker/seats";
import { STREETS, type Street } from "@/features/study/studyState";
import { decodeImage } from "./decode";
import type { Img } from "./image";
import { sayLine, sayTurn, type Basis, type Candidate } from "./line";
import { formatAmount } from "./numbers";
import { browserOcr, type OcrProgress } from "./ocr";
import { readPicture, type Reading } from "./read";
import { defaultPair, draftOf, markOfLine, reworked, spotOf, valuesOf, withPlay, type Draft, type Line, type Mark, type Values } from "./spot";

/** Reads a picture: the cards, then the text. Injectable, so tests run the form without Tesseract. */
export type Reader = (img: Img, progress: OcrProgress) => Promise<Reading>;

export const readScreenshot: Reader = async (img, progress) => {
  progress("finding the cards", 0);
  // (a frame for the status to show: the card scan holds this thread for a moment)
  await new Promise((r) => setTimeout(r, 0));
  return readPicture(img, browserOcr(progress), progress);
};

const STATUS: Record<string, string> = {
  "finding the cards": "Finding the cards",
  "loading tesseract core": "Loading the text reader (the first time, about 7 MB from this site)",
  "initializing tesseract": "Starting the text reader",
  "loading language traineddata": "Loading the English text data (kept in this browser after the first time)",
  "loading language traineddata (from cache)": "Loading the English text data from this browser",
  "initializing api": "Starting the text reader",
  "recognizing text": "Reading the numbers",
};

type Phase = { at: "idle" } | { at: "reading"; status: string; progress: number } | { at: "error"; message: string } | { at: "form"; img: Img; reading: Reading; n: number };
type Marks = Partial<Record<keyof Draft, Mark | "edited">>;

const MARK_WORDS: Record<Mark | "edited", { text: string; tone: string }> = {
  read: { text: "read from the image", tone: "text-accent" },
  check: { text: "read from the image: check it", tone: "text-warn" },
  guess: { text: "not read: a default", tone: "text-muted" },
  edited: { text: "set by you", tone: "text-muted" },
};

/** The same three for what comes from the line of play: an action is read only where the picture prints it. */
const LINE_WORDS: typeof MARK_WORDS = {
  ...MARK_WORDS,
  check: { text: "worked out from the chips: check it", tone: "text-warn" },
  guess: { text: "partly assumed: check it", tone: "text-muted" },
};

const isImage = (f: File) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name);

export function ScreenshotImport({ reader = readScreenshot, onClose }: { reader?: Reader; onClose?: () => void }) {
  const [phase, setPhase] = useState<Phase>({ at: "idle" });
  const [over, setOver] = useState(false);
  const run = useRef(0);

  const read = async (file: File | null | undefined) => {
    if (!file) return;
    if (!isImage(file)) {
      setPhase({ at: "error", message: `${file.name || "That file"} isn't an image: a PNG or JPEG screenshot reads best.` });
      return;
    }
    const n = ++run.current;
    setPhase({ at: "reading", status: "Opening the picture", progress: 0 });
    try {
      const img = await decodeImage(file);
      if (n !== run.current) return;
      if (!img) {
        setPhase({ at: "error", message: "This browser couldn't open that picture." });
        return;
      }
      const reading = await reader(img, (status, progress) => {
        if (n === run.current) setPhase({ at: "reading", status: STATUS[status] ?? "Reading", progress });
      });
      if (n === run.current) setPhase({ at: "form", img, reading, n });
    } catch (e) {
      if (n === run.current) setPhase({ at: "error", message: `The picture couldn't be read: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  // a picture pasted anywhere on the page while this is open (not into a text field: that's the field's)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, [contenteditable='true']")) return;
      const file = [...(e.clipboardData?.files ?? [])].find(isImage);
      if (!file) return;
      e.preventDefault();
      void read(file);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
    // (read only reads refs and setters)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void read([...e.dataTransfer.files].find(isImage) ?? e.dataTransfer.files[0]);
  };

  return (
    <section aria-label="From a screenshot" className="space-y-3 panel p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">From a screenshot</h2>
        {onClose && (
          <button type="button" onClick={onClose} className="rounded px-2 py-0.5 text-sm text-muted hover:bg-surface-2 hover:text-text">
            Close
          </button>
        )}
      </div>
      <p className="max-w-prose text-sm">
        For review: a screenshot of a hand that&rsquo;s over, or of a spot you want to study. Lizard reads the cards, the stacks, the pot
        and the bets where it can, works out the betting that fits them, and you check it all before the spot opens.
      </p>
      <ul className="max-w-prose list-disc space-y-0.5 pl-5 text-xs text-muted" aria-label="What this does and doesn't do">
        <li>The picture is read in this browser and never leaves it: nothing is uploaded.</li>
        <li>Review only, not for use while you play: Lizard doesn&rsquo;t capture your screen, watch a window or sit over a table.</li>
        <li>The text reader (about 7 MB) loads from this site the first time you read a picture. Once loaded, reading needs no connection.</li>
      </ul>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={`flex flex-wrap items-center gap-2 rounded border border-dashed p-3 text-sm ${over ? "border-accent bg-surface-2" : "border-border"}`}
      >
        <label className="cursor-pointer rounded bg-accent px-3 py-1 font-medium text-bg focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
          Choose a screenshot…
          <input
            type="file"
            accept="image/*"
            aria-label="Choose a screenshot"
            className="sr-only"
            disabled={phase.at === "reading"}
            onChange={(e) => void read(e.target.files?.[0]).then(() => (e.target.value = ""))}
          />
        </label>
        <span className="text-muted">or drop one here, or paste one (Ctrl+V or ⌘V).</span>
      </div>
      {phase.at === "reading" && (
        <p role="status" className="text-sm">
          {phase.status}
          {phase.progress > 0 && phase.progress < 1 ? ` (${Math.round(phase.progress * 100)}%)` : "…"}
        </p>
      )}
      {phase.at === "error" && (
        <p role="alert" className="text-sm text-danger">
          {phase.message}
        </p>
      )}
      {phase.at === "form" && <SpotForm key={phase.n} img={phase.img} reading={phase.reading} />}
      <About label="How the picture is read, and what it can't read">
        <p>
          Cards are found by their faces and read from the rank and suit in a corner or the middle, matched against letter shapes; the
          suit&rsquo;s colour settles it, four-colour decks included. Words and numbers are read by Tesseract&rsquo;s text recognition, served
          from this site. Your cards are the pair lowest on the screen; the seats go round the table from the dealer button. A player is out of
          the hand where the table prints a fold, shows no card backs, or dims the seat.
        </p>
        <p>
          The betting is worked out from the chips, not solved: Lizard tries the ways the hand could have gone, replays each, and keeps those
          that leave the pot, bets and stacks in the picture. Often several do, above all on later streets, where only the pot is left of the
          streets before. Their order is a rule of thumb, so check the line before you study it.
        </p>
        <p>
          Measured only on tables Lizard draws itself, not on any poker room&rsquo;s. On 150 in styles the reader was never tuned on: both of
          your cards right on 83%, stacks 97%, bets 93%, the betting on the street in the picture 79%, and the whole line right as the first
          one offered 56% (84% of pictures taken preflop, 29% of later ones). In the styles it was tuned on: 94%, 97%, 97%, 86% and 57%. Real
          rooms will read worse until they have been tried. Cards with no rank printed in a corner or the middle, cards turned far, white
          cards on a white table and unusual fonts read badly or not at all.
        </p>
      </About>
    </section>
  );
}

/** The picture with what was read boxed on it (a canvas: the page's policy allows no blob: images). */
function Preview({ img, reading }: { img: Img; reading: Reading }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    c.width = img.width;
    c.height = img.height;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    const lw = Math.max(2, Math.round(img.width / 400));
    ctx.lineWidth = lw;
    const style = getComputedStyle(c);
    const sure = style.getPropertyValue("--color-accent").trim() || "#7ddc5a";
    const check = style.getPropertyValue("--color-warn").trim() || "#f0b429";
    for (const card of reading.cards) {
      ctx.strokeStyle = card.conf >= 0.6 ? sure : check;
      ctx.strokeRect(card.box.x, card.box.y, card.box.w, card.box.h);
    }
    ctx.font = `${Math.max(12, Math.round(img.width / 70))}px sans-serif`;
    for (const s of reading.layout?.seats ?? []) {
      if (s.bet) {
        ctx.strokeStyle = s.bet.conf >= 0.6 ? sure : check;
        ctx.strokeRect(s.bet.box.x - lw, s.bet.box.y - lw, s.bet.box.w + 2 * lw, s.bet.box.h + 2 * lw);
      }
      const b = s.stack.box;
      ctx.strokeStyle = s.stack.conf >= 0.6 ? sure : check;
      ctx.strokeRect(b.x - lw, b.y - lw, b.w + 2 * lw, b.h + 2 * lw);
      if (s.pos) {
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillText(s.pos, b.x, b.y - 2 * lw);
      }
    }
    if (reading.dealer) {
      ctx.strokeStyle = reading.dealer.conf >= 0.6 ? sure : check;
      ctx.beginPath();
      ctx.arc(reading.dealer.x, reading.dealer.y, reading.dealer.r + lw, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }, [img, reading]);
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={`The screenshot, ${reading.cards.length} cards and ${reading.layout?.seats.length ?? 0} stacks boxed where read`}
      className="h-auto max-h-96 w-auto max-w-full rounded border border-border"
    />
  );
}

function MarkTag({ id, mark, words = MARK_WORDS }: { id?: string; mark: Mark | "edited" | undefined; words?: typeof MARK_WORDS }) {
  if (!mark) return null;
  const m = words[mark];
  return (
    <span id={id} className={`text-xs ${m.tone}`}>
      {m.text}
    </span>
  );
}

function Field({ label, mark, words, children }: { label: string; mark: Mark | "edited" | undefined; words?: typeof MARK_WORDS; children: (ids: { id: string; describedBy: string }) => ReactNode }) {
  const id = useId();
  const tag = `${id}-mark`;
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <MarkTag id={tag} mark={mark} {...(words ? { words } : {})} />
      </div>
      {children({ id, describedBy: tag })}
    </div>
  );
}

const fieldClass = (mark: Mark | "edited" | undefined) => `rounded border bg-surface-2 px-2 py-1 text-sm ${mark === "check" ? "border-warn" : "border-control"}`;

const cardsOf = (s: string) => parseCards(s.replace(/10/g, "T")) ?? [];

const streetWords = (s: Street) => (s === "preflop" ? s : `the ${s}`);

const BASIS: Record<Basis, { sign: string; tone: string; words: string }> = {
  read: { sign: "", tone: "", words: "" },
  worked: { sign: "~", tone: "text-warn", words: "worked out" },
  assumed: { sign: "?", tone: "text-muted", words: "assumed" },
};

function Sign({ basis }: { basis: Basis }) {
  const b = BASIS[basis];
  return b.sign ? (
    <>
      <span aria-hidden="true" className={`font-semibold ${b.tone}`}>
        {b.sign}
      </span>
      <span className="sr-only"> ({b.words})</span>
    </>
  ) : null;
}

/** A line of play, a street to a row, each action with what it rests on. */
function LineWords({ line, players }: { line: Candidate; players: number }) {
  const streets = sayLine(line.lines, players);
  return (
    <span className="block space-y-0.5">
      {streets.map(({ street, said }) => (
        <span key={street} className="block">
          <span className="font-medium capitalize">{street}:</span>{" "}
          {said.map((a, i) => (
            <span key={i}>
              {a.text}
              <Sign basis={a.basis} />
              {i < said.length - 1 ? ", " : ""}
            </span>
          ))}
        </span>
      ))}
      <span className="block text-muted">
        {streets.length ? "" : "No action yet: "}
        {sayTurn(line, players)}
      </span>
    </span>
  );
}

/** how many of the lines show before you ask for the rest */
const FIRST = 3;

/** The lines of play that fit the picture's chips, likeliest first, to choose from; or your own (its fields, `children`). */
function Betting({ v, mark, onPlay, onSeat, children }: { v: Values; mark: Mark | "edited" | undefined; onPlay: (i: number) => void; /** nobody's position was read: your seat, as the form has it, places them */ onSeat: (() => void) | null; children: ReactNode }) {
  const name = useId();
  const [all, setAll] = useState(false);
  const { candidates, more, notes, why } = v.betting;
  const shown = candidates.filter((_, i) => all || i < FIRST || i === v.play);
  const fits = candidates.length + more;
  return (
    <fieldset className="space-y-2 rounded border border-border p-2">
      <legend className="px-1 text-sm font-medium">
        The betting <MarkTag mark={mark} words={v.play >= 0 ? LINE_WORDS : MARK_WORDS} />
      </legend>
      {candidates.length ? (
        <>
          <p className="text-xs text-muted">
            {fits === 1
              ? "One line of play was found that fits the chips in the picture."
              : `One picture can fit more than one line of play: ${fits} were found that fit these chips. The likeliest come first, going by common bet sizes and orders of play, not by a solver: choose the one that was played.`}
          </p>
          <p className="text-xs text-muted">
            Unmarked: read from the image. <span className="font-semibold text-warn">~</span> worked out from the chips. <span className="font-semibold">?</span> assumed: other sizes or orders fit too.
          </p>
          {notes.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-warn">
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <div role="radiogroup" aria-label="The line of play" className="space-y-1.5 text-xs">
            {shown.map((c) => {
              const i = candidates.indexOf(c);
              return (
                <label key={i} className={`flex cursor-pointer items-start gap-2 rounded border p-1.5 ${i === v.play ? "border-accent bg-surface-2" : "border-border"}`}>
                  <input type="radio" name={name} checked={i === v.play} onChange={() => onPlay(i)} className="mt-0.5" />
                  <span>
                    <LineWords line={c} players={v.players} />
                    {c.notes.map((n) => (
                      <span key={n} className="block text-warn">
                        {n}
                      </span>
                    ))}
                  </span>
                </label>
              );
            })}
            {candidates.length > shown.length && (
              <button type="button" onClick={() => setAll(true)} className="rounded px-1 text-accent hover:underline">
                Show {candidates.length - shown.length} more
              </button>
            )}
            <label className={`flex cursor-pointer items-start gap-2 rounded border p-1.5 ${v.play < 0 ? "border-accent bg-surface-2" : "border-border"}`}>
              <input type="radio" name={name} checked={v.play < 0} onChange={() => onPlay(-1)} className="mt-0.5" />
              <span>None of these: set it myself</span>
            </label>
          </div>
        </>
      ) : (
        <div className="space-y-1 text-xs text-muted">
          <p>The betting wasn&rsquo;t worked out: {why ?? "no line of play fits"}. Say how the pot was made.</p>
          {onSeat && (
            <button type="button" onClick={onSeat} className="rounded border border-border px-2 py-0.5 text-text hover:bg-surface-2">
              My seat is {seatLabel(v.heroPos, v.players)}: work it out
            </button>
          )}
        </div>
      )}
      {v.play < 0 && children}
    </fieldset>
  );
}

function SpotForm({ img, reading }: { img: Img; reading: Reading }) {
  const draft = useMemo(() => draftOf(reading), [reading]);
  const [v, setV] = useState<Values>(() => valuesOf(draft));
  const [marks, setMarks] = useState<Marks>(() => Object.fromEntries(Object.entries(draft).filter(([, f]) => f && typeof f === "object" && "mark" in f).map(([k, f]) => [k, (f as { mark: Mark }).mark])) as Marks);
  const ownStack = marks.stack === "edited";
  const choose = (i: number) => {
    const next = withPlay(v, i, ownStack);
    setV(next);
    setMarks((m) => ({ ...m, play: i < 0 ? "edited" : markOfLine(next.betting.candidates[i]!), ...(ownStack || i < 0 ? {} : { stack: "check" as const }) }));
  };
  const set = <K extends keyof Values>(k: K, value: Values[K]) => {
    setV((old) => {
      let next = { ...old, [k]: value };
      // a table of another size: seats it doesn't have go back to the defaults
      if (k === "players") {
        const seats = SEATS[value as number] ?? [];
        if (!seats.includes(next.heroPos)) next.heroPos = seats.includes("BTN") ? "BTN" : seats[0]!;
        if (!seats.includes(next.opener) || !seats.includes(next.caller)) Object.assign(next, defaultPair(next.players, next.heroPos));
      }
      // what the lines rest on: they are worked out again
      if (k === "players" || k === "heroPos" || k === "board") next = reworked(next, reading, ownStack);
      return next;
    });
    setMarks((m) => ({ ...m, [k]: "edited" }));
  };
  const line = v.play >= 0 ? v.betting.candidates[v.play] : undefined;
  const { spot, problems, notes } = spotOf(v);
  const seats = SEATS[v.players] ?? [];
  const r = reading;
  const money = (x: number) => formatAmount(x, r.unit, r.currency);
  const seen = r.layout?.seats ?? [];
  const nameOf = (s: (typeof seen)[number], i: number) => (s.pos ? seatLabel(s.pos, seen.length) : `seat ${i + 1}`);

  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-2">
          <Preview img={img} reading={r} />
          <section aria-label="What was read" className="space-y-1 text-sm">
            <h3 className="font-semibold">What was read</h3>
            <ul className="space-y-0.5 text-xs">
              <li>
                Cards: {r.cards.length ? `${r.cards.length} found` : "none found"}
                {r.fourColour ? " (a four-colour deck)" : ""}
                {r.dealer ? "; the dealer button found" : "; no dealer button found"}
              </li>
              <li>
                Blinds:{" "}
                {r.blinds ? (
                  <>
                    {formatAmount(r.blinds.value.sb, "money", r.currency)} / {formatAmount(r.blinds.value.bb, "money", r.currency)}
                    {r.blinds.value.ante ? `, an ante of ${formatAmount(r.blinds.value.ante, "money", r.currency)} each` : ""}
                    {r.blinds.value.bbAnte ? `, a big blind ante ${r.blinds.value.anteGuessed ? "(its amount not read, taken as" : "of"} ${formatAmount(r.blinds.value.bbAnte, "money", r.currency)}${r.blinds.value.anteGuessed ? ")" : ""}` : ""}
                    {r.blinds.value.straddle ? `, a straddle of ${formatAmount(r.blinds.value.straddle, "money", r.currency)}` : ""} <MarkTag mark={r.blinds.conf >= 0.6 ? "read" : "check"} />
                  </>
                ) : (
                  <span className="text-muted">not read</span>
                )}
              </li>
              <li>
                Pot:{" "}
                {r.pot ? (
                  <>
                    {money(r.pot.value.value)} <MarkTag mark={r.pot.conf >= 0.6 ? "read" : "check"} />
                  </>
                ) : (
                  <span className="text-muted">not read</span>
                )}
              </li>
              {draft.seats.length > 0 && (
                <li>
                  Stacks:{" "}
                  {draft.seats.map((s, i) => (
                    <span key={i} className={`mr-2 inline-block ${s.mark === "check" ? "text-warn" : ""}`}>
                      {s.pos ? seatLabel(s.pos, draft.seats.length) : `seat ${i + 1}`}
                      {s.hero ? " (you)" : ""} {s.unread ? "not read" : s.allIn ? "all-in" : money(s.amount)}
                    </span>
                  ))}
                </li>
              )}
              {seen.length > 0 && (
                <>
                  <li>
                    In front this street:{" "}
                    {seen.some((s) => s.bet)
                      ? seen.map((s, i) =>
                          s.bet ? (
                            <span key={i} className={`mr-2 inline-block ${s.bet.conf < 0.6 ? "text-warn" : ""}`}>
                              {nameOf(s, i)} {money(s.bet.amount.value)}
                            </span>
                          ) : null,
                        )
                      : "no chips"}
                  </li>
                  <li>
                    Out of the hand: {seen.some((s) => s.in === false) ? seen.flatMap((s, i) => (s.in === false ? [nameOf(s, i)] : [])).join(", ") : seen.some((s) => s.in === null) ? <span className="text-muted">the picture doesn&rsquo;t say</span> : "nobody"}
                  </li>
                  {seen.some((s) => s.label) && <li>Said at the seats: {seen.flatMap((s, i) => (s.label ? [`${nameOf(s, i)} ${s.label.kind}`] : [])).join(", ")}</li>}
                </>
              )}
            </ul>
            {r.notes.length > 0 && (
              <ul aria-label="Not read" className="list-disc space-y-0.5 pl-5 text-xs text-muted">
                {r.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <form aria-label="The spot" className="space-y-2" onSubmit={(e) => e.preventDefault()}>
          <h3 className="font-semibold">The spot: check it</h3>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Players" mark={marks.players}>
              {({ id, describedBy }) => (
                <select id={id} aria-describedby={describedBy} value={v.players} onChange={(e) => set("players", Number(e.target.value))} className={fieldClass(marks.players)}>
                  {[2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Your seat" mark={marks.heroPos}>
              {({ id, describedBy }) => (
                <select id={id} aria-describedby={describedBy} value={v.heroPos} onChange={(e) => set("heroPos", e.target.value)} className={fieldClass(marks.heroPos)}>
                  {seats.map((p) => (
                    <option key={p} value={p}>
                      {seatLabel(p, v.players)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Your cards" mark={marks.hero}>
              {({ id, describedBy }) => (
                <div className="flex items-center gap-1">
                  <input id={id} aria-describedby={describedBy} value={v.hero} placeholder="AsKd" onChange={(e) => set("hero", e.target.value.trim())} className={`${fieldClass(marks.hero)} w-24 font-mono`} />
                  {cardsOf(v.hero).map((c) => (
                    <PlayingCard key={c} card={c} size="sm" />
                  ))}
                </div>
              )}
            </Field>
            <Field label="Board" mark={marks.board}>
              {({ id, describedBy }) => (
                <div className="flex flex-wrap items-center gap-1">
                  <input id={id} aria-describedby={describedBy} value={v.board} placeholder="none, or Kh5h6h" onChange={(e) => set("board", e.target.value.trim())} className={`${fieldClass(marks.board)} w-32 font-mono`} />
                  {cardsOf(v.board).map((c) => (
                    <PlayingCard key={c} card={c} size="sm" />
                  ))}
                </div>
              )}
            </Field>
            <Field label="Stack (bb)" mark={marks.stack} {...(line ? { words: LINE_WORDS } : {})}>
              {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} inputMode="decimal" value={v.stack} onChange={(e) => set("stack", e.target.value)} className={`${fieldClass(marks.stack)} w-24`} />}
            </Field>
            <Field label="Open on" mark={marks.street}>
              {({ id, describedBy }) => (
                <select id={id} aria-describedby={describedBy} value={v.street} onChange={(e) => set("street", e.target.value as Street)} className={fieldClass(marks.street)}>
                  {STREETS.slice(0, line ? STREETS.indexOf(line.street) + 1 : undefined).map((s) => (
                    <option key={s} value={s}>
                      {!line ? streetWords(s) : s === line.street ? `${streetWords(s)}, where the picture is` : `the start of ${streetWords(s)}`}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <Betting v={v} mark={line ? markOfLine(line) : marks.play === "edited" ? "edited" : marks.line} onPlay={choose} onSeat={marks.heroPos !== "edited" && seen.length === v.players && seen.some((s) => !s.pos) ? () => set("heroPos", v.heroPos) : null}>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Preflop" mark={undefined}>
                {({ id }) => (
                  <select id={id} value={v.line} onChange={(e) => set("line", e.target.value as Line)} className={fieldClass(marks.line)}>
                    <option value="srp">a single-raised pot</option>
                    <option value="3bet">a 3-bet pot</option>
                    <option value="none">no action yet (Study opens preflop)</option>
                  </select>
                )}
              </Field>
              {v.line !== "none" && (
                <>
                  <Field label="Opener" mark={undefined}>
                    {({ id }) => (
                      <select id={id} value={v.opener} onChange={(e) => set("opener", e.target.value)} className={fieldClass(marks.opener)}>
                        {seats.map((p) => (
                          <option key={p} value={p}>
                            {seatLabel(p, v.players)}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <Field label={v.line === "3bet" ? "3-bettor" : "Caller"} mark={undefined}>
                    {({ id }) => (
                      <select id={id} value={v.caller} onChange={(e) => set("caller", e.target.value)} className={fieldClass(marks.caller)}>
                        {seats.map((p) => (
                          <option key={p} value={p}>
                            {seatLabel(p, v.players)}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <Field label="Open to (bb)" mark={undefined}>
                    {({ id }) => <input id={id} inputMode="decimal" value={v.open} onChange={(e) => set("open", e.target.value)} className={`${fieldClass(marks.open)} w-24`} />}
                  </Field>
                  {v.line === "3bet" && (
                    <Field label="3-bet to (bb)" mark={undefined}>
                      {({ id }) => <input id={id} inputMode="decimal" value={v.threeBet} onChange={(e) => set("threeBet", e.target.value)} className={`${fieldClass(marks.threeBet)} w-24`} />}
                    </Field>
                  )}
                </>
              )}
            </div>
          </Betting>
          {problems.length > 0 && (
            <div role="alert" className="text-sm">
              <p className="font-medium text-danger">Before it opens, fix:</p>
              <ul className="list-disc pl-5 text-xs">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          {notes.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2 text-sm">
            {spot ? (
              <>
                <Link to={spot.study} className="rounded bg-accent px-3 py-1 font-medium text-bg">
                  Open in Study
                </Link>
                <Link to={spot.solve} className="rounded border border-border px-3 py-1 hover:bg-surface-2">
                  Set up in Solve
                </Link>
              </>
            ) : (
              <>
                <button type="button" disabled className="rounded bg-accent px-3 py-1 font-medium text-bg opacity-40">
                  Open in Study
                </button>
                <button type="button" disabled className="rounded border border-border px-3 py-1 opacity-40">
                  Set up in Solve
                </button>
              </>
            )}
          </div>
          <p className="text-xs text-muted">The cards, seats and stack come from the picture or from you; anything Study shows after is its own, with its provenance.</p>
        </form>
      </div>
    </div>
  );
}
