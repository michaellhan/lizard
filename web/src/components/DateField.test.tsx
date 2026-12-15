import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { DateField } from "./DateField";

afterEach(cleanup);

function Field({ start = null, min, max, onPick }: { start?: string | null; min?: string; max?: string; onPick?: (d: string | null) => void }) {
  const [v, setV] = useState<string | null>(start);
  return (
    <>
      <DateField
        label="From"
        value={v}
        min={min}
        max={max}
        marked={new Set(["2026-01-30", "2026-02-03"])}
        onChange={(d) => {
          setV(d);
          onPick?.(d);
        }}
      />
      <button>elsewhere</button>
    </>
  );
}

const field = () => screen.getByRole("button", { name: /^From:/ });
const day = (name: RegExp) => within(screen.getByRole("dialog")).getByRole("button", { name });
const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });
const at = () => document.activeElement?.getAttribute("data-day");

describe("DateField", () => {
  it("opens on the last day there is, marks the days played, crosses out the rest, and takes a pick", () => {
    const picks: (string | null)[] = [];
    render(<Field min="2026-01-30" max="2026-02-03" onPick={(d) => picks.push(d)} />);
    expect(field()).toHaveAccessibleName("From: Any day");
    fireEvent.click(field());
    expect(screen.getByRole("grid", { name: "February 2026" })).toBeInTheDocument();
    expect(at()).toBe("2026-02-03");
    expect(day(/February 3, 2026, hands played/)).toBeEnabled();
    expect(day(/February 4, 2026/)).toBeDisabled();
    fireEvent.click(day(/Next month/));
    expect(screen.getByRole("grid", { name: "February 2026" })).toBeInTheDocument();
    fireEvent.click(day(/Previous month/));
    expect(day(/January 29, 2026/)).toBeDisabled();
    fireEvent.click(day(/January 30, 2026/));
    expect(picks).toEqual(["2026-01-30"]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(field()).toHaveFocus();
    expect(field()).toHaveAccessibleName("From: Jan 30, 2026");
    // and back to any day
    fireEvent.click(field());
    fireEvent.click(day(/Any day/));
    expect(picks).toEqual(["2026-01-30", null]);
    expect(field()).toHaveTextContent("Any");
  });

  it("walks the days, weeks and months by keyboard, within the days there are", () => {
    render(<Field start="2024-01-31" min="2023-11-15" max="2024-03-10" />);
    fireEvent.click(field());
    expect(at()).toBe("2024-01-31");
    const steps = { ArrowRight: "2024-02-01", ArrowLeft: "2024-01-31", PageDown: "2024-02-29", Home: "2024-02-25", End: "2024-03-02", ArrowDown: "2024-03-09", ArrowUp: "2024-03-02" };
    for (const [k, to] of Object.entries(steps)) {
      // (handled, so the page's own arrow keys leave it alone)
      expect(key(k)).toBe(false);
      expect(at()).toBe(to);
    }
    key("PageDown");
    expect(at()).toBe("2024-03-10");
    key("Escape");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(field()).toHaveFocus();
    expect(field()).toHaveTextContent("Jan 31, 2024");
  });

  it("closes on a press elsewhere, and reads a day that isn't one as none", () => {
    render(<Field start="2026-02-31" />);
    expect(field()).toHaveTextContent("Any");
    fireEvent.click(field());
    expect(screen.getByRole("dialog", { name: "From: choose a day" })).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "elsewhere" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
