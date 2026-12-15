// The page's stored tournament spots against the worker's: each preset and each spot of the stored sets, set up as
// Practice's form sets it (stageDraft, readDraft), dealt, and asked of the preflop solve (pfState), sends exactly the
// request engine/pf_icm/sets.json lists for it (engine/pf_icm_stored.py request); a session that isn't the spot as stored
// is refused, saying why. Every spot is taken as built here (pfIcmBuilt.json mocked): pfIcmBuilt.test.ts holds the real
// list to the manifest and the files.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BOUNTY_SET, CHIP_SET, FINAL_TABLE_ORIGINAL, FINAL_TABLE_SET, finalTableStacks, FT_DEPTHS, FT_MORE_SHAPES, FT_PAY_KEYS, FT_PLAYERS, FT_SHAPES, FT_WIDE_DEPTHS, FT_WIDE_PLAYERS, ftShapes, headsOf, SATELLITE_SET } from "@/features/tournaments/tournament";
import nodes from "@/test/fixtures/pf_nodes.json";
import type { AdvisorResponse } from "@/solver/protocol";
import { provenanceOf } from "@/solver/provenance";
import type { Provenance } from "@/solver/types";
import { gradedOn, optionsAt, type HeldAnswer } from "./pfGrade";
import { expandRanges, PF_ICM_PRESETS, PF_ICM_STAGES, PF_ICM_STORED, pfIcmStage, presetGame } from "./pfIcmStored";
import { decide, newHand, pfBlocked, pfState, stateFor, withVillain, type PracticeHand, type TournamentOptions } from "./practice";
import { ALL_PRESETS, draftOf, readDraft, stageDraft } from "./TournamentFields";

vi.mock("./pfIcmBuilt.json", () => ({ default: { model: "test", ranges: [[0, 4999]] } }));

const ROOT = resolve(__dirname, "../../../..");
const sets = JSON.parse(readFileSync(resolve(ROOT, "engine/pf_icm/sets.json"), "utf8")) as { name: string; set: string; request: Record<string, unknown> }[];

const BY_NAME = new Map(ALL_PRESETS.map((p) => [p.name, p]));
function session(name: string) {
  const st = BY_NAME.get(name)!;
  const { players, stack, ante, draft } = stageDraft(st);
  const { value, problems } = readDraft(draft, players, stack, 250);
  expect(problems).toEqual([]);
  return { players, stack, ante, tournament: value! };
}
const blocked = (name: string) => {
  const s = session(name);
  return pfBlocked(s.players, s.stack, { ante: s.ante, tournament: s.tournament });
};

describe("the stored tournament presets", () => {
  it("are the engine's sets, in its order", () => {
    expect(PF_ICM_PRESETS.map((p) => p.name)).toEqual(sets.map((e) => e.name));
    expect(PF_ICM_PRESETS.slice(0, PF_ICM_STAGES.length).map((p) => p.name)).toEqual([...PF_ICM_STAGES]);
    const of = (set: string) => sets.filter((e) => e.set === set).map((e) => e.name);
    expect(of("final table")).toEqual(FINAL_TABLE_SET.map((p) => p.name));
    expect(of("bounty")).toEqual(BOUNTY_SET.map((p) => p.name));
    expect(of("satellite")).toEqual(SATELLITE_SET.map((p) => p.name));
    expect(of("chips")).toEqual(CHIP_SET.map((p) => p.name));
    expect(PF_ICM_STORED).toHaveLength(PF_ICM_PRESETS.length);
  });

  it("send, set up and dealt in Practice, the very request each is stored for", () => {
    const keys = ["players", "stack", "stacks", "ante", "payouts", "field", "bounties"];
    for (const e of sets) {
      const s = session(e.name);
      const h = newHand(s.players, s.stack, 0, 7, { ante: s.ante, tournament: s.tournament });
      const asked = pfState(h) as unknown as Record<string, unknown>;
      const mine = Object.fromEntries(keys.filter((k) => asked[k] !== undefined).map((k) => [k, asked[k]]));
      expect(mine, e.name).toEqual(e.request);
      expect(asked).toMatchObject({ study: true, preflop_solve: true });
    }
  });

  it("are graded by the solve, and nothing else a tournament is", () => {
    for (const name of PF_ICM_STAGES) expect(blocked(name), name).toBeNull();
    const ft = session("Final-table bubble");
    const words = (o: Parameters<typeof pfBlocked>[2]) => pfBlocked(ft.players, ft.stack, o) ?? "";
    // a seat's chips changed, a bounty not stored, or played out: not the game stored
    expect(words({ ante: ft.ante, tournament: { ...ft.tournament, stacks: { ...ft.tournament.stacks, BB: 15 } } })).toMatch(/stored only for these spots/);
    const ko: TournamentOptions = { ...ft.tournament, bounty: { format: "ko", seats: { HJ: 10, CO: 10, BTN: 10, SB: 10, BB: 10 }, field: 10 } };
    expect(pfIcmStage(ft.players, ft.stack, ft.ante, ko)).toBeNull();
    expect(words({ ante: ft.ante, tournament: ft.tournament, carry: true, seat: "moves" })).toMatch(/Played out/);
    expect(words({ ante: 0, tournament: ft.tournament })).toMatch(/stored only for these spots/);
    // one seat's chips off the 8-player bubble isn't stored, and the reason names what is
    const bubble = session("Bubble");
    const off = { ...bubble.tournament, stacks: { ...bubble.tournament.stacks, BB: 19 } };
    expect(pfBlocked(bubble.players, bubble.stack, { ante: bubble.ante, tournament: off })).toMatch(/Double or nothing.*final-table set.*bounty set/);
  });

  it("include the bounty set: a KO or PKO session at its bounty is graded, another bounty isn't", () => {
    for (const name of ["Final-table bubble, PKO 2.5 a head", "Early, KO 0.05 a head", "Final table, 9 left, 30bb average, short stack in the big blind, PKO 5 a head"]) expect(blocked(name), name).toBeNull();
    const s = session("Final-table bubble, PKO 2.5 a head");
    expect(s.tournament.bounty).toEqual({ format: "pko", seats: { HJ: 2.5, CO: 2.5, BTN: 2.5, SB: 2.5, BB: 2.5 }, field: 2.5 });
    const other = { ...s.tournament, bounty: { ...s.tournament.bounty!, field: 1 } };
    expect(pfIcmStage(s.players, s.stack, s.ante, other)).toBeNull();
    const ko = { ...s.tournament, bounty: { ...s.tournament.bounty!, format: "ko" as const } };
    expect(pfIcmStage(s.players, s.stack, s.ante, ko)?.name).toBe("Final-table bubble, KO 2.5 a head");
  });

  it("include unequal PKO heads: each seat's own bounty, as stored, and no other", () => {
    const name = "Final table, 6 left, 15bb average, chip leader on the button, PKO 2.5 a head, heads by stack";
    expect(blocked(name)).toBeNull();
    const s = session(name);
    const st = BY_NAME.get(name)!;
    expect(Object.values(s.tournament.bounty!.seats)).toEqual(headsOf(st.stacks, 2.5, "stack", 6));
    // the chip leader's head the biggest, b on average (to the cent)
    expect(s.tournament.bounty!.seats.BTN).toBe(3.75);
    expect(s.tournament.bounty!.field).toBe(2.5);
    const off = { ...s.tournament, bounty: { ...s.tournament.bounty!, seats: { ...s.tournament.bounty!.seats, UTG: 2.5 } } };
    expect(pfIcmStage(s.players, s.stack, s.ante, off)).toBeNull();
    // every head the same is the equal-heads spot, not this one
    const flat = { ...s.tournament, bounty: { ...s.tournament.bounty!, seats: Object.fromEntries(Object.keys(s.tournament.bounty!.seats).map((p) => [p, 2.5])) } };
    expect(pfIcmStage(s.players, s.stack, s.ante, flat)?.name).toBe("Final table, 6 left, 15bb average, chip leader on the button, PKO 2.5 a head");
    for (const n of ["Final-table bubble, PKO 2.5 a head, heads by stack", "Final table, 9 left, 30bb average, short stack in the big blind, PKO 2.5 a head, the short stack's head three times the rest", "Final table, 6 left, 30bb average, equal stacks, PKO 2.5 a head, the button's head three times the rest"]) expect(blocked(n), n).toBeNull();
    expect(session("Final table, 6 left, 30bb average, equal stacks, PKO 2.5 a head, the button's head three times the rest").tournament.bounty!.seats.BTN).toBe(7.5);
    // kept and set up again (draftOf), each seat's head is kept, and a seat's typed bounty must be one
    const again = readDraft(draftOf(s.tournament, s.stack), s.players, s.stack, 250).value!;
    expect(again.bounty).toEqual(s.tournament.bounty);
    const d = stageDraft(st).draft;
    expect(readDraft({ ...d, heads: { ...d.heads, SB: "0" } }, 6, s.stack, 250).problems).toContain("SB's bounty must be more than 0, in the prizes' units");
  });

  it("include mystery bounties: as many envelopes as knockouts to come and as much in them, however it's split", () => {
    const name = "Final table, 9 left, 15bb average, equal stacks, mystery 5 an envelope";
    expect(blocked(name)).toBeNull();
    const s = session(name);
    expect(s.tournament.bounty).toMatchObject({ format: "mystery", envelopes: Array(8).fill(5) });
    // the engine is asked the money and how many: the same 40 in 8 envelopes otherwise split is the same spot
    const split = { ...s.tournament, bounty: { ...s.tournament.bounty!, envelopes: [19, 3, 3, 3, 3, 3, 3, 3] } };
    expect(pfIcmStage(s.players, s.stack, s.ante, split)?.name).toBe(name);
    const fewer = { ...s.tournament, bounty: { ...s.tournament.bounty!, envelopes: Array(7).fill(5) } };
    expect(pfIcmStage(s.players, s.stack, s.ante, fewer)).toBeNull();
    const more = { ...s.tournament, bounty: { ...s.tournament.bounty!, envelopes: [...Array(7).fill(5), 6] } };
    expect(pfIcmStage(s.players, s.stack, s.ante, more)).toBeNull();
    // as Analyze keeps it (the engine's keys) and as Study's form opens it
    expect(pfIcmStage(s.players, s.stack, s.ante, { ...s.tournament, bounty: { format: "mystery", pool: 40, left: 8 } })?.name).toBe(name);
    const st = BY_NAME.get(name)!;
    expect(pfIcmStage(st.players, Math.max(...st.stacks), s.ante, presetGame(st))?.name).toBe(name);
    expect(blocked("Final-table bubble, mystery 2.5 an envelope")).toBeNull();
  });

  it("read the built spots from their runs", () => {
    expect(expandRanges([[0, 2], [5, 6]])).toEqual([0, 1, 2, 5, 6]);
    expect(expandRanges([])).toEqual([]);
  });

  it("include the satellite set and the chip EV set, chip EV asked as one prize", () => {
    expect(blocked("Satellite, 4 seats for 6 left, 15bb average, chip leader on the button")).toBeNull();
    const name = "Final table, 6 left, 20bb average, chip leader on the button, chip EV";
    expect(blocked(name)).toBeNull();
    const s = session(name);
    expect(s.tournament.model).toBe("chips");
    const h = newHand(s.players, s.stack, 0, 7, { ante: s.ante, tournament: s.tournament, pfSolve: true });
    expect(h.pfOptions).toBe(true);
    expect(stateFor(h)).toMatchObject({ pf_play: true, payouts: [1] });
    expect(stateFor({ ...h, shown: 3 }).payouts).toBeUndefined();
    // the same stacks in prize equity aren't the chip EV spot, nor chip EV with a seat's chips changed
    const uneven: TournamentOptions = { model: "chips", stacks: { ...s.tournament.stacks, BB: 19 } };
    expect(pfBlocked(s.players, s.stack, { ante: s.ante, tournament: uneven })).toMatch(/equal stacks only in chip EV, besides the chip EV set/);
  });

  it("cover the final-table set's structures and shapes, each graded", () => {
    for (const name of ["Final table, 9 left, 40bb average, chip leader on the button", "Final table, 5 left, 10bb average, equal stacks, top-heavy payouts", "Final table, 7 left, 30bb average, short stack on the button"]) expect(blocked(name), name).toBeNull();
    expect(FINAL_TABLE_ORIGINAL).toHaveLength(FT_PLAYERS.length * FT_DEPTHS.length * (FT_SHAPES.length * FT_PAY_KEYS.length + FT_MORE_SHAPES.length));
    // the wide set: every structure, players, depth and shape (2n + 3 at n left, 3 heads-up), each once
    const shapes = FT_WIDE_PLAYERS.reduce((a, n) => a + ftShapes(n).length, 0);
    expect(FINAL_TABLE_SET).toHaveLength(FT_PAY_KEYS.length * FT_WIDE_DEPTHS.length * shapes);
    expect(new Set(FINAL_TABLE_SET.map((p) => p.name)).size).toBe(FINAL_TABLE_SET.length);
    expect(ftShapes(6)).toHaveLength(15);
    expect(finalTableStacks(6, 20, "leader@UTG")).toEqual([40, 16, 16, 16, 16, 16]);
    expect(finalTableStacks(6, 20, "short@CO")).toEqual([22.4, 22.4, 8, 22.4, 22.4, 22.4]);
    expect(finalTableStacks(5, 10, "ladder_down")).toEqual([16, 13, 10, 7, 4]);
    expect(finalTableStacks(5, 10, "ladder_up")).toEqual([4, 7, 10, 13, 16]);
    // heads-up the small blind is the button
    expect(finalTableStacks(2, 20, "short_btn")).toEqual([8, 32]);
    expect(finalTableStacks(2, 20, "short")).toEqual([32, 8]);
    for (const name of ["Final table, 2 left, 50bb average, short stack on the button, flat payouts", "Final table, 8 left, 25bb average, chip leader at UTG1", "Final table, 4 left, 15bb average, stacks rising from the first seat to the big blind, standard payouts"]) expect(blocked(name), name).toBeNull();
    // the shapes: one seat twice the average or 0.4 of it, the rest sharing what's left (to 0.1bb, down)
    expect(finalTableStacks(6, 20, "leader")).toEqual([16, 16, 16, 40, 16, 16]);
    expect(finalTableStacks(6, 20, "leader_bb")).toEqual([16, 16, 16, 16, 16, 40]);
    expect(finalTableStacks(6, 20, "short_btn")).toEqual([22.4, 22.4, 22.4, 8, 22.4, 22.4]);
    expect(finalTableStacks(3, 15, "short")).toEqual([19.5, 19.5, 6]);
    expect(finalTableStacks(4, 10, "equal")).toEqual([10, 10, 10, 10]);
  });

  it("send a spin, one prize, as the stored cash game it is, and refuse chip EV with unequal stacks", () => {
    const spin = session("Spin, 3 players");
    expect(spin.tournament.model).toBe("chips");
    expect(pfBlocked(spin.players, spin.stack, { ante: spin.ante, tournament: spin.tournament })).toBeNull();
    const h = newHand(spin.players, spin.stack, 0, 7, { ante: spin.ante, tournament: spin.tournament });
    expect(pfState(h).payouts).toBeUndefined();
    const uneven: TournamentOptions = { model: "chips", stacks: { BTN: 25, SB: 20, BB: 25 } };
    expect(pfBlocked(3, 25, { tournament: uneven })).toMatch(/equal stacks only in chip EV/);
  });
});

describe("a stored preset's preflop, played on the solve's tree", () => {
  const NODES = nodes as unknown as Record<"first" | "opened", AdvisorResponse>;
  const CHART_P: Provenance = { source: "charts", approximate: true, mode: "quick", transport: "worker", solverVersion: "1", partial: false, receivedAt: 0 };
  const ctx = { mode: "fast" as const, transport: "worker" as const, solverVersion: "1", partial: false, now: 1 };
  // the chart's buttons first in at a short stack: no jam beside its open, and its open isn't the tree's size
  const CHART: AdvisorResponse = { street: "preflop", pot_bb: 1.5, actions: [{ action: "raise", freq: 0.4, amount_bb: 2.2 }, { action: "fold", freq: 0.6 }] };

  it("is a session of a stored preset graded by the solve, and only that: the opponents are asked for its moves preflop", () => {
    const s = session("Sit & go bubble");
    const h = newHand(s.players, s.stack, 0, 7, { ante: s.ante, tournament: s.tournament, pfSolve: true });
    expect(h.pfOptions).toBe(true);
    expect(stateFor(h).pf_play).toBe(true);
    expect(stateFor({ ...h, shown: 3 }).pf_play).toBeUndefined();
    expect(newHand(s.players, s.stack, 0, 7, { ante: s.ante, tournament: s.tournament }).pfOptions).toBeUndefined();
    expect(newHand(6, 100, 0, 7, { pfSolve: true }).pfOptions).toBeUndefined();
    const spin = session("Spin, 3 players");
    expect(newHand(spin.players, spin.stack, 0, 7, { ante: spin.ante, tournament: spin.tournament, pfSolve: true }).pfOptions).toBeUndefined();
  });

  it("offers the solve's own options where it reads the spot, and grades them all by EV", () => {
    const base = newHand(6, 100, 0, 7, { pfSolve: true });
    const h: PracticeHand = { ...base, hero: "UTG", hands: { ...base.hands, UTG: ["Ah", "Kd"] }, pfOptions: true };
    const held: HeldAnswer = { data: CHART, provenance: CHART_P, pf: { data: NODES.first, provenance: provenanceOf(NODES.first, ctx) } };
    expect(optionsAt(h, held).map((a) => [a.action, a.amount_bb])).toEqual(NODES.first.actions!.map((a) => [a.action, a.amount_bb ?? undefined]));
    const on = gradedOn(h, held);
    expect(on.pfWhy).toBeUndefined();
    expect(on.provenance.source).toBe("preflop-solve");
    const r = decide(h, on.data, 0, on.provenance);
    if ("error" in r) throw new Error(r.error);
    expect(r.decision.grade!.byEv).toBe(true);
    // without it, the chart's 2.2bb is no option of the solve's
    expect(gradedOn({ ...h, pfOptions: undefined }, held).pfWhy).toMatch(/options aren't yours/);
  });

  it("takes a jam no one left can call as the tree plays it, to the deepest stack, the rest counted apart", () => {
    const s = session("Sit & go bubble");
    let h = newHand(s.players, s.stack, 0, 7, { ante: s.ante, tournament: s.tournament, pfSolve: true });
    h = { ...h, hero: "BB", hands: { ...h.hands, BB: ["Ah", "Kd"] } };
    for (const m of [{ pos: "CO", action: "all-in" }, { pos: "BTN", action: "fold" }, { pos: "SB", action: "fold" }] as const) h = withVillain(h, m);
    // CO's 23.75bb jam, played on the tree to the big blind's 17.75 (its node: scripts/engine/test_pf_icm_stored.py)
    const node = { ...NODES.first, actor: "BB", pot_bb: 20.25, uncalled_bb: 6, to_call_bb: 16.75 };
    const held = (data: AdvisorResponse): HeldAnswer => ({ data: CHART, provenance: CHART_P, pf: { data, provenance: provenanceOf(data, ctx) } });
    expect(gradedOn(h, held(node)).pfWhy).toBeUndefined();
    expect(gradedOn(h, held({ ...node, uncalled_bb: undefined })).pfWhy).toMatch(/chips in aren't/);
  });

  it("still refuses a node that isn't the spot: other chips in", () => {
    const base = newHand(6, 100, 0, 7, { pfSolve: true });
    const h: PracticeHand = { ...base, hero: "UTG", hands: { ...base.hands, UTG: ["Ah", "Kd"] }, pfOptions: true };
    const off = { ...NODES.first, pot_bb: 2.5 };
    expect(gradedOn(h, { data: CHART, provenance: CHART_P, pf: { data: off, provenance: provenanceOf(off, ctx) } }).pfWhy).toMatch(/chips in aren't/);
  });
});
