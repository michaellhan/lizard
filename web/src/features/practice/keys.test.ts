import { describe, expect, it } from "vitest";
import { heard } from "@/features/shortcuts/shortcuts";
import { isNextKey, keyHints, optionFromKey, shownOrder, takenByField } from "./keys";

describe("optionFromKey", () => {
  const pre = ["fold", "call", "raise 2.5", "raise 7", "all-in"];
  const flop = ["check", "bet 33%", "bet 75%"];

  it("takes 1–9 by place, and nothing past the last", () => {
    expect(optionFromKey("1", pre)).toBe(0);
    expect(optionFromKey("5", pre)).toBe(4);
    expect(optionFromKey("6", pre)).toBe(-1);
    expect(optionFromKey("0", pre)).toBe(-1);
  });

  it("takes F, C or X, A by what the option is, either case", () => {
    expect(optionFromKey("f", pre)).toBe(0);
    expect(optionFromKey("c", pre)).toBe(1);
    expect(optionFromKey("X", pre)).toBe(1);
    expect(optionFromKey("x", flop)).toBe(0);
    expect(optionFromKey("a", pre)).toBe(4);
    // (no fold to check behind, no all-in offered)
    expect(optionFromKey("f", flop)).toBe(-1);
    expect(optionFromKey("a", flop)).toBe(-1);
  });

  it("takes R or B as the smallest bet or raise, Shift with it the largest", () => {
    expect(optionFromKey("r", pre)).toBe(2);
    expect(optionFromKey("R", pre)).toBe(3);
    expect(optionFromKey("b", flop)).toBe(1);
    expect(optionFromKey("B", flop)).toBe(2);
    // (an all-in is the raise where it's the only one: push/fold)
    expect(optionFromKey("r", ["fold", "all-in"])).toBe(1);
    expect(optionFromKey("r", ["fold", "call"])).toBe(-1);
  });

  it("takes no other key", () => {
    for (const k of ["k", "s", "n", "Enter", " ", "?"]) expect(optionFromKey(k, pre)).toBe(-1);
  });
});

describe("keyHints", () => {
  const spots = [["fold", "call", "raise 2.5", "raise 7", "all-in"], ["check", "bet 33%", "bet 75%", "bet 125%"], ["raise 2.5", "fold"]];

  it("draws an option's letter, its place where it has none, and nothing past the ninth", () => {
    expect(keyHints(["fold", "call", "raise 2.5", "raise 7", "all-in"], {})).toEqual(["F", "C", "R", "⇧R", "A"]);
    expect(keyHints(["check", "bet 33%", "bet 75%", "bet 125%"], {})).toEqual(["C", "B", "3", "⇧B"]);
    expect(keyHints(["fold", "all-in"], {})).toEqual(["F", "A"]);
    expect(keyHints(["raise 2.5", "fold"], {})).toEqual(["R", "F"]);
    expect(keyHints(Array.from({ length: 11 }, (_, i) => `bet ${i + 1}%`), {}).slice(7)).toEqual(["8", "9", "", "⇧B"]);
  });

  it("draws the key you've given an action, and never one that takes another option", () => {
    // (the small raise on Q, its largest on Shift+Q, and fold and call swapped)
    const mine = { raise: ["Q"], raiseMax: ["Shift+Q"], fold: ["C"], call: ["F"] };
    expect(keyHints(spots[0]!, mine)).toEqual(["C", "F", "Q", "⇧Q", "A"]);
    expect(keyHints(spots[1]!, mine)).toEqual(["F", "Q", "3", "⇧Q"]);
    // (B given to the hint: a bet falls back to R)
    expect(keyHints(spots[1]!, { hint: ["B"] })).toEqual(["C", "R", "3", "⇧B"]);
    for (const bound of [{}, mine, { hint: ["B"] }])
      for (const actions of spots)
        keyHints(actions, bound).forEach((h, i) => {
          const shiftKey = h.startsWith("⇧");
          const letter = shiftKey ? h.slice(1) : h.toLowerCase();
          expect(optionFromKey(heard({ key: letter, shiftKey }, "practice", bound), actions)).toBe(i);
        });
  });
});

describe("takenByField", () => {
  const at = (html: string, key: string) => {
    const box = document.createElement("div");
    box.innerHTML = html;
    let taken = false;
    box.addEventListener("keydown", (e) => (taken = takenByField(e)));
    box.firstElementChild!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    return taken;
  };

  it("leaves a field and a select every key, and a tick box or a radio only Space and Enter", () => {
    for (const html of ["<input>", '<input type="number">', "<textarea></textarea>", "<select></select>"]) expect(at(html, "f")).toBe(true);
    for (const type of ["checkbox", "radio"]) {
      expect(at(`<input type="${type}">`, "f")).toBe(false);
      expect(at(`<input type="${type}">`, "1")).toBe(false);
      expect(at(`<input type="${type}">`, " ")).toBe(true);
      expect(at(`<input type="${type}">`, "Enter")).toBe(true);
    }
    expect(at("<button></button>", "f")).toBe(false);
  });

  it("leaves a slider its arrows and Enter, and no letter or digit", () => {
    for (const key of ["ArrowLeft", "Home", "Enter", " "]) expect(at('<input type="range">', key)).toBe(true);
    for (const key of ["f", "1"]) expect(at('<input type="range">', key)).toBe(false);
  });
});

describe("the next hand's keys", () => {
  it("are Enter, Space and N", () => {
    expect(["Enter", " ", "n", "N"].every(isNextKey)).toBe(true);
    expect(isNextKey("m")).toBe(false);
  });
});

describe("shownOrder", () => {
  it("shows fold, check or call, the raises from the smallest, all-in last, whatever the answer's order", () => {
    const names = (xs: { action: string; amount_bb?: number }[]) => shownOrder(xs).map((i) => xs[i]!.action);
    // (the preflop charts list a raise first; the flop's solve a fold first)
    expect(names([{ action: "raise", amount_bb: 7.5 }, { action: "call" }, { action: "fold" }])).toEqual(["fold", "call", "raise"]);
    expect(names([{ action: "fold" }, { action: "call" }, { action: "raise to 7", amount_bb: 7 }])).toEqual(["fold", "call", "raise to 7"]);
    expect(names([{ action: "all-in", amount_bb: 100 }, { action: "bet 75%", amount_bb: 4 }, { action: "check" }, { action: "bet 33%", amount_bb: 1.8 }])).toEqual(["check", "bet 33%", "bet 75%", "all-in"]);
    // an index into the answer's own list, which is what a press plays
    expect(shownOrder([{ action: "raise", amount_bb: 2.5 }, { action: "call" }, { action: "fold" }])).toEqual([2, 1, 0]);
  });
});
