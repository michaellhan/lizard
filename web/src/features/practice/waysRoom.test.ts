// The Room with the setup's ways on (ways.ts): what each adds to a decision and to the session, and that the answer's grade
// is what it was without it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdvisorResponse, AdvisorState, PlayMove } from "@/solver/protocol";
import type { Provenance, SolveResult } from "@/solver/types";
import { useSettings } from "@/state/settings";
import { keptTables } from "./keep";
import { regraded } from "./recheck";
import { Room, type RoomClient, type RoomOptions } from "./room";
import { freshSession, setupKey, toRecord } from "./session";
import type { SessionOptions } from "./practice";
import { pointedAt, rollAt } from "./ways";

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
    { action: "bet 33%", freq: 0.6, ev_bb: 2.2, amount_bb: 1.5 },
  ],
};
const OPTS: SessionOptions = { seat: "moves", preflopOnly: false, pot: null, ante: 0, straddle: false, carry: false, sizes: null, rake: 0, rakeCap: 0 };

/** A solver that answers at once: your spot by its street, and an opponent calls preflop, checks, and folds to a bet. */
function client(answer: (s: AdvisorState) => AdvisorResponse = (s) => (s.board ? FLOP : CHART)) {
  const c: RoomClient = {
    solve: async ({ state }) => ({ data: answer(state), provenance: prov(state.board ? "live" : "charts") }) as SolveResult,
    play: async (state, p) => {
      const open = ((state.river ?? state.turn ?? state.flop ?? []) as unknown[]).length;
      const action: PlayMove["action"] = !state.board ? "call" : open ? "fold" : "check";
      return { data: { pos: p.seat, action, name: action, freq: 1 }, provenance: prov("live") } as SolveResult<PlayMove>;
    },
    transport: { kind: "worker" },
    stopCost: () => "cheap",
  };
  return c;
}

const flush = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
let rooms: Room[] = [];
async function play(opts: Partial<SessionOptions>, o: RoomOptions & { players?: number; answer?: (s: AdvisorState) => AdvisorResponse } = {}) {
  const room = new Room({ pace: 0, now: () => Date.now(), persist: false, seedOf: (n) => n + 1, readIndex: async () => null, recheck: false, askAhead: false, ...o });
  rooms.push(room);
  const c = client(o.answer);
  room.setSolver(async () => c);
  room.startSession(o.players ?? 2, 100, { ...OPTS, ...opts });
  room.start();
  await flush();
  return room;
}
const at = (room: Room, i = 0) => room.snapshot().tables[i]!;

beforeEach(() => {
  vi.useFakeTimers();
  useSettings.setState({ practiceSpot: "any", keepHands: false });
});
afterEach(() => {
  for (const r of rooms) r.stop();
  rooms = [];
  vi.useRealTimers();
  useSettings.setState({ mode: "fast", practiceSpot: null });
});

describe("the random number in a session", () => {
  it("goes with each decision, and leaves the grade as it is without one", async () => {
    const [plain, rolled] = [await play({}), await play({ rng: "high" })];
    for (const room of [plain, rolled]) {
      const n = rollAt(at(room).hand);
      room.choose(2);
      await flush();
      room.choose(0);
      await flush();
      expect(at(room).hand.decisions.length).toBe(2);
      if (room === rolled) expect(at(room).hand.decisions[0]!.roll).toEqual({ n, to: "high" });
    }
    const [a, b] = [plain, rolled].map((r) => at(r).hand.decisions);
    expect(b!.map((d) => d.grade)).toEqual(a!.map((d) => d.grade));
    expect(a!.every((d) => d.roll === undefined)).toBe(true);
    expect(rolled.snapshot().session.score).toEqual(plain.snapshot().session.score);
    const hits = b!.filter((d) => d.mix[pointedAt(d.mix, d.roll!)]!.action === d.chose).length;
    expect(rolled.snapshot().session.rolls).toEqual({ n: 2, hit: hits });
    expect(plain.snapshot().session.rolls).toBeUndefined();
    expect(toRecord(rolled.snapshot().session).meta).toMatchObject({ rng: "high", rolls: { n: 2, hit: hits } });
  });

  it("isn't counted for a decision made after Reveal, which has no grade", async () => {
    const room = await play({ rng: "low" });
    room.reveal();
    room.choose(2);
    expect(at(room).last).toMatchObject({ revealed: true, grade: null, roll: { to: "low" } });
    expect(room.snapshot().session.rolls).toBeUndefined();
  });

  it("comes back with a kept session, and a setup kept before there was one is the same setup", async () => {
    const room = await play({ rng: "high" });
    room.choose(2);
    await flush();
    const { session } = room.snapshot();
    const doc = (s: unknown) => JSON.parse(JSON.stringify({ v: 1, n: 2, focus: 0, session: s, tables: [{ hand: at(room).hand, stats: at(room).stats, last: at(room).last, lastHand: null }, null, null, null] })) as Record<string, unknown>;
    const back = keptTables(doc(session));
    expect(back?.session.rolls).toEqual(session.rolls);
    expect(back?.tables[0]?.hand?.decisions[0]?.roll).toEqual(at(room).hand.decisions[0]!.roll);
    expect(keptTables(doc({ ...session, opts: { ...session.opts, rng: "sideways" } }))).toBeNull();
    const { rolls: _, ...old } = { ...session, opts: OPTS };
    void _;
    expect(keptTables(doc(old))?.session.opts).toEqual(OPTS);
    expect(setupKey(2, 100, { ...OPTS, rng: undefined })).toBe(setupKey(2, 100, OPTS));
    expect(setupKey(2, 100, { ...OPTS, rng: "low" })).not.toBe(setupKey(2, 100, OPTS));
    expect(freshSession(2, 100, OPTS).rolls).toBeUndefined();
  });

  it("stays with a decision re-checked at Fast", async () => {
    const room = await play({ rng: "high" });
    room.choose(2);
    await flush();
    const before = at(room).hand;
    room.choose(0);
    const d = at(room).last!;
    const out = regraded(before, d, { ...FLOP, actions: [{ action: "check", freq: 1, ev_bb: 3 }, { ...FLOP.actions![1]!, freq: 0 }] }, { ...prov("live"), mode: "fast" });
    expect("decision" in out && out.decision.roll).toEqual(d.roll);
  });
});
