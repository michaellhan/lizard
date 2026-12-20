import type { ReactNode } from "react";
import { Link } from "react-router";
import { pageLink } from "@/app/lastSearch";

interface CardDef {
  path: string;
  label: string;
  blurb: string;
  cta: string;
  icon: ReactNode;
}

const ICON_PROPS = {
  viewBox: "0 0 24 24",
  width: 20,
  height: 20,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true as const,
};

/** The four main pages, each with what it's for in a line. */
const MAIN: CardDef[] = [
  {
    path: "study",
    label: "Study",
    blurb: "Browse equilibrium strategies node by node across preflop, flop, turn and river.",
    cta: "Open Study",
    icon: (
      <svg {...ICON_PROPS}>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    path: "practice",
    label: "Practice",
    blurb: "Play full hands or targeted drills against GTO lines with every decision graded.",
    cta: "Play a hand",
    icon: (
      <svg {...ICON_PROPS}>
        <polygon points="6 4 20 12 6 20 6 4" />
      </svg>
    ),
  },
  {
    path: "analyze",
    label: "Analyze",
    blurb: "Import hand histories or screenshots, grade your play and pinpoint lost EV.",
    cta: "Import hands",
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M3 3v18h18" />
        <path d="m7 14 4-4 3 3 5-6" />
      </svg>
    ),
  },
  {
    path: "solve",
    label: "Solve",
    blurb: "Configure custom stacks, bet trees, rake, ICM or bounties and solve locally.",
    cta: "Set up a spot",
    icon: (
      <svg {...ICON_PROPS}>
        <line x1="4" y1="21" x2="4" y2="14" />
        <line x1="4" y1="10" x2="4" y2="3" />
        <line x1="12" y1="21" x2="12" y2="12" />
        <line x1="12" y1="8" x2="12" y2="3" />
        <line x1="20" y1="21" x2="20" y2="16" />
        <line x1="20" y1="12" x2="20" y2="3" />
        <line x1="2" y1="14" x2="6" y2="14" />
        <line x1="10" y1="8" x2="14" y2="8" />
        <line x1="18" y1="16" x2="22" y2="16" />
      </svg>
    ),
  },
];

export function HomePage() {
  return (
    <div className="space-y-8 py-2 sm:py-4">
      <section className="relative overflow-hidden rounded-2xl border border-border/80 bg-[radial-gradient(ellipse_at_top_left,color-mix(in_srgb,var(--color-accent)_10%,var(--color-surface))_0%,var(--color-surface)_62%)] px-6 py-8 sm:px-8 sm:py-10">
        <div className="max-w-2xl space-y-3">
          <h1 className="text-3xl font-semibold tracking-tight text-text sm:text-4xl">Study poker at equilibrium.</h1>
          <p className="text-base leading-relaxed text-muted">
            A No-Limit Hold&rsquo;em and PLO solver and trainer running directly in your browser. No account, no uploads&mdash;every number carries its source.
          </p>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="rounded-full border border-border bg-bg/50 px-2.5 py-1">No account</span>
          <span className="rounded-full border border-border bg-bg/50 px-2.5 py-1">Runs locally</span>
          <span className="rounded-full border border-border bg-bg/50 px-2.5 py-1">Every number source-labelled</span>
        </div>
      </section>

      <section aria-label="Main pages" className="grid gap-4 sm:grid-cols-2">
        {MAIN.map((m) => (
          <Link
            key={m.path}
            to={pageLink(m.path)}
            className="group panel flex flex-col justify-between p-5 hover:border-accent/45 hover:bg-surface-2/60"
          >
            <div className="space-y-3">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface-2 text-accent transition-colors group-hover:border-accent/35 group-hover:bg-accent/10">
                {m.icon}
              </div>
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-text">{m.label}</h2>
                <p className="mt-1 text-sm leading-relaxed text-muted">{m.blurb}</p>
              </div>
            </div>
            <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-accent">
              <span>{m.cta}</span>
              <span aria-hidden className="transition-transform duration-150 group-hover:translate-x-0.5">
                →
              </span>
            </span>
          </Link>
        ))}
      </section>
    </div>
  );
}
