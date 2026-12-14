// The New session form's board filter on the pot-type modes: offered only there, the flops it leaves said, a filter no
// flop can meet refused, and what it starts with kept.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SessionOptions } from "./practice";
import { SetupForm, TYPED_WAIT } from "./SetupForm";

const OPTS: SessionOptions = { seat: "moves", preflopOnly: false, pot: null, ante: 0, straddle: false, carry: false, sizes: null, rake: 0, rakeCap: 0 };
const open = (opts: SessionOptions = OPTS, onStart = vi.fn(), players = 6) => {
  render(<SetupForm players={players} stack={100} opts={opts} onEdit={() => {}} onStart={onStart} />);
  return onStart;
};
const pick = (name: string, value: string) => fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });

describe("the hand filter", () => {
  const note = () => document.getElementById("hands-note")!;

  it("is only there for a pot drill, and says what's read on what", () => {
    open();
    expect(screen.queryByRole("combobox", { name: "Hands" })).toBeNull();
    pick("Play", "preflop");
    expect(screen.queryByRole("combobox", { name: "Hands" })).toBeNull();
    for (const p of ["srp", "3bet", "4bet", "bvb"]) {
      pick("Play", p);
      expect(screen.getByRole("combobox", { name: "Hands" })).toBeInTheDocument();
    }
    expect(screen.getByRole("group", { name: "Made hands: read on the flop dealt" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Draws: read on the flop dealt" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Hand classes: read on your two cards" })).toBeInTheDocument();
  });

  it("starts the session with it, and says it's graded as ever, once", () => {
    const start = open();
    pick("Play", "3bet");
    pick("Hands", "m:top_tk");
    expect(note()).toHaveTextContent("Top pair, top kicker: read on the flop dealt, one table only.");
    pick("Hands", "c:sa");
    expect(note()).toHaveTextContent("Suited aces: read on your two cards, one table only.");
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start).toHaveBeenCalledWith(6, 100, expect.objectContaining({ pot: "3bet", hand: "c:sa" }));
  });

  it("starts with none on any hand, and off a pot drill", () => {
    const start = open();
    pick("Play", "srp");
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start.mock.lastCall![2]).not.toHaveProperty("hand");
    pick("Hands", "m:set");
    pick("Play", "full");
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start.mock.lastCall![2]).not.toHaveProperty("hand");
  });

  it("lists what a pot can find: hands it almost never reaches aren't there, and one that's hard says so", () => {
    open();
    pick("Play", "4bet");
    const select = screen.getByRole("combobox", { name: "Hands" }) as HTMLSelectElement;
    const offered = () => [...select.options].map((o) => o.value);
    expect(offered()).toContain("m:quads");
    expect(offered()).not.toContain("m:nothing");
    pick("Hands", "m:trips");
    expect(note()).toHaveTextContent("Rare: about 1 deal in 1,081.");
    pick("Hands", "m:quads");
    expect(note()).not.toHaveTextContent("Rare:");
    pick("Play", "srp");
    expect(offered()).toContain("m:nothing");
  });

  it("drops a choice the next pot doesn't offer, rather than keep it unseen", () => {
    const start = open();
    pick("Play", "srp");
    pick("Hands", "m:nothing");
    pick("Play", "4bet");
    expect(screen.getByRole("combobox", { name: "Hands" })).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start.mock.lastCall![2]).not.toHaveProperty("hand");
  });

  it("comes back as it was set", () => {
    open({ ...OPTS, pot: "srp", hand: "d:fd" });
    expect(screen.getByRole("combobox", { name: "Hands" })).toHaveValue("d:fd");
  });

  it("refuses what the flops can't hold, saying so, until they're widened", () => {
    const start = open();
    pick("Play", "srp");
    pick("Hands", "m:flush");
    pick("Flop: Suits", "rainbow");
    expect(screen.getByRole("alert")).toHaveTextContent("No Flush on these flops: widen them.");
    expect(screen.getByRole("button", { name: "New session" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start).not.toHaveBeenCalled();
    pick("Flop: Suits", "mono");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "New session" })).toBeEnabled();
  });

  it("says so if more tables are set, and only then", () => {
    render(<SetupForm players={6} stack={100} opts={{ ...OPTS, pot: "srp", hand: "m:set" }} tables={3} onEdit={() => {}} onStart={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("Hand filter works at one table only.");
    cleanup();
    open({ ...OPTS, pot: "srp", hand: "m:set" });
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("the board filter", () => {
  it("is only there for a pot-type mode", () => {
    open();
    expect(screen.queryByRole("combobox", { name: "Flop: Suits" })).toBeNull();
    pick("Play", "preflop");
    expect(screen.queryByRole("combobox", { name: "Flop: Suits" })).toBeNull();
    for (const p of ["srp", "3bet", "4bet", "bvb"]) {
      pick("Play", p);
      expect(screen.getByRole("combobox", { name: "Flop: Suits" })).toBeInTheDocument();
    }
  });

  it("says how many flops fit and starts the session with the filter", () => {
    const start = open();
    pick("Play", "3bet");
    pick("Flop: Suits", "mono");
    expect(screen.getByRole("status")).toHaveTextContent("1,144 of 22,100 flops fit, at one table.");
    pick("Flop: High card", "A");
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start).toHaveBeenCalledWith(6, 100, expect.objectContaining({ pot: "3bet", board: { suits: "mono", hi: "A" } }));
  });

  it("refuses a filter no flop can meet, saying so", () => {
    const start = open();
    pick("Play", "srp");
    pick("Flop: Pairing", "trips");
    pick("Flop: Suits", "mono");
    expect(screen.getByRole("alert")).toHaveTextContent("No flop fits these: widen them.");
    expect(screen.getByRole("button", { name: "New session" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "New session" }));
    expect(start).not.toHaveBeenCalled();
    pick("Flop: Suits", "");
    expect(screen.getByRole("button", { name: "New session" })).toBeEnabled();
  });

  it("no filter set, or another mode with one still in the form: none goes with the session", () => {
    const start = open();
    pick("Play", "srp");
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start).toHaveBeenLastCalledWith(6, 100, expect.objectContaining({ pot: "srp", board: null }));
    pick("Flop: Suits", "mono");
    pick("Play", "full");
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start).toHaveBeenLastCalledWith(6, 100, expect.objectContaining({ pot: null, board: null }));
  });

  it("opens with the session's filter", () => {
    open({ ...OPTS, pot: "bvb", board: { pair: "paired" } });
    expect(screen.getByRole("combobox", { name: "Flop: Pairing" })).toHaveDisplayValue("Paired");
    expect(screen.getByRole("status")).toHaveTextContent("3,744 of 22,100 flops fit");
  });
});

describe("grading preflop by the preflop solve", () => {
  const box = () => screen.queryByRole("checkbox", { name: "Grade preflop by the preflop solve" }) as HTMLInputElement | null;
  const typed = (name: string, value: string) => fireEvent.change(screen.getByRole("spinbutton", { name }), { target: { value } });

  it("is on by default where the game is stored, and a session without it says so", () => {
    const start = open();
    expect(box()!.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start.mock.calls[0]![2]).toMatchObject({ pfSolve: true });
    fireEvent.click(box()!);
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    // (said off, so the session keeps it off where an option left out would be read as the default)
    expect(start.mock.calls[1]![2]).toMatchObject({ pfSolve: false });
  });
  it("comes back unticked with a session that had it off", () => {
    open({ ...OPTS, pfSolve: false });
    expect(box()!.checked).toBe(false);
  });
  it("says what the solve is, and that the opponents stay the charts'", () => {
    open();
    const note = document.getElementById("pf-note")!;
    // (ticked by default, but said once a box is changed: your move stays on the first screen)
    expect(note).not.toBeVisible();
    expect(box()).toHaveAccessibleDescription(/Not a full solve/);
    fireEvent.click(box()!);
    expect(note).not.toBeVisible();
    fireEvent.click(box()!);
    expect(note).toBeVisible();
    expect(note).toHaveTextContent("Not a full solve.");
    expect(note).toHaveTextContent("keep the chart\u2019s grade");
  });
  it("is offered unticked where no solve is stored, to be solved in this browser first, and isn't where there's nothing to grade", () => {
    open();
    pick("Players", "8");
    typed("Stack in big blinds", "90");
    // (8-max at 90bb: no stored game, so a solve run beside the table, never on by default)
    expect(box()!.checked).toBe(false);
    expect(screen.getByText("Grade preflop by the preflop solve (solved in this browser first)")).toBeInTheDocument();
    expect(screen.getByText(/^No stored solve is of this game\. Ticked, Practice solves its preflop in this browser beside the table/)).toBeInTheDocument();
    expect(screen.queryByText(/Preflop is graded by the charts here/)).toBeNull();
    typed("Stack in big blinds", "100");
    pick("Players", "2");
    expect(box()!.checked).toBe(true);
    expect(screen.queryByText(/solved in this browser first/)).toBeNull();
    pick("Players", "6");
    typed("Stack in big blinds", "70");
    expect(box()!.checked).toBe(false);
    typed("Stack in big blinds", "100");
    expect(box()!.checked).toBe(true);
    pick("Play", "srp");
    expect(box()).toBeNull();
    expect(screen.getByText(/no preflop decision to grade/)).toBeInTheDocument();
  });
  it("goes on into a game that has no stored solve only ticked, and a stored game after keeps its own default", () => {
    const start = open();
    pick("Players", "7");
    typed("Stack in big blinds", "90");
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start.mock.calls[0]![2]).not.toHaveProperty("pfSolve");
    fireEvent.click(box()!);
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start.mock.calls[1]![2]).toMatchObject({ pfSolve: true });
    fireEvent.click(box()!);
    typed("Stack in big blinds", "100");
    expect(box()!.checked).toBe(true);
  });
  it("comes back ticked with a session that had it", () => {
    open({ ...OPTS, pfSolve: true });
    expect(box()!.checked).toBe(true);
  });
  describe("offering the solve's raise sizes", () => {
    const sizes = () => screen.queryByRole("checkbox", { name: "Offer the solve's raise sizes" }) as HTMLInputElement | null;

    it("is there only while the first is ticked, and off by default", () => {
      const start = open();
      expect(sizes()!.checked).toBe(false);
      fireEvent.click(box()!);
      expect(sizes()).toBeNull();
      fireEvent.click(box()!);
      fireEvent.click(screen.getByRole("button", { name: "New session" }));
      expect(start.mock.calls[0]![2]).toMatchObject({ pfSolve: true });
      expect(start.mock.calls[0]![2]).not.toHaveProperty("pfSizes");
    });
    it("starts the session with it once it's ticked, and never without the first", () => {
      const start = open();
      fireEvent.click(sizes()!);
      fireEvent.click(screen.getByRole("button", { name: "New session" }));
      expect(start.mock.calls[0]![2]).toMatchObject({ pfSolve: true, pfSizes: true });
      fireEvent.click(box()!);
      expect(sizes()).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "New session" }));
      expect(start.mock.calls[1]![2]).toMatchObject({ pfSolve: false });
      expect(start.mock.calls[1]![2]).not.toHaveProperty("pfSizes");
    });
    it("at 2 to 9 players, says its sizes are the charts' own and how much that table size leaves ungraded, ticked or not", () => {
      // (since 2026-11-17 every stored cash game the grade asks is at the charts' own raise sizes: no 12bb blind 3bet)
      for (const [n, said] of [[6, "about 1 hand in 55 at 100bb"], [5, "about 1 hand in 100 at 100bb"], [2, "about 1 hand in 40 at 100bb"], [9, "about 1 hand in 8 at 100bb"]] as const) {
        open(OPTS, vi.fn(), n);
        const note = document.getElementById("pf-note")!;
        expect(sizes()).toHaveAccessibleDescription(/Not a full solve/);
        expect(note, `${n}`).toHaveTextContent(said);
        expect(note).toHaveTextContent("Its raise sizes are the charts\u2019 own.");
        fireEvent.click(sizes()!);
        expect(note).toHaveTextContent("Its raise sizes are the charts\u2019 own.");
        expect(note).not.toHaveTextContent("12bb");
        cleanup();
      }
    });
    it("doesn't go on into a game with no stored solve", () => {
      const start = open();
      fireEvent.click(sizes()!);
      pick("Players", "7");
      typed("Stack in big blinds", "90");
      expect(sizes()).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "New session" }));
      expect(start.mock.calls[0]![2]).not.toHaveProperty("pfSizes");
    });
    it("comes back ticked with a session that had it", () => {
      open({ ...OPTS, pfSolve: true, pfSizes: true });
      expect(sizes()!.checked).toBe(true);
    });
  });
});

describe("live opponents", () => {
  it("starts a session with them, says they're hand-set rules, and keeps them out of a kind of pot", () => {
    const start = open();
    expect(screen.getByRole("combobox", { name: "Opponents" })).toHaveDisplayValue("GTO");
    pick("Opponents", "live");
    expect(screen.getByText(/Hand-set rules for a typical live cash game, not population data/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start.mock.calls[0]![2]).toMatchObject({ opponents: "live" });

    pick("Play", "srp");
    expect(screen.getByRole("combobox", { name: "Opponents" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start.mock.calls[1]![2]).not.toHaveProperty("opponents");
  });

  it("comes back with a session that had them", () => {
    open({ ...OPTS, opponents: "live" });
    expect(screen.getByRole("combobox", { name: "Opponents" })).toHaveDisplayValue("Live cash regulars");
  });
});

describe("More action", () => {
  it("starts a session with loose opponents in place of the Opponents choice, says what it does, and stays out of a kind of pot", () => {
    const start = open({ ...OPTS, opponents: "live" });
    const box = screen.getByRole("checkbox", { name: "More action" });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    expect(screen.getByRole("combobox", { name: "Opponents" })).toBeDisabled();
    expect(screen.getByText(/dealt hands worth playing \(about the best 36%\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start.mock.calls[0]![2]).toMatchObject({ opponents: "loose" });

    // (off again: the Opponents choice as it was)
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start.mock.calls[1]![2]).toMatchObject({ opponents: "live" });

    fireEvent.click(box);
    pick("Play", "3bet");
    expect(screen.getByRole("checkbox", { name: "More action" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "More action" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "New session" }));
    expect(start.mock.calls[2]![2]).not.toHaveProperty("opponents");
  });

  it("comes back with a session that had it", () => {
    open({ ...OPTS, opponents: "loose" });
    expect(screen.getByRole("checkbox", { name: "More action" })).toBeChecked();
    expect(screen.getByRole("combobox", { name: "Opponents" })).toBeDisabled();
  });
});

describe("a change applies without New session", () => {
  const draw = (o: { pending?: boolean; tables?: number } = {}) => {
    const apply = vi.fn();
    const start = vi.fn();
    const r = render(<SetupForm players={6} stack={100} opts={OPTS} onEdit={() => {}} onApply={apply} onStart={start} {...o} />);
    return { apply, start, r };
  };

  it("applies nothing as first drawn, a list or a box at once, and a typed field once you've paused", () => {
    vi.useFakeTimers();
    try {
      const { apply, start } = draw();
      expect(apply).not.toHaveBeenCalled();
      pick("Players", "8");
      expect(apply).toHaveBeenLastCalledWith(8, 100, expect.objectContaining({ seat: "moves" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Straddle" }));
      expect(apply).toHaveBeenLastCalledWith(8, 100, expect.objectContaining({ straddle: true }));
      apply.mockClear();
      const stack = screen.getByLabelText("Stack in big blinds");
      fireEvent.change(stack, { target: { value: "6" } });
      fireEvent.change(stack, { target: { value: "60" } });
      // (6bb isn't a game: nothing goes; 60bb waits for the next key)
      expect(apply).not.toHaveBeenCalled();
      vi.advanceTimersByTime(TYPED_WAIT);
      expect(apply).toHaveBeenCalledTimes(1);
      expect(apply).toHaveBeenLastCalledWith(8, 60, expect.objectContaining({ straddle: true }));
      // (New session still starts again at once)
      fireEvent.click(screen.getByRole("button", { name: "New session" }));
      expect(start).toHaveBeenCalledWith(8, 60, expect.anything());
    } finally {
      vi.useRealTimers();
      cleanup();
    }
  });

  it("says a change waits for the next hand, or above one table for the hands you're in", () => {
    const { r } = draw({ pending: true });
    expect(screen.getByRole("status")).toHaveTextContent("Your change starts with the next hand.");
    r.rerender(<SetupForm players={6} stack={100} opts={OPTS} onEdit={() => {}} onApply={() => {}} onStart={() => {}} pending tables={3} />);
    expect(screen.getByRole("status")).toHaveTextContent("Your change starts once the hands you\u2019re in are over.");
    r.rerender(<SetupForm players={6} stack={100} opts={OPTS} onEdit={() => {}} onApply={() => {}} onStart={() => {}} />);
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
  });
});
