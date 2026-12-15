// A decision answered by frequency (ways.ts): a slider for each of your options in the order they're shown, in steps of
// 5%, what's left to give, and Answer once it's all given. A slider stops where the others leave it, so what you've set
// never adds to more than 100; with two options one is what the other leaves. An option's own key, or Rest beside it, gives
// it what's left, so a pure answer is one key and Enter. The page's one key handler passes its keys here (`keysRef`), as a
// second listener would see the same Enter the answer was sent by and deal the next hand with it.
import { useEffect, useState, type RefObject } from "react";
import { useBindings } from "@/features/shortcuts/useShortcuts";
import type { AdvisorActionStat } from "@/solver/protocol";
import { KeyCap } from "./HintReveal";
import { keyHints, optionFromKey, shownOrder } from "./keys";
import { optionLabel } from "./practice";
import type { HandKey } from "./PracticeParts";

const STEP = 5;
export type MixKeys = (e: HandKey, tag: string) => void;

/** `options`: the answer's actions; `onAnswer` gets a share of 1 for each, in that order. */
export function MixForm({ options, keysRef, onAnswer }: { options: readonly AdvisorActionStat[]; keysRef: RefObject<MixKeys | null>; onAnswer: (f: number[]) => void }) {
  // (percent, in the answer's own order)
  const [given, setGiven] = useState<number[]>(() => options.map(() => 0));
  const [short, setShort] = useState(false);
  const order = shownOrder(options);
  const hints = keyHints(order.map((j) => options[j]!.action), useBindings());
  const left = 100 - given.reduce((x, y) => x + y, 0);
  const put = (i: number, to: number) => {
    const v = Math.max(0, Math.min(given[i]! + left, to));
    setShort(false);
    // (a lone option is always all of it)
    setGiven(given.length === 2 ? given.map((_, k) => (k === i ? Math.max(0, Math.min(100, to)) : 100 - Math.max(0, Math.min(100, to)))) : given.map((x, k) => (k === i ? v : x)));
  };
  const rest = (i: number) => put(i, given[i]! + left);
  const send = () => {
    if (left !== 0) return setShort(true);
    onAnswer(given.map((x) => x / 100));
  };
  useEffect(() => {
    keysRef.current = (e, tag) => {
      if (e.key === "Enter" || e.key === " ") {
        if (/^(BUTTON|A|SUMMARY)$/.test(tag)) return;
        e.preventDefault();
        return send();
      }
      if (e.key === "Backspace" || e.key === "0") return setGiven(options.map(() => 0));
      const k = optionFromKey(e.key, order.map((j) => options[j]!.action));
      // (with nothing left to give, the key moves all of it there)
      if (k >= 0) {
        const i = order[k]!;
        if (left > 0 && given.length !== 2) rest(i);
        else setGiven(given.map((_, j) => (j === i ? 100 : 0)));
        setShort(false);
      }
    };
    return () => {
      keysRef.current = null;
    };
  });
  return (
    <form
      aria-label="Your frequencies"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className="space-y-2 text-sm"
    >
      <div role="group" aria-label="Your options" className="grid max-w-xl grid-cols-[auto_minmax(0,1fr)_3rem_auto] items-center gap-x-3 gap-y-1.5">
        {order.map((i, at) => {
          const a = options[i]!;
          const name = optionLabel(a.action, a.amount_bb);
          return (
            <div key={a.action} className="contents">
              <label htmlFor={`mix-${i}`} className="min-w-0">
                <KeyCap>{hints[at]!}</KeyCap>
                {name}
              </label>
              <input
                id={`mix-${i}`}
                type="range"
                min={0}
                max={100}
                step={STEP}
                value={given[i]!}
                aria-label={`${name}, how often`}
                aria-valuetext={`${given[i]}%`}
                onChange={(e) => put(i, Number(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  send();
                }}
                className="w-full accent-accent"
              />
              <span aria-hidden className="text-right font-mono">
                {given[i]}%
              </span>
              <button type="button" disabled={left === 0} aria-label={`Give the rest to ${name}`} onClick={() => rest(i)} className="rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2 disabled:opacity-40">
                Rest
              </button>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" aria-disabled={left !== 0 || undefined} className={`rounded-md px-3 py-1.5 font-medium ${left === 0 ? "bg-accent text-bg hover:bg-accent-strong" : "border border-border text-muted"}`}>
          Answer
        </button>
        <p role="status" className={short && left !== 0 ? "text-warn" : "text-xs text-muted"}>
          {left === 0 ? "All 100% given." : `${left}% left to give${short ? ": give it all, then Answer" : ""}.`}
        </p>
      </div>
    </form>
  );
}
