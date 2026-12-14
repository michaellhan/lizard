// The Solve page: opened on a Study spot (its line and setup filled in), what's out of range refused before Study is
// opened, each field into Study's URL, a saved range picked for a seat, and a new table size starting the line over.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteRange, putRange } from "@/data/saved";
import { fromSearch, studyRequest } from "@/features/study/studyState";
import { useSettings } from "@/state/settings";
import { SOLVE_SETUP_KEY, SolvePage } from "./SolvePage";

// (every stored tournament spot taken as built: pfIcmBuilt.test.ts holds the real list to the files)
vi.mock("@/features/practice/pfIcmBuilt.json", () => ({ default: { model: "test", ranges: [[0, 4999]] } }));

// (the page remembers its last setup in this browser: one test's mustn't open the next's)
afterEach(() => {
  for (const k of Object.values(SOLVE_SETUP_KEY)) localStorage.removeItem(k);
});

function Where() {
  const l = useLocation();
  return <p data-testid="where">{`${l.pathname}${l.search}`}</p>;
}
const open = (q: string, at = "/solve") =>
  render(
    <MemoryRouter initialEntries={[`${at}?${q}`]}>
      <Routes>
        <Route path="/solve" element={<SolvePage />} />
        <Route path="/tournaments" element={<SolvePage kind="tournament" />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
const type = (name: string, value: string) => fireEvent.change(screen.getByRole(name === "Players" ? "combobox" : "textbox", { name }), { target: { value } });
const num = (name: string, value: string) => fireEvent.change(screen.getByRole("spinbutton", { name }), { target: { value } });
const problems = () => screen.queryByRole("alert", { name: "Setup problems" });

describe("SolvePage", () => {
  it("switches between cash and tournament, carrying the table and leaving what the other kind hasn't", () => {
    open("p=6&s=100&rake=5");
    const kinds = screen.getByRole("navigation", { name: "Kind of game" });
    expect(within(kinds).getByRole("link", { name: "Cash" })).toHaveAttribute("aria-current", "page");
    num("Table stack", "40");
    const tour = within(kinds).getByRole("link", { name: "Tournament" });
    expect(tour.getAttribute("href")).toMatch(/^\/tournaments\?/);
    expect(tour.getAttribute("href")).toContain("s=40");
    expect(tour.getAttribute("href")).not.toContain("rake");
    fireEvent.click(tour);
    expect(screen.getByRole("heading", { name: "Solve a tournament spot" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Table stack" })).toHaveValue(40);
    type("Payouts", "50 30 20");
    const cash = within(screen.getByRole("navigation", { name: "Kind of game" })).getByRole("link", { name: "Cash" });
    expect(cash.getAttribute("href")).toMatch(/^\/solve\?/);
    expect(cash.getAttribute("href")).not.toContain("pay");
    fireEvent.click(cash);
    expect(screen.getByRole("heading", { name: "Solve" })).toBeInTheDocument();
  });

  it("sends no one to the classic app", () => {
    open("p=2&s=100");
    expect(screen.queryByRole("link", { name: /classic/i })).toBeNull();
  });

  it("sets up a spot from a Study line, refuses what's out of range, and opens it in Study with every setting", async () => {
    open("p=2&s=100&pre=SB:r2.5,BB:c&b=Ks7d2c&rake=5");
    expect(screen.getByRole("combobox", { name: "Players" })).toHaveValue("2");
    expect(screen.getByRole("spinbutton", { name: "Rake" })).toHaveValue(5);
    expect(screen.getByText(/From the first decision \(else at SB raise 2\.5 BB call Ks7d2c\)/)).toBeInTheDocument();
    // a straddle needs 3 players
    expect(screen.getByRole("checkbox", { name: "Straddle" })).toBeDisabled();

    // out of range: refused, and Study isn't opened
    type("Flop bets", "25, 33, 75, 125, 150, 200");
    num("Rake", "30");
    type("BB range", "22+, XYZ");
    expect(within(problems()!).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "at most 5 flop bet sizes (each one multiplies the game tree)",
      "the rake must be 0–25% of the pot",
      `BB's range: can't read "XYZ"`,
    ]);
    const go = screen.getByRole("button", { name: "Open in Study" });
    expect(go).toBeDisabled();
    fireEvent.submit(screen.getByRole("form", { name: "Spot setup" }));
    expect(screen.queryByTestId("where")).toBeNull();

    // fixed: every setting in Study's URL, at the line it came from
    type("Flop bets", "33, 75%");
    type("Raises", "60");
    num("Rake", "5");
    num("Rake cap", "3");
    num("BB stack", "40");
    type("BB range", "22+,A2s+,AhKh");
    expect(problems()).toBeNull();
    fireEvent.click(go);
    const where = screen.getByTestId("where").textContent!;
    expect(where).toMatch(/^\/study\?p=2&s=100&pre=SB%3Ar2\.5%2CBB%3Ac&b=Ks7d2c&/);
    const h = fromSearch(where.split("?")[1]!)!;
    expect(h.setup).toEqual({ stacks: { BB: 40 }, sizes: { flop: [33, 75], raise: [60] }, rake: 5, rakeCap: 3, ranges: { BB: "22+,A2s+,AhKh" } });
    expect(studyRequest(h)).toMatchObject({ stacks: { BB: 40 }, sizes: { flop: [33, 75], raise: [60] }, rake: 0.05, rake_cap: 3, ranges: { BB: "22+,A2s+,AhKh" } });
  });

  it("sets the raise cap and five sizes a street, says this device's tree cap, and opens it in Study with them", async () => {
    useSettings.setState({ transport: "worker", treeCap: "phone" });
    const first = open("p=2&s=100&raises=3");
    const cap = screen.getByRole("combobox", { name: "Raise cap" });
    expect(cap).toHaveValue("3");
    expect(screen.getByText("a bet and 2 raises a street, then all-in only, heads-up")).toBeInTheDocument();
    expect(screen.getByText(/Trees up to 12M cells, up to ~0\.\d GB here/)).toBeInTheDocument();
    fireEvent.change(cap, { target: { value: "4" } });
    type("Flop bets", "25, 33, 50, 75, 125");
    expect(problems()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open in Study" }));
    const h = fromSearch(screen.getByTestId("where").textContent!.split("?")[1]!)!;
    expect(studyRequest(h)).toMatchObject({ raises: 4, sizes: { flop: [25, 33, 50, 75, 125] } });
    first.unmount();
    // the engine's own cap is no setting; a local server is said to keep upstream's
    useSettings.setState({ transport: "http" });
    open("p=2&s=100");
    expect(screen.getByRole("combobox", { name: "Raise cap" })).toHaveValue("2");
    expect(screen.getByText("A local server keeps a raise cap of 2 and 24M-cell trees.")).toBeInTheDocument();
    useSettings.setState({ transport: "worker", treeCap: "standard" });
  });

  it("turns bunching on from the charts' or the preflop solve's folds, refuses it heads-up, and opens it in Study with it", () => {
    const first = open("p=6&s=100&pre=UTG:f,HJ:f,CO:f,BTN:r2.5,SB:f,BB:c&b=Kd7c2h&bunch=solve");
    const pick = screen.getByRole("combobox", { name: "Bunching" });
    expect(pick).toHaveValue("solve");
    fireEvent.change(pick, { target: { value: "charts" } });
    fireEvent.click(screen.getByRole("button", { name: "Open in Study" }));
    const h = fromSearch(screen.getByTestId("where").textContent!.split("?")[1]!)!;
    expect(h.setup).toEqual({ bunching: "charts" });
    expect(studyRequest(h)).toMatchObject({ bunching: "charts", board: "Kd7c2h" });
    first.unmount();
    open("p=2&s=100");
    fireEvent.change(screen.getByRole("combobox", { name: "Bunching" }), { target: { value: "charts" } });
    expect(within(problems()!).getByText("bunching needs 3 or more players: heads-up nobody folds before the flop")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Bunching" })).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(screen.getByRole("combobox", { name: "Bunching" }), { target: { value: "off" } });
    expect(problems()).toBeNull();
  });

  it("fills a seat's range from a saved range, and starts the line over at a new table size", async () => {
    await putRange({ id: "r1", name: "BTN open", text: "22+,A2s+,K9s+", combos: 300, note: "", createdAt: 1, updatedAt: 1 });
    open("p=2&s=100&pre=SB:r2.5,BB:c&b=Ks7d2c");
    fireEvent.change(await screen.findByRole("combobox", { name: "SB saved range" }), { target: { value: "r1" } });
    expect(screen.getByRole("textbox", { name: "SB range" })).toHaveValue("22+,A2s+,K9s+");

    type("Players", "6");
    expect(screen.getByText("Opens at the first decision.")).toBeInTheDocument();
    // (the SB's range kept: the seat is at the new table too)
    fireEvent.click(screen.getByRole("checkbox", { name: "Straddle" }));
    num("Ante", "0.12");
    num("Table stack", "60");
    fireEvent.click(screen.getByRole("button", { name: "Open in Study" }));
    const h = fromSearch(screen.getByTestId("where").textContent!.split("?")[1]!)!;
    expect(h).toMatchObject({ players: 6, stack: 60, board: "", preflop: [], setup: { ante: 0.12, straddle: true, ranges: { SB: "22+,A2s+,K9s+" } } });
    await deleteRange("r1");
  });

  it("clears the setup, and opens at the first decision when asked", async () => {
    open("p=6&s=100&pre=UTG:f,HJ:r2.5&sz.turn=75&ante=0.1&straddle=1&rg.BB=QQ%2B");
    expect(screen.getByRole("textbox", { name: "Turn bets" })).toHaveValue("75");
    expect(screen.getByRole("checkbox", { name: "Straddle" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Clear the setup" }));
    expect(screen.getByRole("textbox", { name: "BB range" })).toHaveValue("");
    fireEvent.click(screen.getByRole("checkbox", { name: /From the first decision/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open in Study" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/study?p=6&s=100"));
  });

  it("sets up a tournament: payouts, other tables, bounties (each seat's and its own), no rake, into Study's URL", () => {
    open("p=6&s=25", "/tournaments");
    expect(screen.getByRole("heading", { name: "Solve a tournament spot" })).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton", { name: "Rake" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Satellite, 5 seats" }));
    expect(screen.getByRole("textbox", { name: "Payouts" })).toHaveValue("1 1 1 1 1");
    fireEvent.click(screen.getByRole("button", { name: "Top 3" }));
    expect(screen.getByRole("textbox", { name: "Payouts" })).toHaveValue("50 30 20");
    num("Players at other tables", "12");
    num("Their average stack", "40");
    fireEvent.change(screen.getByRole("combobox", { name: "Bounties" }), { target: { value: "ko" } });
    num("Each seat's bounty", "5");
    // a seat a line: its stack, its bounty and its range together, under the seat's name
    const btn = screen.getByRole("group", { name: "BTN" });
    expect(within(btn).getAllByRole("spinbutton").map((b) => b.getAttribute("aria-label"))).toEqual(["BTN stack", "BTN bounty"]);
    expect(within(btn).getByRole("textbox", { name: "BTN range" })).toBeInTheDocument();
    num("BTN bounty", "10");
    num("CO stack", "8");
    // what can't be asked is refused first
    type("Payouts", "50 thirty 20");
    expect(within(problems()!).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["the payouts must be positive numbers, first place first (like 50, 30, 20)"]);
    // a table pasted from a site is read place by place
    const box = screen.getByRole("textbox", { name: "Payouts" });
    fireEvent.paste(box, { clipboardData: { getData: () => "Place\tPrize\n1st\t$5,000\n2nd\t$3,000\n3rd\t$2,000" } });
    expect(box).toHaveValue("5000 3000 2000");
    expect(problems()).toBeNull();
    type("Payouts", "50/30/20");
    expect(problems()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open in Study" }));
    const where = screen.getByTestId("where").textContent!;
    expect(where).toBe("/study?p=6&s=25&stacks=CO%3A8&pay=50%2C30%2C20&fld=12%3A40&bty=ko&bty.each=5&bs.BTN=10");
    expect(studyRequest(fromSearch(where.split("?")[1]!)!)).toMatchObject({
      payouts: [50, 30, 20],
      field: { players: 12, chips: 480 },
      bounties: { format: "ko", seats: { UTG: 5, BTN: 10, BB: 5 } },
    });
  });

  it("shows every pair's bubble factor from the setup, and offers the 15%-paid shape for the players left", () => {
    open("p=4&s=35", "/tournaments");
    expect(screen.queryByRole("region", { name: "Bubble factors" })).toBeNull();
    expect(screen.queryByRole("button", { name: /15% paid/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Top 3" }));
    num("BTN stack", "12");
    num("SB stack", "60");
    num("BB stack", "8");
    // (the engine's numbers for these stacks: icm.test.ts)
    const table = within(screen.getByRole("region", { name: "Bubble factors" })).getByRole("table", { name: "Bubble factors, every pair" });
    const row = (seat: string) => within(table).getByRole("row", { name: new RegExp(`^${seat} `) }).textContent;
    expect(row("CO")).toBe("CO—1.163.431.1031.6%");
    expect(row("BB")).toBe("BB1.661.151.78—12.2%");
    // 96 players at other tables: 100 left, 15 places
    num("Players at other tables", "96");
    num("Their average stack", "30");
    fireEvent.click(screen.getByRole("button", { name: "15% paid, 15 places" }));
    expect((screen.getByRole("textbox", { name: "Payouts" }) as HTMLInputElement).value).toMatch(/^23\.7 13\.6 /);
    expect(screen.getByRole("region", { name: "Bubble factors" })).toHaveTextContent("100 players modelled by 12");
    // a winner-takes-all has none
    type("Payouts", "100");
    expect(screen.queryByRole("region", { name: "Bubble factors" })).toBeNull();
  });

  it("sets up a stage of an MTT at once, and opens it in Study from the first decision with every number", () => {
    open("p=6&s=100&pre=UTG:r2.5", "/tournaments");
    fireEvent.click(screen.getByRole("button", { name: "Final table" }));
    expect(screen.getByRole("button", { name: "Final table" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("combobox", { name: "Players" })).toHaveValue("9");
    expect(screen.getByRole("spinbutton", { name: "Table stack" })).toHaveValue(62);
    expect(screen.getByRole("spinbutton", { name: "Ante" })).toHaveValue(0.11);
    expect(screen.getByRole("spinbutton", { name: "BB stack" })).toHaveValue(21);
    expect(screen.getByRole("textbox", { name: "Payouts" })).toHaveValue("30 20 14 10.5 8 6.5 5 3.5 2.5");
    expect(screen.getByText(/^Set up: Final table\. 9 players left, all paid.*\.$/)).toBeInTheDocument();
    expect(problems()).toBeNull();
    expect(screen.getByRole("region", { name: "Bubble factors" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Open in Study/ }));
    const h = fromSearch(screen.getByTestId("where").textContent!.split("?")[1]!)!;
    expect(h.players).toBe(9);
    expect(h.preflop).toEqual([]);
    expect(h.setup?.stacks).toEqual({ UTG: 27, UTG1: 9, LJ: 16, HJ: 34, CO: 6, BTN: 45, SB: 12, BB: 21 });
    expect(h.setup?.tournament?.payouts).toHaveLength(9);
    // the bubble: the other tables and the places paid make one more bust the money
    open("p=6&s=100", "/tournaments");
    fireEvent.click(screen.getAllByRole("button", { name: "Bubble" }).at(-1)!);
    expect(screen.getAllByRole("spinbutton", { name: "Players at other tables" }).at(-1)).toHaveValue(108);
    expect((screen.getAllByRole("textbox", { name: "Payouts" }).at(-1) as HTMLInputElement).value.split(" ")).toHaveLength(115);
    // Clear forgets it
    fireEvent.click(screen.getAllByRole("button", { name: /^Clear/ }).at(-1)!);
    expect(screen.getAllByText(/^A stage, format or final-table spot fills in the form/).at(-1)).toBeInTheDocument();
  });

  it("sets up a sit & go or spin format at once, with no ante at its start", () => {
    open("p=6&s=100", "/tournaments");
    const formats = screen.getByRole("group", { name: "Formats" });
    fireEvent.click(within(formats).getByRole("button", { name: "Sit & go, 9 players" }));
    expect(screen.getByRole("combobox", { name: "Players" })).toHaveValue("9");
    expect(screen.getByRole("spinbutton", { name: "Table stack" })).toHaveValue(75);
    expect(screen.getByRole("spinbutton", { name: "Ante" })).toHaveValue(null);
    expect(screen.getByRole("textbox", { name: "Payouts" })).toHaveValue("50 30 20");
    expect(screen.getByText(/^Set up: Sit & go, 9 players\..*; no ante\. Its preflop solve in prize equity is stored: Study's Solver source answers it at once\.$/)).toBeInTheDocument();
    expect(problems()).toBeNull();
    // its bubble has the stages' big-blind ante
    fireEvent.click(within(formats).getByRole("button", { name: "Sit & go bubble" }));
    expect(screen.getByRole("spinbutton", { name: "Ante" })).toHaveValue(0.25);
    expect(screen.getByText(/a 1bb big-blind ante, as 0\.25bb a seat\./)).toBeInTheDocument();
    // a spin's one prize: winner takes all, no bubble factors
    fireEvent.click(within(formats).getByRole("button", { name: "Spin, 3 players" }));
    expect(screen.getByRole("textbox", { name: "Payouts" })).toHaveValue("100");
    expect(screen.getByRole("spinbutton", { name: "Table stack" })).toHaveValue(25);
    expect(screen.queryByRole("region", { name: "Bubble factors" })).toBeNull();
    expect(problems()).toBeNull();
  });

  it("sets up a spot of the final-table set, and opens its stored preflop solve in Study", () => {
    open("p=6&s=100", "/tournaments");
    const ft = screen.getByRole("group", { name: "Final-table set" });
    fireEvent.change(within(ft).getByRole("combobox", { name: "Players left" }), { target: { value: "3" } });
    fireEvent.change(within(ft).getByRole("combobox", { name: "Average stack" }), { target: { value: "15" } });
    fireEvent.change(within(ft).getByRole("combobox", { name: "Stacks" }), { target: { value: "short" } });
    expect(ft).toHaveTextContent("Stacks BTN 19.5 · SB 19.5 · BB 6bb; prizes 30/20/14.");
    expect(ft).toHaveTextContent(/3024 spots: 2 to 9 players left/);
    fireEvent.click(within(ft).getByRole("button", { name: "Set up" }));
    expect(screen.getByRole("combobox", { name: "Players" })).toHaveValue("3");
    expect(screen.getByRole("textbox", { name: "Payouts" })).toHaveValue("30 20 14");
    expect(screen.getByText(/^Set up: Final table, 3 left, 15bb average, short stack in the big blind\..*Its preflop solve in prize equity is stored/)).toBeInTheDocument();
    expect(problems()).toBeNull();
    fireEvent.click(within(ft).getByRole("button", { name: "Open its preflop solve" }));
    const h = fromSearch(screen.getByTestId("where").textContent!.split("?")[1]!)!;
    expect(h.players).toBe(3);
    expect(h.pf).toBe("solver");
    expect(h.setup?.stacks).toEqual({ BB: 6 });
    expect(h.setup?.tournament?.payouts).toEqual([30, 20, 14]);
  });

  it("sets up the final-table set's structures, its PKO spots and its chip EV, and says what isn't in the set", () => {
    open("p=6&s=100", "/tournaments");
    const ft = screen.getByRole("group", { name: "Final-table set" });
    const pick = (name: string, value: string) => fireEvent.change(within(ft).getByRole("combobox", { name }), { target: { value } });
    pick("Players left", "6");
    pick("Average stack", "15");
    pick("Payout structure (final-table set)", "top-heavy");
    expect(ft).toHaveTextContent(/prizes 23\/13\.5\/8\.5\/6\.5\/5\.5\/3\.9\. top-heavy: WSOP Online's top 10% paid/);
    // a PKO on another structure isn't stored: said, and nothing to set up
    pick("Game (final-table set)", "pko2.5");
    expect(ft).toHaveTextContent(/Not in the set: PKO, 2\.5 a head is stored on Lizard's structure, 3 to 9 left/);
    expect(within(ft).getAllByRole("button", { name: "Set up" })[0]).toBeDisabled();
    pick("Payout structure (final-table set)", "");
    fireEvent.click(within(ft).getAllByRole("button", { name: "Set up" })[0]!);
    expect(screen.getByRole("combobox", { name: "Bounties" })).toHaveValue("pko");
    expect(screen.getByRole("spinbutton", { name: "Each seat's bounty" })).toHaveValue(2.5);
    expect(screen.getByText(/^Set up: Final table, 6 left, 15bb average, equal stacks, PKO 2\.5 a head\..*Its preflop solve in prize equity is stored/)).toBeInTheDocument();
    pick("Game (final-table set)", "chips");
    fireEvent.click(within(ft).getAllByRole("button", { name: "Set up" })[0]!);
    expect(screen.getByRole("textbox", { name: "Payouts" })).toHaveValue("100");
    expect(screen.getByText(/^Set up: Final table, 6 left, 15bb average, equal stacks, chip EV\..*Its preflop solve in chip EV is stored/)).toBeInTheDocument();
    // unequal PKO heads: each seat's own, the other tables' the set's average
    pick("Game (final-table set)", "heads-short");
    expect(ft).toHaveTextContent(/Not in the set: PKO, the short stack's head three times the rest is stored on Lizard's structure at 6 and 9 left/);
    pick("Stacks", "short");
    expect(ft).toHaveTextContent(/heads UTG 2\.5 · HJ 2\.5 · CO 2\.5 · BTN 2\.5 · SB 2\.5 · BB 7\.5/);
    fireEvent.click(within(ft).getAllByRole("button", { name: "Set up" })[0]!);
    expect(screen.getByRole("combobox", { name: "Bounties" })).toHaveValue("pko");
    expect(screen.getByRole("spinbutton", { name: "BB bounty" })).toHaveValue(7.5);
    expect(screen.getByRole("spinbutton", { name: "Other tables' bounty" })).toHaveValue(2.5);
    expect(screen.getByText(/^Set up: Final table, 6 left, 15bb average, short stack in the big blind, PKO 2\.5 a head, the short stack's head three times the rest\./)).toBeInTheDocument();
    // mystery: the money in the envelopes left and how many, one a knockout to come
    pick("Game (final-table set)", "mystery5");
    fireEvent.click(within(ft).getAllByRole("button", { name: "Set up" })[0]!);
    expect(screen.getByRole("combobox", { name: "Bounties" })).toHaveValue("mystery");
    expect(screen.getByRole("spinbutton", { name: "Envelope pool" })).toHaveValue(25);
    expect(screen.getByRole("spinbutton", { name: "Envelopes left" })).toHaveValue(5);
    expect(problems()).toBeNull();
    // the wide grid's shapes follow the players left: a seat heads-up hasn't is equal stacks again
    pick("Game (final-table set)", "prizes");
    pick("Stacks", "leader@HJ");
    expect(ft).toHaveTextContent("Stacks UTG 12 · HJ 30 · CO 12 · BTN 12 · SB 12 · BB 12bb");
    pick("Players left", "2");
    expect(within(ft).getByRole("combobox", { name: "Stacks" })).toHaveValue("equal");
    expect(within(within(ft).getByRole("combobox", { name: "Stacks" })).getAllByRole("option")).toHaveLength(3);
    // the satellite set
    const sat = screen.getByRole("group", { name: "Satellite set" });
    fireEvent.change(within(sat).getByRole("combobox", { name: "Players left (satellite)" }), { target: { value: "5" } });
    fireEvent.click(within(sat).getByRole("button", { name: "Set up" }));
    expect(screen.getByRole("textbox", { name: "Payouts" })).toHaveValue("1 1 1");
  });

  it("fills the payouts from a room-style structure, trimmed to the players left", () => {
    open("p=9&s=40", "/tournaments");
    fireEvent.change(screen.getByRole("combobox", { name: "Payout structure" }), { target: { value: "Sit & go, 9 players" } });
    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    expect(screen.getByRole("textbox", { name: "Payouts" })).toHaveValue("50 30 20");
    expect(screen.getByText(/^Sit & go, 9 players: 3 places paid; all of them still to pay/)).toBeInTheDocument();
  });

  it("sets the table up from a pasted tournament hand history: its last hand's seats and bounties, and the players left its busts allow", () => {
    open("p=6&s=40", "/tournaments");
    type("Payouts", "50 30 20");
    const head = (n: number) => `PokerStars Hand #25200000000${n}: Tournament #3800000000, $4.40+$4.40+$1.20 USD Hold'em No Limit - Level IV (50/100) - 2024/10/02 12:0${n}:00 ET\nTable '3800000000 3' 6-max Seat #1 is the button`;
    const hh = [
      head(1),
      "Seat 1: alpha (2500 in chips, $4.40 bounty)\nSeat 2: beta (3000 in chips, $4.40 bounty)\nSeat 3: Hero (5000 in chips, $4.40 bounty)\nSeat 4: gone (500 in chips, $4.40 bounty)",
      "beta: posts small blind 50\nHero: posts big blind 100\n*** HOLE CARDS ***\nDealt to Hero [Ah Kh]\ngone: raises 400 to 500 and is all-in\nalpha: calls 500\nbeta: folds\nHero: folds",
      "alpha collected 1150 from pot\nalpha wins $2.20 for eliminating gone and their own bounty increases by $2.20 to $6.60\ngone finished the tournament in 45th place\n*** SUMMARY ***\n\n\n",
      head(2),
      "Seat 1: alpha (3150 in chips, $6.60 bounty)\nSeat 2: beta (2950 in chips, $4.40 bounty)\nSeat 3: Hero (4900 in chips, $4.40 bounty)",
      "beta: posts small blind 50\nHero: posts big blind 100\n*** HOLE CARDS ***\nDealt to Hero [7h 2c]\nalpha: folds\nbeta: folds\nHero collected 100 from pot\n*** SUMMARY ***",
    ].join("\n");
    fireEvent.paste(screen.getByRole("textbox", { name: "Payouts" }), { clipboardData: { getData: () => hh } });
    expect(screen.getByRole("textbox", { name: "Payouts" })).toHaveValue("50 30 20");
    expect(screen.getByRole("combobox", { name: "Players" })).toHaveValue("3");
    expect(screen.getByRole("spinbutton", { name: "Table stack" })).toHaveValue(49);
    expect(screen.getByRole("spinbutton", { name: "BTN stack" })).toHaveValue(31.5);
    expect(screen.getByRole("spinbutton", { name: "SB stack" })).toHaveValue(29.5);
    expect(screen.getByRole("combobox", { name: "Bounties" })).toHaveValue("pko");
    expect(screen.getByRole("spinbutton", { name: "Each seat's bounty" })).toHaveValue(6.6);
    expect(screen.getByRole("spinbutton", { name: "SB bounty" })).toHaveValue(4.4);
    expect(screen.getByRole("spinbutton", { name: "Players at other tables" })).toHaveValue(41);
    expect(screen.getByText(/^Read hand 2 of 2 .*players left: at most 44 \(gone finished 45th in hand 1.*Not in the file: the exact players left, the other tables' stacks, the payouts\. Other tables set to 41 players, the most there can be: type fewer if you know\. The bounties are in the file's money, as its seat lines write them: type the payouts in the same money \(a tournament summary's prizes are\), not as percentages\.$/)).toBeInTheDocument();
  });

  it("opens a Study spot's tournament as it was set, mystery bounties too", () => {
    open("p=6&s=30&pay=100&bty=mystery&bty.pool=500&bty.left=40", "/tournaments");
    expect(screen.getByRole("textbox", { name: "Payouts" })).toHaveValue("100");
    expect(screen.getByRole("combobox", { name: "Bounties" })).toHaveValue("mystery");
    expect(screen.getByRole("spinbutton", { name: "Envelope pool" })).toHaveValue(500);
    expect(screen.getByRole("spinbutton", { name: "Envelopes left" })).toHaveValue(40);
    // a mystery bounty needs both the pool and the envelopes left
    num("Envelopes left", "");
    expect(within(problems()!).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["mystery bounties need the average envelope, or the pool and the envelopes left"]);
  });

  it("ties each problem to its field, and says the limits before they're broken", () => {
    open("p=2&s=100");
    expect(screen.getByRole("spinbutton", { name: "Rake" })).not.toHaveAttribute("aria-invalid");
    num("Rake", "30");
    type("BB range", "22+, XYZ");
    const rake = screen.getByRole("spinbutton", { name: "Rake" });
    expect(rake).toHaveAttribute("aria-invalid", "true");
    expect(rake).toHaveAccessibleDescription("the rake must be 0–25% of the pot");
    expect(screen.getByRole("textbox", { name: "BB range" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("textbox", { name: "BB range" })).toHaveAccessibleDescription(/can.t read "XYZ"/);
    num("Rake", "5");
    expect(rake).not.toHaveAttribute("aria-invalid");
    expect(rake).not.toHaveAttribute("aria-describedby");
  });
});
