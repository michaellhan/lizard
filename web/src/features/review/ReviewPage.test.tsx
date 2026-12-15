// The Review page: the schedule said, the queue, a retry graded under the current answer's provenance, a changed answer
// not compared, frequency grades never EV, a damaged record counted, what graded a list said once, and the plan on it.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, type DecisionRecord, type HandRecord } from "@/data/db";
import { keepMistake, listMistakes } from "@/data/mistakes";
import { CAPPED_WORDS } from "@/grading/grade";
import { LESSONS } from "@/features/plan/lessons";
import type { LibraryFiles } from "@/library/files";
import { CHART, chartMistake, LIVE, mistake, STORED } from "@/test/mistake";
import type { MistakeRecord } from "@/data/db";
import type { RetryAnswer } from "./mistakes";

const ask = vi.hoisted(() => ({ next: vi.fn<() => Promise<RetryAnswer>>(), solver: async () => ({}) }));
vi.mock("./retry", async (real) => ({ ...(await real<typeof import("./retry")>()), askAgain: () => ask.next() }));
vi.mock("@/solver/useSolver", () => ({ useSolver: () => ask.solver }));
import { ReviewPage } from "./ReviewPage";

const PAST = new Date(2020, 0, 1).getTime();
const seed = (...xs: MistakeRecord[]) => Promise.all(xs.map((m) => keepMistake(m, (_, f) => f)));
function Address() {
  return <output aria-label="address">{useLocation().search}</output>;
}
const noLibrary = { index: async () => ({ spots: [] }) } as unknown as LibraryFiles;
const page = (at = "/progress") =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <ReviewPage files={noLibrary} />
      <Address />
    </MemoryRouter>,
  );
const answer = (x: Partial<RetryAnswer> = {}): RetryAnswer => ({ mix: mistake().mix, pot: 5.5, provenance: LIVE, ...x });

beforeEach(async () => {
  const d = (await db())!;
  await Promise.all([d.clear("mistakes"), d.clear("hands"), d.clear("decisions"), d.clear("sessions")]);
  ask.next.mockReset();
});

describe("ReviewPage", () => {
  it("opens the first due from a ?retry=next link, once, and takes the link from the address", async () => {
    ask.next.mockReturnValue(new Promise(() => undefined));
    await seed(mistake({ id: "a", due: PAST + 1 }), mistake({ id: "b", due: PAST }));
    page("/progress?retry=next&street=flop");
    expect(await screen.findByRole("heading", { name: /Retry/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("status", { name: "address" })).toHaveTextContent("?street=flop"));
  });

  it("opens nothing from that link with nothing due, and still takes it from the address", async () => {
    await seed(mistake({ due: Date.now() + 5 * 86_400_000 }));
    page("/progress?retry=next");
    expect(await screen.findByText(/Nothing is due today/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("status", { name: "address" })).toHaveTextContent(/^$/));
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("says where to start with nothing kept", async () => {
    page();
    const start = await screen.findByRole("region", { name: "Start here" });
    expect(within(start).getByText(/Nothing kept yet/)).toBeInTheDocument();
    expect(within(start).getByRole("link", { name: "Play hands in Practice" })).toHaveAttribute("href", "/practice");
    expect(screen.queryByText(/No mistakes yet/)).toBeNull();
  });

  it("lists a mistake with its grade, EV lost, provenance, schedule and Study link", async () => {
    await seed(mistake({ due: Date.now() + 5 * 86_400_000 }));
    page();
    const list = await screen.findByRole("region", { name: "Past mistakes" });
    expect(within(list).getByText("Mistake")).toBeInTheDocument();
    expect(within(list).getByText("0.40bb lost · 7.3% pot")).toBeInTheDocument();
    expect(within(list).getByText("Graded against Live solve (Quick).")).toBeInTheDocument();
    expect(within(list).getByText(/^Due in \d days$/)).toBeInTheDocument();
    expect(within(list).getByRole("link", { name: "Open in Study" })).toHaveAttribute("href", "/study?p=6&s=100");
    expect(within(list).getByRole("button", { name: /^Retry early/ })).toBeInTheDocument();
    expect(screen.getByText(/Nothing is due today/)).toBeInTheDocument();
    expect(screen.queryByText(/graded by EV/)).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Solve accuracy" })).toBeNull();
  });

  it("says no date on a row that's due", async () => {
    await seed(mistake({ due: PAST }));
    page();
    const list = await screen.findByRole("region", { name: "Past mistakes" });
    expect(within(list).getByRole("button", { name: /^Retry: / })).toBeInTheDocument();
    expect(within(list).queryByText(/^Due/)).toBeNull();
  });

  it("says what graded a list once, a row graded otherwise its own, and keeps each answer's whole label a press away", async () => {
    await seed(mistake({ id: "a" }), mistake({ id: "b", hole: ["Qh", "Qd"] }), chartMistake({ id: "c" }));
    page();
    const list = await screen.findByRole("region", { name: "Past mistakes" });
    expect(within(list).getAllByText(/^Graded against/)).toHaveLength(1);
    expect(within(list).getByText("Graded against Live solve (Quick), unless a row says otherwise.")).toBeInTheDocument();
    const rows = within(list).getAllByRole("listitem");
    expect(rows.filter((r) => /graded against/.test(r.textContent ?? ""))).toHaveLength(1);
    expect(within(list).getByText(/· graded against ≈ Preflop charts \(not a solve\)/)).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "How these answers were produced" }));
    expect(within(list).getByText(/Live solve \(Quick\) · 0\.40% pot from equilibrium/)).toBeInTheDocument();
  });

  it("says the game most rows share once, and a row in another game its own", async () => {
    await seed(mistake({ id: "a" }), mistake({ id: "b", hole: ["Qh", "Qd"] }), mistake({ id: "c", hole: ["2h", "2d"], game: "Heads-up 40bb" }));
    page();
    const list = await screen.findByRole("region", { name: "Past mistakes" });
    const game = mistake().game;
    expect(within(list).getByText(`Mostly ${game} ·`)).toBeInTheDocument();
    const rows = within(list).getAllByRole("listitem");
    expect(rows.filter((r) => r.textContent?.includes(game))).toHaveLength(0);
    expect(rows.filter((r) => r.textContent?.includes("Heads-up 40bb"))).toHaveLength(1);
  });

  it("says a retry's pot by the board and the price on Call, not in the line of the hand", async () => {
    const mix = [{ action: "fold", freq: 0.2, ev: 0 }, { action: "call", freq: 0.8, ev: 1 }];
    const m = mistake({ due: PAST, street: "flop", board: ["6c", "5s", "3d"], seat: "BB", players: 2, pot: 9.63, study: "p=2&s=100&pre=SB:r2.5,BB:c&b=6c5s3d&flop=BB:x,SB:b4.13", mix, chose: "fold", grade: { ...mistake().grade, a: 0, best: 1 } });
    await seed(m);
    ask.next.mockResolvedValue(answer({ mix }));
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Retry the next one" }));
    const retry = await screen.findByRole("region", { name: "Retry" });
    // (the flop's pot as the table has it: 2.5 each preflop)
    expect(within(retry).getByText("5bb")).toBeInTheDocument();
    const line = within(retry).getByRole("list", { name: "The hand so far" });
    expect(line).not.toHaveTextContent(/pot|to call/);
    expect(line).toHaveTextContent("BB checks, BTN/SB bets 4.13bb · BB to act");
    expect(await within(retry).findByRole("button", { name: /^call 4\.13bb$/ })).toBeInTheDocument();
  });

  it("labels a chart's mistake by frequency, never EV lost or a solve", async () => {
    await seed(chartMistake({ due: PAST }));
    page();
    const list = await screen.findByRole("region", { name: "Past mistakes" });
    expect(within(list).getByText("by frequency, no EV: the chart plays it 3.0%")).toBeInTheDocument();
    expect(within(list).queryByText(/bb lost/)).toBeNull();
    expect(within(list).getAllByText(/Preflop charts/i).length).toBeGreaterThan(0);
    expect(within(list).getByText(/^Graded against (≈ )?Preflop charts \(not a solve\)/)).toBeInTheDocument();
  });

  it("says where Study can't open a spot", async () => {
    await seed(mistake({ study: null }));
    page();
    expect(await screen.findByText(/Study can.t set up this game/)).toBeInTheDocument();
  });

  it("retries a due spot like with like: the first grade beside this one, a step on, and it's kept", async () => {
    await seed(mistake({ due: PAST }));
    ask.next.mockResolvedValue(answer());
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Retry the next one" }));
    const options = await screen.findByRole("group", { name: "Your options" });
    expect(within(options).getAllByRole("button").map((b) => b.textContent?.replace(/^(⇧?[A-Z]|\d)/, ""))).toEqual(["check", "bet 33% (2bb)"]);
    expect(options.textContent).not.toMatch(/%.*%/); // no mix shown before you pick
    fireEvent.click(within(options).getByRole("button", { name: /bet 33%/ }));
    const panel = screen.getByRole("region", { name: "Retry" });
    expect(within(panel).getByText(/Same kind of answer both times/)).toBeInTheDocument();
    expect(await within(panel).findByText(/One step on: due in 3 days/)).toBeInTheDocument();
    const [m] = (await listMistakes()).list;
    expect(m).toMatchObject({ step: 1, tries: [{ verdict: "Best", ok: true, like: true, moved: true }] });
    // (the options stay, as a drill's do: yours marked, none to press again)
    expect(within(options).getAllByRole("button").map((b) => [b.getAttribute("aria-pressed"), (b as HTMLButtonElement).disabled])).toEqual([["false", true], ["true", true]]);
    fireEvent.click(within(panel).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("region", { name: "Retry" })).toBeNull();
  });

  it("takes a key, and a miss goes back", async () => {
    await seed(mistake({ due: PAST, step: 2 }));
    ask.next.mockResolvedValue(answer({ mix: [{ action: "check", freq: 0.01, ev: 4 }, { action: "bet 33%", freq: 0.99, ev: 4.4, amount: 2 }] }));
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Retry the next one" }));
    await screen.findByRole("group", { name: "Your options" });
    // (the options reach the DOM a flush before the effect puts the key listener on window, and findBy can resolve on
    // that first flush: without this the key lands on nothing. It never did here, but did on CI under load.)
    await act(async () => {});
    fireEvent.keyDown(window, { key: "1" });
    expect(await screen.findByText(/One step back: due in 3 days/)).toBeInTheDocument();
    expect((await listMistakes()).list[0]).toMatchObject({ step: 1, tries: [{ ok: false, chose: "check" }] });
  });

  it("doesn't set grades side by side when the answer's source has changed, and says what changed", async () => {
    await seed(mistake({ due: PAST, provenance: STORED }));
    ask.next.mockResolvedValue(answer());
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Retry the next one" }));
    fireEvent.click(within(await screen.findByRole("group", { name: "Your options" })).getByRole("button", { name: /bet 33%/ }));
    const panel = screen.getByRole("region", { name: "Retry" });
    expect(within(panel).getByText(/The answer has changed, so these two grades aren.t compared/)).toBeInTheDocument();
    expect(within(panel).getByText(/first graded against .*the answer now is/i)).toBeInTheDocument();
    expect(within(panel).queryByText(/Same kind of answer/)).toBeNull();
    expect(within(panel).getByText(/Under this answer your first pick, check, grades/)).toBeInTheDocument();
    await waitFor(async () => expect((await listMistakes()).list[0]?.tries[0]?.like).toBe(false));
  });

  it("grades a chart's retry by frequency", async () => {
    const m = chartMistake({ due: PAST });
    await seed(m);
    ask.next.mockResolvedValue(answer({ mix: m.mix, pot: m.pot, provenance: CHART }));
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Retry the next one" }));
    fireEvent.click(within(await screen.findByRole("group", { name: "Your options" })).getByRole("button", { name: /fold/ }));
    const panel = screen.getByRole("region", { name: "Retry" });
    expect(within(panel).getByText(/Same kind of answer/).textContent).toMatch(/by frequency, no EV/);
    expect(within(panel).queryByText(/bb lost/)).toBeNull();
  });

  it("leaves the schedule alone on a retry before its day", async () => {
    const m = mistake({ due: Date.now() + 5 * 86_400_000 });
    await seed(m);
    ask.next.mockResolvedValue(answer());
    page();
    fireEvent.click(await screen.findByRole("button", { name: /^Retry early/ }));
    fireEvent.click(within(await screen.findByRole("group", { name: "Your options" })).getByRole("button", { name: /bet 33%/ }));
    expect(await screen.findByText(/Before its day, so its date doesn.t move/)).toBeInTheDocument();
    expect((await listMistakes()).list[0]).toMatchObject({ step: 0, due: m.due, tries: [{ moved: false }] });
  });

  it("says when there's no answer to grade against, moves nothing, and can ask again", async () => {
    await seed(mistake({ due: PAST }));
    ask.next.mockRejectedValueOnce(new Error("this library doesn't hold it any more"));
    ask.next.mockResolvedValueOnce(answer());
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Retry the next one" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/doesn't hold it any more.*Nothing has changed on its schedule/);
    expect((await listMistakes()).list[0]).toMatchObject({ step: 0, tries: [] });
    fireEvent.click(screen.getByRole("button", { name: "Ask again" }));
    expect(await screen.findByRole("group", { name: "Your options" })).toBeInTheDocument();
  });

  it("goes on to the next one due", async () => {
    await seed(mistake({ id: "a", due: PAST }), chartMistake({ id: "b", due: PAST + 1 }));
    ask.next.mockResolvedValue(answer());
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Retry the next one" }));
    fireEvent.click(within(await screen.findByRole("group", { name: "Your options" })).getByRole("button", { name: /bet 33%/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Next one due" }));
    expect(await within(screen.getByRole("region", { name: "Retry" })).findByText(/^preflop · missed/)).toBeInTheDocument();
  });

  describe("an entry from Analyze", () => {
    const keptAsk = { via: "kept", hand: "h1", decision: "h1|turn|1" } as const;
    const provenance = { ...LIVE, transport: "kept", keptLabel: "Live solve (Quick) · medium confidence" } as const;
    const kept = (x: Partial<MistakeRecord> = {}) => mistake({ id: "k", from: "analyze", ask: keptAsk, provenance, due: PAST, ...x });

    it("says a grade stopped at Inaccuracy by a rough solve, in its row and beside the retry", async () => {
      ask.next.mockImplementation(async () => answer({ provenance }));
      const capped = { ...kept().grade, verdict: "Inaccuracy", loss: 2, lossPct: 30, capped: true } as const;
      await seed(kept({ grade: capped }));
      page();
      const row = await screen.findByText(CAPPED_WORDS);
      expect(row).toBeInTheDocument();
      fireEvent.click(await screen.findByRole("button", { name: "Retry the next one" }));
      fireEvent.click(within(await screen.findByRole("group", { name: "Your options" })).getByRole("button", { name: /check/ }));
      expect(await screen.findByText(`Your first grade: ${CAPPED_WORDS}`)).toBeInTheDocument();
    });

    it("says nothing of a cap on a grade that wasn't", async () => {
      await seed(kept());
      page();
      await screen.findByText(/Added from Analyze/);
      expect(screen.queryByText(CAPPED_WORDS)).toBeNull();
    });

    it("says where it came from, keeps its provenance and links to its hand", async () => {
      await seed(kept(), kept({ id: "l", from: "leak", hole: ["Qh", "Qd"], times: 3 }));
      page();
      expect(await screen.findByText(/Added from Analyze/)).toBeInTheDocument();
      expect(screen.getByText(/From a leak drill/)).toBeInTheDocument();
      expect(screen.getByText(/missed 3 times/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "How these answers were produced" }));
      expect(screen.getAllByText(/Live solve \(Quick\) · medium confidence/).length).toBeGreaterThan(0);
      expect(screen.getAllByRole("link", { name: "Open the hand" })[0]).toHaveAttribute("href", "/analyze?hand=h1");
    });

    it("retries against the answer kept, says so, and says it's the same answer", async () => {
      ask.next.mockImplementation(async () => answer({ provenance }));
      await seed(kept());
      page();
      fireEvent.click(await screen.findByRole("button", { name: "Retry the next one" }));
      expect(await screen.findByText(/Against the answer kept in Analyze; nothing solved/)).toBeInTheDocument();
      fireEvent.click(await screen.findByRole("button", { name: /bet 33%/ }));
      expect(await screen.findByText(/The same answer both times/)).toBeInTheDocument();
      await waitFor(async () => expect((await listMistakes()).list[0]).toMatchObject({ step: 1 }));
    });
  });

  describe("deleting an entry", () => {
    const two = () => seed(mistake({ id: "a", due: PAST, hole: ["Ah", "Kd"] }), mistake({ id: "b", due: PAST + 1, hole: ["Qh", "Qd"] }));

    it("asks once more, then it's gone, says so, and the keyboard goes to the row in its place", async () => {
      await two();
      page();
      fireEvent.click(await screen.findByRole("button", { name: "Delete: Ah Kd, flop" }));
      expect((await listMistakes()).list).toHaveLength(2);
      fireEvent.click(screen.getByRole("button", { name: "Delete this entry" }));
      await waitFor(async () => expect((await listMistakes()).list.map((m) => m.id)).toEqual(["b"]));
      expect(await screen.findByText("Entry deleted.")).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole("button", { name: "Delete: Ah Kd, flop" })).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete: Qh Qd, flop" }).closest("li")));
    });

    it("keeps it on Keep", async () => {
      await two();
      page();
      fireEvent.click(await screen.findByRole("button", { name: "Delete: Ah Kd, flop" }));
      fireEvent.click(screen.getByRole("button", { name: "Keep" }));
      expect(screen.queryByRole("button", { name: "Delete this entry" })).toBeNull();
      expect((await listMistakes()).list).toHaveLength(2);
    });

    it("closes a retry open on it", async () => {
      ask.next.mockReturnValue(new Promise(() => undefined));
      await seed(mistake({ id: "a", due: PAST }));
      page();
      fireEvent.click(await screen.findByRole("button", { name: "Retry the next one" }));
      expect(await screen.findByRole("heading", { name: /Retry/ })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Delete: Ah Kd, flop" }));
      fireEvent.click(screen.getByRole("button", { name: "Delete this entry" }));
      await waitFor(() => expect(screen.queryByRole("heading", { name: /Retry/ })).toBeNull());
      expect(await screen.findByText(/No mistakes yet/)).toBeInTheDocument();
    });
  });

  it("counts a damaged record and shows the rest", async () => {
    await seed(mistake({ id: "good" }));
    await (await db())!.put("mistakes", { id: "bad", street: "flop", due: 1, lastAt: 2 } as never);
    page();
    expect(await screen.findByText(/1 record kept here couldn.t be read, and is left out/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Past mistakes" })).toBeInTheDocument();
  });

  it("filters by street and shows more on request", async () => {
    await seed(...Array.from({ length: 33 }, (_, i) => mistake({ id: `m${i}`, lastAt: i })), chartMistake());
    page();
    const list = await screen.findByRole("region", { name: "Past mistakes" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(30);
    fireEvent.click(within(list).getByRole("button", { name: "Show 4 more of 4" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(34);
    fireEvent.change(within(list).getByRole("combobox", { name: "Street" }), { target: { value: "preflop" } });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  });

  it("takes focus to the retry, and hands it back to what opened it", async () => {
    await seed(mistake({ due: PAST }));
    ask.next.mockReturnValue(new Promise(() => {}));
    page();
    const row = await screen.findByRole("button", { name: /^Retry: / });
    row.focus();
    fireEvent.click(row);
    const panel = await screen.findByRole("region", { name: "Retry" });
    expect(panel).toHaveFocus();
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Retry" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Retry: / })).toHaveFocus();
  });

  describe("the plan on it", () => {
    const hand = { id: "h1", site: "PokerStars", number: "h1", hero: "BTN", playedAt: 1, importedAt: 1, importId: "i1", text: "" } as HandRecord;
    const decision = (i: number): DecisionRecord =>
      ({
        id: `d${i}`,
        handId: "h1",
        street: "flop",
        i: 0,
        pos: "BTN",
        action: "bet 1.8",
        situation: "SRP · IP · checked to",
        role: "PFR",
        facing: false,
        multi: false,
        ip: true,
        mix: [["check", 0.6, 3.1], ["bet 33%", 0.4, 2.1]],
        verdict: "Mistake",
        evLossBb: 1,
        lossPct: 10,
        pot: 5.5,
        source: "library",
        label: "Precomputed solution · srp_btn_bb",
        gradedAt: 0,
      }) as DecisionRecord;

    it("shows the leaks, the drill once and the lessons, with what's due said only in Due now", async () => {
      const d = (await db())!;
      await d.put("hands", hand);
      for (let i = 0; i < 40; i++) await d.put("decisions", decision(i));
      await seed(mistake({ due: PAST }));
      page();
      const drill = await screen.findByRole("region", { name: "Practice drill" });
      expect(within(drill).getAllByText("Practice the flop from BTN")).toHaveLength(1);
      expect(within(drill).getByRole("link", { name: "Practice the flop from BTN" })).toHaveAttribute("href", "/practice?play=srp&seat=BTN&players=6&stack=100");
      expect(screen.getByRole("region", { name: "Leaks" })).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Review queue" })).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Reviews due" })).toBeNull();
      expect(screen.queryByRole("status", { name: "Next step" })).toBeNull();
      expect(screen.queryByText(/Nothing is waiting on more hands/)).toBeNull();
      expect(screen.getByRole("heading", { name: "Lessons" })).toBeInTheDocument();
      // (the next lesson's, and one for each in the list of them)
      expect(await screen.findAllByRole("link", { name: /^Drill it/ })).toHaveLength(LESSONS.length + 1);
    });
  });
});
