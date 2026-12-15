// A Practice setup as a link: what comes back is what went in, and a link from anywhere that makes no sense starts nothing.
import { describe, expect, it } from "vitest";
import { REAL_TABLES } from "@/features/tournaments/realTables";
import { linkSetup, readSetupLink, realTableLink, SETUP_PARAMS, setupLink, setupLinkKey, setupLinkName, type LinkSetup } from "./setupLink";

const LINK: LinkSetup = { play: "srp", seat: "BTN", players: 6, stack: 100 };
const read = (q: Record<string, string>) => readSetupLink(new URLSearchParams(q));
const query = (l: string) => new URL(l, "http://x").searchParams;

describe("a setup link", () => {
  it("reads back as the setup it was made from", () => {
    expect(readSetupLink(query(setupLink(LINK)))).toEqual(linkSetup(LINK));
    expect(linkSetup(LINK)).toMatchObject({ players: 6, stack: 100, opts: { seat: "BTN", pot: "srp", preflopOnly: false } });
    expect(linkSetup({ ...LINK, play: "preflop" })?.opts).toMatchObject({ preflopOnly: true, pot: null });
    expect(linkSetup({ ...LINK, play: "full", seat: "moves" })?.opts).toMatchObject({ seat: "moves", preflopOnly: false, pot: null });
  });

  it("grades preflop by the preflop solve where the game is stored, as a new session does, and by the charts elsewhere", () => {
    expect(linkSetup({ ...LINK, play: "full" })?.opts).toMatchObject({ pfSolve: true });
    expect(linkSetup({ ...LINK, play: "preflop", players: 3, stack: 40 })?.opts).toMatchObject({ pfSolve: true });
    // (no stored solve at 7 players and 90bb, and a pot drill has no preflop of yours to grade)
    expect(linkSetup({ ...LINK, play: "full", players: 7, stack: 90, seat: "moves" })?.opts).not.toHaveProperty("pfSolve");
    expect(linkSetup({ ...LINK, play: "full", stack: 90 })?.opts).not.toHaveProperty("pfSolve");
    expect(linkSetup(LINK)?.opts).not.toHaveProperty("pfSolve");
  });

  it("carries a pot drill's hand filter", () => {
    const l = { ...LINK, hand: "m:top_tk" };
    expect(readSetupLink(query(setupLink(l)))?.opts).toMatchObject({ pot: "srp", hand: "m:top_tk" });
    expect(setupLink(LINK)).not.toContain("hand");
    expect(linkSetup(LINK)?.opts).not.toHaveProperty("hand");
    expect(setupLinkKey(query(setupLink(l)))).toContain("hand=m%3Atop_tk");
    expect(SETUP_PARAMS).toContain("hand");
  });

  it("carries how the decisions are put to you, and an older link says nothing of it", () => {
    const l = { ...LINK, rng: "low" as const, answer: "freq" as const, clock: 15 as const };
    expect(readSetupLink(query(setupLink(l)))?.opts).toMatchObject({ pot: "srp", rng: "low", answer: "freq", clock: 15 });
    expect(setupLinkKey(query(setupLink(l)))).toContain("rng=low");
    expect(setupLink(LINK)).not.toContain("rng");
    expect(linkSetup(LINK)?.opts).not.toHaveProperty("rng");
  });

  it.each([
    ["a random number that isn't one the form has", { play: "srp", seat: "BTN", players: "6", stack: "100", rng: "sideways" }],
    ["a time limit the form hasn't got", { play: "srp", seat: "BTN", players: "6", stack: "100", clock: "3" }],
    ["a way to answer that isn't one", { play: "srp", seat: "BTN", players: "6", stack: "100", answer: "essay" }],
    ["a hand that isn't one", { play: "srp", seat: "BTN", players: "6", stack: "100", hand: "m:nonsense" }],
    ["a hand with no pot drill", { play: "full", seat: "BTN", players: "6", stack: "100", hand: "m:set" }],
    ["a blank hand", { play: "srp", seat: "BTN", players: "6", stack: "100", hand: "" }],
    ["a play that isn't one", { play: "__proto__", seat: "BTN", players: "6", stack: "100" }],
    ["a seat not at the table", { play: "srp", seat: "UTG1", players: "6", stack: "100" }],
    ["no table", { play: "srp", seat: "BTN", players: "1", stack: "100" }],
    ["a table too big", { play: "srp", seat: "BTN", players: "99", stack: "100" }],
    ["half a player", { play: "srp", seat: "BTN", players: "5.5", stack: "100" }],
    ["a stack that isn't a number", { play: "srp", seat: "BTN", players: "6", stack: "lots" }],
    ["a negative stack", { play: "srp", seat: "BTN", players: "6", stack: "-5" }],
    ["half the link", { play: "srp" }],
  ])("starts nothing from %s", (_, q) => {
    expect(read(q)).toBeNull();
  });

  it("stands still in an address while nothing about it moves, and is no link without a play", () => {
    const link = setupLink({ ...LINK, hand: "m:set", rng: "low", answer: "freq", clock: 7, close: 2 });
    const a = new URLSearchParams(`${query(link)}&other=1`);
    const b = new URLSearchParams(`${query(link)}&other=2`);
    expect(setupLinkKey(a)).toBe(setupLinkKey(b));
    expect(setupLinkKey(new URLSearchParams("seat=BTN"))).toBeNull();
    expect(SETUP_PARAMS.filter((k) => !a.has(k))).toEqual(["table"]);
  });

  it("names a real final table, whose stacks, ante and prizes are Lizard's record's, graded by its stored solve", () => {
    const link = query(realTableLink("wsop-main-2024"));
    const s = readSetupLink(link)!;
    expect(s).toMatchObject({ players: 9, stack: 89.81, opts: { seat: "moves", ante: 0.11, tournament: { model: "icm", payouts: [10e6, 6e6, 4e6, 3e6, 2.5e6, 2e6, 1.5e6, 1.25e6, 1e6] } } });
    expect(s.opts.tournament!.stacks).toEqual({ UTG: 58.88, UTG1: 52.25, UTG2: 89.81, LJ: 16.69, HJ: 11.44, CO: 42.06, BTN: 33.06, SB: 15.94, BB: 59.13 });
    expect(setupLinkName(link)).toBe("WSOP Main Event 2024, 9 left");
    expect(new URLSearchParams(setupLinkKey(link)!).get("table")).toBe("wsop-main-2024");
    // every one can be dealt
    for (const t of REAL_TABLES) expect(readSetupLink(query(realTableLink(t.id))), t.id).toMatchObject({ players: t.seats.length });
    expect(read({ play: "table", table: "nonsense" })).toBeNull();
    expect(read({ play: "table" })).toBeNull();
    expect(setupLinkName(query(setupLink(LINK)))).toBeUndefined();
  });
});
