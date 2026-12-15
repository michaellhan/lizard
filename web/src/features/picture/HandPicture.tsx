// "Save as picture" on a finished hand, and the picture under it once it's asked for. What draws it loads then.
import { lazy, Suspense, useRef, useState } from "react";
import type { DecisionRecord, HandRecord } from "@/data/db";
import type { PracticeHand } from "@/features/practice/practice";
import type { ReplayedHand } from "@/hh/replay";

const HandPicturePanel = lazy(() => import("./HandPicturePanel"));

export type PictureOf = { kind: "practice"; hand: PracticeHand } | { kind: "analyze"; hand: HandRecord; replayed: ReplayedHand; decisions: readonly DecisionRecord[] };
const idOf = (x: PictureOf) => (x.kind === "practice" ? `${x.hand.seed}|${x.hand.n}` : x.hand.id);

/** The button, and once pressed its panel, which takes a whole row of the flex box they're in. The picture is of the hand it
 * was asked for, followed as that's re-graded, and stays it where another hand takes its place here (above one table). */
export function HandPicture({ of }: { of: PictureOf }) {
  const [held, setHeld] = useState<PictureOf | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const shown = held && idOf(held) === idOf(of) ? of : held;
  return (
    <>
      <button ref={button} type="button" aria-expanded={!!held} onClick={() => setHeld(held ? null : of)} className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-surface-2">
        Save as picture
      </button>
      {shown && (
        <Suspense fallback={<p className="basis-full text-sm text-muted">Drawing…</p>}>
          <HandPicturePanel
            of={shown}
            onClose={() => {
              setHeld(null);
              button.current?.focus();
            }}
          />
        </Suspense>
      )}
    </>
  );
}
