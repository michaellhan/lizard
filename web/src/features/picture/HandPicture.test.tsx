// "Save as picture": the panel it opens, the PNG it saves, and that the names stay out until they're asked for. (jsdom has
// no canvas: one that keeps what's written on it stands in.)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordOf } from "@/features/analyze/analyze";
import { finish, newHand, withVillain } from "@/features/practice/practice";
import { importHand } from "@/hh/replay";
import { HandPicture, type PictureOf } from "./HandPicture";

const text = readFileSync(join(process.cwd(), "..", "solver", "tests", "data", "hh", "stars_6max_srp.txt"), "utf8");
const replayed = importHand(text);
const hand = recordOf(text, replayed, { id: "i", name: "f", at: 0 });
const analyzed: PictureOf = { kind: "analyze", hand, replayed, decisions: [] };
const other = replayed.hand.seats.find((s) => s.pos === "BB")!.name;
const practiced = (n: number): PictureOf => {
  const h = withVillain({ ...newHand(2, 100, n, 7 + n), hero: "SB" }, { pos: "SB", action: "fold" });
  return { kind: "practice", hand: { ...h, result: finish(h) } };
};

let drawn: string[] = [];
let saved: { name: string; href: string }[] = [];
let blob: Blob | null;
beforeEach(() => {
  drawn = [];
  saved = [];
  blob = new Blob(["png"], { type: "image/png" });
  const ctx = { measureText: (t: string) => ({ width: t.length * 7 }), fillText: (t: string) => void drawn.push(t), scale: vi.fn(), fillRect: () => void (drawn = []), beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(blob));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, href: this.href });
  });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Save as picture" }));
  return screen.findByRole("region", { name: "Hand picture" });
};

describe("Save as picture", () => {
  it("opens the picture with its words for a screen reader, saves a PNG, and closes back to its button", async () => {
    render(<HandPicture of={analyzed} />);
    const button = screen.getByRole("button", { name: "Save as picture" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    const panel = await open();
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("heading", { name: "Hand picture" })).toHaveFocus();
    expect(screen.getByRole("img", { name: /^PokerStars hand\..*You are BTN with/ })).toBeInTheDocument();
    expect(panel).toHaveTextContent("Made in this page; nothing is uploaded.");
    expect(drawn.join(" ")).toContain("PokerStars hand");
    fireEvent.click(screen.getByRole("button", { name: "Save PNG" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved by your browser.");
    expect(saved).toEqual([{ name: `lizard-hand-${hand.hole}.png`, href: "blob:x" }]);
    fireEvent.click(screen.getByRole("button", { name: "Close picture" }));
    expect(screen.queryByRole("region", { name: "Hand picture" })).toBeNull();
    expect(button).toHaveFocus();
  });

  it("has other players' names only where they're asked for", async () => {
    render(<HandPicture of={analyzed} />);
    await open();
    const box = screen.getByRole("checkbox", { name: "Show the other players’ screen names" });
    expect(box).not.toBeChecked();
    expect(drawn.join("")).not.toContain(other);
    fireEvent.click(box);
    await waitFor(() => expect(drawn.join("").replace(/\s/g, "")).toContain(other.replace(/\s/g, "")));
    expect(screen.getByRole("img", { name: new RegExp(other) })).toBeInTheDocument();
  });

  it("stays the hand it was opened on when the next one ends", async () => {
    const { rerender } = render(<HandPicture of={practiced(0)} />);
    await open();
    expect(screen.queryByRole("checkbox")).toBeNull();
    const was = screen.getByRole("img").getAttribute("aria-label");
    rerender(<HandPicture of={practiced(1)} />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(was);
    fireEvent.click(screen.getByRole("button", { name: "Close picture" }));
    await open();
    expect(screen.getByRole("img").getAttribute("aria-label")).not.toBe(was);
  });

  it("says so where the browser can't make one", async () => {
    blob = null;
    render(<HandPicture of={practiced(0)} />);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Save PNG" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved: this browser couldn't make the picture.");
    expect(saved).toEqual([]);
  });
});
