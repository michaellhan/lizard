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
