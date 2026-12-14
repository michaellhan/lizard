import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fileTableWords, readTableFile } from "./tournamentFile";

const HH = (f: string) => readFileSync(join(process.cwd(), "..", "solver", "tests", "data", "hh", f), "utf8");

// A PokerStars PKO table, three hands: a bust in the first (45th), a grown bounty, and a bust in the last (40th).
const hand = (no: number, seats: string[], body: string[]) =>
  [
    `PokerStars Hand #25200000000${no}: Tournament #3800000000, $4.40+$4.40+$1.20 USD Hold'em No Limit - Level IV (50/100) - 2024/10/02 12:0${no}:00 ET`,
    "Table '3800000000 3' 6-max Seat #1 is the button",
    ...seats,
    ...body,
  ].join("\n");
const STARS_PKO = [
  hand(1, ["Seat 1: alpha (2500 in chips, $4.40 bounty)", "Seat 2: beta (3000 in chips, $4.40 bounty)", "Seat 3: Hero (5000 in chips, $4.40 bounty)", "Seat 4: gone (500 in chips, $4.40 bounty)"], [
    "beta: posts small blind 50",
    "Hero: posts big blind 100",
    "*** HOLE CARDS ***",
    "Dealt to Hero [Ah Kh]",
    "gone: raises 400 to 500 and is all-in",
    "alpha: calls 500",
    "beta: folds",
    "Hero: folds",
    "*** FLOP *** [2c 7d 9h]",
    "*** TURN *** [2c 7d 9h] [Js]",
    "*** RIVER *** [2c 7d 9h Js] [Qd]",
    "*** SHOW DOWN ***",
    "gone: shows [5c 5d]",
    "alpha: shows [Ac Qc]",
    "alpha collected 1150 from pot",
    "alpha wins $2.20 for eliminating gone and their own bounty increases by $2.20 to $6.60",
    "gone finished the tournament in 45th place",
    "*** SUMMARY ***",
  ]),
  hand(2, ["Seat 1: alpha (3150 in chips, $6.60 bounty)", "Seat 2: beta (2950 in chips, $4.40 bounty)", "Seat 3: Hero (4900 in chips, $4.40 bounty)"], [
    "beta: posts small blind 50",
    "Hero: posts big blind 100",
    "*** HOLE CARDS ***",
    "Dealt to Hero [7h 2c]",
    "alpha: raises 2950 to 3050 and is all-in",
    "beta: calls 2900 and is all-in",
    "Hero: folds",
    "*** FLOP *** [2d 8d 9s]",
    "*** TURN *** [2d 8d 9s] [Th]",
    "*** RIVER *** [2d 8d 9s Th] [3c]",
    "*** SHOW DOWN ***",
    "alpha: shows [Kc Kd]",
    "beta: shows [Qs Qh]",
    "alpha collected 6000 from pot",
    "alpha wins $2.20 for eliminating beta and their own bounty increases by $2.20 to $8.80",
    "beta finished the tournament in 40th place",
    "*** SUMMARY ***",
  ]),
].join("\n\n\n");

describe("a tournament hand history read for its table", () => {
  it("reads the last hand's seats in bb, the ante and each seat's bounty as PokerStars writes it", () => {
    const t = readTableFile(HH("stars_bounty_allin.txt"))!;
    expect(t.players).toBe(5);
    expect(t.hand).toBe(1);
    expect(t.bb).toBe(100);
    expect(t.ante).toBeCloseTo(0.12, 6);
    expect(Object.values(t.stacks).sort((a, b) => a - b)).toEqual([25, 40, 50, 60, 102.5]);
    expect(Object.values(t.bounties!).sort()).toEqual([4.4, 4.4, 4.4, 4.4, 8.8]);
    expect(t.pko).toBeUndefined();
    expect(t.left).toBeUndefined();
    expect(fileTableWords(t)).toMatch(/Not in the file: how many players are left, the other tables' stacks, the payouts, whether the bounties are KO or PKO$/);
  });

  it("takes the file's last hand, bounds the players left by the busts at the table, and sees a PKO by a bounty grown", () => {
    const t = readTableFile(STARS_PKO)!;
    expect([t.hand, t.hands, t.players]).toEqual([2, 2, 3]);
    expect(t.stacks).toEqual({ BTN: 31.5, SB: 29.5, BB: 49 });
    expect(t.bounties).toEqual({ BTN: 6.6, SB: 4.4, BB: 4.4 });
    expect(t.pko).toBe(true);
    expect(t.left).toEqual({ atMost: 44, atLeast: 40, why: "gone finished 45th in hand 1, so at most 44 were left after it; beta finishes 40th in this hand, so 40 or more were in at its start" });
    expect(fileTableWords(t)).toContain("players left: at most 44, at least 40");
    expect(fileTableWords(t)).toMatch(/Not in the file: the exact players left, the other tables' stacks, the payouts$/);
  });

  it("reads Winamax's seat bounties, and nothing from a cash hand or text that isn't a hand", () => {
    const wina = HH("winamax_mtt_ante.txt").replace(/^Seat (\d): (\S+) \((\d+)\)/gm, "Seat $1: $2 ($3, 2.50€ bounty)");
    const t = readTableFile(wina)!;
    expect(t.players).toBe(9);
    expect(Object.values(t.bounties!)).toEqual(Array(9).fill(2.5));
    expect(readTableFile(HH("stars_6max_srp.txt"))).toBeNull();
    expect(readTableFile("1st $100\n2nd $50")).toBeNull();
  });
});
