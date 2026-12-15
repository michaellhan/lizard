// The Tournaments page's list of real final tables: every table with its source, its links to Study and Practice, and what
// the engine plays that the table didn't; Study's link is the table's stored spot.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { pfIcmStage } from "@/features/practice/pfIcmStored";
import { readSetupLink } from "@/features/practice/setupLink";
import { fromSearch } from "@/features/study/studyState";
import { seatsOf } from "@/poker/seats";
import { REAL_TABLE_SET, REAL_TABLES } from "./realTables";
import { RealTableList } from "./RealTableList";

const show = (onSetUp = vi.fn()) => {
  render(
    <MemoryRouter>
      <RealTableList onSetUp={onSetUp} />
    </MemoryRouter>,
  );
  return onSetUp;
};
const row = (name: string) => screen.getByRole("listitem", { name, hidden: true });

describe("the real final tables' list", () => {
  it("has every table with its source, its first hand open in Study and dealt in Practice", () => {
    show();
    expect(screen.getAllByRole("listitem", { hidden: true })).toHaveLength(REAL_TABLES.length);
    for (const [i, t] of REAL_TABLES.entries()) {
      const st = REAL_TABLE_SET[i]!;
      const r = within(row(st.name));
      expect(r.getByRole("link", { name: t.source.title, hidden: true })).toHaveAttribute("href", t.source.url);
      const study = r.getByRole("link", { name: `Study ${st.name}`, hidden: true }).getAttribute("href")!;
      const hand = fromSearch(study.split("?")[1]!)!;
      expect([hand.players, hand.stack, hand.setup?.tournament?.payouts, hand.pf]).toEqual([st.players, Math.max(...st.stacks), st.payouts, "solver"]);
      expect(seatsOf(st.players).map((p) => hand.setup?.stacks?.[p] ?? hand.stack)).toEqual(st.stacks);
      const practice = r.getByRole("link", { name: `Practice ${st.name}`, hidden: true }).getAttribute("href")!;
      const s = readSetupLink(new URL(practice, "http://x").searchParams)!;
      expect(pfIcmStage(s.players, s.stack, s.opts.ante, s.opts.tournament, REAL_TABLE_SET)?.name).toBe(st.name);
    }
  });

  it("says what a table was played at, whose figures they are, and what the solver plays instead", () => {
    show();
    const r = row("WSOP Main Event 2026, 9 left");
    expect(r).toHaveTextContent("9 left, 41bb average (15 to 129bb), at 1M/1.5M, 1.5M big-blind ante.");
    expect(r).toHaveTextContent("The small blind was 1M, 0.67bb; Lizard's solver always posts 0.5bb, so the small blind plays fewer hands here than it should.");
    expect(r).toHaveTextContent("The button was seat 6 in the first hand, from the positions the report gives in hands 2, 3 and 5.");
    expect(within(r).getByRole("table", { name: /^Stacks/, hidden: true })).toHaveTextContent("UTG129.33194,000,000");
    expect(within(r).getByRole("table", { name: /^Prizes/, hidden: true })).toHaveTextContent("1st$10,000,0002nd$6,000,0003rd$3,750,0004th$2,750,000");
    expect(screen.getByText(/Stacks are in big blinds at that blind level\./)).toBeInTheDocument();
    expect(screen.getByText(/class-level model \(approximate\)/)).toBeInTheDocument();
  });

  it("fills in the form with a table", () => {
    const onSetUp = show();
    fireEvent.click(screen.getByRole("button", { name: "Set up EPT Prague Main Event 2026, 5 left", hidden: true }));
    expect(onSetUp).toHaveBeenCalledWith(REAL_TABLE_SET.find((s) => s.name.startsWith("EPT Prague")));
  });
});
