// How a synthetic table looks: two sets of styles for the screenshot reader's betting tests, drawn by draw.mjs. The
// reader is written and tuned against TUNED only; HELD_OUT is there to be measured, never looked at to fix a reading, and
// the two share no font, felt, seat plate, chip, label wording, pot label or card back. Nothing here copies a poker
// room: the layouts are made up, with the parts most tables have.
import { pick } from "./hands.mjs";

export const TUNED = {
  name: "tuned",
  fonts: ["Arial", "Verdana", "Tahoma", "Helvetica Neue", "Trebuchet MS", "Georgia", "Times New Roman"],
  sizes: [[960, 600], [1100, 690], [1280, 800], [880, 560], [460, 840]],
  shapes: ["ellipse", "stadium"],
  // page, rim, felt, ink on them
  felts: [
    ["#2a1a10", "#3a2a1a", "#1f6f43", "#f2f2f2"],
    ["#1a1a1a", "#101820", "#1d4f8a", "#f2f2f2"],
    ["#0b0c0e", "#26292e", "#3b3f45", "#f2f2f2"],
    ["#1a1010", "#3a2020", "#7a1f2b", "#f6eaea"],
    // light tables
    ["#e9e6df", "#b9b2a3", "#d6d2c6", "#222222"],
    ["#f4f5f7", "#c9ced6", "#dfe5ec", "#1c2430"],
  ],
  plates: [
    { kind: "two-line", bg: "#15181c", border: "2px solid #4a4f57", name: "#dddddd", stack: "#ffffff", radius: 10 },
    { kind: "two-line", bg: "#23303d", border: "none", name: "#b8c4d0", stack: "#ffd866", radius: 4 },
    { kind: "stack-first", bg: "#1b1b1f", border: "1px solid #6b6b75", name: "#a9a9b4", stack: "#8ee28e", radius: 22 },
    { kind: "avatar", bg: "#202328", border: "2px solid #707884", name: "#e4e4e4", stack: "#ffffff", radius: 8 },
    { kind: "two-line", bg: "#ffffff", border: "1px solid #9aa0a8", name: "#444444", stack: "#111111", radius: 8 },
  ],
  bets: [
    { kind: "chip-left", chips: ["#c8372d", "#2d6fc8", "#2f9e44"] },
    { kind: "pill", bg: "rgba(0,0,0,.55)", ink: "#ffffff" },
    { kind: "chip-above", chips: ["#e0a526", "#7a3fb0"] },
    { kind: "plain" },
  ],
  labels: [
    { where: "name", words: { fold: "Fold", check: "Check", call: "Call", bet: "Bet", raise: "Raise", allin: "All-in", straddle: "Straddle" } },
    { where: "tag", words: { fold: "FOLD", check: "CHECK", call: "CALL", bet: "BET", raise: "RAISE", allin: "ALL IN", straddle: "STRADDLE" }, bg: "#f0b429", ink: "#1a1a1a" },
    { where: "tag", words: { fold: "Fold", check: "Check", call: "Call", bet: "Bet", raise: "Raise", allin: "All-in", straddle: "Straddle" }, bg: "#2563a8", ink: "#ffffff", amount: true },
    { where: "none" },
    { where: "none" },
  ],
  backs: [{ kind: "stripes", a: "#a3262e", b: "#f3eaea" }, { kind: "framed", a: "#24478f", b: "#ffffff" }, { kind: "none" }],
  // how a folded seat shows beside its missing cards
  folded: [{ dim: 0.45 }, { dim: 1 }, { dim: 0.45, word: true }],
  pots: [{ kind: "total", text: "Pot: " }, { kind: "total", text: "Total pot: " }, { kind: "total", text: "POT " }, { kind: "both", text: "Total pot: ", main: "Main pot: " }, { kind: "collected", text: "Pot " }],
  headers: {
    plain: ["NL Hold'em S/B", "Blinds S/B", "No Limit Hold'em - S/B"],
    ante: ["Blinds S/B Ante A", "NL Hold'em S/B (A)", "Level 7: S/B/A"],
    bbAnte: ["Blinds S/B, BB ante A", "NL Hold'em S/B (BB ante A)"],
    straddle: ["NL Hold'em S/B/T", "NL Hold'em S/B, straddle T"],
  },
  cards: ["classic", "classic", "four-ink", "four-face", "big-index", "centre"],
  tilts: [0, 0, 0, 7],
  dealers: [{ bg: "#f4f4f4", ink: "#111111", ring: "#999999" }, { bg: "#f2c230", ink: "#222222", ring: "#8a6a10" }],
  clutter: ["Hand #2048113377", "Table Kestrel 12", ""],
  buttons: [null, { bg: "#33404d", ink: "#ffffff" }],
};

export const HELD_OUT = {
  name: "held-out",
  fonts: ["Gill Sans", "Avenir Next", "Optima", "Hoefler Text", "Seravek", "PT Sans"],
  sizes: [[1024, 640], [1200, 720], [920, 620], [480, 900]],
  shapes: ["rounded-rect", "ellipse"],
  felts: [
    ["#141022", "#2c2346", "#4b3a7a", "#f4f0ff"],
    ["#0d1f1f", "#12383a", "#17686b", "#eefafa"],
    ["#201a14", "#4a3826", "#8a6a3c", "#fff8ea"],
    ["#eef4ee", "#a8bfa8", "#cfe3cf", "#16301a"],
  ],
  plates: [
    { kind: "two-line", bg: "#0f2a33", border: "3px solid #3fb6c9", name: "#cfeef4", stack: "#ffffff", radius: 14 },
    { kind: "stack-first", bg: "#3a2d5c", border: "none", name: "#c9bdf0", stack: "#ffe08a", radius: 6 },
    { kind: "avatar", bg: "#2b2622", border: "1px solid #c4a674", name: "#eee2cf", stack: "#f6d48f", radius: 16 },
    { kind: "two-line", bg: "#f1f4f1", border: "2px solid #6f8f73", name: "#3c5240", stack: "#0c1f10", radius: 3 },
  ],
  bets: [
    { kind: "chip-right", chips: ["#1fa3b8", "#d85f9c"] },
    { kind: "pill", bg: "#f7f2e2", ink: "#23201a" },
    { kind: "chip-left", chips: ["#e07b29", "#3d3d46"] },
  ],
  labels: [
    { where: "name", words: { fold: "Folded", check: "Checks", call: "Calls", bet: "Bets", raise: "Raises", allin: "ALL-IN", straddle: "Straddles" } },
    { where: "tag", words: { fold: "folds", check: "checks", call: "calls", bet: "bets", raise: "raises to", allin: "all in", straddle: "straddle" }, bg: "#e7e0ff", ink: "#2b2050", amount: true },
    { where: "none" },
  ],
  backs: [{ kind: "solid", a: "#0f7f6a", b: "#0f7f6a" }, { kind: "framed", a: "#8c1f5c", b: "#f4e9d8" }, { kind: "none" }],
  folded: [{ dim: 0.35 }, { dim: 0.6, word: true }, { dim: 1 }],
  pots: [{ kind: "total", text: "Pot total: " }, { kind: "total", text: "Pot = " }, { kind: "collected", text: "Main pot " }, { kind: "both", text: "Pot: ", main: "Main: " }],
  headers: {
    plain: ["Stakes S/B", "Hold'em No Limit (S/B)", "S / B NLHE"],
    ante: ["S / B ante A", "Stakes S/B, A ante"],
    bbAnte: ["S / B big blind ante A", "Stakes S/B (A BBA)"],
    straddle: ["Stakes S/B (T straddle)", "S / B / T NLHE"],
  },
  cards: ["classic", "four-ink", "four-face", "big-index", "centre"],
  tilts: [0, 0, 5, 10],
  dealers: [{ bg: "#222228", ink: "#f2f2f2", ring: "#cccccc" }, { bg: "#ffffff", ink: "#b01f2e", ring: "#b01f2e" }],
  clutter: ["Time 12:48", "No. 88310-2", "6-Max Regular"],
  buttons: [null, { bg: "#d9e8da", ink: "#14301a" }],
};

/** One style drawn from a set. */
export function makeStyle(r, set, opts = {}) {
  const felt = pick(r, set.felts);
  const font = pick(r, set.fonts);
  const buttons = pick(r, set.buttons);
  const backs = pick(r, set.backs);
  const labels = pick(r, set.labels);
  let folded = pick(r, set.folded);
  // (a table that shows a fold in no way at all is rare: where there are no card backs, the fold is dimmed or said)
  if (backs.kind === "none" && folded.dim === 1) folded = set.folded[0];
  return {
    set: set.name,
    size: pick(r, set.sizes),
    shape: pick(r, set.shapes),
    felt,
    light: parseInt(felt[2].slice(1, 3), 16) > 180,
    font,
    plate: pick(r, set.plates),
    bet: pick(r, set.bets),
    labels,
    backs,
    folded,
    pot: pick(r, set.pots),
    headers: set.headers,
    cards: pick(r, set.cards),
    tilt: pick(r, set.tilts),
    overlap: r() < 0.5,
    dealer: pick(r, set.dealers),
    clutter: pick(r, set.clutter),
    buttons,
    cardScale: 0.85 + r() * 0.4,
    inBB: r() < 0.3,
    svgSuits: r() < 0.4,
    // a felt lit from the middle, a picture at twice the pixels (a phone's, a Retina Mac's), one saved as a JPEG
    gradient: r() < 0.4,
    density: r() < 0.3 ? 2 : 1,
    jpeg: r() < 0.2 ? 80 : 0,
    ...opts,
  };
}
