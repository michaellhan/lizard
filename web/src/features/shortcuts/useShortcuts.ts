// The keys as they're bound now (shortcuts.ts), for what listens to them and what shows them.
import { useMemo } from "react";
import { useSettings } from "@/state/settings";
import { heard, readBindings, type Bindings, type Scope } from "./shortcuts";

/** What you've changed, followed as it changes. */
export function useBindings(): Bindings {
  const saved = useSettings((s) => s.shortcuts);
  return useMemo(() => readBindings(saved), [saved]);
}

/** The key pressed as a page's handlers know it, by the bindings at this moment. */
export const keyHeard = (e: KeyboardEvent, scope: Scope) => heard(e, scope, readBindings(useSettings.getState().shortcuts));
