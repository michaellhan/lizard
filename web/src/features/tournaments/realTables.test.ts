// The real final tables' record (realTables.json): every table has its source and the day it was read, its chips add up to
// what the field brought, its prizes are as many as the places left, and the positions its report gives are the ones the
// button puts there; and each turns into big blinds as recorded. The figures themselves are checked against a second copy
// typed here from the pages (SEEN), so a slip in the record shows.
import { describe, expect, it } from "vitest";
import { LIMITS } from "@/features/solve/setup";
import { T_MIN_STACK } from "@/features/practice/TournamentFields";
import { seatsOf } from "@/poker/seats";
import { actingOrder, levelWords, moneyWords, REAL_TABLE_SET, REAL_TABLES, realAverage, realPositions, realTableById, realTableDiffers } from "./realTables";
import { presetAnte } from "./tournament";

// [players left, chips on the table, first prize, last prize, the big blind's stack (bb), the chip leader (bb)]
const SEEN: Record<string, [number, number, number, number, number, number]> = {
  "wsop-main-2026": [9, 553_000_000, 10_000_000, 1_000_000, 15, 129.33],
  "wsop-main-2025": [9, 584_400_000, 10_000_000, 1_000_000, 67.56, 67.56],
  "wsop-main-2024": [9, 606_800_000, 10_000_000, 1_000_000, 59.13, 89.81],
  "wsop-main-2023": [9, 602_500_000, 12_100_000, 900_000, 68.08, 119.83],
  "wsop-main-2019": [9, 514_800_000, 10_000_000, 1_000_000, 33.4, 177],
  "wsope-main-2025": [8, 65_925_000, 1_140_000, 110_000, 41, 53.6],
  "ept-paris-2026": [7, 44_200_000, 1_148_600, 179_350, 42.67, 149.5],
  "ept-monte-carlo-2026": [8, 30_325_000, 825_000, 99_450, 23.6, 58],
  "ept-prague-2026": [5, 39_485_000, 1_025_000, 278_400, 42.95, 202.55],
  "ept-barcelona-2025": [6, 61_350_000, 1_436_000, 291_800, 58.9, 58.9],
  "ept-monte-carlo-2024": [7, 36_250_000, 1_000_000, 154_900, 24.33, 76.67],
  "ept-barcelona-2024": [6, 59_250_000, 1_512_000, 306_900, 41.7, 60.6],
  "ept-monte-carlo-2023": [6, 32_930_000, 890_000, 180_900, 36.75, 82.7],
  "scoop-main-2020": [9, 152_250_000, 1_062_966.47, 95_745.15, 128.46, 128.46],
  "scoop-second-chance-2020": [9, 116_249_000, 416_742, 42_196, 85.91, 103.88],
  "scoop-sunday-hr-2020": [9, 66_000_000, 253_819, 27_767, 41.82, 121.14],
  "stadium-series-2020": [9, 242_750_000, 821_988.5, 67_991.5, 25.42, 168.61],
};

describe("the real final tables", () => {
  it("are each recorded once, with a name of their own", () => {
    expect(REAL_TABLES.map((t) => t.id)).toEqual(Object.keys(SEEN));
    expect(new Set(REAL_TABLE_SET.map((s) => s.name)).size).toBe(REAL_TABLES.length);
    for (const [i, t] of REAL_TABLES.entries()) expect(realTableById(t.id)?.spot).toBe(REAL_TABLE_SET[i]);
    expect(realTableById("nonsense")).toBeUndefined();
    expect(realTableById("__proto__")).toBeUndefined();
  });

  it.each(REAL_TABLES.map((t) => [t.id, t] as const))("%s names its source and the day it was read", (_, t) => {
    const pages = [t.source.url, ...(t.prizesUrl ? [t.prizesUrl] : [])];
    for (const u of pages) expect(u).toMatch(/^https:\/\/www\.pokernews\.com\/tours\/\S+$/);
    expect(t.source.title).toMatch(/^PokerNews, live report, day \d$/);
    expect(t.source.url).toContain(`day${t.source.title.at(-1)}/`);
    expect(t.source.url).toContain(String(t.year));
    expect(t.source.read).toMatch(/^2026-\d\d-\d\d$/);
    expect(Number.isNaN(Date.parse(t.source.read))).toBe(false);
  });

  it.each(REAL_TABLES.map((t) => [t.id, t] as const))("%s has the chips and prizes read from its page", (id, t) => {
    const [left, chips, first, last, bb, leader] = SEEN[id]!;
    const spot = realTableById(id)!.spot;
    expect(t.seats).toHaveLength(left);
    const sum = t.seats.reduce((a, [, c]) => a + c, 0);
    expect(sum).toBe(chips);
    // every chip the field brought is on this table, within 0.5% (the counts are rounded, and chips are raced off)
    expect(Math.abs(sum / (t.entries * t.startingStack) - 1)).toBeLessThan(0.005);
    expect(t.prizes).toHaveLength(left);
    expect([t.prizes[0], t.prizes.at(-1)]).toEqual([first, last]);
    expect([...t.prizes].sort((a, b) => b - a)).toEqual(t.prizes);
    expect(new Set(t.prizes).size).toBe(left);
    // and the spot is those figures: every seat's chips over the big blind, to the cent, and the prizes as they are
    expect(spot).toMatchObject({ players: left, payouts: t.prizes });
    expect(spot.stacks.at(-1)).toBe(bb);
    expect(Math.max(...spot.stacks)).toBe(leader);
    for (const [i, [, c]] of actingOrder(t).entries()) expect(Math.abs(spot.stacks[i]! - c / t.blinds[1])).toBeLessThanOrEqual(0.005 + 1e-9);
    expect(realAverage(t)).toBeCloseTo(sum / left / t.blinds[1], 9);
  });

  it.each(REAL_TABLES.map((t) => [t.id, t] as const))("%s has the button where every position reported puts it", (_, t) => {
    const numbers = t.seats.map(([s]) => s);
    expect([...numbers].sort((a, b) => a - b)).toEqual(numbers);
    expect(numbers).toContain(t.button);
    const names = seatsOf(numbers.length);
    expect(realPositions(t).find((s) => s.pos === "BTN")!.seat).toBe(t.button);
    expect(t.hands.length).toBeGreaterThan(0);
    for (const [hand, seat, pos] of t.hands) {
      // (hand h: everyone one seat further round for each hand since the first; nobody is out by then)
      const at = (names.indexOf(pos) - names.indexOf("BTN") + numbers.indexOf(t.button) + hand - 1 + 2 * numbers.length) % numbers.length;
      expect(numbers[at], `hand ${hand}, ${pos}`).toBe(seat);
    }
  });

  it.each(REAL_TABLES.map((t) => [t.id, t] as const))("%s is in the limits of the solve and of a Practice table", (id, t) => {
    const spot = realTableById(id)!.spot;
    expect(spot.players).toBeGreaterThanOrEqual(3);
    expect(spot.players).toBeLessThanOrEqual(9);
    const ante = presetAnte(spot);
    for (const s of spot.stacks) {
      expect(s).toBeGreaterThanOrEqual(T_MIN_STACK);
      expect(s - ante).toBeGreaterThanOrEqual(1.5);
      expect(s).toBeLessThanOrEqual(LIMITS.stack[1]);
    }
    expect(t.blinds[0]).toBeLessThan(t.blinds[1]);
    // a big-blind ante is one big blind, taken as each seat's share; an ante each is as it is, to the cent
    if (t.ante.kind === "bb") expect([t.ante.chips, spot.ante]).toEqual([t.blinds[1], undefined]);
    else expect(Math.abs(spot.ante! - t.ante.chips / t.blinds[1])).toBeLessThanOrEqual(0.005 + 1e-9);
  });

  it("say where the engine's game isn't the table's: a small blind that isn't half the big one, an ante rounded", () => {
    const said = REAL_TABLES.filter((t) => /small blind/.test(realTableDiffers(t) ?? "")).map((t) => t.id);
    expect(said).toEqual(["wsop-main-2026", "ept-paris-2026", "ept-monte-carlo-2026", "ept-monte-carlo-2024"]);
    expect(realTableDiffers(realTableById("wsop-main-2026")!.table)).toBe("The small blind was 1M, 0.67bb; Lizard's solver always posts 0.5bb, so the small blind plays fewer hands here than it should.");
    expect(realTableDiffers(realTableById("ept-monte-carlo-2026")!.table)).toMatch(/50k, 0\.4bb; .* plays more hands here/);
    expect(realTableDiffers(realTableById("scoop-main-2020")!.table)).toBe("The ante was 0.125bb a seat, played as 0.13bb.");
    expect(realTableDiffers(realTableById("wsop-main-2025")!.table)).toBeNull();
  });

  it("write a level and money as the reports do", () => {
    expect(levelWords(realTableById("wsop-main-2025")!.table)).toBe("800k/1.6M, 1.6M big-blind ante");
    const scoop = realTableById("scoop-main-2020")!.table;
    expect(levelWords(scoop)).toBe("150k/300k, 37,500 ante each");
    expect(moneyWords(scoop, scoop.prizes[0]!)).toBe("$1,062,966.47");
    expect(moneyWords(realTableById("ept-paris-2026")!.table, 1_148_600)).toBe("€1,148,600");
  });

  it("name no player: only seat numbers and positions", () => {
    for (const t of REAL_TABLES) expect(Object.keys(t).sort()).toEqual(["ante", "blinds", "button", "buyIn", "currency", "entries", "event", "hands", "id", "online", "prizes", ...(t.prizesUrl ? ["prizesUrl"] : []), "seats", "source", "start", "startingStack", "year"]);
  });
});
