import { lazy, Suspense } from "react";
import { BackupPanel } from "./BackupPanel";
import { capWords, TREE_CAPS, type TreeCap } from "@/solver/treeDepth";
import { useSettings } from "@/state/settings";
import { ModePicker } from "@/features/study/ModePicker";

// (off until the service is deployed, by LIZARD_SYNC in the deploy: docs/DEPLOYMENT.md)
const SyncPanel = import.meta.env.VITE_SYNC === "on" ? lazy(() => import("./SyncPanel")) : null;

const ShortcutsPanel = lazy(() => import("@/features/shortcuts/ShortcutsPanel"));

export function SettingsPage() {
  const s = useSettings();
  return (
    <div className="max-w-2xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-0.5 text-sm text-muted">Saved in this browser only.</p>
      </div>

      <fieldset className="space-y-3 panel p-5">
        <legend className="font-semibold">Solve accuracy</legend>
        <ModePicker />
        <p className="text-xs text-muted">Study solves at Fast even when this is set to Quick. Library flops are instant.</p>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">Tree size</span>
          <select aria-label="Tree size" className="h-8 rounded-lg border border-border bg-surface-2 px-2.5 text-sm" value={s.treeCap} onChange={(e) => s.set({ treeCap: e.target.value as TreeCap })}>
            {(Object.keys(TREE_CAPS) as TreeCap[]).map((c) => (
              <option key={c} value={c}>
                {TREE_CAPS[c].label}: {capWords(c)}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-muted">A bigger tree is cut to fit.</p>
      </fieldset>

      <fieldset className="space-y-2.5 panel p-5">
        <legend className="font-semibold">Practice</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.recheckFast} onChange={(e) => s.set({ recheckFast: e.target.checked })} />
          Re-check Quick grades at Fast when the solver is idle
        </label>
        <p className="text-xs text-muted">
          Practice grades at Quick unless set to Accurate. With this on, it asks your graded decisions again at Fast when nothing else needs the solver, and a re-checked grade is Fast&rsquo;s everywhere, said so. Only where a solve can be stopped at once; never in Accurate.
        </p>
      </fieldset>

      <fieldset className="space-y-3 panel p-5">
        <legend className="font-semibold">Display</legend>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">EV in</span>
          <select className="h-8 rounded-lg border border-border bg-surface-2 px-2.5 text-sm" value={s.evUnit} onChange={(e) => s.set({ evUnit: e.target.value as "bb" | "pot" })}>
            <option value="bb">big blinds</option>
            <option value="pot">% of pot</option>
          </select>
        </label>
        <p className="text-xs text-muted">In Study; the EV grid stays in bb.</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.actionPatterns} onChange={(e) => s.set({ actionPatterns: e.target.checked })} />
          Patterns on action colours
        </label>
        <p className="text-xs text-muted">Dots and stripes that tell close colours apart without colour.</p>
      </fieldset>

      <fieldset className="space-y-2.5 panel p-5">
        <legend className="font-semibold">Rake</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.pfRake} onChange={(e) => s.set({ pfRake: e.target.checked })} />
          Study preflop with rake (5%, cap 3bb)
        </label>
        <p className="text-xs text-muted">Off: no rake, with the charts moved to no rake. A spot&apos;s own rake (Solve, Practice) still applies.</p>
      </fieldset>

      <Suspense fallback={null}>
        <ShortcutsPanel />
      </Suspense>

      {SyncPanel && (
        <Suspense fallback={null}>
          <SyncPanel />
        </Suspense>
      )}

      <BackupPanel />

      <button type="button" onClick={s.reset} className="btn-secondary">
        Reset to defaults
      </button>
    </div>
  );
}
