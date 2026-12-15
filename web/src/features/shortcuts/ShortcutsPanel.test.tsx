// Settings' keys (ShortcutsPanel.tsx): a key changed by pressing it, one that's taken said and swapped, and each way back.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useSettings } from "@/state/settings";
import ShortcutsPanel from "./ShortcutsPanel";

const mine = () => useSettings.getState().shortcuts;
const row = (name: string) => screen.getByRole("button", { name: `Change ${name}` }).closest("li")!;
const said = () => screen.getByRole("status");
/** Change pressed on an action, then a key on the button that waits for it. */
const change = (name: string, e: { key: string; shiftKey?: boolean; ctrlKey?: boolean }) => {
  fireEvent.click(screen.getByRole("button", { name: `Change ${name}` }));
  fireEvent.keyDown(screen.getByRole("button", { name: `Press a key for ${name}, or Esc` }), e);
};

beforeEach(() => {
  useSettings.setState({ shortcuts: {} });
  render(<ShortcutsPanel />);
});
afterEach(() => {
  cleanup();
  useSettings.setState({ shortcuts: {} });
});

describe("the keys in Settings", () => {
  it("are changed by pressing the new one, saved at once, and put back", () => {
    expect(row("Fold")).toHaveTextContent("F");
    expect(screen.queryByRole("button", { name: "Reset Fold" })).toBeNull();
    change("Fold", { key: "q" });
    expect(mine()).toEqual({ fold: ["Q"] });
    expect(within(row("Fold")).getByText("Q")).toBeInTheDocument();
    expect(said()).toHaveTextContent("Fold is now Q.");
    fireEvent.click(screen.getByRole("button", { name: "Reset Fold" }));
    expect(mine()).toEqual({});
    expect(said()).toHaveTextContent("Fold is F again.");
    expect(screen.getByRole("button", { name: "Reset all keys" })).toBeDisabled();
  });

  it("say what has a key that's taken, and swap only when told to", () => {
    change("Fold", { key: "h" });
    expect(mine()).toEqual({});
    expect(screen.getByRole("alert")).toHaveTextContent("H is Hint now.");
    fireEvent.click(screen.getByRole("button", { name: "Leave it" }));
    expect(mine()).toEqual({});
    expect(screen.queryByRole("alert")).toBeNull();
    change("Fold", { key: "h" });
    fireEvent.click(screen.getByRole("button", { name: "Use it here; Hint gets F" }));
    expect(mine()).toEqual({ fold: ["H"], hint: ["F"] });
    expect(said()).toHaveTextContent("Fold is now H. Hint is now F.");
    // (Fold's own key is Hint's now, so both go back)
    fireEvent.click(screen.getByRole("button", { name: "Reset Fold" }));
    expect(mine()).toEqual({});
    expect(said()).toHaveTextContent("Fold is F again. Hint went back too, to free it.");
  });

  it("wait for a key that can be used, and stop at Esc or on leaving", () => {
    change("Fold", { key: "Shift" });
    const waiting = () => screen.queryByRole("button", { name: "Press a key for Fold, or Esc" });
    expect(waiting()).not.toBeNull();
    fireEvent.keyDown(waiting()!, { key: "Enter" });
    expect(said()).toHaveTextContent(/That key can't be used\. A letter or a sign can.*stay as they are\./);
    fireEvent.keyDown(waiting()!, { key: "k", ctrlKey: true });
    expect(said()).toHaveTextContent("A key with Ctrl, Alt or Cmd is the browser's. Press one without.");
    expect(waiting()).not.toBeNull();
    fireEvent.keyDown(waiting()!, { key: "Escape" });
    expect(waiting()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change Fold" }));
    fireEvent.blur(waiting()!);
    expect(waiting()).toBeNull();
    expect(mine()).toEqual({});
  });

  it("take Study's arrows there only, and all go back at once", () => {
    change("Back along the line", { key: "," });
    change("Largest bet or raise", { key: "Q", shiftKey: true });
    expect(mine()).toEqual({ back: [","], raiseMax: ["Shift+Q"] });
    change("Forward along the line", { key: "ArrowLeft" });
    expect(mine()).toMatchObject({ forward: ["ArrowLeft"] });
    fireEvent.click(screen.getByRole("button", { name: "Reset all keys" }));
    expect(mine()).toEqual({});
    expect(said()).toHaveTextContent("Every key is its default again.");
  });
});
