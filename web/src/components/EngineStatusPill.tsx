import { Link } from "react-router";
import { useRuntime } from "@/solver/runtime";

const IDLE = { pill: "border-border bg-surface text-muted hover:border-control/60 hover:text-text", dot: "bg-faint" };
const TONE: Record<string, { pill: string; dot: string }> = {
  idle: IDLE,
  booting: { pill: "border-warn/30 bg-warn/10 text-warn", dot: "bg-warn animate-pulse" },
  ready: { pill: "border-accent/25 bg-accent/10 text-accent", dot: "bg-accent" },
  busy: { pill: "border-accent/40 bg-accent/15 text-accent", dot: "bg-accent animate-pulse" },
  failed: { pill: "border-danger/35 bg-danger/10 text-danger", dot: "bg-danger" },
};

const LABEL: Record<string, string> = {
  idle: "Engine idle",
  booting: "Engine starting",
  ready: "Engine ready",
  busy: "Solving",
  failed: "Engine error",
};

export function EngineStatusPill() {
  const status = useRuntime((s) => s.status);
  const threads = status.setup?.threads;
  const tone = TONE[status.phase] ?? IDLE;
  return (
    <Link
      to="/engine"
      className={`hidden items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors sm:inline-flex ${tone.pill}`}
      title={status.message ?? status.error ?? ""}
    >
      <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot}`} />
      <span>
        {LABEL[status.phase]}
        {status.phase !== "idle" && threads ? ` · ${threads} thread${threads === 1 ? "" : "s"}` : ""}
      </span>
    </Link>
  );
}
