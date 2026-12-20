import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { BASE_URL } from "@/config";
import { dbState, onDbState } from "@/data/db";
import { NAV, pathsOf, routeTitle, sectionOf } from "./routes";
import { EngineStatusPill } from "@/components/EngineStatusPill";
import { BackupNudge } from "./BackupNudge";
import { DbNotice } from "./DbNotice";
import { ErrorBoundary } from "./ErrorBoundary";
import { pageLink, rememberSearch } from "./lastSearch";

// Only loaded when IndexedDB fails to open, keeping backup/recovery out of the first script.
const LazyDbRecovery = lazy(() => import("@/features/saved/DbRecovery").then((m) => ({ default: m.DbRecovery })));

function DbRecoveryGate() {
  const state = useSyncExternalStore(onDbState, dbState);
  const [needed, setNeeded] = useState(state === "failed");
  if (state === "failed" && !needed) setNeeded(true);
  if (!needed) return null;
  return (
    <Suspense fallback={null}>
      <LazyDbRecovery />
    </Suspense>
  );
}

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `relative whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors sm:px-3 ${
    isActive
      ? "bg-surface-2 text-text shadow-[inset_0_0_0_1px_var(--color-border)] after:absolute after:inset-x-2.5 after:bottom-0 after:h-[2px] after:rounded-full after:bg-accent"
      : "text-muted hover:bg-surface-2/70 hover:text-text"
  }`;

const subTabClass = ({ isActive }: { isActive: boolean }) =>
  `relative whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
    isActive
      ? "bg-surface-3 text-text shadow-[inset_0_1px_0_rgb(255_255_255/0.05)] after:absolute after:inset-x-3 after:bottom-0.5 after:h-[2px] after:rounded-full after:bg-accent"
      : "text-muted hover:bg-surface-2/70 hover:text-text"
  }`;

/** Every page in one bar, no More menu: an entry is marked on any page of its section (Progress on History and Saved
 * too, PLO on Equity). On a narrow screen the bar scrolls sideways. */
function PrimaryNav() {
  const { pathname } = useLocation();
  const first = pathname.split("/").filter(Boolean)[0] ?? "";
  // on a narrow screen, the entry you're on scrolled into the bar's view (PLO, the last, is off its edge on a phone)
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bar.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [first]);
  return (
    <nav aria-label="Primary" className="segmented relative -mx-1 flex min-w-0 flex-1 items-center gap-0.5 px-1 sm:gap-1">
      <div ref={bar} className="scroll-x flex min-w-0 gap-0.5 [scrollbar-width:none] sm:gap-1">
        {NAV.map((r) => {
          const here = pathsOf(r.path).includes(first);
          return (
            // (a Link, not a NavLink, which would mark only the entry's own page)
            <Link key={r.path} to={pageLink(r.path)} title={r.blurb} aria-current={here ? "page" : undefined} className={linkClass({ isActive: here })}>
              {r.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** The page, with what's left of the app round it if it throws: going to another page tries again. (Here, not in Shell,
 * so a change of the URL's search renders only this.) */
function Page() {
  const { pathname, search } = useLocation();
  // (each page's address as you leave it, for the bar's links back to it: lastSearch.ts)
  useEffect(() => rememberSearch(pathname, search), [pathname, search]);
  return (
    <>
      <SectionTabs path={pathname.split("/").filter(Boolean)[0] ?? ""} />
      <ErrorBoundary resetKey={pathname + search}>
        <Outlet />
      </ErrorBoundary>
    </>
  );
}

/** Over a page that's one of a section's (routes.ts SECTIONS: Progress, PLO, Settings), the row of its pages, the one
 * you're on marked. Outside the error boundary, so a page that throws still has its neighbours a click away. */
function SectionTabs({ path }: { path: string }) {
  const section = sectionOf(path);
  if (!section) return null;
  return (
    <nav aria-label={`${section.label} pages`} className="segmented mb-5 inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1 [scrollbar-width:none]">
      {section.tabs.map((t) => (
        <NavLink key={t.path} to={pageLink(t.path)} className={subTabClass}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}

/** The tab's title follows the route, from the first load on. Going to another page takes the keyboard to that page's
 * heading (its <main> where a page has none yet) and says where it landed; the first load takes nothing, and a change of
 * the query alone, as Study walks a line, or of the hash, as the skip link, isn't another page. */
function RouteChange() {
  const { pathname } = useLocation();
  const title = routeTitle(pathname);
  const [said, setSaid] = useState({ pathname, text: "" });
  if (said.pathname !== pathname) setSaid({ pathname, text: title });
  const seen = useRef(pathname);
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(() => {
    if (seen.current === pathname) return;
    seen.current = pathname;
    const main = document.getElementById("main");
    const heading = main?.querySelector("h1");
    heading?.setAttribute("tabindex", "-1");
    (heading ?? main)?.focus();
  }, [pathname]);
  return (
    <p aria-live="polite" className="sr-only">
      {said.text}
    </p>
  );
}

/** Settings' icon: a line-drawn gear at the size of the bar's text, in its colour (after Lucide's "settings", ISC). */
function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function Shell() {
  return (
    <div className="flex min-h-full flex-col">
      <RouteChange />
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface-3 focus:px-3 focus:py-2">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-border/80 bg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-3 sm:gap-4 sm:px-6">
          <NavLink to="/" className="flex shrink-0 items-center gap-2 font-semibold tracking-tight text-text transition-opacity hover:opacity-90" aria-label="Lizard home">
            <img src={`${BASE_URL}lizard.svg`} alt="" className="h-6 w-6" />
            <span className="hidden text-base font-semibold tracking-tight sm:inline">Lizard</span>
          </NavLink>
          <span aria-hidden className="hidden h-4 w-px bg-border sm:inline-block" />
          <PrimaryNav />
          <div className="flex shrink-0 items-center gap-2">
            <EngineStatusPill />
            <NavLink
              to="/settings"
              aria-label="Settings"
              title="Settings"
              className={({ isActive }) =>
                `inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                  isActive
                    ? "border-accent/40 bg-surface-3 text-accent"
                    : "border-transparent text-muted hover:border-border hover:bg-surface-2 hover:text-text"
                }`
              }
            >
              <GearIcon />
            </NavLink>
          </div>
        </div>
      </header>
      <DbNotice />
      <DbRecoveryGate />
      <BackupNudge />
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 scroll-mt-16 px-4 py-6 sm:px-6 [&_h1]:scroll-mt-20">
        <Page />
      </main>
      <footer className="border-t border-border/50 px-4 py-5 text-center text-xs text-faint">
        Lizard · solver engine from gto-solver · every number is labelled with what produced it
      </footer>
    </div>
  );
}
