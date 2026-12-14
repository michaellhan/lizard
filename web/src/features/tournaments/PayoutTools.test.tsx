import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PayoutTools } from "./PayoutTools";

vi.mock("@/data/saved", () => ({ listSpots: () => Promise.resolve([]) }));

describe("PayoutTools: a room's posted schedule by entrants", () => {
  it("fills the payouts from Crown Melbourne's 8-handed schedule for the entrants typed, with its source and date", async () => {
    const onPayouts = vi.fn();
    render(<PayoutTools playersLeft={9} onPayouts={onPayouts} />);
    fireEvent.change(screen.getByLabelText("A room's posted payouts"), { target: { value: "roommtt:Crown Melbourne|VPC 2026, 8-handed" } });
    fireEvent.change(screen.getByLabelText("Entrants (room table)"), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: "Use posted" }));
    expect(onPayouts).toHaveBeenCalledWith("22.4 13.5 8.75 6.55 5 4.05 3.35 2.65 2.05");
    await waitFor(() => expect(screen.getByText(/VPC 2026, 8-handed, 475-539 entrants, as posted by Crown Melbourne on 2026-12-14: 63 places paid; the first 9/)).toBeTruthy());
    expect(screen.getByRole("link", { name: /Source: 2026 Victorian Poker Championship/ }).getAttribute("href")).toMatch(/^https:\/\/www\.crownmelbourne\.com\.au\//);
  });

  it("says what a schedule covers when the entrants are outside it, and says a posted slip when it applies one", () => {
    const onPayouts = vi.fn();
    render(<PayoutTools playersLeft={9} onPayouts={onPayouts} />);
    fireEvent.change(screen.getByLabelText("A room's posted payouts"), { target: { value: "roommtt:RunGood Poker Series|PLO ring event (2023 Kansas City)" } });
    fireEvent.change(screen.getByLabelText("Entrants (room table)"), { target: { value: "5" } });
    expect(screen.getByText("RunGood Poker Series's posted tables here (PLO ring event (2023 Kansas City)) cover 10 to 900 entrants.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Use posted" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("A room's posted payouts"), { target: { value: "roommtt:Caesars Windsor|Tournament prize structure (March 2020)" } });
    fireEvent.change(screen.getByLabelText("Entrants (room table)"), { target: { value: "360" } });
    fireEvent.click(screen.getByRole("button", { name: "Use posted" }));
    expect(screen.getByText(/It adds up to 100\.10%, as posted/)).toBeTruthy();
  });
});
