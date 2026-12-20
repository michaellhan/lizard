import type { Verdict } from "@/grading/grade";

const TONE: Record<Verdict, string> = {
  Best: "bg-accent/20 text-accent",
  Correct: "bg-accent/10 text-accent",
  Inaccuracy: "bg-warn/15 text-warn",
  Mistake: "bg-danger/15 text-danger-soft",
  Blunder: "bg-danger/25 text-danger-soft",
};

/** A decision's grade (src/grading/grade.ts), in its tone. */
export function VerdictTag({ v }: { v: Verdict }) {
  return <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold tracking-tight ${TONE[v]}`}>{v}</span>;
}
