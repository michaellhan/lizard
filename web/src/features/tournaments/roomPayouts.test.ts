import { describe, expect, it } from "vitest";
import { ROOM_CHOICES } from "./PayoutTools";
import { expandPlaces, postedBy, ROOM_PAYOUTS, ROOM_SCHEDULES, ROOMS, roomMtt, roomSchedule, scheduleWords } from "./roomPayouts";
import { payoutProblems } from "./tournament";

/** The slips kept as posted, and what each is. */
const POSTED: Record<string, (p: number[]) => void> = {
  "Caesars Windsor|Tournament prize structure (March 2020), 351-400 entrants": (p) => expect(sum(p)).toBeCloseTo(100.1, 6),
  "PokerStars|Spin & Go, 3 players, 12,000x": (p) => expect(sum(p)).toBeCloseTo(99.99, 6),
  "Crown Melbourne|VPC 2026, Main Event, 920-984 entrants": (p) => {
    expect(sum(p)).toBeCloseTo(100, 6);
    expect(payoutProblems(p)).toEqual(["place 88 pays more than place 87: prizes go first place first, largest first"]);
  },
  "Crown Melbourne|VPC 2026, 9-handed, 1240-9999 entrants": (p) => expect(sum(p)).toBeCloseTo(100, 6),
};
const sum = (p: number[]) => p.reduce((a, b) => a + b, 0);

describe("room payouts as posted", () => {
  it("every table adds up to 100% with its bands spelled out, as the pages' columns do (the slips posted, as posted)", () => {
    for (const p of ROOM_PAYOUTS) {
      const key = `${p.source.room}|${p.name}`;
      expect(!!p.posted, `${key} is marked as posted with a slip`).toBe(key in POSTED);
      if (POSTED[key]) {
        POSTED[key]!(p.payouts);
        continue;
      }
      expect(Math.abs(sum(p.payouts) - 100), `${key}: ${sum(p.payouts)}`).toBeLessThan(0.011);
      expect(payoutProblems(p.payouts), key).toEqual([]);
    }
  });

  it("every table names its room, page, address and the date it was read", () => {
    for (const p of ROOM_PAYOUTS) {
      expect(p.source.url).toMatch(/^https:\/\//);
      expect(p.source.read).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(postedBy(p)).toBe(`as posted by ${p.source.room} on ${p.source.read}`);
    }
    expect(ROOMS).toEqual(["WSOP Online", "BetMGM Poker", "PlayNow (BCLC)", "Crown Melbourne", "Caesars Windsor", "RunGood Poker Series", "PokerStars", "888poker", "partypoker"]);
  });

  it("spells out bands", () => {
    expect(expandPlaces("1:50 2:30 3-4:10")).toEqual([50, 30, 10, 10]);
  });

  it("finds an MTT's table by its entrants, and none past the ranges kept", () => {
    const t = roomMtt("WSOP Online", 10, 180)!;
    expect(t.name).toBe("MTT, 151-200 entrants, top 10% paid");
    expect(t.payouts.length).toBe(20);
    expect(t.payouts.slice(0, 3)).toEqual([27, 16, 10]);
    expect(roomMtt("WSOP Online", 15, 1000)!.payouts.length).toBe(200);
    expect(roomMtt("WSOP Online", 20, 5000)).toBeNull();
  });

  it("each schedule's ranges meet end to end (Crown's 9-handed overlapping as posted), and never pay more places than entrants", () => {
    for (const { room, schedule } of ROOM_SCHEDULES) {
      const rows = ROOM_PAYOUTS.filter((p) => p.source.room === room && p.schedule === schedule);
      for (let i = 1; i < rows.length; i++) {
        const overlap = rows[i]!.posted?.startsWith("Its range overlaps");
        if (!overlap) expect(rows[i]!.entrants[0], `${room} ${rows[i]!.name}`).toBe(rows[i - 1]!.entrants[1] + 1);
      }
      for (const p of rows) expect(p.payouts.length, p.name).toBeLessThanOrEqual(Math.max(p.entrants[1], 1));
      for (const p of rows) expect(p.payouts.length, p.name).toBeLessThanOrEqual(200);
    }
    expect(scheduleWords({ room: "WSOP Online", schedule: "MTT, top 10% paid" })).toBe("2 to 1,000");
    expect(scheduleWords({ room: "Crown Melbourne", schedule: "Cash tournaments, approximate guide" })).toBe("2 or more");
    expect(scheduleWords({ room: "RunGood Poker Series", schedule: "PLO ring event (2023 Kansas City)" })).toBe("10 to 900");
  });

  it("reads the new rooms' tables as posted", () => {
    // Crown Melbourne's 8-handed at 500 entrants: 63 paid, 22.4% first, 0.4% for 56th-63rd
    const c8 = roomSchedule("Crown Melbourne", "VPC 2026, 8-handed", 500)!;
    expect(c8.name).toBe("VPC 2026, 8-handed, 475-539 entrants");
    expect(c8.payouts.length).toBe(63);
    expect([c8.payouts[0], c8.payouts[62]]).toEqual([22.4, 0.4]);
    // the overlap: 1245 entrants take the first column that holds them
    expect(roomSchedule("Crown Melbourne", "VPC 2026, 9-handed", 1245)!.name).toBe("VPC 2026, 9-handed, 1180-1249 entrants");
    expect(roomSchedule("Crown Melbourne", "VPC 2026, 9-handed", 1250)!.payouts.length).toBe(161);
    expect(roomSchedule("Crown Melbourne", "Cash tournaments, approximate guide", 5000)!.payouts.length).toBe(30);
    expect(roomSchedule("Caesars Windsor", "Tournament prize structure (March 2020)", 2)).toBeNull();
    expect(roomSchedule("Caesars Windsor", "Tournament prize structure (March 2020)", 120)!.payouts.slice(0, 3)).toEqual([28, 17, 10.6]);
    expect(roomSchedule("RunGood Poker Series", "PLO ring event (2023 Kansas City)", 900)!.payouts.length).toBe(90);
  });

  it("offers each sit & go's table and each schedule by entrants", () => {
    expect(ROOM_CHOICES.filter((c) => c.mtt).map((c) => c.label)).toEqual([
      "WSOP Online: MTT, top 10% paid, by entrants",
      "WSOP Online: MTT, top 15% paid, by entrants",
      "WSOP Online: MTT, top 20% paid, by entrants",
      "Crown Melbourne: VPC 2026, 6-handed, by entrants",
      "Crown Melbourne: VPC 2026, 8-handed, by entrants",
      "Crown Melbourne: VPC 2026, 9-handed, by entrants",
      "Crown Melbourne: VPC 2026, Main Event, by entrants",
      "Crown Melbourne: Cash tournaments, approximate guide, by entrants",
      "Caesars Windsor: Tournament prize structure (March 2020), by entrants",
      "RunGood Poker Series: PLO ring event (2023 Kansas City), by entrants",
    ]);
    expect(ROOM_CHOICES.some((c) => c.label === "WSOP Online: Sit & go, 9 players (3 paid)")).toBe(true);
    expect(ROOM_CHOICES.some((c) => c.label === "PokerStars: Spin & Go, 3 players, 25x to 100x (3 paid)")).toBe(true);
  });
});
