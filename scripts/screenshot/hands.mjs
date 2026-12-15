// Random but legal no-limit hands, stopped at a decision (or at a showdown), for the synthetic screenshots: every chip in
// front of a player, behind and in the pot follows from the line, so a picture's truth is the line itself. The players
// are dice, not poker players: how often they open, 3bet, limp or bet, and for how much, is made up here, so a reader's
// accuracy on these hands says how it does on these hands. Its own small table engine, on purpose: the fixtures' test
// replays each line through the app's engine (web/src/poker/table.ts) and the two must agree on every chip.

/** A seeded random stream (mulberry32), so a run deals the same hands. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = (r, xs) => xs[Math.floor(r() * xs.length)];
const weighted = (r, pairs) => {
  let x = r() * pairs.reduce((a, [, w]) => a + w, 0);
  for (const [v, w] of pairs) if ((x -= w) < 0) return v;
  return pairs.at(-1)[0];
};

export const POSITIONS = {
  2: ["SB", "BB"],
  3: ["BTN", "SB", "BB"],
  4: ["CO", "BTN", "SB", "BB"],
  5: ["HJ", "CO", "BTN", "SB", "BB"],
  6: ["UTG", "HJ", "CO", "BTN", "SB", "BB"],
  7: ["UTG", "LJ", "HJ", "CO", "BTN", "SB", "BB"],
  8: ["UTG", "UTG1", "LJ", "HJ", "CO", "BTN", "SB", "BB"],
  9: ["UTG", "UTG1", "UTG2", "LJ", "HJ", "CO", "BTN", "SB", "BB"],
};

/** Each seat's position, seats numbered clockwise from the hero's (0), with the button at seat `d`. */
export function positionsOf(n, d) {
  const others = POSITIONS[n].filter((p) => p !== "SB" && p !== "BB");
  const order = n === 2 ? ["BB", "SB"] : ["SB", "BB", ...others]; // clockwise from the seat after the button
  const out = new Array(n);
  for (let k = 0; k < n; k++) out[(d + 1 + k) % n] = order[k];
  return out;
}

export function drawDeck(r) {
  const deck = [];
  for (const rk of "AKQJT98765432") for (const s of "shdc") deck.push(rk + s);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const STREETS = ["preflop", "flop", "turn", "river"];
const BOARD = { preflop: 0, flop: 3, turn: 4, river: 5 };

/** Stakes: [small blind, big blind, currency, the smallest chip, what antes may be in big blinds]. */
const CASH = [
  [0.05, 0.1, "$", 0.01],
  [0.25, 0.5, "$", 0.01],
  [0.5, 1, "$", 0.01],
  [1, 2, "$", 0.5],
  [2, 5, "€", 1],
  [5, 10, "$", 1],
];
const CHIPS = [
  [50, 100, "", 5],
  [100, 200, "", 25],
  [400, 800, "", 25],
  [1000, 2000, "", 100],
  [5000, 10000, "", 500],
];

/** One hand dealt and played by dice up to a decision: the line (bb), and every seat's chips. */
export function playHand(r, opts = {}) {
  const n = opts.players ?? weighted(r, [[2, 2], [3, 1], [4, 1], [5, 1], [6, 6], [7, 1], [8, 2], [9, 3]]);
  const tournament = r() < 0.4;
  const [sb, bb, cur, chip] = opts.stakes ?? pick(r, tournament ? CHIPS : CASH);
  const seats = POSITIONS[n];
  const toChip = (x) => Math.max(chip, Math.round((x * bb) / chip) * chip) / bb; // (bb in, bb out, on the chip grid)
  const anteKind = opts.ante ?? (tournament ? pick(r, ["none", "each", "each", "bb"]) : "none");
  const ante = anteKind === "each" ? toChip(pick(r, [0.1, 0.125, 0.12])) : 0;
  const bbAnte = anteKind === "bb" ? 1 : 0;
  const straddle = opts.straddle ?? (!tournament && n >= 4 && r() < 0.12);
  const start = {};
  const base = pick(r, [100, 100, 60, 150, 35]);
  for (const p of seats) start[p] = toChip(r() < 0.3 && !tournament ? 100 : base * (0.4 + r() * 1.4));
  const target = opts.street ?? weighted(r, [["preflop", 5], ["flop", 6], ["turn", 4], ["river", 4]]);
  const line = { preflop: [], flop: [], turn: [], river: [] };
  const inv = Object.fromEntries(seats.map((p) => [p, Math.min(ante, start[p])]));
  if (bbAnte) inv.BB += Math.min(bbAnte, start.BB - inv.BB);
  const active = new Set(seats);
  const allin = new Set();
  const straddler = straddle ? seats[0] : null;
  let decisions = 0;
  const stopAt = opts.stopAt ?? 1 + Math.floor(r() * (target === "preflop" ? Math.min(n + 1, 7) : 4));
  let aggressor = null;
  for (const street of STREETS) {
    const pre = street === "preflop";
    const order = pre ? (straddler ? [...seats.slice(1), straddler] : seats) : n === 2 ? ["BB", "SB"] : ["SB", "BB", ...seats.filter((p) => p !== "SB" && p !== "BB")];
    const bets = Object.fromEntries(seats.map((p) => [p, 0]));
    if (pre) {
      bets.SB = Math.min(sb / bb, start.SB - inv.SB);
      bets.BB = Math.min(1, start.BB - inv.BB);
      if (straddler) bets[straddler] = 2;
    }
    let level = pre ? (straddler ? 2 : 1) : 0;
    let inc = pre ? level : 1;
    let raises = 0;
    const acted = new Set();
    const potStart = Object.values(inv).reduce((a, b) => a + b, 0);
    let i = 0;
    const state = (toAct, over = false) => ({ n, sb, bb, cur, chip, ante, bbAnte, straddle, tournament, start, line, street: street, bets: { ...bets }, inv: { ...inv }, active: [...active], allin: [...allin], toAct, over, potStart, boardN: BOARD[street] });
    for (let guard = 0; guard < 200; guard++) {
      const live = order.filter((p) => active.has(p) && !allin.has(p));
      const pending = live.filter((p) => !acted.has(p) || bets[p] < level - 1e-9);
      if (active.size === 1 || !pending.length || (live.length === 1 && bets[live[0]] >= level - 1e-9)) break;
      const p = order[i++ % order.length];
      if (!pending.includes(p)) continue;
      if (street === target && ++decisions >= stopAt) return state(p);
      const owe = level - bets[p];
      const left = start[p] - inv[p] - bets[p];
      const pot = potStart + Object.values(bets).reduce((a, b) => a + b, 0);
      const act = (action, to) => line[street].push({ pos: p, action, ...(to !== undefined ? { to } : {}) });
      let kind;
      if (pre) {
        if (raises === 0) {
          const late = seats.indexOf(p) / n;
          kind = owe < 1e-9 ? weighted(r, [["check", 8], ["raise", 2]]) : weighted(r, [["fold", 6 - 4 * late], ["raise", 2 + 1.5 * late], ["call", p === "SB" ? 1 : 0.5]]);
        } else if (raises === 1) kind = weighted(r, [["fold", p === "BB" ? 3 : 6], ["call", p === "BB" ? 4 : 2], ["raise", 1.6]]);
        else kind = weighted(r, [["fold", bets[p] > 1.5 ? 3 : 12], ["call", bets[p] > 1.5 ? 4 : 1], ["raise", 1]]);
      } else if (owe < 1e-9) kind = weighted(r, [["check", p === aggressor ? 4 : 7], ["raise", p === aggressor ? 6 : 2]]);
      else kind = weighted(r, [["fold", 3.5], ["call", 5], ["raise", 1.2]]);
      // (the hero, when asked for, stays in: a screenshot is of a hand you're in)
      if (opts.keep === p && kind === "fold") kind = "call";
      if (kind === "fold") {
        active.delete(p);
        act("fold");
        continue;
      }
      if (kind === "raise") {
        let to;
        if (pre) {
          const limpers = line.preflop.filter((a) => a.action === "call").length;
          to = raises === 0 ? pick(r, [2, 2.2, 2.25, 2.5, 2.5, 2.5, 3, 3, 3.5, 4]) * (straddler ? 2 : 1) + limpers : level * (raises === 1 ? pick(r, [2.8, 3, 3, 3.3, 3.5, 4, 4.5]) : pick(r, [2.1, 2.2, 2.3, 2.5]));
        } else to = level < 1e-9 ? pot * pick(r, [0.25, 0.33, 0.33, 0.5, 0.5, 0.66, 0.75, 0.75, 1, 1.25]) : level * pick(r, [2.2, 2.5, 3, 3, 3.5]);
        to = toChip(Math.max(to, level + inc));
        const most = bets[p] + left;
        if (to >= 0.6 * most) to = most;
        if (to <= level + 1e-9 || [...active].every((q) => q === p || allin.has(q))) kind = "call";
        else {
          act(level < 1e-9 ? "bet" : "raise", to);
          inc = Math.max(inc, to - level);
          level = to;
          bets[p] = to;
          raises++;
          aggressor = p;
          acted.clear();
          acted.add(p);
          if (to >= most - 1e-9) allin.add(p);
          continue;
        }
      }
      act(owe < 1e-9 ? "check" : "call");
      bets[p] = Math.min(level, bets[p] + left);
      acted.add(p);
      if (bets[p] + inv[p] >= start[p] - 1e-9) allin.add(p);
    }
    if (active.size === 1) return null; // (everyone folded: no picture worth studying)
    // the bet nobody matched goes back
    const top = seats.reduce((m, p) => (bets[p] > bets[m] ? p : m), seats[0]);
    const second = Math.max(0, ...seats.filter((p) => p !== top).map((p) => bets[p]));
    if (bets[top] > second) bets[top] = second;
    for (const p of seats) {
      inv[p] += bets[p];
      bets[p] = 0;
    }
    for (const p of [...allin]) if (inv[p] < start[p] - 1e-9) allin.delete(p);
    if ([...active].filter((p) => !allin.has(p)).length <= 1) return null; // (run out all-in: nothing left to decide)
    if (street === "river") return target === "river" ? { ...state(null, true), potStart: Object.values(inv).reduce((a, b) => a + b, 0) } : null;
    if (street === target) return null;
  }
  return null;
}
