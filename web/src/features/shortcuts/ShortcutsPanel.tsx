// Settings' keys: each action with the keys it has, Change to press another, and Reset. A key that already does something
// in the same place isn't taken silently: it says what has it and offers the swap.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useSettings } from "@/state/settings";
import { actionOf, assign, canBind, FIXED_KEYS, keyLabel, keysOf, restore, SHORTCUTS, written, type Bindings, type Scope, type ShortcutId } from "./shortcuts";
import { useBindings } from "./useShortcuts";

const PLACES: readonly { scope: Scope; title: string }[] = [
  { scope: "practice", title: "Practice, its drills and retries" },
  { scope: "study", title: "Study" },
];
const nameOf = (id: ShortcutId) => SHORTCUTS.find((s) => s.id === id)!.name;
const keysText = (id: ShortcutId, mine: Bindings) => keysOf(id, mine).map(keyLabel).join(" or ") || "no key";
const NO_KEY = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "Fn", "NumLock"]);

export default function ShortcutsPanel() {
  const mine = useBindings();
  const keep = (b: Bindings) => useSettings.getState().set({ shortcuts: b });
  /** the action waiting for its key, or the one whose new key is another's */
  const [taking, setTaking] = useState<ShortcutId | null>(null);
  const [clash, setClash] = useState<{ id: ShortcutId; key: string; held: ShortcutId } | null>(null);
  const [said, setSaid] = useState("");
  const buttons = useRef<Partial<Record<ShortcutId, HTMLButtonElement | null>>>({});

  // opened at /settings#shortcuts (the key list's link): it comes into view and takes the keyboard, after the page's own
  // move to its heading (as BackupPanel's)
  const box = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (location.hash !== "#shortcuts") return;
    const t = setTimeout(() => {
      box.current?.scrollIntoView?.({ block: "start" });
      box.current?.focus({ preventScroll: true });
    });
    return () => clearTimeout(t);
  }, []);

  const give = (id: ShortcutId, key: string) => {
    const held = actionOf(SHORTCUTS.find((s) => s.id === id)!.scope, key, mine);
    const next = assign(id, key, mine);
    keep(next);
    setSaid(`${nameOf(id)} is now ${keyLabel(key)}.${held && held !== id ? ` ${nameOf(held)} is now ${keysText(held, next)}.` : ""}`);
    setClash(null);
  };
  const onKey = (id: ShortcutId, scope: Scope) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (taking !== id) return;
    // (Tab goes on its way, and leaving the button stops the wait)
    if (e.key === "Tab" || NO_KEY.has(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      setTaking(null);
      return setSaid("Not changed.");
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return setSaid("A key with Ctrl, Alt or Cmd is the browser's. Press one without.");
    const key = written(e.nativeEvent);
    if (!canBind(scope, key)) return setSaid(`That key can't be used. ${scope === "study" ? "A letter, a sign, ←, → or Backspace" : "A letter or a sign"} can, with Shift or without; ${FIXED_KEYS} stay as they are.`);
    setTaking(null);
    const held = actionOf(scope, key, mine);
    if (held === id && keysOf(id, mine).length === 1) return setSaid("That's its key already.");
    if (held && held !== id) {
      setSaid("");
      return setClash({ id, key, held });
    }
    give(id, key);
  };

  const row = (id: ShortcutId, scope: Scope, name: string) => {
    const waiting = taking === id;
    const hit = clash?.id === id ? clash : null;
    const after = hit ? keysText(hit.held, assign(id, hit.key, mine)) : "";
    return (
      <li key={id} className="space-y-1.5 py-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 flex-1 basis-40">{name}</span>
          <span className="flex gap-1">
            {keysOf(id, mine).map((k) => (
              <kbd key={k} className="rounded border border-border px-1.5 font-mono text-xs">
                {keyLabel(k)}
              </kbd>
            ))}
          </span>
          <span className="flex gap-2">
            <button
              ref={(el) => {
                buttons.current[id] = el;
              }}
              type="button"
              aria-label={waiting ? `Press a key for ${name}, or Esc` : `Change ${name}`}
              onClick={() => {
                if (waiting) return;
                setTaking(id);
                setClash(null);
                setSaid("");
              }}
              onKeyDown={onKey(id, scope)}
              // (a space typed as the key mustn't press the button as it comes up)
              onKeyUp={(e) => waiting && e.key === " " && e.preventDefault()}
              onBlur={() => setTaking((t) => (t === id ? null : t))}
              className={`rounded border px-2 py-0.5 text-xs ${waiting ? "border-accent bg-accent/15" : "border-border hover:bg-surface-2"}`}
            >
              {waiting ? "Press a key…" : "Change"}
            </button>
            {mine[id] && (
              <button
                type="button"
                aria-label={`Reset ${name}`}
                onClick={() => {
                  const { bindings, also } = restore(id, mine);
                  keep(bindings);
                  setClash(null);
                  setSaid(`${name} is ${keysText(id, bindings)} again.${also.length ? ` ${also.map(nameOf).join(" and ")} went back too, to free it.` : ""}`);
                  buttons.current[id]?.focus();
                }}
                className="rounded border border-border px-2 py-0.5 text-xs hover:bg-surface-2"
              >
                Reset
              </button>
            )}
          </span>
        </div>
        {hit && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <p role="alert" className="text-warn">
              {keyLabel(hit.key)} is {nameOf(hit.held)} now.
            </p>
            <button
              type="button"
              onClick={() => {
                give(id, hit.key);
                buttons.current[id]?.focus();
              }}
              className="rounded border border-border px-2 py-0.5 hover:bg-surface-2"
            >
              Use it here; {nameOf(hit.held)} gets {after}
            </button>
            <button
              type="button"
              onClick={() => {
                setClash(null);
                setSaid("Not changed.");
                buttons.current[id]?.focus();
              }}
              className="rounded border border-border px-2 py-0.5 hover:bg-surface-2"
            >
              Leave it
            </button>
          </div>
        )}
      </li>
    );
  };

  return (
    <fieldset ref={box} id="shortcuts" tabIndex={-1} className="scroll-mt-16 space-y-2 panel p-4 text-sm outline-none">
      <legend className="font-medium">Keyboard shortcuts</legend>
      <p className="text-xs text-muted">
        Press Change, then the key. It replaces the keys shown, and a key does one thing in each place. {FIXED_KEYS} stay as they are.
      </p>
      {PLACES.map(({ scope, title }) => (
        <section key={scope} aria-label={title}>
          <h2 className="text-xs font-medium text-muted">{title}</h2>
          <ul className="divide-y divide-border">{SHORTCUTS.filter((s) => s.scope === scope).map((s) => row(s.id, s.scope, s.name))}</ul>
        </section>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!Object.keys(mine).length}
          onClick={() => {
            keep({});
            setClash(null);
            setSaid("Every key is its default again.");
            box.current?.focus({ preventScroll: true });
          }}
          className="rounded-md border border-border px-3 py-1 hover:bg-surface-2 disabled:opacity-50"
        >
          Reset all keys
        </button>
        <p role="status" className="min-w-0 text-xs text-muted">
          {said}
        </p>
      </div>
    </fieldset>
  );
}
