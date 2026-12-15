// The keys' bindings (shortcuts.ts): what a press is read as by default and once changed, that a key does one thing in a
// place however they're moved, and that only bindings come back from what was saved.
import { describe, expect, it } from "vitest";
import { actionOf, ariaKeys, assign, canBind, heard, keyHelp, keysOf, readBindings, restore, SHORTCUTS, written, type Bindings, type Scope } from "./shortcuts";

const press = (key: string, shiftKey = false, caps = false) => ({ key, shiftKey, getModifierState: (k: string) => k === "CapsLock" && caps });
const hear = (key: string, mine: Bindings = {}, scope: Scope = "practice") => heard(press(key), scope, mine);
/** Every key held in a place, which must be held once. */
const held = (scope: Scope, mine: Bindings) => SHORTCUTS.filter((s) => s.scope === scope).flatMap((s) => keysOf(s.id, mine));

describe("a key pressed", () => {
  it("is written as the lists show it, with Caps Lock no Shift", () => {
    expect(written(press("f"))).toBe("F");
    expect(written(press("F", true))).toBe("Shift+F");
    expect(written(press("F", false, true))).toBe("F");
    expect(written(press("f", true, true))).toBe("Shift+F");
    expect(written(press("?", true))).toBe("?");
    expect(written(press("ArrowLeft"))).toBe("ArrowLeft");
    expect(written(press("ß"))).toBe("ß");
  });

  it("is, with nothing changed, what the handlers are written for", () => {
    for (const s of SHORTCUTS) for (const k of s.keys) expect(actionOf(s.scope, k, {})).toBe(s.id);
    expect(["f", "c", "x", "r", "b", "a", "h", "n", "o", "k", "g", "s", "e", "d", "?"].map((k) => hear(k))).toEqual(["f", "c", "c", "r", "r", "a", "h", "n", "o", "k", "g", "s", "e", "d", "?"]);
    expect([hear("R"), hear("B"), hear("H")]).toEqual(["R", "R", "H"]);
    // (Shift with a letter that has nothing of its own there is the letter's)
    expect(heard(press("F", true), "practice", {})).toBe("f");
    expect(["1", "9", "0", "Enter", " ", "Escape", "Backspace", "ArrowUp"].map((k) => hear(k))).toEqual(["1", "9", "0", "Enter", " ", "Escape", "Backspace", "ArrowUp"]);
    expect(hear("q")).toBe("");
    expect(["ArrowLeft", "Backspace", "ArrowRight", "b", "f"].map((k) => hear(k, {}, "study"))).toEqual(["ArrowLeft", "ArrowLeft", "ArrowRight", "b", ""]);
  });

  it("is its new action's once changed, and its old one's no more", () => {
    const mine = assign("fold", "Q", {});
    expect(mine).toEqual({ fold: ["Q"] });
    expect([hear("q", mine), hear("f", mine)]).toEqual(["f", ""]);
    // (a key moved in Practice is Study's as it was)
    expect(hear("b", assign("fold", "B", {}), "study")).toBe("b");
    // (Shift+R, moved: it's nothing now, never the small raise)
    const far = assign("raiseMax", "T", {});
    expect([hear("t", far), heard(press("R", true), "practice", far), hear("r", far)]).toEqual(["R", "", "r"]);
  });
});

describe("changing a key", () => {
  it("takes it from the action that had it, which gets the other's old one where it has no more", () => {
    const swap = assign("fold", "H", {});
    expect(swap).toEqual({ fold: ["H"], hint: ["F"] });
    expect([hear("h", swap), hear("f", swap)]).toEqual(["f", "h"]);
    // (Check or call had C and X)
    expect(assign("fold", "C", {})).toEqual({ fold: ["C"], call: ["X"] });
    // (back where it was: nothing's changed)
    expect(assign("fold", "F", assign("fold", "H", {}))).toEqual({});
  });

  it("never leaves a key with two actions or an action with none, whatever the moves", () => {
    let mine: Bindings = {};
    const ids = SHORTCUTS.filter((s) => s.scope === "practice").map((s) => s.id);
    const keys = [...held("practice", {}), "Q", "Shift+Q", ";"];
    for (let i = 0; i < 400; i++) {
      const id = ids[(i * 7) % ids.length]!;
      mine = i % 11 === 10 ? restore(id, mine).bindings : assign(id, keys[(i * 13) % keys.length]!, mine);
      const all = held("practice", mine);
      expect(new Set(all).size).toBe(all.length);
      expect(ids.every((x) => keysOf(x, mine).length > 0)).toBe(true);
      expect(readBindings(JSON.parse(JSON.stringify(mine)))).toEqual(mine);
    }
  });

  it("goes back with whatever holds one of its defaults, and no more", () => {
    const mine = assign("keep", "Q", assign("fold", "H", {}));
    expect(restore("fold", mine)).toEqual({ bindings: { keep: ["Q"] }, also: ["hint"] });
    expect(restore("keep", mine)).toEqual({ bindings: { fold: ["H"], hint: ["F"] }, also: [] });
  });

  it("takes signs and letters, and in Study the arrows its line runs by, but no key the pages or the browser need", () => {
    for (const k of ["Q", "Shift+Q", ";", "?", "é"]) expect([canBind("practice", k), canBind("study", k)]).toEqual([true, true]);
    for (const k of ["1", "0", " ", "Enter", "Escape", "Tab", "ArrowUp", "F5", "Dead", "Process"]) expect([canBind("practice", k), canBind("study", k)]).toEqual([false, false]);
    expect([canBind("study", "ArrowLeft"), canBind("practice", "ArrowLeft")]).toEqual([true, false]);
  });
});

describe("what was saved", () => {
  it("is read as far as it's bindings", () => {
    expect(readBindings(undefined)).toEqual({});
    expect(readBindings("F")).toEqual({});
    expect(readBindings({ fold: ["Q"], call: "Q", raise: ["Enter", 3], hint: ["Q"], gone: ["Z"], back: ["Q"] })).toEqual({ fold: ["Q"], back: ["Q"] });
  });

  it("leaves a key to the action you gave it to where another has it by default", () => {
    // (as a later version may give an action a key you use)
    const mine = readBindings({ fold: ["K"] });
    expect([keysOf("fold", mine), keysOf("keep", mine)]).toEqual([["K"], []]);
    expect(hear("k", mine)).toBe("f");
    expect(ariaKeys("keep", mine)).toBeUndefined();
  });
});

describe("the key list", () => {
  const keys = (mine: Bindings) => keyHelp(mine).flatMap((g) => g.rows.flatMap((r) => r.keys)).filter((k) => !["–", "1", "9"].includes(k));
  it("names each key once, as it's bound now", () => {
    expect(new Set(keys({})).size).toBe(keys({}).length);
    expect(keys({})).toEqual(expect.arrayContaining(["F", "C", "X", "Shift+R", "Enter", "Space", "N", "Esc", "?"]));
    const mine = assign("fold", "Q", {});
    expect(keys(mine)).toContain("Q");
    expect(keys(mine)).not.toContain("F");
    expect(ariaKeys("back", {})).toBe("ArrowLeft Backspace");
    expect(ariaKeys("fold", assign("fold", "+", {}))).toBe("Plus");
  });
});
