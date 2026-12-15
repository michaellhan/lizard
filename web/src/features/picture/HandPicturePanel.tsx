// The picture of a hand, drawn on a canvas in this page (picture.ts says what's in it), and saved as a PNG from there.
import { useEffect, useMemo, useRef, useState } from "react";
import { fromAnalyze, fromPractice, hasNames, layout, pictureFile, pictureText, WIDTH, type Font, type HandPicture, type Ink, type Step } from "./picture";
import type { PictureOf } from "./HandPicture";

/** PNG pixels to each of the layout's. */
const SCALE = 2;
const css = (f: Font, family: string) => `${f.bold ? 600 : 400} ${f.size}px ${family}`;

function paint(canvas: HTMLCanvasElement, p: HandPicture): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const style = getComputedStyle(document.documentElement);
  const ink = (i: Ink) => style.getPropertyValue(`--color-${i}`).trim() || "#888";
  const family = style.getPropertyValue("--font-sans").trim() || "system-ui, sans-serif";
  const { height, steps } = layout(p, (text, font) => {
    ctx.font = css(font, family);
    return ctx.measureText(text).width;
  });
  // (setting its size clears it, and whatever was set on it)
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = "top";
  ctx.fillStyle = ink("surface");
  ctx.fillRect(0, 0, WIDTH, height);
  const draw = (s: Step) => {
    ctx.globalAlpha = s.kind === "box" ? (s.alpha ?? 1) : 1;
    ctx.fillStyle = ink(s.ink);
    if (s.kind === "box") {
      ctx.beginPath();
      ctx.roundRect(s.x, s.y, s.w, s.h, s.r);
      ctx.fill();
      return;
    }
    ctx.font = css(s.font, family);
    ctx.textAlign = s.centre ? "center" : "left";
    ctx.fillText(s.text, s.x, s.y);
  };
  steps.forEach(draw);
}

/** The canvas as a PNG the browser saves. */
async function save(canvas: HTMLCanvasElement, name: string): Promise<void> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("this browser couldn't make the picture.");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function HandPicturePanel({ of, onClose }: { of: PictureOf; onClose: () => void }) {
  const [names, setNames] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const picture = useMemo(() => (of.kind === "practice" ? fromPractice(of.hand) : fromAnalyze(of.hand, of.replayed, of.decisions, names)), [of, names]);
  const named = of.kind === "analyze" && hasNames(of.hand, of.replayed);
  useEffect(() => {
    let alive = true;
    const draw = () => alive && canvas.current && paint(canvas.current, picture);
    draw();
    // (again once the page's own font is in, where it wasn't yet)
    void document.fonts?.ready.then(draw);
    return () => {
      alive = false;
    };
  }, [picture]);
  useEffect(() => head.current?.focus(), []);
  const onSave = () => {
    if (!canvas.current) return;
    save(canvas.current, pictureFile(picture)).then(
      () => setSaid({ ok: true, text: "Saved by your browser." }),
      (e: unknown) => setSaid({ ok: false, text: `Not saved: ${e instanceof Error ? e.message : String(e)}` }),
    );
  };
  return (
    <section aria-label="Hand picture" className="w-full basis-full space-y-2 rounded border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 ref={head} tabIndex={-1} className="font-medium outline-none!">
          Hand picture
        </h3>
        <button type="button" onClick={onClose} className="ml-auto rounded border border-border px-2 py-0.5 hover:bg-surface-2">
          Close picture
        </button>
      </div>
      <canvas ref={canvas} role="img" aria-label={pictureText(picture)} className="block h-auto w-full max-w-xl rounded border border-border" />
      {named && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={names}
            onChange={(e) => {
              setNames(e.target.checked);
              setSaid(null);
            }}
          />
          Show the other players&rsquo; screen names
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onSave} className="rounded-md bg-accent px-3 py-1.5 font-medium text-bg hover:bg-accent-strong">
          Save PNG
        </button>
        {said && (
          <p role={said.ok ? "status" : "alert"} className={said.ok ? "text-xs text-muted" : "text-danger"}>
            {said.text}
          </p>
        )}
      </div>
      <p className="text-xs text-muted">
        Made in this page; nothing is uploaded. {of.kind === "analyze" ? "The hand's number, its date and a tournament's name are left out." : "Seats only, no names."}
      </p>
    </section>
  );
}
