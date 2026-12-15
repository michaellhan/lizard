// Practice's page with the setup's ways on (ways.ts): set on the form, at the table, and in what's said of the decision.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdvisorResponse, AdvisorState, PlayMove } from "@/solver/protocol";
import type { PlayRequest, Provenance, SolveResult } from "@/solver/types";
import { useSettings } from "@/state/settings";
import { PracticePage } from "./PracticePage";

const prov = (source: Provenance["source"]): Provenance => ({ source, approximate: source === "charts", mode: "quick", transport: "worker", solverVersion: "test", partial: false, receivedAt: 0 });
const CHART: AdvisorResponse = {
  street: "preflop",
  pot_bb: 1.5,
  actions: [
    { action: "fold", freq: 0.1 },
    { action: "call", freq: 0.2 },
    { action: "raise 2.5", freq: 0.7, amount_bb: 2.5 },
  ],
};
const FLOP: AdvisorResponse = {
  street: "flop",
  pot_bb: 5,
  actions: [
    { action: "check", freq: 0.4, ev_bb: 2 },
    { action: "bet 33%", freq: 0.6, ev_bb: 2.2, amount_bb: 1.6 },
  ],
};

// the solver stubbed, as in PracticePage.test.tsx: the big blind calls, checks and folds to a bet
const stub = vi.hoisted(() => ({ getSolver: null as unknown as () => Promise<unknown>, answer: null as null | ((s: AdvisorState) => AdvisorResponse) }));
stub.getSolver = async () => ({
  solve: async ({ state }: { state: AdvisorState }) => ({ data: stub.answer?.(state) ?? (state.board ? FLOP : CHART), provenance: prov(state.board ? "live" : "charts") }) as SolveResult,
  play: async (state: AdvisorState, p: PlayRequest) => {
    const flop = (state.flop as unknown[] | undefined) ?? [];
    const action: PlayMove["action"] = !state.board ? "call" : flop.length === 0 ? "check" : "fold";
    return { data: { pos: p.seat, action, name: action, freq: 1, street: "flop" }, provenance: prov("live") } as SolveResult<PlayMove>;
  },
});
vi.mock("@/solver/useSolver", () => ({ useSolver: () => stub.getSolver }));

afterEach(() => {
  stub.answer = null;
  cleanup();
  useSettings.setState({ mode: "fast", keepHands: false });
});

/** A heads-up session graded by the charts preflop, with the form's fields set by `set`. */
async function start(set: () => void) {
  render(
    <MemoryRouter>
      <PracticePage pace={0} />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByRole("combobox", { name: "Players" }), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Grade preflop by the preflop solve" }));
  set();
  fireEvent.click(screen.getByRole("button", { name: "New session" }));
  await screen.findByRole("listitem", { name: "BTN/SB (you)" });
}
const options = () => screen.findByRole("group", { name: "Your options" });
const lastDecision = () => screen.findByRole("region", { name: "Last decision" });

describe("the random number at the table", () => {
  it("is set on the form with its rule, shown before you act, and read back with what graded you", async () => {
    await start(() => {
      const pick = screen.getByRole("combobox", { name: "Random number" });
      expect(pick).toHaveValue("");
      fireEvent.change(pick, { target: { value: "low" } });
      expect(pick).toHaveAccessibleDescription(/^Low numbers are the more aggressive actions: count down from 100 .* never by the number/);
    });
    const opts = await options();
    const number = screen.getByRole("status", { name: "Random number" });
    expect(number).toHaveTextContent(/^Your number \d{1,3} of 100\. Low is the more aggressive/);
    fireEvent.click(within(opts).getByRole("button", { name: "raise 2.5bb" }));
    // (a chart: by the mix, and never called a solve)
    const read = within(await lastDecision()).getByLabelText("Your number");
    expect(read).toHaveTextContent(/The chart \(not a solve\) gives raise 2\.5bb 1–70, call 71–90, fold 91–100, so it pointed to/);
    expect(read).toHaveTextContent(/The verdict is by the mix \(how often the answer plays your action\), not by the number\.$/);
    // (a solve with EVs: by EV)
    fireEvent.click(await screen.findByRole("button", { name: "bet 33% (1.6bb)" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Last decision" })).getByLabelText("Your number")).toHaveTextContent(/The verdict is by EV, not by the number\.$/));
    expect(within(screen.getByRole("region", { name: "Score" })).getByText("By your number").nextElementSibling).toHaveTextContent(/^\d of 2/);
  });

  it("isn't there unless it's set", async () => {
    await start(() => {});
    const opts = await options();
    expect(screen.queryByRole("status", { name: "Random number" })).toBeNull();
    fireEvent.click(within(opts).getByRole("button", { name: "raise 2.5bb" }));
    expect(within(await lastDecision()).queryByLabelText("Your number")).toBeNull();
    expect(screen.queryByText("By your number")).toBeNull();
  });
});

describe("answering by frequency at the table", () => {
  const mix = () => screen.findByRole("form", { name: "Your frequencies" });
  const start2 = () =>
    start(() => {
      fireEvent.change(screen.getByRole("combobox", { name: "Answer by" }), { target: { value: "freq" } });
      expect(screen.getByRole("combobox", { name: "Answer by" })).toHaveAccessibleDescription(/The score is what your mix has in common with the answer's, out of 100.*against the best action.*gets no grade/);
    });

  it("gives each option a share, scores the mix against the chart as no solve, and grades nothing", async () => {
    await start2();
    const form = await mix();
    expect(within(form).getAllByRole("slider").map((x) => x.getAttribute("aria-label"))).toEqual(["fold, how often", "call, how often", "raise 2.5bb, how often"]);
    const send = within(form).getByRole("button", { name: "Answer" });
    const slide = (name: string, v: number) => fireEvent.change(within(form).getByRole("slider", { name: `${name}, how often` }), { target: { value: String(v) } });
    slide("raise 2.5bb", 60);
    // (no more than what's left to give)
    slide("call", 80);
    expect(within(form).getByRole("slider", { name: "call, how often" })).toHaveAttribute("aria-valuetext", "40%");
    slide("call", 20);
    fireEvent.click(send);
    expect(within(form).getByRole("status")).toHaveTextContent("20% left to give: give it all, then Answer.");
    fireEvent.click(within(form).getByRole("button", { name: "Give the rest to fold" }));
    expect(within(form).getByRole("status")).toHaveTextContent("All 100% given.");
    fireEvent.click(send);
    const view = within(await lastDecision());
    expect(view.getByText(/Mix score/)).toHaveTextContent("Mix score 90 of 100");
    const yours = view.getByRole("group", { name: "Your mix" });
    expect(yours).toHaveTextContent(/Your mix: fold 20%, call 20%, raise 2\.5bb 60%\. It scores 90 of 100 against the mix of the chart \(not a solve\)\. No EV for this mix/);
    expect(yours).toHaveTextContent(/each action counts the lower of your share and its share.*That move isn’t graded\.$/);
    expect(view.getByRole("columnheader", { name: "Yours" })).toBeInTheDocument();
    const score = within(screen.getByRole("region", { name: "Score" }));
    expect(score.getByText("Mix score, not a solve").nextElementSibling).toHaveTextContent("90 of 100 over 1");
    expect(score.queryByText("Mix score")).toBeNull();
  });

  it("draws one form at each decision, the next one's included", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await start2();
    for (let k = 0; k < 2; k++) {
      const form = await mix();
      expect(screen.getAllByRole("form", { name: "Your frequencies" })).toHaveLength(1);
      fireEvent.click(within(form).getAllByRole("button", { name: /^Give the rest to/ }).at(-1)!);
      fireEvent.click(within(form).getByRole("button", { name: "Answer" }));
      await waitFor(() => expect(form).not.toBeInTheDocument());
    }
    expect(said.mock.calls.map((c) => String(c[0])).filter((x) => x.includes("same key"))).toEqual([]);
    said.mockRestore();
  });

  it("is played by the keys: an option's takes what's left, Enter answers, and doesn't deal the next hand too", async () => {
    await start2();
    await mix();
    fireEvent.keyDown(window, { key: "Enter" });
    expect(within(await mix()).getByRole("status")).toHaveTextContent(/100% left to give: give it all/);
    // (from a slider you've just moved too)
    fireEvent.keyDown(within(await mix()).getByRole("slider", { name: "call, how often" }), { key: "c" });
    expect(within(await mix()).getByRole("slider", { name: "call, how often" })).toHaveAttribute("aria-valuetext", "100%");
    fireEvent.keyDown(window, { key: "1" });
    expect(within(await mix()).getByRole("slider", { name: "fold, how often" })).toHaveAttribute("aria-valuetext", "100%");
    const hand = screen.getByText(/^Hand \d+/).textContent;
    fireEvent.keyDown(window, { key: "Enter" });
    expect(await screen.findByText(/You folded/)).toBeInTheDocument();
    expect(screen.getByText(/^Hand \d+/).textContent).toBe(hand);
  });
});

describe("the time limit at the table", () => {
  it("is off until set, says what a timeout does, and shows the time left", async () => {
    await start(() => {
      const pick = screen.getByRole("combobox", { name: "Time limit" });
      expect(pick).toHaveValue("");
      expect(within(pick).getAllByRole("option").map((o) => o.textContent)).toEqual(["Off", "7 seconds", "15 seconds", "25 seconds", "40 seconds"]);
      fireEvent.change(pick, { target: { value: "25" } });
      expect(pick).toHaveAccessibleDescription(/Out of time, the hand checks where it's free and folds to a bet\. That move has no grade/);
    });
    await options();
    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent(/^2[45] s$/);
  });
});

describe("only close decisions at the table", () => {
  const set = (v: string) => () => {
    const pick = screen.getByRole("combobox", { name: "Decisions" });
    expect(pick).toHaveValue("");
    fireEvent.change(pick, { target: { value: v } });
    expect(pick).toHaveAccessibleDescription(/A decision is close when the EVs of its two best actions are within 2% of the pot of each other.*no grade or stat has it/);
  };

  it("says what was played for you, and by what", async () => {
    await start(set("2"));
    fireEvent.click(within(await options()).getByRole("button", { name: "raise 2.5bb" }));
    // (the flop's two EVs are 4% of the pot apart)
    expect(await screen.findByText(/^Played for you, as not close:/)).toHaveTextContent(/^Played for you, as not close: flop bet 33% \(1\.6bb\) \(.+\)\.$/);
    const score = screen.getByRole("region", { name: "Score" });
    expect(within(score).getByText("Played for you").nextElementSibling).toHaveTextContent("1");
    // (the verdict on screen is still that of the decision you made)
    expect(await lastDecision()).toHaveTextContent(/raise 2\.5/);
  });

  it("says it's looking while hands with nothing close go by", async () => {
    stub.answer = (s) => (s.board ? FLOP : { ...CHART, actions: [{ action: "fold", freq: 0.05 }, { action: "raise 2.5", freq: 0.95, amount_bb: 2.5 }] });
    await start(set("2"));
    expect(await screen.findByText("Looking for a close decision…")).toHaveAttribute("role", "status");
    expect(screen.queryByRole("button", { name: "Next hand" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Your options" })).toBeNull();
  });
});

describe("keys changed in Settings", () => {
  afterEach(() => useSettings.setState({ shortcuts: {} }));
  const key = (k: string) => fireEvent.keyDown(document.body, { key: k });

  it("play the table, and the lists and buttons show them", async () => {
    useSettings.setState({ shortcuts: { raise: ["T"], next: ["M"], help: ["/"], hint: ["R"] } });
    await start(() => {});
    await options();
    expect(screen.getByRole("button", { name: /^raise 2\.5/ })).toHaveTextContent(/^Traise/);
    expect(screen.getByRole("button", { name: /^fold/ })).toHaveTextContent(/^Ffold/);
    key("?");
    expect(screen.queryByRole("region", { name: "Keyboard shortcuts" })).toBeNull();
    key("/");
    const list = screen.getByRole("region", { name: "Keyboard shortcuts" });
    expect(within(list).getByText("The smallest bet or raise").closest("div")).toHaveTextContent(/^T/);
    expect(within(list).getByRole("link", { name: "Change keys" })).toHaveAttribute("href", "/settings#shortcuts");
    expect(within(list).getByRole("button", { name: "Close (/)" })).toBeInTheDocument();
    // (R is the hint now, not a raise)
    key("r");
    expect(screen.getByRole("button", { name: "Hint" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("region", { name: "Last decision" })).toBeNull();
    key("t");
    expect(await lastDecision()).toHaveTextContent(/raise 2\.5/);
    fireEvent.click(await screen.findByRole("button", { name: "bet 33% (1.6bb)" }));
    const next = await screen.findByRole("button", { name: "Next hand" });
    expect(next).toHaveTextContent("M");
    const hand = screen.getByText(/^Hand \d+ · heads-up/).textContent;
    key("n");
    expect(screen.getByText(/^Hand \d+ · heads-up/).textContent).toBe(hand);
    key("m");
    await waitFor(() => expect(screen.getByText(/^Hand \d+ · heads-up/).textContent).not.toBe(hand));
  });
});
