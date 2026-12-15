// The keys of Practice (its drills, combos and retries too) and of Study, which Settings lets you change. Each action has
// an id, its default keys and the words the lists show; what you've changed is kept in settings (`shortcuts`) as the whole
// list of an action's keys, so one left out has its defaults, now and in any later version.
//
// The pages' handlers are written for the default keys (practice/keys.ts, study/studyState.ts) and stay so: `heard` turns
// what was pressed into the default key of the action it's bound to, or into nothing where it's a key that lost its action.
// A key does one thing in a place: giving it to an action takes it from the one that had it, which gets the first's old key
// where it would be left with none.
//
// A key is written as the lists show it: a letter in capitals ("F"), with Shift said ("Shift+R"); any other character as
// itself, however it's typed ("?"); an arrow or Backspace by its DOM name.

export type Scope = "practice" | "study";
type Group = "Your move" | "After you act" | "The page" | "Study";

const ALL = [
  { id: "fold", scope: "practice", group: "Your move", name: "Fold", what: "Fold (before your turn: check/fold ahead, on or off)", keys: ["F"] },
  { id: "call", scope: "practice", group: "Your move", name: "Check or call", what: "Check or call", keys: ["C", "X"] },
  { id: "raise", scope: "practice", group: "Your move", name: "Smallest bet or raise", what: "The smallest bet or raise", keys: ["R", "B"] },
  { id: "raiseMax", scope: "practice", group: "Your move", name: "Largest bet or raise", what: "The largest bet or raise", keys: ["Shift+R", "Shift+B"] },
  { id: "allin", scope: "practice", group: "Your move", name: "All-in", what: "All-in", keys: ["A"] },
  { id: "hint", scope: "practice", group: "Your move", name: "Hint", what: "Hint: what the spot is", keys: ["H"] },
  { id: "reveal", scope: "practice", group: "Your move", name: "Reveal", what: "Reveal the answer (that decision isn't graded)", keys: ["Shift+H"] },
  { id: "next", scope: "practice", group: "After you act", name: "Next hand", what: "Next hand (several tables: deal the finished ones; Combos: next question)", keys: ["N"], always: ["Enter", "Space"] },
  { id: "runout", scope: "practice", group: "After you act", name: "Run it out", what: "Run it out or show hands", keys: ["O"] },
  { id: "keep", scope: "practice", group: "After you act", name: "Keep the hand", what: "Keep the finished hand in Analyze", keys: ["K"] },
  { id: "range", scope: "practice", group: "After you act", name: "Your range", what: "Your range: switch between hands and strategy (several tables: open or close the last decision's range)", keys: ["G"] },
  { id: "skip", scope: "practice", group: "The page", name: "Next waiting table", what: "Several tables: go to the next one waiting for you", keys: ["S"] },
  { id: "setup", scope: "practice", group: "The page", name: "Edit the game", what: "Edit the game: open the setup and go to its first field", keys: ["E"] },
  { id: "drills", scope: "practice", group: "The page", name: "Full hands or Drills", what: "Switch between Full hands and Drills (from Combos: Full hands)", keys: ["D"] },
  { id: "help", scope: "practice", group: "The page", name: "Key list", what: "Show or hide this list", keys: ["?"] },
  { id: "back", scope: "study", group: "Study", name: "Back along the line", what: "Back along the line", keys: ["ArrowLeft", "Backspace"] },
  { id: "forward", scope: "study", group: "Study", name: "Forward along the line", what: "Forward along the line", keys: ["ArrowRight"] },
  { id: "build", scope: "study", group: "Study", name: "Range builder", what: "Open or close the range builder", keys: ["B"] },
] as const satisfies readonly { id: string; scope: Scope; group: Group; name: string; what: string; keys: readonly [string, ...string[]]; always?: readonly string[] }[];

export type ShortcutId = (typeof ALL)[number]["id"];
export interface Shortcut {
  id: ShortcutId;
  scope: Scope;
  group: Group;
  /** what it does: in a word or two, and as the key list says it */
  name: string;
  what: string;
  keys: readonly [string, ...string[]];
  /** keys that do it whatever it's changed to */
  always?: readonly string[];
}
export const SHORTCUTS: readonly Shortcut[] = ALL;
const of = (id: ShortcutId) => SHORTCUTS.find((s) => s.id === id)!;

/** The keys that stay what they are, as the lists show them. */
export const FIXED_KEYS = "1–9 (an option by its place), 0, Enter, Space, Tab and Esc";

/** What you've changed: an action's keys, in place of its defaults. */
export type Bindings = Readonly<Partial<Record<ShortcutId, readonly string[]>>>;

type Pressed = Pick<KeyboardEvent, "key" | "shiftKey"> & { getModifierState?: (k: string) => boolean };
const SHIFT = "Shift+";

/** The key pressed, as it's written here. Caps Lock isn't Shift: the letter is the letter. */
export function written(e: Pressed): string {
  const up = e.key.toUpperCase();
  if ([...e.key].length !== 1 || [...up].length !== 1 || up === e.key.toLowerCase()) return e.key;
  return e.shiftKey || (e.key === up && !e.getModifierState?.("CapsLock")) ? SHIFT + up : up;
}

/** Whether an action there can have the key: one that types a character, but a digit or a space, and in Study, whose
 * line runs left and right, those arrows and Backspace. (Ctrl, Alt and Cmd with a key are the browser's: no handler hears
 * them.) */
export function canBind(scope: Scope, key: string): boolean {
  const bare = key.startsWith(SHIFT) ? key.slice(SHIFT.length) : key;
  if ([...bare].length === 1) return !/[\s\d]/.test(bare);
  return scope === "study" && (key === "ArrowLeft" || key === "ArrowRight" || key === "Backspace");
}

/** What was saved, as far as it's bindings: known actions, keys they can have, and no key twice in a place. */
export function readBindings(saved: unknown): Bindings {
  const out: Partial<Record<ShortcutId, readonly string[]>> = {};
  if (typeof saved !== "object" || saved === null) return out;
  const seen = new Set<string>();
  for (const s of SHORTCUTS) {
    const keys = (saved as Record<string, unknown>)[s.id];
    if (!Array.isArray(keys)) continue;
    const ok = keys.filter((k): k is string => typeof k === "string" && canBind(s.scope, k) && !seen.has(`${s.scope}|${k}`) && !!seen.add(`${s.scope}|${k}`));
    if (ok.length) out[s.id] = ok;
  }
  return out;
}

/** An action's keys now: yours, or its defaults but any you've given to another. */
export function keysOf(id: ShortcutId, mine: Bindings): readonly string[] {
  if (mine[id]) return mine[id];
  const s = of(id);
  return s.keys.filter((k) => !SHORTCUTS.some((o) => o.scope === s.scope && mine[o.id]?.includes(k)));
}

/** The action a key has there, or null. */
export const actionOf = (scope: Scope, key: string, mine: Bindings): ShortcutId | null => SHORTCUTS.find((s) => s.scope === scope && keysOf(s.id, mine).includes(key))?.id ?? null;

/** The key pressed as the page's handlers know it: the first default key of the action it's bound to, a key no action can
 * have as it is, and "" for any other. Shift with a letter is the letter's, unless Shift with it is (or was) something of
 * its own: a Shift+R you've moved elsewhere mustn't make the small raise R does. */
export function heard(e: Pressed, scope: Scope, mine: Bindings): string {
  const key = written(e);
  if (!canBind(scope, key)) return e.key;
  const own = SHORTCUTS.some((s) => s.scope === scope && (s.keys as readonly string[]).includes(key));
  const id = actionOf(scope, key, mine) ?? (key.startsWith(SHIFT) && !own ? actionOf(scope, key.slice(SHIFT.length), mine) : null);
  if (!id) return "";
  const first = of(id).keys[0];
  return first.startsWith(SHIFT) ? first.slice(SHIFT.length) : [...first].length === 1 ? first.toLowerCase() : first;
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k, i) => k === b[i]);

/** Bindings with an action's keys set: left out where they're its defaults. */
function withKeys(mine: Bindings, id: ShortcutId, keys: readonly string[]): Bindings {
  const { [id]: _, ...rest } = mine;
  void _;
  return same(keys, of(id).keys) ? rest : { ...rest, [id]: keys };
}

/** A key given to an action as its only one. The action that had it loses it, and with no other gets the first's old key. */
export function assign(id: ShortcutId, key: string, mine: Bindings): Bindings {
  const held = actionOf(of(id).scope, key, mine);
  const old = keysOf(id, mine)[0];
  let out = withKeys(mine, id, [key]);
  if (held && held !== id) {
    const left = keysOf(held, mine).filter((k) => k !== key);
    out = withKeys(out, held, left.length ? left : old ? [old] : []);
  }
  return out;
}

/** An action's defaults back, and those of any that has one of them now. `also`: which those were. */
export function restore(id: ShortcutId, mine: Bindings): { bindings: Bindings; also: ShortcutId[] } {
  const back: ShortcutId[] = [id];
  for (const b of back) {
    const s = of(b);
    for (const o of SHORTCUTS) if (o.scope === s.scope && !back.includes(o.id) && mine[o.id]?.some((k) => (s.keys as readonly string[]).includes(k))) back.push(o.id);
  }
  return { bindings: Object.fromEntries(Object.entries(mine).filter(([k]) => !back.includes(k as ShortcutId))), also: back.slice(1) };
}

// ---- in words

const NAMES: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→" };
/** A key as it's shown. */
export const keyLabel = (key: string) => NAMES[key] ?? key;
/** The same where there's room for little more than a letter: ⇧ for Shift. */
export const capLabel = (key: string) => (key.startsWith(SHIFT) ? `⇧${key.slice(SHIFT.length)}` : keyLabel(key));
/** The first of an action's keys, as a control shows it; "" where it has none. */
export const keyFor = (id: ShortcutId, mine: Bindings) => keyLabel(keysOf(id, mine)[0] ?? "");
/** An action's keys for `aria-keyshortcuts`. */
export const ariaKeys = (id: ShortcutId, mine: Bindings): string | undefined =>
  keysOf(id, mine)
    .map((k) => (k === "+" ? "Plus" : k))
    .join(" ") || undefined;

export type KeyRow = { keys: string[]; what: string };
export type KeyGroup = { title: string; rows: KeyRow[] };

/** Practice's key list (?), with the keys as they are now. */
export function keyHelp(mine: Bindings): KeyGroup[] {
  const rows = (group: Group): KeyRow[] => SHORTCUTS.filter((s) => s.group === group).map((s) => ({ keys: [...(s.always ?? []), ...keysOf(s.id, mine).map(keyLabel)], what: s.what }));
  const page = rows("The page");
  return [
    { title: "Your move", rows: [{ keys: ["1", "–", "9"], what: "Your options by place, left to right (Combos: your answer, 1–4)" }, ...rows("Your move")] },
    { title: "After you act", rows: rows("After you act") },
    { title: "The page", rows: [...page.slice(0, -1), { keys: ["Esc"], what: "Leave a field, so these keys work again" }, ...page.slice(-1)] },
  ];
}
