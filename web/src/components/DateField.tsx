import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

/**
 * A day picked from the app's own month calendar, in place of the browser's date field. The button says the day (or
 * "Any"); pressed, it opens the month under it. Days outside `min` to `max` are crossed out, and days in `marked` carry
 * a dot. Arrow keys walk the days, Page Up and Down the months, Escape closes. Days are "YYYY-MM-DD" throughout.
 */

const utc = (day: string) => new Date(`${day}T12:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const say = (day: string, o: Intl.DateTimeFormatOptions) => utc(day).toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
const isDay = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(+utc(s)) && iso(utc(s)) === s;

function addDays(day: string, n: number): string {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}

/** The same day `n` months on, or that month's last day when it's shorter. */
function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const len = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m - 1 + n, Math.min(d, len), 12)));
}

/** The month's days in weeks from Sunday, null where a week starts or ends in another month. */
function weeksOf(month: string): (string | null)[][] {
  const first = `${month}-01`;
  const len = +addDays(addMonths(first, 1), -1).slice(8);
  const cells: (string | null)[] = Array.from({ length: utc(first).getUTCDay() }, () => null);
  for (let i = 0; i < len; i++) cells.push(addDays(first, i));
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

export function DateField({
  label,
  value,
  min,
  max,
  marked,
  onChange,
}: {
  label: string;
  value: string | null;
  min?: string;
  max?: string;
  marked?: ReadonlySet<string>;
  onChange: (day: string | null) => void;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const chosen = isDay(value) ? value : null;
  /** the day the arrow keys are on, its month the one shown; null while closed */
  const [at, setAt] = useState<string | null>(null);
  // (the day takes the focus as the keys move it, not as the month's own buttons do)
  const toDay = useRef(false);
  const clamp = (d: string) => (min && d < min ? min : max && d > max ? max : d);
  const out = (d: string) => (!!min && d < min) || (!!max && d > max);
  const close = useCallback((refocus: boolean) => {
    setAt(null);
    if (refocus) button.current?.focus();
  }, []);
  const go = (d: string, focus: boolean) => {
    toDay.current = focus;
    setAt(clamp(d));
  };
  const open = at !== null;
  const shown = chosen && say(chosen, { month: "short", day: "numeric", year: "numeric" });

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) close(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open, close]);

  // Placed under the button (above it when only that fits), inside the window, and kept with it as the page moves.
  useLayoutEffect(() => {
    if (!open) return;
    let frame = 0;
    const place = () => {
      const [b, p] = [button.current, panel.current];
      if (b && p) {
        const r = b.getBoundingClientRect();
        const h = p.offsetHeight + 12;
        const up = r.bottom + h > innerHeight && r.top > h;
        p.style.left = `${Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8))}px`;
        p.style.top = up ? `${r.top - h + 8}px` : `${r.bottom + 4}px`;
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!at || !toDay.current) return;
    toDay.current = false;
    panel.current?.querySelector<HTMLElement>(`[data-day="${at}"]`)?.focus({ preventScroll: true });
  }, [at]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!at) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return close(true);
    }
    if (!(e.target as HTMLElement).dataset.day) return;
    const weekday = utc(at).getUTCDay();
    const to = {
      ArrowLeft: () => addDays(at, -1),
      ArrowRight: () => addDays(at, 1),
      ArrowUp: () => addDays(at, -7),
      ArrowDown: () => addDays(at, 7),
      Home: () => addDays(at, -weekday),
      End: () => addDays(at, 6 - weekday),
      PageUp: () => addMonths(at, -1),
      PageDown: () => addMonths(at, 1),
    }[e.key];
    if (!to) return;
    // (the page's own arrow keys skip what's handled)
    e.preventDefault();
    go(to(), true);
  };

  const month = at?.slice(0, 7) ?? "";
  const turn = (n: 1 | -1) => {
    const off = n < 0 ? !!min && month <= min.slice(0, 7) : !!max && month >= max.slice(0, 7);
    return (
      <button
        type="button"
        aria-label={n < 0 ? "Previous month" : "Next month"}
        aria-disabled={off || undefined}
        onClick={() => !off && go(addMonths(at!, n), false)}
        className={`grid size-9 place-items-center rounded ${off ? "cursor-default text-faint opacity-40" : "text-muted hover:bg-surface-3 hover:text-text"}`}
      >
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2">
          <path d={n < 0 ? "M10 3.5 5.5 8l4.5 4.5" : "M6 3.5 10.5 8 6 12.5"} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    );
  };

  return (
    <span className="flex items-center gap-1">
      <span className="text-muted">{label}</span>
      <button
        ref={button}
        type="button"
        aria-label={`${label}: ${shown ?? "Any day"}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close(false) : go(chosen ?? max ?? iso(new Date()), true))}
        className="rounded border border-control bg-surface-2 px-2 py-0.5 tabular-nums hover:bg-surface-3"
      >
        {shown ?? "Any"}
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            id={id}
            role="dialog"
            aria-label={`${label}: choose a day`}
            onKeyDown={onKeyDown}
            onBlur={(e) => {
              const t = e.relatedTarget;
              if (t && !e.currentTarget.contains(t) && t !== button.current) close(false);
            }}
            className="fixed z-50 w-[min(19rem,calc(100vw-16px))] select-none rounded-md border border-border bg-surface-2 p-2 text-sm text-text shadow-lg shadow-black/50"
          >
            <div className="flex items-center justify-between">
              {turn(-1)}
              <span aria-live="polite" className="font-medium">
                {say(at, { month: "long", year: "numeric" })}
              </span>
              {turn(1)}
            </div>
            <div aria-hidden className="grid grid-cols-7 pb-1 text-center text-xs text-muted">
              {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
                <span key={i}>{d}</span>
              ))}
            </div>
            {/* (six weeks tall, so the months don't jump) */}
            <div role="grid" aria-label={say(at, { month: "long", year: "numeric" })} className="min-h-[13.5rem]">
              {weeksOf(month).map((week, i) => (
                <div key={i} role="row" className="grid grid-cols-7">
                  {week.map((d, j) => {
                    if (!d) return <span key={j} role="gridcell" />;
                    const off = out(d);
                    const has = marked?.has(d);
                    return (
                      <span key={j} role="gridcell" aria-selected={d === chosen} className="p-px">
                        <button
                          type="button"
                          data-day={d}
                          disabled={off}
                          tabIndex={d === at ? 0 : -1}
                          aria-label={`${say(d, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}${has ? ", hands played" : ""}`}
                          onClick={() => {
                            onChange(d);
                            close(true);
                          }}
                          className={`relative h-[2.125rem] w-full rounded tabular-nums ${
                            d === chosen ? "bg-accent font-medium text-bg" : off ? "text-faint line-through opacity-50" : has ? "font-medium hover:bg-surface-3" : "text-muted hover:bg-surface-3"
                          }`}
                        >
                          {+d.slice(8)}
                          {has && <span aria-hidden className={`absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full ${d === chosen ? "bg-bg" : "bg-accent"}`} />}
                        </button>
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2 pt-1 text-xs text-muted">
              <span>{marked ? "A dot marks a day you played." : ""}</span>
              {value && (
                <button
                  type="button"
                  onClick={() => {
                    onChange(null);
                    close(true);
                  }}
                  className="rounded border border-border px-2 py-1 text-text hover:bg-surface-3"
                >
                  Any day
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </span>
  );
}
