import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundCard } from "./cards";
import type { PotRead } from "./numbers";
import type { Reading, TableSeat } from "./read";
import { ScreenshotImport, type Reader } from "./ScreenshotImport";

// (jsdom decodes no images and draws no canvas: the picture is a blank one, the preview draws nothing)
vi.mock("./decode", () => ({ decodeImage: vi.fn(async () => ({ width: 800, height: 600, data: new Uint8ClampedArray(800 * 600 * 4) })) }));
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

const card = (code: string, x: number, y: number, conf = 0.9): FoundCard => ({ code, box: { x, y, w: 40, h: 56 }, faceH: 56, conf, rankConf: conf, suitConf: conf, suitBy: "colour" });
const BOX = { x: 0, y: 0, w: 1, h: 1 };
/** A seat: folded, unless it is yours or has chips in front. */
const seat = (pos: string, value: number, hero = false, conf = 0.9, bet = 0): TableSeat => ({
  stack: { amount: { value, unit: "bb" }, allIn: false, conf, box: BOX, from: `${value} BB` },
  pos,
  hero,
  dealer: pos === "BTN",
  bet: bet ? { amount: { value: bet, unit: "bb" }, conf: 0.9, box: BOX, from: `${bet} BB` } : null,
  label: bet ? { kind: "bet", amount: null, conf: 0.9, box: BOX, from: "Bet" } : null,
  in: hero || bet > 0,
  inConf: 0.9,
  inWhy: "",
});
const hero = [card("9d", 380, 480), card("Jc", 400, 480)];
const board = [card("Kh", 300, 270), card("5h", 345, 270), card("6h", 390, 270, 0.4)];
const pot: PotRead = { value: { value: 11.5, unit: "bb" }, conf: 0.9, from: "Total pot: 11.5 BB", kind: "total", box: BOX };
// (you and the big blind saw the flop, and it bet 6 into 5.5)
const READING: Reading = {
  width: 800,
  height: 600,
  cards: [...hero, ...board],
  groups: { board, hands: [hero], loose: [], boardGap: false },
  hero: { cards: hero, conf: 0.9 },
  fourColour: false,
  dealer: { x: 0, y: 0, r: 10, conf: 0.9 },
  blinds: null,
  pot,
  pots: [pot],
  buttons: null,
  unit: "bb",
  currency: "",
  layout: { seats: [seat("CO", 120, true), seat("BTN", 300), seat("SB", 150), seat("BB", 80, false, 0.9, 6), seat("UTG", 400), seat("HJ", 90, false, 0.3)], middle: { x: 400, y: 300 }, hero: 0, dealer: 1 },
  lines: [],
  notes: ["The blinds weren't read, so the stacks weren't put in big blinds: set the stack yourself."],
};

function setup(reader: Reader = async () => READING) {
  render(
    <MemoryRouter>
      <ScreenshotImport reader={reader} />
    </MemoryRouter>,
  );
}
const pick = (name = "table.png", type = "image/png") => fireEvent.change(screen.getByLabelText("Choose a screenshot"), { target: { files: [new File(["x"], name, { type })] } });

describe("ScreenshotImport", () => {
  it("says what it is for, and that the picture stays in the browser", () => {
    setup();
    const what = screen.getByRole("list", { name: /what this does/i });
    expect(within(what).getByText(/never leaves it/)).toBeInTheDocument();
    expect(within(what).getByText(/Review only, not for use while you play/)).toBeInTheDocument();
    expect(within(what).getByText(/doesn.t capture your screen, watch a window or sit over a table/)).toBeInTheDocument();
  });

  it("prefills the form from the picture, each field marked, and opens the spot in Study", async () => {
    setup();
    pick();
    const form = await screen.findByRole("form", { name: "The spot" });
    const cards = within(form).getByLabelText("Your cards");
    expect(cards).toHaveValue("9dJc");
    expect(cards).toHaveAccessibleDescription("read from the image");
    // a board card read without much confidence: the board is to check
    expect(within(form).getByLabelText("Board")).toHaveValue("Kh5h6h");
    expect(within(form).getByLabelText("Board")).toHaveAccessibleDescription("read from the image: check it");
    expect(within(form).getByLabelText("Your seat")).toHaveValue("CO");
    // the stack is yours against the big blind's: what it has left, and what the line has it put in
    expect(within(form).getByLabelText("Stack (bb)")).toHaveValue("88.5");
    expect(within(form).getByLabelText("Stack (bb)")).toHaveAccessibleDescription("worked out from the chips: check it");
    expect(within(form).getByLabelText("Open on")).toHaveDisplayValue("the flop, where the picture is");
    const study = within(form).getByRole("link", { name: "Open in Study" });
    expect(study.getAttribute("href")).toMatch(/^\/study\?p=6&s=88.5&pre=.*&b=Kh5h6h.*hand=9dJc/);
    expect(within(form).getByRole("link", { name: "Set up in Solve" }).getAttribute("href")).toMatch(/^\/solve\?p=6/);
    // what wasn't read is said
    expect(screen.getByRole("list", { name: "Not read" })).toHaveTextContent(/blinds weren't read/);
    const read = screen.getByRole("region", { name: "What was read" });
    expect(read).toHaveTextContent(/Pot: 11.5bb/);
    expect(read).toHaveTextContent(/In front this street: BB 6bb/);
    expect(read).toHaveTextContent(/Out of the hand: BTN, SB, UTG, HJ/);
    expect(read).toHaveTextContent(/Said at the seats: BB bet/);
  });

  it("says each action of the line as read, worked out or assumed, never an inferred one as read", async () => {
    setup();
    pick();
    const betting = within(await screen.findByRole("form", { name: "The spot" })).getByRole("group", { name: /The betting/ });
    // the line as a whole is as sure as its least sure action
    expect(betting).toHaveAccessibleName("The betting worked out from the chips: check it");
    const [first] = within(within(betting).getByRole("radiogroup", { name: "The line of play" })).getAllByRole("radio");
    expect(first).toBeChecked();
    // the bet stands on the picture and is printed there; the rest follows from the pot and who is left
    const said = first!.closest("label")!;
    expect(said).toHaveTextContent("flop: BB bets 6CO to act");
    expect(said).toHaveTextContent("CO raises to 2.5~ (worked out)");
    expect(said).toHaveTextContent("BB calls~ (worked out)");
  });

  // the turn, 20.5bb in the middle and nothing said: a 3-bet pot checked down, a bet on the flop, and more
  const open = { value: { value: 20.5, unit: "bb" as const }, conf: 0.9, from: "Pot: 20.5 BB", kind: "pot" as const, box: BOX };
  const still = (s: TableSeat): TableSeat => (s.pos === "BB" ? { ...s, bet: null, label: null, in: true } : s);
  const TURN: Reading = { ...READING, pot: open, pots: [open], groups: { ...READING.groups, board: [...board, card("2c", 435, 270)] }, layout: { ...READING.layout!, seats: READING.layout!.seats.map(still) } };

  it("says where more than one line fits, the likeliest chosen, and opens the one you choose", async () => {
    setup(async () => TURN);
    pick();
    const form = await screen.findByRole("form", { name: "The spot" });
    expect(within(form).getByText(/One picture can fit more than one line of play: \d+ were found that fit these chips/)).toBeInTheDocument();
    const group = within(form).getByRole("radiogroup", { name: "The line of play" });
    const href = () => within(form).getByRole("link", { name: "Open in Study" }).getAttribute("href");
    // three to start with, and your own
    expect(within(group).getAllByRole("radio")).toHaveLength(4);
    const before = href();
    fireEvent.click(within(group).getAllByRole("radio")[1]!);
    expect(within(group).getAllByRole("radio")[1]).toBeChecked();
    expect(href()).not.toBe(before);
    fireEvent.click(within(group).getByRole("button", { name: /^Show \d more$/ }));
    expect(within(group).getAllByRole("radio").length).toBeGreaterThan(4);
  });

  it("lets you set the line yourself instead", async () => {
    setup(async () => TURN);
    pick();
    const form = await screen.findByRole("form", { name: "The spot" });
    expect(within(form).queryByLabelText("Opener")).toBeNull();
    fireEvent.click(within(form).getByRole("radio", { name: "None of these: set it myself" }));
    expect(within(form).getByRole("group", { name: /The betting/ })).toHaveAccessibleName("The betting set by you");
    expect(within(form).getByLabelText("Opener")).toHaveValue("CO");
    expect(within(form).getByRole("link", { name: "Open in Study" }).getAttribute("href")).toMatch(/b=Kh5h6h2c/);
  });

  it("says why no line was worked out, and asks how the pot was made", async () => {
    setup(async () => ({ ...READING, dealer: null, layout: { ...READING.layout!, seats: READING.layout!.seats.map((s) => ({ ...s, pos: null })) } }));
    pick();
    const form = await screen.findByRole("form", { name: "The spot" });
    expect(within(form).getByText(/The betting wasn.t worked out: the dealer button wasn't found.*Say how the pot was made/)).toBeInTheDocument();
    expect(within(form).queryByRole("radiogroup")).toBeNull();
    expect(within(form).getByLabelText("Preflop")).toHaveValue("srp");
    // your seat is enough to place the others: the one the form has, or another
    expect(within(form).getByLabelText("Your seat")).toHaveAccessibleDescription("not read: a default");
    fireEvent.click(within(form).getByRole("button", { name: "My seat is BTN: work it out" }));
    expect(within(form).getByRole("radiogroup", { name: "The line of play" })).toBeInTheDocument();
    expect(within(form).getByLabelText("Your seat")).toHaveAccessibleDescription("set by you");
    fireEvent.change(within(form).getByLabelText("Your seat"), { target: { value: "HJ" } });
    expect(within(form).getByRole("radiogroup", { name: "The line of play" })).toHaveTextContent(/HJ to act/);
  });

  it("holds the spot back until the form is right, and marks what you change", async () => {
    setup();
    pick();
    const form = await screen.findByRole("form", { name: "The spot" });
    fireEvent.change(within(form).getByLabelText("Your cards"), { target: { value: "9d" } });
    expect(within(form).getByLabelText("Your cards")).toHaveAccessibleDescription("set by you");
    expect(within(form).getByRole("alert")).toHaveTextContent(/your cards/);
    expect(within(form).queryByRole("link", { name: "Open in Study" })).toBeNull();
    expect(within(form).getByRole("button", { name: "Open in Study" })).toBeDisabled();
    fireEvent.change(within(form).getByLabelText("Your cards"), { target: { value: "AsAd" } });
    expect(within(form).getByRole("link", { name: "Open in Study" }).getAttribute("href")).toContain("hand=AsAd");
  });

  it("a smaller table puts seats it lacks back to defaults", async () => {
    setup();
    pick();
    const form = await screen.findByRole("form", { name: "The spot" });
    fireEvent.change(within(form).getByLabelText("Players"), { target: { value: "2" } });
    expect(within(form).getByLabelText("Your seat")).toHaveValue("SB");
    expect(within(form).getByRole("link", { name: "Open in Study" }).getAttribute("href")).toMatch(/p=2/);
  });

  it("turns away a file that isn't a picture", () => {
    setup();
    pick("hands.txt", "text/plain");
    expect(screen.getByRole("alert")).toHaveTextContent(/isn't an image/);
  });

  it("shows the reader's progress, then a failure in words", async () => {
    let fail: (e: Error) => void = () => undefined;
    setup((_img, progress) => {
      progress("recognizing text", 0.5);
      return new Promise((_r, j) => (fail = j));
    });
    pick();
    expect(await screen.findByRole("status")).toHaveTextContent("Reading the numbers (50%)");
    fail(new Error("no memory"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't be read: no memory/);
  });
});
