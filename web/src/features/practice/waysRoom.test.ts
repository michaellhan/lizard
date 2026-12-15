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
import { drawnAt, HUNT_MAX, HUNT_PAUSE, pointedAt, rollAt } from "./ways";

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
      const open = [state.flop, state.turn, state.river].filter((x) => Array.isArray(x) && x.length).length;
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

describe("answering by frequency in a session", () => {
  it("scores your mix, plays a move drawn from it, and grades nothing", async () => {
    const room = await play({ answer: "freq" });
    const n = rollAt(at(room).hand);
    room.answerMix([0.2, 0.3, 0.5]);
    await flush();
    const d = at(room).hand.decisions[0]!;
    expect(d).toMatchObject({ grade: null, provenance: { source: "charts" }, answered: { f: [0.2, 0.3, 0.5], n, score: 80 } });
    expect(d.answered).not.toHaveProperty("loss");
    expect(d.chose).toBe(CHART.actions![drawnAt([0.2, 0.3, 0.5], d.mix, { n, to: "high" })]!.action.replace("raise 2.5", "raise 2.5bb"));
    const { session } = room.snapshot();
    expect(session.score.n).toBe(0);
    expect(session.sources).toEqual({});
    expect(session.review).toEqual([]);
    expect(session.mixes).toEqual({ charts: { n: 1, score: 80, ne: 0, loss: 0, lossPct: 0 } });
    expect(toRecord(session)).toMatchObject({ decisions: 0, meta: { answer: "freq", mixes: session.mixes } });
  });

  it("gives up EV by how often the worse action is taken, where the answer has EVs", async () => {
    const room = await play({ answer: "freq" });
    room.answerMix([0, 0, 1]);
    await flush();
    room.answerMix([1, 0]);
    const d = at(room).last!;
    expect(d.answered).toMatchObject({ f: [1, 0], score: 40 });
    expect(d.answered!.loss).toBeCloseTo(0.2, 9);
    expect(room.snapshot().session.mixes).toMatchObject({ live: { n: 1, ne: 1 }, charts: { n: 1 } });
  });

  it("takes only shares that add up, only where it was asked for, and only at one table", async () => {
    const room = await play({ answer: "freq" });
    for (const f of [[1, 0], [0.5, 0.2, 0.2], [2, -1, 0]]) room.answerMix(f);
    expect(at(room).hand.decisions).toEqual([]);
    const plain = await play({});
    plain.answerMix([0, 0, 1]);
    expect(at(plain).hand.decisions).toEqual([]);
    room.setTables(2);
    await flush(1000);
    room.answerMix([0, 0, 1]);
    expect(room.snapshot().tables.flatMap((t) => t.hand.decisions)).toEqual([]);
    room.choose(2);
    expect(room.snapshot().session.score.n).toBe(1);
  });

  it("after Reveal is kept unscored", async () => {
    const room = await play({ answer: "freq" });
    room.reveal();
    room.answerMix([0, 0, 1]);
    expect(at(room).last).toMatchObject({ revealed: true, grade: null, answered: { f: [0, 0, 1] } });
    expect(at(room).last!.answered).not.toHaveProperty("score");
    expect(room.snapshot().session).not.toHaveProperty("mixes");
    expect(room.snapshot().session.revealed).toBe(1);
  });

  it("comes back with a kept session, and one that makes no sense doesn't", async () => {
    const room = await play({ answer: "freq" });
    room.answerMix([0, 0, 1]);
    await flush();
    const { session } = room.snapshot();
    const doc = (s: unknown, h: unknown = at(room).hand) => JSON.parse(JSON.stringify({ v: 1, n: 2, focus: 0, session: s, tables: [{ hand: h, stats: at(room).stats, last: at(room).last, lastHand: null }, null, null, null] })) as Record<string, unknown>;
    const back = keptTables(doc(session));
    expect(back?.session.mixes).toEqual(session.mixes);
    expect(back?.tables[0]?.hand?.decisions[0]?.answered).toEqual(at(room).hand.decisions[0]!.answered);
    const { hand } = at(room);
    const d = hand.decisions[0]!;
    expect(keptTables(doc(session, { ...hand, decisions: [{ ...d, answered: { ...d.answered!, f: [1] } }] }))?.tables[0]?.hand ?? null).toBeNull();
    expect(keptTables(doc({ ...session, mixes: { stars: session.mixes!.charts } }))).toBeNull();
  });
});

describe("the time limit in a session", () => {
  const visible = (v: "visible" | "hidden") => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(v);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  afterEach(() => vi.restoreAllMocks());

  it("folds to a bet and checks where it's free, ungraded, and counts only as out of time", async () => {
    const room = await play({ clock: 7 });
    expect(room.snapshot().clock).toEqual({ limit: 7, running: true, halted: false });
    await flush(6900);
    expect(room.clockLeft()).toBe(100);
    expect(at(room).hand.decisions).toEqual([]);
    room.choose(2);
    await flush();
    // (the flop, checked to you: a new clock)
    expect(room.clockLeft()).toBe(7000);
    await flush(7000);
    const d = at(room).hand.decisions[1]!;
    expect(d).toMatchObject({ chose: "check", grade: null, timedOut: true, provenance: { source: "live" } });
    expect(d).not.toHaveProperty("basis");
    const { session } = room.snapshot();
    expect(session.timeouts).toBe(1);
    expect(session.score.n).toBe(1);
    expect(session.review.length).toBe(1);
    expect(session.sources).toEqual({ charts: 1 });
    expect(toRecord(session)).toMatchObject({ decisions: 1, meta: { clock: 7, timeouts: 1 } });
    expect(Object.values(session.cells ?? {}).reduce((n, c) => n + c.n, 0)).toBe(1);
  });

  it("folds preflop, and stops after two in a row until you act", async () => {
    const room = await play({ clock: 7 }, { players: 2 });
    await flush(7000);
    expect(at(room).hand.result).toMatchObject({ folded: true });
    expect(at(room).last).toMatchObject({ chose: "fold", timedOut: true });
    // (Next hand is yours to press, so it's you acting)
    room.nextHand();
    await flush();
    expect(room.snapshot().clock).toMatchObject({ halted: false });

    const two = await play({ clock: 7 }, { tables: 2, pause: 0, guard: 0 });
    await flush(7000);
    await flush(7000);
    expect(two.snapshot().clock).toEqual({ limit: 7, running: false, halted: true });
    const n = two.snapshot().session.timeouts;
    expect(n).toBe(2);
    await flush(60_000);
    expect(two.snapshot().session.timeouts).toBe(n);
    two.choose(2);
    await flush();
    expect(two.snapshot().clock).toMatchObject({ running: true, halted: false });
  });

  it("waits while the page is hidden, its tab isn't shown or something is over the table, and keeps the time used", async () => {
    const room = await play({ clock: 15 });
    await flush(5000);
    visible("hidden");
    await flush(60_000);
    expect(room.clockLeft()).toBe(10_000);
    visible("visible");
    await flush(1000);
    room.setActive(false);
    await flush(60_000);
    room.setActive(true);
    await flush(1000);
    room.setOver("retry", true);
    expect(room.snapshot().clock).toMatchObject({ running: false, halted: false });
    await flush(60_000);
    room.setOver("retry", false);
    expect(room.clockLeft()).toBe(8000);
    await flush(8000);
    expect(room.snapshot().session.timeouts).toBe(1);
  });

  it("stops at Reveal, and isn't there with no limit", async () => {
    const room = await play({ clock: 7 });
    room.reveal();
    expect(room.snapshot().clock).toMatchObject({ running: false });
    await flush(60_000);
    expect(at(room).hand.decisions).toEqual([]);
    const plain = await play({});
    expect(plain.snapshot().clock).toBeNull();
    expect(plain.clockLeft()).toBeNull();
    await flush(600_000);
    expect(at(plain).hand.decisions).toEqual([]);
  });

  it("runs above one table only at the one in front, each keeping what it used", async () => {
    const room = await play({ clock: 7 }, { tables: 2, pause: 0, guard: 0 });
    await flush(3000);
    const was = room.snapshot().focus;
    room.skip();
    await flush();
    expect(room.snapshot().focus).not.toBe(was);
    expect(room.clockLeft()).toBe(7000);
    await flush(1000);
    room.pick(was);
    expect(room.clockLeft()).toBe(4000);
  });

  it("comes back with a kept session", async () => {
    const room = await play({ clock: 7 });
    room.choose(2);
    await flush();
    await flush(7000);
    const { session } = room.snapshot();
    const doc = JSON.parse(JSON.stringify({ v: 1, n: 2, focus: 0, session, tables: [{ hand: at(room).hand, stats: at(room).stats, last: at(room).last, lastHand: null }, null, null, null] })) as unknown;
    const back = keptTables(doc);
    expect(back?.session.timeouts).toBe(1);
    expect(back?.tables[0]?.hand?.decisions[1]).toMatchObject({ timedOut: true, grade: null });
  });
});

describe("only close decisions in a session", () => {
  // (preflop's chart plays call 20%: close; the flop's two EVs are 0.2 bb apart in 5 bb, 4%)
  const clear = (s: AdvisorState) => (s.board ? FLOP : { ...CHART, actions: [{ action: "fold", freq: 0.02 }, { action: "call", freq: 0.03 }, { action: "raise 2.5", freq: 0.95, amount_bb: 2.5 }] });
  const visible = (v: "visible" | "hidden") => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(v);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  afterEach(() => vi.restoreAllMocks());

  it("stops at a close one and plays the answer's best at any other, which is in no grade or total", async () => {
    const room = await play({ close: 2 });
    expect(at(room)).toMatchObject({ passing: false, stalled: false, answer: { data: CHART } });
    room.choose(2);
    await flush();
    const h = at(room).hand;
    expect(h.decisions.map((d) => [d.street, d.chose, !!d.auto])).toEqual([
      ["preflop", "raise 2.5", false],
      ["flop", "bet 33%", true],
    ]);
    expect(h.decisions[1]).toMatchObject({ grade: null, provenance: { source: "live" } });
    expect(h.result).toMatchObject({ folded: false });
    const { session } = room.snapshot();
    expect(session).toMatchObject({ hands: 1, auto: 1, sources: { charts: 1 } });
    expect(session.passed).toBeUndefined();
    expect(session.score.n).toBe(1);
    expect(session.review.length).toBe(1);
    expect(toRecord(session)).toMatchObject({ decisions: 1, meta: { close: 2, auto: 1 } });
    // (a hand of yours waits at its end as any does)
    await flush(5000);
    expect(at(room).hand.n).toBe(h.n);
  });

  it("puts the same decision to you where what counts as close is wider", async () => {
    const room = await play({ close: 5 });
    room.choose(2);
    await flush();
    expect(at(room)).toMatchObject({ passing: false, answer: { data: FLOP } });
    room.choose(0);
    await flush();
    expect(at(room).hand.decisions.every((d) => !d.auto && d.grade)).toBe(true);
    expect(room.snapshot().session.auto).toBeUndefined();
  });

  it("goes past hands with nothing close uncounted, and waits after a run of them", async () => {
    const room = await play({ close: 2 }, { answer: clear });
    expect(at(room)).toMatchObject({ passing: true, stalled: false, answer: null });
    expect(at(room).hand.n).toBe(0);
    await flush(HUNT_PAUSE);
    expect(at(room).hand.n).toBe(1);
    await flush(HUNT_PAUSE * HUNT_MAX * 2);
    expect(at(room)).toMatchObject({ passing: false, stalled: true });
    const { session } = room.snapshot();
    expect(session).toMatchObject({ hands: 0, passed: HUNT_MAX, net: 0 });
    expect(session.auto).toBeGreaterThanOrEqual(HUNT_MAX);
    expect(session.score.n).toBe(0);
    expect(session.review).toEqual([]);
    expect(at(room).lastHand).toBeNull();
    // (Next hand looks on)
    room.nextHand();
    await flush();
    expect(at(room)).toMatchObject({ passing: true, stalled: false });
  });

  it("goes on only while the page is there to see it", async () => {
    const room = await play({ close: 2 }, { answer: clear });
    visible("hidden");
    await flush(HUNT_PAUSE * 10);
    const n = at(room).hand.n;
    await flush(HUNT_PAUSE * 10);
    expect(at(room).hand.n).toBe(n);
    visible("visible");
    await flush(HUNT_PAUSE * 2);
    expect(at(room).hand.n).toBeGreaterThan(n);
  });

  it("looks for one above one table too, each table by itself", async () => {
    const room = await play({ close: 2 }, { tables: 2, pause: 0, guard: 0 });
    expect(room.snapshot().tables.slice(0, 2).map((t) => [t.passing, !!t.answer])).toEqual([
      [false, true],
      [false, true],
    ]);
    const none = await play({ close: 2 }, { tables: 2, pause: 0, guard: 0, answer: clear });
    await flush(HUNT_PAUSE * HUNT_MAX * 2);
    expect(none.snapshot().tables.slice(0, 2).every((t) => t.stalled)).toBe(true);
    expect(none.snapshot().session).toMatchObject({ hands: 0, passed: 2 * HUNT_MAX });
    none.dealFinished();
    await flush();
    expect(none.snapshot().tables.slice(0, 2).some((t) => t.stalled)).toBe(false);
  });

  it("runs the clock only at a decision that's yours", async () => {
    const room = await play({ close: 2, clock: 7 }, { answer: clear });
    expect(room.snapshot().clock).toMatchObject({ running: false });
    const mine = await play({ close: 2, clock: 7 });
    expect(mine.snapshot().clock).toMatchObject({ running: true });
    await flush(7000);
    expect(mine.snapshot().session).toMatchObject({ timeouts: 1, hands: 1 });
  });

  it("comes back with a kept session", async () => {
    const room = await play({ close: 2 });
    room.choose(2);
    await flush();
    const { session } = room.snapshot();
    const doc = (s: unknown) => JSON.parse(JSON.stringify({ v: 1, n: 2, focus: 0, session: s, tables: [{ hand: at(room).hand, stats: at(room).stats, last: at(room).last, lastHand: null }, null, null, null] })) as unknown;
    const back = keptTables(doc({ ...session, passed: 3 }));
    expect(back?.session).toMatchObject({ auto: 1, passed: 3, opts: { close: 2 } });
    expect(back?.tables[0]?.hand?.decisions[1]).toMatchObject({ auto: true, grade: null });
    expect(keptTables(doc({ ...session, passed: "3" }))).toBeNull();
  });
});
