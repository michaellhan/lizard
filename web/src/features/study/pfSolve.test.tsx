import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { notComparable } from "@/features/compare/ComparePage";
import { pfSourceOf, sourceWarning, whatDiffers } from "@/features/compare/compare";
import type { AdvisorResponse, AdvisorState } from "@/solver/protocol";
import { describe as describeProvenance, provenanceOf } from "@/solver/provenance";
import type { SolveResult } from "@/solver/types";
import { askNode, newRun, pfCache, pfCacheKey, pfFraction, pfGame, runPf } from "./pfSolve";
import { StudyPage } from "./StudyPage";
import { describePfSizes, parsePfSizes, pfSizeProblems, tidyPfSizes } from "./pfSizes";
import { solveCapMb, overCap } from "./pfCap";
import { freshHand, fromSearch, play, samePf, studyRequest, toSearch, withPf, withPfSizes, withPfStacks, type StudyHand } from "./studyState";

// the engine's preflop solve stubbed (Advisor._study_pf, pf_study.Solve): one heads-up game, solved 500 iterations a
// chunk to 1,000; every request kept in `pf.asked`; a chunk waits on `pf.hold` where a test sets one
const pf = vi.hoisted(() => {
  const s = {
    iters: 0,
    cached: false,
    asked: [] as AdvisorState[],
    hold: null as Promise<void> | null,
    // (each answer's provenance as the client derives it: set below, once provenanceOf is imported)
    prov: null as ((d: AdvisorResponse) => SolveResult["provenance"]) | null,
    getSolver: null as unknown as () => Promise<unknown>,
  };
  const status = () => ({
    key: "2max_100bb",
    label: "heads-up, 100bb, no rake",
    iterations: s.iters,
    done: s.iters >= 1000,
    stalled: false,
    max_iterations: 2000,
    target_mbb: 0,
    stored: false,
    cached: s.cached,
    mbb: s.iters ? 4 / (s.iters / 500) : null,
  });
  const node = (): AdvisorResponse => ({
    study: "node",
    street: "preflop",
    actor: "SB",
    pot_bb: 1.5,
    actions: [
      { action: "raise", amount_bb: 2.5, freq: 0.7, combos: 930, ev_bb: 0.4 },
      { action: "call", freq: 0.2, combos: 265, ev_bb: 0.2 },
      { action: "fold", freq: 0.1, combos: 131, ev_bb: 0 },
    ],
    grid: { actions: ["raise", "call", "fold"], cells: { AA: { w: 1, f: [1, 0, 0], ev: [2.1, 1.5, 0], evm: 2.1, eq: null }, "72o": { w: 1, f: [0, 0.2, 0.8], ev: [-0.2, -0.05, 0], evm: -0.01, eq: null } } },
    range_combos: 1326,
    range_ev_bb: 0.3,
    range_eq: null,
    solver: { by: "the preflop solve", iterations: s.iters, mbb: status().mbb } as AdvisorResponse["solver"],
    pf_solve: status(),
    source: "solver",
    notes: [],
    regret_bb: 0.001,
    rough: false,
  });
  const answer = (st: AdvisorState): AdvisorResponse => {
    const q = st.preflop_solve as boolean | { run?: number; export?: boolean; load?: string; iterations?: number } | undefined;
    if (!q) return { study: "node", street: "preflop", actor: "SB", pot_bb: 1.5, actions: [{ action: "raise", amount_bb: 2.5, freq: 1, combos: 1326 }], grid: { actions: ["raise"], cells: {} }, range_combos: 1326 };
    if (typeof q === "object" && q.run) return { study: "pf_progress", street: "preflop", pf_solve: ((s.iters += 500), status()) };
    if (typeof q === "object" && q.export) return { study: "pf_export", street: "preflop", key: "2max_100bb", iterations: s.iters, mbb: status().mbb, blob: "UEZTMQ==" };
    if (typeof q === "object" && q.load && !s.iters) {
      if (q.load !== "UEZTMQ==") return { study: "pf_unsolved", street: "preflop", game: status().label, key: "2max_100bb", estimate_s: 12 };
      s.iters = q.iterations ?? 0;
      s.cached = true;
    }
    return s.iters ? node() : { study: "pf_unsolved", street: "preflop", game: status().label, key: "2max_100bb", estimate_s: 12 };
  };
  const client = {
    solverVersion: "test",
    solve: async ({ state }: { state: AdvisorState }): Promise<SolveResult> => {
      s.asked.push(state);
      const q = state.preflop_solve;
      if (s.hold && typeof q === "object" && q && "run" in q) await s.hold;
      const data = answer(state);
      return { data, provenance: s.prov!(data) };
    },
  };
  s.getSolver = async () => client;
  return s;
});
vi.mock("@/solver/useSolver", () => ({ useSolver: () => pf.getSolver }));

afterEach(async () => {
  pf.iters = 0;
  pf.cached = false;
  pf.asked = [];
  pf.hold = null;
  await pfCache.del(pfCacheKey("test", "2max_100bb"));
});

const HU: StudyHand = freshHand(2, 100);
const asks = (k: string) => pf.asked.filter((s) => typeof s.preflop_solve === "object" && s.preflop_solve !== null && k in s.preflop_solve);
const ctx = { mode: "fast" as const, transport: "worker" as const, solverVersion: "test", partial: false, now: 0 };
pf.prov = (d) => provenanceOf(d, ctx);

describe("the preflop Solver source's state", () => {
  it("asks the preflop solve's node preflop only, and keeps the source in the link", () => {
    const h = withPf(HU, "solver");
    expect(studyRequest(h).preflop_solve).toBe(true);
    expect(studyRequest(HU).preflop_solve).toBeUndefined();
    expect(studyRequest({ ...h, board: "Ks7d2c" }).preflop_solve).toBeUndefined();
    expect(toSearch(h)).toContain("pf=solver");
    expect(fromSearch(toSearch(h))).toEqual(h);
    expect(withPf(h, "charts")).toEqual(HU);
    // every preflop node of one table is one game; another stack another
    const after = play(h, { street: "preflop", actor: "SB" }, { action: "raise", amount_bb: 2.5 });
    expect(pfGame(after)).toBe(pfGame(h));
    expect(pfGame(HU)).toBe(pfGame(h));
    expect(pfGame({ ...h, stack: 50 })).not.toBe(pfGame(h));
  });

  it("sends the solve's raise sizes where they aren't the defaults, as another game, and keeps them in the link", () => {
    // (pf_study SIZE_LIMITS; the engine rounds to 0.01)
    expect(tidyPfSizes({ open: 2.2, four_x: 2.3, ip_3bet: 9 })).toEqual({ open: 2.2 });
    expect(tidyPfSizes({ open: 2.5 })).toBeUndefined();
    expect(tidyPfSizes({ blind_3bet: 4.333 })).toEqual({ blind_3bet: 4.33 });
    expect(pfSizeProblems({ open: 6, four_x: 1.5, sb_open: 3 })).toEqual(["Open must be 2–5bb", "4bet must be 1.8–3.5×"]);
    expect(describePfSizes({ open: 2.2, four_x: 2.5 })).toBe("open 2.2bb, 4bet 2.5×");
    expect(describePfSizes({ sb_open: 2.2, blind_3bet: 4 })).toBe("SB open 2.2bb, blind 3bet 4×");
    expect(parsePfSizes("open:2.2,bogus:3,four_x:9")).toEqual({ open: 2.2 });
    const h = withPfSizes(withPf(HU, "solver"), { open: 2.2, sb_open: 3 });
    expect(h.pfSizes).toEqual({ open: 2.2 });
    expect(studyRequest(h).pf_sizes).toEqual({ open: 2.2 });
    expect(studyRequest({ ...h, board: "Ks7d2c" })).not.toHaveProperty("pf_sizes");
    expect(pfGame(h)).not.toBe(pfGame(withPf(HU, "solver")));
    expect(toSearch(h)).toContain("pfs=open%3A2.2");
    expect(fromSearch(toSearch(h))).toEqual(h);
    // the charts play their own sizes: none kept; a new hand keeps the source and the sizes
    expect(withPf(h, "charts")).toEqual(HU);
    expect(fromSearch("p=2&s=100&pfs=open:2.2")).toEqual(HU);
    expect(samePf(h, freshHand(3, 50))).toEqual({ ...freshHand(3, 50), pf: "solver", pfSizes: { open: 2.2 } });
  });

  it("lets the small blind complete as another game: sent apart from the sizes, in the link, and named", () => {
    const six = withPf(freshHand(6, 100), "solver");
    const h = withPfSizes(six, { open: 2.2, limp: true });
    expect(studyRequest(h)).toMatchObject({ pf_sizes: { open: 2.2 }, pf_sb_limp: true });
    expect(studyRequest(withPfSizes(six, { limp: true }))).not.toHaveProperty("pf_sizes");
    expect(studyRequest(withPfSizes(six, { limp: true })).pf_sb_limp).toBe(true);
    expect(pfGame(withPfSizes(six, { limp: true }))).not.toBe(pfGame(six));
    expect(toSearch(h)).toContain("pfs=open%3A2.2%2Climp");
    expect(fromSearch(toSearch(h))).toEqual(h);
    expect(describePfSizes(h.pfSizes)).toBe("open 2.2bb, SB completes");
    expect(tidyPfSizes({ limp: true })).toEqual({ limp: true });
  });

  it("keeps the tree builder's options: limps, opens a position, the switches at their table's default left out", () => {
    const six = withPf(freshHand(6, 100), "solver");
    const h = withPfSizes(six, { limps: true, opens: { UTG: 2.2, BTN: 2.5, SB: 3.5, BB: 3 }, flop3: true, cold: false });
    // (BTN at the open's default, BB opening nothing, 3-way flops on at 6-max: left out)
    expect(h.pfSizes).toEqual({ limps: true, opens: { UTG: 2.2, SB: 3.5 }, cold: false });
    expect(studyRequest(h)).toMatchObject({ pf_tree: { open_limps: true, opens: { UTG: 2.2, SB: 3.5 }, cold: false } });
    expect(studyRequest(h)).not.toHaveProperty("pf_sizes");
    expect(toSearch(h)).toContain("pfs=L%2Co.UTG%3A2.2%2Co.SB%3A3.5%2Ccold%3A0");
    expect(fromSearch(toSearch(h))).toEqual(h);
    expect(describePfSizes(h.pfSizes)).toBe("limps, UTG opens 2.2bb, SB opens 3.5bb, no cold calls");
    expect(pfSizeProblems({ opens: { UTG: 9 } })).toEqual(["UTG's open must be 2–5bb"]);
    // 9-handed: the switches are off by default, so on is what's kept; a seat the new table hasn't loses its open
    const nine = withPfSizes(withPf(freshHand(9, 100), "solver"), { flop3: true, cold: false, opens: { UTG2: 2.2 } });
    expect(nine.pfSizes).toEqual({ flop3: true, opens: { UTG2: 2.2 } });
    expect(samePf(nine, freshHand(6, 100)).pfSizes).toBeUndefined(); // (3-way flops are 6-max's default)
    expect(samePf(nine, freshHand(8, 100)).pfSizes).toEqual({ flop3: true });
    // limps from any seat stand in for the small blind's complete; heads-up there's nothing to add
    expect(tidyPfSizes({ limps: true, limp: true }, 6)).toEqual({ limps: true });
    expect(tidyPfSizes({ limps: true }, 2)).toBeUndefined();
  });

  it("keeps the 5bet's rule: none or a size times the 4bet, sent as pf_tree five, in the link and the label", () => {
    const none = withPfSizes(withPf(freshHand(6, 200), "solver"), { five: 0 });
    expect(none.pfSizes).toEqual({ five: 0 });
    expect(studyRequest(none)).toMatchObject({ pf_tree: { five: "none" } });
    expect(toSearch(none)).toContain("pfs=5x%3A0");
    expect(fromSearch(toSearch(none))).toEqual(none);
    expect(describePfSizes(none.pfSizes)).toBe("no 5bet");
    const sized = withPfSizes(withPf(freshHand(6, 200), "solver"), { five: 2.234 });
    expect(sized.pfSizes).toEqual({ five: 2.23 });
    expect(studyRequest(sized)).toMatchObject({ pf_tree: { five: 2.23 } });
    expect(parsePfSizes("5x:2.2")).toEqual({ five: 2.2 });
    expect(describePfSizes({ five: 2.2 })).toBe("5bet 2.2×");
    // out of range: refused in the form, dropped from the setup (the all-in 5bet, the default)
    expect(pfSizeProblems({ five: 5 })).toEqual(["A 5bet must be 1.8–3.5×"]);
    expect(tidyPfSizes({ five: 5 }, 6)).toBeUndefined();
  });

  it("sets each seat's own stack into the setup, the table's stack left out", () => {
    const h = withPfStacks(withPf(freshHand(3, 40), "solver"), { BTN: 40, SB: 18, BB: 60 });
    expect(h.setup).toEqual({ stacks: { SB: 18, BB: 60 } });
    expect(studyRequest(h).stacks).toEqual({ SB: 18, BB: 60 });
    expect(withPfStacks(h, {}).setup).toBeUndefined();
    expect(withPfStacks(h, undefined)).toBe(h);
    expect(withPfStacks({ ...h, setup: { rake: 5, stacks: { SB: 18 } } }, {}).setup).toEqual({ rake: 5 });
  });

  it("caps a solve's memory a device: a quarter of what the browser reports, 1 GB where it says nothing", () => {
    expect(solveCapMb({ memoryGb: 8 })).toMatchObject({ mb: 2048 });
    expect(solveCapMb({ memoryGb: 4 })).toMatchObject({ mb: 1024 });
    expect(solveCapMb({ memoryGb: 2 })).toMatchObject({ mb: 512 });
    expect(solveCapMb({ memoryGb: 8, touch: true })).toMatchObject({ mb: 768 });
    expect(solveCapMb({})).toMatchObject({ mb: 1024 });
    expect(solveCapMb({ touch: true })).toMatchObject({ mb: 768 });
    // 6-max (about 870 MB) fits 4 GB and up; 9-handed's small tree (about 600 MB) a phone; its full tree nowhere
    expect(overCap(870, 2048, { memoryGb: 4 })).toBeNull();
    expect(overCap(870, 2048, { memoryGb: 2 })).toBe("This tree needs about 870 MB to solve, more than 512 MB on this device (a quarter of the 2 GB this browser reports).");
    expect(overCap(599, 2048, { touch: true })).toBeNull();
    expect(overCap(18000, 2048, { memoryGb: 8 })).toMatch(/more than 2,048 MB on this device/);
    expect(overCap(undefined, 2048, {})).toBeNull();
  });

  it("fills the bar toward the target from the last measure, else by iterations", () => {
    expect(pfFraction({ done: true, mbb: 9, target: 1.5, it: 100 })).toBe(1);
    expect(pfFraction({ done: false, mbb: 3, target: 1.5, it: 300 })).toBeCloseTo(Math.pow(0.5, 1 / 1.2));
    expect(pfFraction({ done: false, mbb: null, target: 1.5, it: 250 })).toBe(0.25);
    // a small tree has no target: it runs to its max
    expect(pfFraction({ done: false, mbb: 2, target: 0, it: 500, max: 2000 })).toBe(0.25);
  });

  it("labels a node from the solve: the class-level model, its distance in mbb/hand, approximate until finished", () => {
    pf.iters = 1000;
    const pv = (r: AdvisorResponse) => provenanceOf(r, ctx);
    const done = { study: "node", street: "preflop", source: "solver", solver: { iterations: 1500 }, pf_solve: { done: true, stored: true, mbb: 1.07 } } as AdvisorResponse;
    expect(describeProvenance(pv(done))).toBe("Preflop solve (class-level model) · precomputed · 1.07 mbb/hand from equilibrium (a seat's average) · 1500 iterations");
    expect(pv(done).approximate).toBe(false);
    const half = { ...done, pf_solve: { done: false, mbb: 4 } } as AdvisorResponse;
    expect(pv(half).approximate).toBe(true);
    expect(describeProvenance(pv(half))).toContain("the solve isn't finished: the numbers can still move");
    expect(describeProvenance(pv({ ...done, rough: true, regret_bb: 0.08 } as AdvisorResponse))).toContain("a line the solve rarely plays");
  });
});

describe("running and keeping a preflop solve", () => {
  it("runs chunk after chunk until done, asking the node again after each, then keeps the solve", async () => {
    const client = (await pf.getSolver()) as { solve: (r: { state: AdvisorState }) => Promise<SolveResult> };
    const ask = (state: AdvisorState) => client.solve({ state });
    const run = newRun(withPf(HU, "solver"));
    const refresh = vi.fn(async () => {});
    const seen: number[] = [];
    await runPf(run, ask, "test", { onUpdate: (r) => seen.push(r.it), refresh });
    expect(run).toMatchObject({ it: 1000, done: true, running: false, err: null });
    expect(asks("run")).toHaveLength(2);
    // once between the chunks, once at the end
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(seen).toContain(500);
    expect(await pfCache.get(pfCacheKey("test", "2max_100bb"))).toMatchObject({ blob: "UEZTMQ==", it: 1000 });

    // the worker no longer holds it (a reload): the node's answer is the kept solve, handed back
    pf.iters = 0;
    const r = await askNode(ask, studyRequest(withPf(HU, "solver")), "test");
    expect(r.data.study).toBe("node");
    expect(asks("load")).toHaveLength(1);
    expect(describeProvenance(provenanceOf(r.data, ctx))).toContain("solved earlier in this browser");
  });

  it("drops a kept solve the worker won't take, and offers the game as unsolved", async () => {
    const client = (await pf.getSolver()) as { solve: (r: { state: AdvisorState }) => Promise<SolveResult> };
    await pfCache.put(pfCacheKey("test", "2max_100bb"), { blob: "bad", it: 1000, mbb: 1, at: 1 });
    const r = await askNode((state) => client.solve({ state }), studyRequest(withPf(HU, "solver")), "test");
    expect(r.data.study).toBe("pf_unsolved");
    expect(await pfCache.get(pfCacheKey("test", "2max_100bb"))).toBeNull();
  });
});

function renderAt(h: StudyHand) {
  return render(
    <MemoryRouter initialEntries={[`/study?${toSearch(h)}`]}>
      <StudyPage />
    </MemoryRouter>,
  );
}

describe("Study's preflop Solver source", () => {
  it("offers to solve a game it doesn't hold, runs only on Solve, shows progress, and the solve's node", async () => {
    renderAt(withPf(HU, "solver"));
    const offer = await screen.findByRole("region", { name: "Solve this game's preflop" });
    expect(offer).toHaveTextContent("heads-up, 100bb, no rake");
    expect(offer).toHaveTextContent("Class-level model, about 10 s in your browser");
    // never started by itself
    expect(asks("run")).toHaveLength(0);
    expect(screen.getByRole("radio", { name: "Solver" })).toHaveAttribute("aria-checked", "true");

    let go!: () => void;
    pf.hold = new Promise((r) => (go = r));
    fireEvent.click(within(offer).getByRole("button", { name: "Solve" }));
    const prog = await screen.findByRole("status", { name: "Preflop solve" });
    expect(within(prog).getByRole("progressbar")).toBeInTheDocument();
    pf.hold = null;
    go();
    // the node from the solve, labelled as such, once it's done
    await waitFor(() => expect(screen.getByText(/^Preflop solve \(class-level model\) · run in this browser · 2\.00 mbb\/hand/)).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole("status", { name: "Preflop solve" })).toBeNull());
    expect(screen.getByLabelText("About the preflop solve")).not.toHaveTextContent("Not finished");
    // the solve's EVs: the EV view is offered
    expect(screen.getByRole("button", { name: "EV" })).toBeInTheDocument();
    await waitFor(() => expect(asks("export")).toHaveLength(1));

    // back to the charts: no preflop solve asked
    pf.asked = [];
    fireEvent.click(screen.getByRole("radio", { name: "Charts" }));
    await waitFor(() => expect(pf.asked.length).toBeGreaterThan(0));
    expect(pf.asked.every((s) => s.preflop_solve === undefined)).toBe(true);
  });

  it("stops after the chunk running on Stop, keeps what's solved, and goes on with Continue", async () => {
    renderAt(withPf(HU, "solver"));
    const offer = await screen.findByRole("region", { name: "Solve this game's preflop" });
    let go!: () => void;
    pf.hold = new Promise((r) => (go = r));
    fireEvent.click(within(offer).getByRole("button", { name: "Solve" }));
    const prog = await screen.findByRole("status", { name: "Preflop solve" });
    fireEvent.click(within(prog).getByRole("button", { name: "Stop" }));
    expect(prog).toHaveTextContent("Stopping after this chunk");
    go();
    await waitFor(() => expect(screen.getByLabelText("About the preflop solve")).toHaveTextContent("Not finished: the numbers can still move."));
    expect(asks("run")).toHaveLength(1);
    expect(within(screen.getByRole("region", { name: "Actions" })).getByText(/the solve isn't finished/)).toBeInTheDocument();
    pf.hold = null;
    fireEvent.click(screen.getByRole("button", { name: "Continue the solve" }));
    await waitFor(() => expect(screen.getByLabelText("About the preflop solve")).not.toHaveTextContent("Not finished"));
    expect(asks("run")).toHaveLength(2);
  });

  it("sets the solve's raise sizes: refused out of range, sent as pf_sizes on Apply, named, and back to the defaults", async () => {
    renderAt(withPf(HU, "solver"));
    await screen.findByRole("region", { name: "Solve this game's preflop" });
    const form = screen.getByRole("form", { name: "Preflop solve tree" });
    fireEvent.change(within(form).getByLabelText("Open"), { target: { value: "6" } });
    expect(within(form).getByRole("alert")).toHaveTextContent("Open must be 2–5bb");
    expect(within(form).getByRole("button", { name: "Apply" })).toBeDisabled();
    fireEvent.change(within(form).getByLabelText("Open"), { target: { value: "2.2" } });
    // (a size typed at its default isn't sent)
    fireEvent.change(within(form).getByLabelText("4bet"), { target: { value: "2.3" } });
    pf.asked = [];
    fireEvent.click(within(form).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(pf.asked.at(-1)?.pf_sizes).toEqual({ open: 2.2 }));
    expect(screen.getByText("Tree: open 2.2bb")).toBeInTheDocument();
    pf.asked = [];
    fireEvent.click(screen.getByRole("button", { name: "Defaults" }));
    await waitFor(() => expect(pf.asked.length).toBeGreaterThan(0));
    expect(pf.asked.at(-1)).not.toHaveProperty("pf_sizes");
    expect(screen.getByText("Tree")).toBeInTheDocument();
  });

  it("builds the tree: limps, opens by position and own stacks sent on Apply, the stacks into the setup", async () => {
    renderAt(withPf(freshHand(6, 100), "solver"));
    await screen.findByRole("region", { name: "Solve this game's preflop" });
    const form = screen.getByRole("form", { name: "Preflop solve tree" });
    fireEvent.click(within(form).getByLabelText(/Any seat may limp or over-limp/));
    fireEvent.change(within(form).getByLabelText("UTG opens"), { target: { value: "2.2" } });
    fireEvent.change(within(form).getByLabelText("SB opens"), { target: { value: "3" } }); // (the SB's default: not sent)
    fireEvent.change(within(form).getByLabelText("BTN stack"), { target: { value: "41.5" } }); // (off the arrows' whole-blind steps: taken all the same)
    fireEvent.change(within(form).getByLabelText("BB stack"), { target: { value: "100" } }); // (the table's: not kept)
    fireEvent.click(within(form).getByLabelText(/Up to three see a flop/));
    fireEvent.change(within(form).getByLabelText("CO stack"), { target: { value: "300" } });
    expect(within(form).getByRole("alert")).toHaveTextContent("CO's stack must be 5–250bb");
    fireEvent.change(within(form).getByLabelText("CO stack"), { target: { value: "" } });
    pf.asked = [];
    fireEvent.click(within(form).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(pf.asked.at(-1)?.pf_tree).toEqual({ open_limps: true, opens: { UTG: 2.2 }, flop3: false }));
    expect(pf.asked.at(-1)?.stacks).toEqual({ BTN: 41.5 });
    expect(screen.getByText("Tree: limps, UTG opens 2.2bb, 2 to a flop, own stacks")).toBeInTheDocument();
  });

  it("sends the 5bet's rule on Apply: a size times the 4bet, or none", async () => {
    renderAt(withPf(freshHand(6, 200), "solver"));
    await screen.findByRole("region", { name: "Solve this game's preflop" });
    const form = screen.getByRole("form", { name: "Preflop solve tree" });
    fireEvent.change(within(form).getByLabelText("5bet rule"), { target: { value: "sized" } });
    fireEvent.change(within(form).getByLabelText("5bet size"), { target: { value: "2.5" } });
    pf.asked = [];
    fireEvent.click(within(form).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(pf.asked.at(-1)?.pf_tree).toEqual({ five: 2.5 }));
    expect(screen.getByText("Tree: 5bet 2.5×")).toBeInTheDocument();
    // (the form is new for the new tree: it opens at the rule just applied)
    const again = screen.getByRole("form", { name: "Preflop solve tree" });
    expect(within(again).getByLabelText("5bet size")).toHaveValue(2.5);
    fireEvent.change(within(again).getByLabelText("5bet rule"), { target: { value: "none" } });
    fireEvent.click(within(again).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(pf.asked.at(-1)?.pf_tree).toEqual({ five: "none" }));
  });

  it("refuses to offer a solve past this device's memory, saying how much it needs and what to take off", async () => {
    const client = (await pf.getSolver()) as { solve: (r: { state: AdvisorState }) => Promise<SolveResult> };
    const solve = client.solve;
    client.solve = async (r) =>
      r.state.preflop_solve === true
        ? { ...(await solve(r)), data: { study: "pf_unsolved", street: "preflop", game: "9 players, 100bb", key: "lz4_9max_100bb_f3_c1", estimate_s: 900, estimate_mb: 18000, max_mb: 2048 } }
        : solve(r);
    try {
      renderAt(withPf(freshHand(9, 100), "solver"));
      const panel = await screen.findByRole("region", { name: "Solve this game's preflop" });
      expect(panel).toHaveTextContent("too big to solve here");
      expect(within(panel).getByRole("alert")).toHaveTextContent("This tree needs about 18,000 MB to solve, more than");
      expect(within(panel).queryByRole("button", { name: "Solve" })).toBeNull();
      expect(within(panel).getByRole("button", { name: "Use the charts" })).toBeInTheDocument();
    } finally {
      client.solve = solve;
    }
  });

  it("says when the solve doesn't take a game, and offers the charts", async () => {
    const client = (await pf.getSolver()) as { solve: (r: { state: AdvisorState }) => Promise<SolveResult> };
    const solve = client.solve;
    client.solve = async (r) => (r.state.preflop_solve ? { ...(await solve(r)), data: { study: "pf_none", street: "preflop", reason: "a tournament's preflop isn't solved here (the solve plays chips)" } } : solve(r));
    try {
      renderAt(withPf(HU, "solver"));
      expect(await screen.findByText(/The preflop solve doesn't take this game: a tournament's preflop/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Use the charts" }));
      await waitFor(() => expect(screen.getByRole("radio", { name: "Charts" })).toHaveAttribute("aria-checked", "true"));
    } finally {
      client.solve = solve;
    }
  });
});

describe("Compare: the charts against the preflop solve", () => {
  it("names the solve's sizes where both sides are the solve", () => {
    const a = withPf(HU, "solver");
    expect(whatDiffers(a, withPfSizes(a, { open: 2.2 }))).toEqual(["the solve's sizes the default sizes → open 2.2bb"]);
    expect(whatDiffers(withPfSizes(a, { open: 2.2 }), withPf(HU, "charts"))).toEqual(["preflop source the preflop solve → the charts"]);
  });

  it("says the source is what differs, warns the sources differ by design, and says when a side isn't solved", () => {
    const b = withPf(HU, "solver");
    expect(whatDiffers(HU, b)).toEqual(["preflop source the charts → the preflop solve"]);
    expect(pfSourceOf({ ...b, board: "Ks7d2c" })).toBeNull();
    const charts = provenanceOf({ street: "preflop", study: "node" }, ctx);
    const solve = provenanceOf({ study: "node", street: "preflop", source: "solver", pf_solve: { done: true, mbb: 1 } } as AdvisorResponse, ctx);
    expect(sourceWarning(charts, solve, true)).toBe(
      "Two sources of one spot (A: Preflop charts; B: Preflop solve (class-level model)): the differences are theirs. A (Preflop charts) is approximate: small differences are noise.",
    );
    expect(notComparable({ study: "pf_unsolved", estimate_s: 200 })).toBe("Preflop not solved yet (about 3 min): solve it in Study first.");
    expect(notComparable({ study: "node", grid: { actions: [], cells: {} } })).toBeNull();
  });
});
