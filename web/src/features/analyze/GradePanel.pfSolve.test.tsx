/// <reference types="node" />
// Analyze's run solving a preflop game no stored solve answers (grading/pfDemand.ts), against a stubbed worker that speaks
// the preflop-solve protocol (engine/pf_solve.py: "pf_unsolved", {"run"} chunks, {"export"}, the node): the budget picked
// and kept, the progress line while it solves, the decision graded by EV and stamped with the game, the run's words, and
// a run with the budget off saying so and leaving the decision for a run that solves.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionRecord } from "@/data/db";
import { importHand } from "@/hh/replay";
import type { AdvisorResponse, AdvisorState } from "@/solver/protocol";
import { recordOf } from "./analyze";
import { GradePanel } from "./GradingPanel";

const KEY = "lz4_3max_s100-32.5-100_ch";
const LABEL = "3 players, each seat's own stack";
const stub = vi.hoisted(() => {
  const s = {
    asked: [] as AdvisorState[],
    held: false,
    gate: null as Promise<void> | null,
    getSolver: null as unknown as () => Promise<unknown>,
  };
  return s;
});
stub.getSolver = async () => ({
  solve: async ({ state }: { state: AdvisorState }) => {
    stub.asked.push(state);
    const { provenanceOf } = await import("@/solver/provenance");
    const pf = state.preflop_solve;
    const status = (done: boolean) => ({ key: KEY, label: LABEL, iterations: done ? 1000 : 250, done, stored: false, cached: false, mbb: done ? 1.2 : 9, target_mbb: 1.5, max_iterations: 2000 });
    let data: AdvisorResponse;
    if (state.board) data = { skipped: "not a flop-library spot" };
    else if (!pf) data = { street: "preflop", pot_bb: 1.5, actions: [{ action: "fold", freq: 0.2 }, { action: "raise", freq: 0.8, amount_bb: 2.5 }] };
    else if (!state.stacks) data = { street: "preflop", pot_bb: 1.5, actions: [] };
    else if (typeof pf === "object" && "run" in pf) {
      if (stub.gate) await stub.gate;
      stub.held = true;
      data = { study: "pf_progress", pf_solve: status(true) };
    } else if (typeof pf === "object" && "export" in pf) data = { study: "pf_export", blob: "UEZTMQ==", key: KEY, iterations: 1000, mbb: 1.2 };
    else if (!stub.held) data = { study: "pf_unsolved", key: KEY, game: LABEL, estimate_s: 30, estimate_mb: 50, max_mb: 2048 };
    else
      // the BTN first in with AQo: raising is worth 1.2bb, folding nothing
      data = {
        study: "node",
        street: "preflop",
        actor: state.hero,
        pot_bb: 1.5,
        to_call_bb: 1,
        actions: [{ action: "raise", freq: 0.6, amount_bb: 2.5 }, { action: "fold", freq: 0.4 }],
        grid: { actions: ["raise", "fold"], cells: { AQo: { w: 1, f: [1, 0], ev: [1.2, 0], evm: 1.2, eq: null } } },
        pf_solve: status(true),
        pf_model: "calibrated class-level model",
      } as AdvisorResponse;
    return { data, provenance: provenanceOf(data, { mode: "fast", transport: "worker", solverVersion: "t", partial: false }) };
  },
});
vi.mock("@/solver/useSolver", () => ({ useSolver: () => stub.getSolver }));

// the 6-max SRP hand: the BTN opens AQo at 100bb with the small blind on 32.4bb (62.4 in the file), under the 40% of the
// depth a seat still to act may have
const FILE = readFileSync(join(process.cwd(), "..", "solver", "tests", "data", "hh", "stars_6max_srp.txt"), "utf8");
const TEXT = FILE.replace("$62.40 in chips", "$32.40 in chips");
const HAND = recordOf(TEXT, importHand(TEXT), { id: "imp", name: "t", at: 1 });

const panel = (decisions: DecisionRecord[] = []) => {
  const got: DecisionRecord[][] = [];
  const v = render(
    <MemoryRouter>
      <GradePanel hands={[HAND]} decisions={decisions} onGraded={(ds) => ds && got.push(ds)} />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByRole("combobox", { name: "Grade" }), { target: { value: "library" } });
  return { got, v };
};
// (the last kept of it: by the charts as the hands go by, then by its game once that's solved)
const btnOpen = (ds: DecisionRecord[]) => ds.findLast((d) => d.street === "preflop" && d.pos === "BTN")!;

describe("solving a preflop game in a run", () => {
  beforeEach(() => {
    stub.asked = [];
    stub.held = false;
    stub.gate = null;
  });

  it("solves the hand's game within the budget, says how far it's got, and grades the decision by EV", async () => {
    let open = () => {};
    stub.gate = new Promise<void>((res) => (open = res));
    const { got } = panel();
    expect(screen.getByRole("combobox", { name: "Solve preflop games" })).toHaveValue("900");
    fireEvent.click(screen.getByRole("button", { name: "Grade 1 hand" }));
    const line = await screen.findByRole("status", { name: "Preflop solve progress" });
    expect(line).toHaveTextContent(`Solving this game’s preflop in this browser (${LABEL}): 0%`);
    expect(line).toHaveTextContent("the class-level model, not a full solve");
    // (which of the run's games, and how many decisions wait for it; the decision is the charts' till then, and says so)
    expect(line).toHaveTextContent("game 1 of 1, for 1 decision.");
    expect(btnOpen(got.flat())).toMatchObject({ source: "charts", pfSolve: "later", pfWhy: expect.stringContaining("when its turn comes") });
    open();
    expect(await screen.findByText(new RegExp(`^Done: .* Preflop: solved ${LABEL.replace(/[()']/g, ".")} in this browser\\.$`))).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Preflop solve progress" })).toBeNull();
    const d = btnOpen(got.flat());
    expect(d).toMatchObject({ source: "preflop-solve", byEv: true, matched: "raise", verdict: "Best", version: `build:t+pf:${KEY}:solved` });
    expect(d.pfWhy).toBeUndefined();
    expect(d.label).toContain("run in this browser");
    expect(d.note).toContain("this hand's own stacks in a game solved in this browser");
    expect(d.note).toContain("read at the 3-handed game left after the UTG, the HJ and the CO folded first");
    // asked at each seat's own stacks (the SB's to the half big blind), without the three that folded before you
    const sent = stub.asked.find((s) => s.preflop_solve === true && s.stacks)!;
    expect(sent).toMatchObject({ players: 3, preflop: [] });
    expect(sent.stacks).toEqual({ BTN: 100, SB: 32.5, BB: 100 });
    expect(sent.pf_tree).toEqual({ sizing: "chart" });
  });

  it("with its budget off, solves nothing, says so on the decision, and a run that solves asks it again", async () => {
    const off = panel();
    fireEvent.change(screen.getByRole("combobox", { name: "Solve preflop games" }), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Grade 1 hand" }));
    await screen.findByText(/^Done: /);
    expect(stub.asked.some((s) => typeof s.preflop_solve === "object")).toBe(false);
    const d = btnOpen(off.got.flat());
    expect(d).toMatchObject({ source: "charts", byEv: false, pfSolve: "later" });
    expect(d.pfWhy).toMatch(/^The stacks are too far from the stored games' .* This run solves no preflop game \(its time budget is off\)\.$/);
    off.v.unmount();
    // (kept: the panel opens on it)
    const all = off.got.flat();
    const again = panel(all);
    expect(screen.getByRole("combobox", { name: "Solve preflop games" })).toHaveValue("0");
    fireEvent.change(screen.getByRole("combobox", { name: "Solve preflop games" }), { target: { value: "300" } });
    stub.asked = [];
    fireEvent.click(screen.getByRole("button", { name: "Grade 1 hand" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Grading" })).getByText(/^Done: /)).toBeInTheDocument());
    expect(btnOpen(again.got.flat())).toMatchObject({ source: "preflop-solve", byEv: true });
  });
});
