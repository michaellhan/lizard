// A synthetic table with its betting, drawn in Chromium: a hand from hands.mjs in a style from styles.mjs, with the bets
// in front of the players, action labels, card backs, folded seats, antes and a straddle. makeHandTable says what is on
// the picture and what a reader should find in it (the truth); drawHand, run in the page, draws it.
import { drawDeck, pick, playHand, positionsOf, POSITIONS, rng } from "./hands.mjs";
import { makeStyle } from "./styles.mjs";

const NAMES = ["Kestrel", "NitPicker", "RiverRat", "ace_hi", "Moose", "Lumen", "vbet", "Quokka", "tilt42", "Sable", "Orca", "fish_77"];
const r2 = (x) => Math.round(x * 100) / 100;
const group = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** One table: the spec drawHand draws, with its truth. The hand is dealt from the seed until one fits the options. */
export function makeHandTable(seed, set, opts = {}) {
  const r = rng(seed);
  const style = makeStyle(r, set, opts.style);
  let h = null;
  let hero = null;
  for (let t = 0; t < 400 && !h; t++) {
    const g = playHand(r, opts.hand);
    if (!g || (opts.want && !opts.want(g))) continue;
    // whose hand it is: mostly the seat to act, sometimes another still in
    const inHand = g.active;
    hero = g.toAct && r() < 0.8 ? g.toAct : pick(r, inHand);
    h = g;
  }
  if (!h) throw new Error(`no hand for seed ${seed}`);
  const n = h.n;
  // the button's seat, so the hero sits at seat 0 (the bottom)
  let d = 0;
  for (; d < n; d++) if (positionsOf(n, d)[0] === hero) break;
  const pos = positionsOf(n, d);
  const grouped = r() < 0.7;
  const money = (bb) => {
    const v = Math.round(bb * h.bb * 100) / 100;
    const s = h.cur && v % 1 ? v.toFixed(2) : String(r2(v));
    const [i, f] = s.split(".");
    return `${h.cur}${grouped ? group(i) : i}${f ? `.${f}` : ""}`;
  };
  const bbSuffix = pick(r, [" BB", "bb", " BB"]);
  const fmt = (bb) => (style.inBB ? `${Math.round(bb * 10) / 10}${bbSuffix}` : money(bb));
  // what the picture shows, in its own unit
  const shown = (bb) => (style.inBB ? Math.round(bb * 10) / 10 : r2(bb * h.bb));
  const bare = (v) => group(String(v));
  const kindOfHead = h.straddle ? "straddle" : h.ante ? "ante" : h.bbAnte ? "bbAnte" : "plain";
  const stake = (v) => `${h.cur}${h.cur && v % 1 ? v.toFixed(2) : bare(v)}`;
  const header = pick(r, style.headers[kindOfHead])
    .replace(/S(?=\s?\/)/, stake(h.sb))
    .replace(/(\/\s?)B(?![A-Za-z])/, (_, a) => a + stake(h.bb))
    .replace(/\bA\b/, h.ante ? bare(r2(h.ante * h.bb)) : bare(h.bb))
    .replace(/\bT\b/, stake(2 * h.bb));
  const bets = Object.values(h.bets).reduce((a, b) => a + b, 0);
  const total = h.over ? h.potStart : h.potStart + bets;
  const potTexts = [];
  const anyBets = bets > 0 && !h.over;
  if (style.pot.kind === "total" || (style.pot.kind === "both" && !anyBets)) potTexts.push(style.pot.text + fmt(total));
  else if (style.pot.kind === "both") potTexts.push(style.pot.text + fmt(total), ...(h.potStart > 0 ? [style.pot.main + fmt(h.potStart)] : []));
  else if (h.potStart > 0) potTexts.push(style.pot.text + fmt(h.over ? total : h.potStart));
  const deck = drawDeck(r);
  const heroCards = [deck.pop(), deck.pop()];
  const board = Array.from({ length: h.boardN }, () => deck.pop());
  // each seat's last action on this street, as a label
  const last = {};
  if (!h.over) for (const a of h.line[h.street]) last[a.pos] = a;
  const streets = ["preflop", "flop", "turn", "river"];
  const foldedOn = {};
  for (const s of streets) for (const a of h.line[s]) if (a.action === "fold") foldedOn[a.pos] = s;
  const W = style.labels.words;
  const labelOf = (p) => {
    if (!W) return null;
    if (foldedOn[p]) return foldedOn[p] === h.street ? { kind: "fold", text: W.fold } : null;
    if (h.allin.includes(p)) return { kind: "all-in", text: W.allin };
    const a = last[p];
    if (!a) return h.straddle && h.street === "preflop" && p === POSITIONS[n][0] ? { kind: "straddle", text: W.straddle } : null;
    const amount = style.labels.amount && (a.action === "bet" || a.action === "raise" || a.action === "call") ? ` ${fmt(h.bets[p])}` : "";
    return { kind: a.action, text: (W[a.action] ?? a.action) + amount };
  };
  const seats = pos.map((p, i) => {
    const folded = !!foldedOn[p];
    const behind = h.start[p] - h.inv[p] - (h.over ? 0 : h.bets[p]);
    const lab = labelOf(p);
    return {
      pos: p,
      name: i === 0 ? "Hero" : pick(r, NAMES),
      stack: h.allin.includes(p) && !folded && behind < 1e-9 ? pick(r, ["All-in", fmt(0)]) : fmt(behind),
      behind: shown(behind),
      folded,
      dim: folded ? style.folded.dim : 1,
      label: lab ?? (folded && style.folded.word ? { kind: "fold", text: "Fold" } : null),
      bet: !h.over && h.bets[p] > 0 ? fmt(h.bets[p]) : null,
      backs: i !== 0 && !folded && !h.over && style.backs.kind !== "none",
      cards: i !== 0 && !folded && h.over ? [deck.pop(), deck.pop()] : null,
    };
  });
  const owe = h.toAct ? Math.max(0, ...Object.values(h.bets)) - h.bets[h.toAct] : 0;
  const buttons = style.buttons && h.toAct === hero ? (owe > 0 ? ["Fold", `Call ${fmt(owe)}`, "Raise"] : ["Check", "Bet"]) : [];
  return {
    seed,
    ...style,
    W: style.size[0],
    H: style.size[1],
    n,
    header,
    potTexts,
    seats,
    button: d,
    hero: heroCards,
    board,
    tenSpacing: -0.08 * r(),
    buttonTexts: buttons,
    truth: {
      set: set.name,
      style: `${style.plate.kind}, ${style.bet.kind}, labels ${style.labels.where}, backs ${style.backs.kind}`,
      font: style.font,
      light: style.light,
      density: style.density,
      jpeg: style.jpeg,
      gradient: style.gradient,
      cardStyle: style.cards,
      tilt: style.tilt,
      players: n,
      heroPos: hero,
      hero: heroCards.join(""),
      board: board.join(""),
      sb: h.sb,
      bb: h.bb,
      unit: style.inBB ? "bb" : "money",
      ante: r2(h.ante * h.bb),
      bbAnte: r2(h.bbAnte * h.bb),
      straddle: h.straddle,
      pot: potTexts.length ? shown(style.pot.kind === "collected" ? h.potStart : total) : null,
      potKind: potTexts.length ? style.pot.kind : "none",
      stacks: Object.fromEntries(pos.map((p, i) => [p, seats[i].behind])),
      bets: Object.fromEntries(pos.filter((p) => !h.over && h.bets[p] > 0).map((p) => [p, shown(h.bets[p])])),
      folded: pos.filter((p) => foldedOn[p]),
      // how a reader could tell who is out: by card backs, dimming or a word; "nothing" where the picture can't say
      foldsShow: style.backs.kind !== "none" || style.folded.dim < 1 || !!style.folded.word,
      labels: Object.fromEntries(seats.filter((s) => s.label).map((s) => [s.pos, s.label.kind])),
      street: h.street,
      over: h.over,
      toAct: h.toAct,
      /** the hand, in big blinds: each seat's chips at the start, and every action */
      start: h.start,
      anteBB: h.ante,
      bbAnteBB: h.bbAnte,
      line: h.line,
    },
  };
}

/** Draws the spec (runs in the page). */
export function drawHand(t) {
  const SUIT_CH = { s: "♠︎", h: "♥︎", d: "♦︎", c: "♣︎" };
  const SUIT_PATH = {
    s: "M50 5 C35 30 5 45 5 65 C5 82 25 90 42 78 L35 98 L65 98 L58 78 C75 90 95 82 95 65 C95 45 65 30 50 5Z",
    h: "M50 95 C30 75 3 58 3 33 C3 15 18 4 32 4 C42 4 48 12 50 18 C52 12 58 4 68 4 C82 4 97 15 97 33 C97 58 70 75 50 95Z",
    d: "M50 2 L88 50 L50 98 L12 50Z",
    c: "M50 4 A20 20 0 1 1 49.9 4Z M24 38 A20 20 0 1 1 23.9 38Z M76 38 A20 20 0 1 1 75.9 38Z M44 50 L56 50 L64 98 L36 98Z",
  };
  const two = { s: "#111", h: "#d01818", d: "#d01818", c: "#111" };
  const four = { s: "#111", h: "#d01818", d: "#1a5fd0", c: "#168a2e" };
  const faceBg = { s: "#2b2b2b", h: "#c62828", d: "#1565c0", c: "#2e7d32" };
  const [page, rim, felt, ink] = t.felt;
  const portrait = t.H > t.W;
  document.body.style.cssText = `margin:0;width:${t.W}px;height:${t.H}px;background:${page};position:relative;overflow:hidden;font-family:"${t.font}",sans-serif`;
  const el = (css, html = "", parent = document.body) => {
    const e = document.createElement("div");
    e.style.cssText = `position:absolute;${css}`;
    e.innerHTML = html;
    parent.appendChild(e);
    return e;
  };
  const measure = document.createElement("canvas").getContext("2d");
  const widthOf = (text, size, weight = 700) => {
    measure.font = `${weight} ${size}px "${t.font}", sans-serif`;
    return measure.measureText(text).width;
  };
  const cx = t.W / 2, cy = t.H * (portrait ? 0.45 : 0.46);
  const rx = t.W * (portrait ? 0.36 : 0.36), ry = t.H * (portrait ? 0.35 : 0.3);
  const radius = t.shape === "ellipse" ? "50%" : t.shape === "stadium" ? `${Math.min(rx, ry)}px` : `${Math.min(rx, ry) * 0.45}px`;
  el(`left:${cx - rx - 14}px;top:${cy - ry - 14}px;width:${2 * rx + 28}px;height:${2 * ry + 28}px;border-radius:${radius};background:${rim}`);
  el(`left:${cx - rx}px;top:${cy - ry}px;width:${2 * rx}px;height:${2 * ry}px;border-radius:${radius};background:${t.gradient ? `radial-gradient(ellipse at center, color-mix(in srgb, ${felt} 86%, white) 0%, ${felt} 45%, color-mix(in srgb, ${felt} 82%, black) 100%)` : felt}`);
  const pageInk = t.light ? ink : "#e8e8e8";
  el(`left:14px;top:10px;color:${pageInk};font-size:${portrait ? 14 : 16}px;white-space:nowrap`, t.header);
  if (t.clutter) el(`right:14px;top:${portrait ? 32 : 10}px;color:${pageInk};opacity:.8;font-size:13px;white-space:nowrap`, t.clutter);

  // what is taken already, so nothing is drawn over anything else
  const taken = [];
  const hits = (b, m = 4) => taken.some((o) => b.x < o.x + o.w + m && o.x < b.x + b.w + m && b.y < o.y + o.h + m && o.y < b.y + b.h + m);
  const take = (x, y, w, h) => taken.push({ x, y, w, h });

  const unit = Math.min(t.W * (portrait ? 1.35 : 1), t.H * 1.6);
  const ch = Math.round(unit * 0.085 * t.cardScale), cw = Math.round(ch * 0.71);
  const suitHtml = (s, size, color) =>
    t.svgSuits
      ? `<svg width="${size}" height="${size}" viewBox="0 0 100 100" style="display:block"><path d="${SUIT_PATH[s]}" fill="${color}"/></svg>`
      : `<span style="font-family:'${t.font}','Apple Symbols',sans-serif;font-size:${size}px;line-height:1;color:${color};display:block">${SUIT_CH[s]}</span>`;
  const card = (code, x, y, z, turn = 0) => {
    const rk = code[0] === "T" ? "10" : code[0], s = code[1];
    const coloured = t.cards === "four-face";
    const inkC = coloured ? "#fff" : (t.cards === "classic" ? two : four)[s];
    const bg = coloured ? faceBg[s] : "#fafafa";
    const big = t.cards === "big-index", centre = t.cards === "centre";
    const rs = Math.round(ch * (centre ? 0.5 : big ? 0.4 : 0.3)), ss = Math.round(ch * (centre ? 0.36 : big ? 0.3 : 0.2));
    const c = el(`left:${x}px;top:${y}px;width:${cw}px;height:${ch}px;border-radius:${Math.round(ch * 0.07)}px;background:${bg};border:1px solid #777;box-sizing:border-box;z-index:${z};overflow:hidden;${turn ? `transform:rotate(${turn}deg);` : ""}`);
    const rank = `<span style="font-weight:700;font-size:${rs}px;line-height:1;color:${inkC};letter-spacing:${rk === "10" ? t.tenSpacing * rs : 0}px">${rk}</span>`;
    c.innerHTML = centre
      ? // (no corner index: the rank big at the top, the suit big under it, both in the middle)
        `<div style="position:absolute;left:0;width:100%;top:${Math.round(ch * 0.06)}px;display:flex;flex-direction:column;align-items:center">${rank}<div style="margin-top:${Math.round(ch * 0.02)}px">${suitHtml(s, ss, inkC)}</div></div>`
      : `<div style="position:absolute;left:${Math.round(cw * 0.07)}px;top:${Math.round(ch * 0.04)}px;display:flex;flex-direction:column;align-items:center">${rank}<div style="margin-top:${Math.round(ch * 0.02)}px">${suitHtml(s, ss, inkC)}</div></div>` +
        (big || coloured ? "" : `<div style="position:absolute;right:${Math.round(cw * 0.1)}px;bottom:${Math.round(ch * 0.08)}px">${suitHtml(s, Math.round(ch * 0.42), inkC)}</div>`);
  };
  // the board and the pot
  const gap = Math.round(cw * 0.12);
  if (t.board.length) {
    const total = 5 * cw + 4 * gap;
    t.board.forEach((c, i) => card(c, Math.round(cx - total / 2 + i * (cw + gap)), Math.round(cy - ch / 2), 1));
    take(cx - total / 2, cy - ch / 2, total, ch);
  }
  t.potTexts.forEach((text, i) => {
    const size = i ? 14 : 17, w = widthOf(text, size, 600);
    const y = i ? (t.board.length ? cy + ch / 2 + 8 : cy + 6) : t.board.length ? cy - ch / 2 - 30 : cy - 20;
    el(`left:${Math.round(cx - w / 2 - 10)}px;width:${Math.round(w + 20)}px;text-align:center;top:${Math.round(y)}px;color:${ink};font-size:${size}px;font-weight:600;white-space:nowrap;line-height:1.2`, text);
    take(cx - w / 2 - 4, y, w + 8, size * 1.3);
  });
  // seats, clockwise from the hero at the bottom
  const bw = portrait ? 96 : 126, bh = 48;
  const seatAt = (i) => {
    const a = Math.PI / 2 + (i * 2 * Math.PI) / t.n;
    const x = cx + (rx + (portrait ? 14 : 30)) * Math.cos(a), y = cy + (ry + 34) * Math.sin(a);
    return [Math.min(t.W - bw / 2 - 4, Math.max(bw / 2 + 4, x)), y, a];
  };
  t.seats.forEach((s, i) => {
    const [x, y] = seatAt(i);
    const P = t.plate;
    const name = s.label && t.labels.where !== "tag" ? s.label.text : s.name;
    const nameSize = portrait ? 12 : 14, stackSize = portrait ? 14 : 15;
    const nameRow = `<div style="color:${P.name};font-size:${nameSize}px;line-height:21px;white-space:nowrap;overflow:hidden">${name}</div>`;
    const stackRow = `<div style="color:${P.stack};font-weight:700;font-size:${stackSize}px;line-height:21px;white-space:nowrap">${s.stack}</div>`;
    const left = Math.round(x - bw / 2), top = Math.round(y - bh / 2);
    const avatar = P.kind === "avatar" && !portrait;
    el(`left:${left}px;top:${top}px;width:${bw}px;height:${bh}px;border-radius:${P.radius}px;background:${P.bg};border:${P.border};text-align:center;box-sizing:border-box;z-index:3;opacity:${s.dim};padding:1px ${avatar ? "2px 0 34px" : "2px 0"}`, P.kind === "stack-first" ? stackRow + nameRow : nameRow + stackRow);
    if (avatar) el(`left:${left + 6}px;top:${top + 9}px;width:28px;height:28px;border-radius:50%;background:hsl(${(i * 67) % 360} 40% 55%);z-index:4;opacity:${s.dim}`);
    take(left, top, bw, bh);
  });
  // the cards at a seat: above the plate, or below it for a seat in the table's top half
  const place = (i, w, h) => {
    const [x, y, a] = seatAt(i);
    const top = Math.round(Math.sin(a) < -0.2 ? y + bh / 2 + 5 : y - bh / 2 - h - 5);
    const left = Math.min(t.W - w - 3, Math.max(3, Math.round(x - w / 2)));
    take(left, top, w, h);
    return [left, top];
  };
  const hand = (cards, i) => {
    const tilted = t.tilt && i === 0;
    const step = tilted ? Math.round(cw * 0.62) : t.overlap ? Math.round(cw * 0.55) : cw + 4;
    const [left, top] = place(i, cw + step, ch);
    cards.forEach((c, k) => card(c, left + k * step, top, 5 + k, tilted ? (k ? t.tilt : -t.tilt) : 0));
  };
  hand(t.hero, 0);
  const kw = portrait ? 20 : 24, kh = Math.round(kw * 1.4);
  t.seats.forEach((s, i) => {
    if (s.cards) hand(s.cards, i);
    if (!s.backs) return;
    const step = Math.round(kw * 0.7);
    const [left, top] = place(i, kw + step, kh);
    const B = t.backs;
    const fill = B.kind === "stripes" ? `repeating-linear-gradient(45deg,${B.a} 0 3px,${B.b} 3px 5px)` : B.a;
    for (let k = 0; k < 2; k++) el(`left:${left + k * step}px;top:${top}px;width:${kw}px;height:${kh}px;border-radius:3px;background:${fill};border:${B.kind === "framed" ? `2px solid ${B.b}` : "1px solid #222"};box-sizing:border-box;z-index:${5 + k}`);
  });
  // a spot for a box of w by h, from the seat towards the middle, clear of what is there and nearer this seat's plate
  // than any other's (a person has to be able to tell whose it is); `sway` px: to a side of the seat first
  const plateGap = (k, px, py) => {
    const [x, y] = seatAt(k);
    return Math.hypot(Math.max(0, Math.abs(px - x) - bw / 2), Math.max(0, Math.abs(py - y) - bh / 2));
  };
  const inward = (i, w, h, from, sway = 0) => {
    const [x, y] = seatAt(i);
    const dx = cx - x, dy = cy - y, len = Math.hypot(dx, dy) || 1;
    for (const near of [0.85, 1.05])
      for (let f = from; f < 0.85; f += 0.03)
        for (const s of sway ? [sway, -sway, 0.6 * sway, -0.6 * sway, 1.5 * sway, -1.5 * sway, 0] : [0, 45, -45, 70, -70]) {
          const mx = x + f * dx - (s * dy) / len, my = y + f * dy + (s * dx) / len;
          const b = { x: mx - w / 2, y: my - h / 2, w, h };
          if (b.x <= 2 || b.y <= 30 || b.x + w >= t.W - 2 || hits(b)) continue;
          const own = plateGap(i, mx, my);
          if (t.seats.some((_, k) => k !== i && plateGap(k, mx, my) * near < own)) continue;
          take(b.x, b.y, w, h);
          return [Math.round(b.x), Math.round(b.y)];
        }
    return null;
  };
  // tags: the last action, on the plate's edge
  t.seats.forEach((s, i) => {
    if (!s.label || t.labels.where !== "tag") return;
    const [x, y, a] = seatAt(i);
    const size = portrait ? 11 : 12, w = Math.round(widthOf(s.label.text, size) + 12), h = 17;
    const top = Math.sin(a) < -0.2 ? y - bh / 2 - h - 1 : y + bh / 2 + 1;
    el(`left:${Math.round(x - w / 2)}px;top:${Math.round(top)}px;width:${w}px;height:${h}px;line-height:${h}px;border-radius:4px;background:${t.labels.bg};color:${t.labels.ink};font-weight:700;font-size:${size}px;text-align:center;white-space:nowrap;z-index:6`, s.label.text);
    take(x - w / 2, top, w, h);
  });
  // the dealer button, then the bets
  {
    const at = inward(t.button, 26, 26, 0.12, 70);
    if (!at) (t.unplaced ??= []).push("the button");
    else
    el(`left:${at[0]}px;top:${at[1]}px;width:26px;height:26px;border-radius:50%;background:${t.dealer.bg};border:2px solid ${t.dealer.ring};box-sizing:border-box;color:${t.dealer.ink};font:700 15px Arial;display:flex;align-items:center;justify-content:center;z-index:4`, "D");
  }
  t.seats.forEach((s, i) => {
    if (!s.bet) return;
    const size = portrait ? 13 : 15, tw = Math.ceil(widthOf(s.bet, size, 600)), B = t.bet;
    const chip = (x, y, d, k) => el(`left:${x}px;top:${y}px;width:${d}px;height:${d}px;border-radius:50%;background:${B.chips[k % B.chips.length]};border:2px dashed #fff;box-sizing:border-box;z-index:4`);
    const text = (x, y, css) => el(`left:${x}px;top:${y}px;color:${ink};font-size:${size}px;font-weight:600;line-height:20px;white-space:nowrap;z-index:4;${css ?? ""}`, s.bet);
    const w = B.kind === "chip-left" || B.kind === "chip-right" ? tw + 26 : B.kind === "pill" ? tw + 18 : Math.max(tw, 22), h = B.kind === "chip-above" ? 42 : 22;
    const at = inward(i, w, h, 0.26);
    if (!at) {
      (t.unplaced ??= []).push(s.pos);
      return;
    }
    const [x, y] = at;
    if (B.kind === "chip-left") {
      chip(x, y + 1, 20, i);
      text(x + 25, y + 1);
    } else if (B.kind === "chip-right") {
      text(x, y + 1);
      chip(x + tw + 5, y + 1, 20, i);
    } else if (B.kind === "chip-above") {
      chip(Math.round(x + w / 2 - 10), y, 20, i);
      text(Math.round(x + w / 2 - tw / 2), y + 21);
    } else if (B.kind === "pill") text(x, y, `background:${B.bg};color:${B.ink};border-radius:11px;width:${w}px;text-align:center;height:22px;line-height:22px;`);
    else text(x, y);
  });
  // your own buttons, where the room draws them: the bottom right corner
  t.buttonTexts.forEach((text, i) => {
    const w = portrait ? 100 : 104, x = t.W - (t.buttonTexts.length - i) * (w + 8), y = t.H - 44;
    el(`left:${x}px;top:${y}px;width:${w}px;height:36px;line-height:36px;border-radius:6px;background:${t.buttons.bg};color:${t.buttons.ink};font-weight:700;font-size:14px;text-align:center;white-space:nowrap`, text);
  });
  return t.unplaced ?? [];
}
