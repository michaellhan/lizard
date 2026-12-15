// How a reading compares with what a drawn table's truth says (truth.json, beside the pictures make-fixtures.mjs draws),
// field by field and for the line of play. For synthetic tables only: a real picture has no truth file. Pure: read.mjs
// --score and the tests use it.

const STREETS = ["preflop", "flop", "turn", "river"];
const kind = (a) => (a === "all-in" ? "raise" : a);
/** A size as close as the picture shows it: to 0.1bb where it shows big blinds. */
const near = (t, a, b) => Math.abs((a ?? 0) - (b ?? 0)) <= (t.unit === "bb" ? 0.11 : 0.02) * Math.max(1, (a ?? 0) * 0.01);
const same = (t, a, b, aside) => a.length === b.length && a.every((m, i) => m.pos === b[i].pos && kind(m.action) === kind(b[i].action) && ((aside && b[i].basis === "assumed") || near(t, m.to, b[i].to)));

/** Whether a line is the one played: on this street, on all of them, and on all but for the sizes it says are assumed. */
export const onStreet = (t, c) => c.street === t.street && same(t, t.line[t.street], c.lines[t.street]);
export const whole = (t, c) => c.street === t.street && STREETS.every((s) => same(t, t.line[s], c.lines[s]));
export const wholeAside = (t, c) => c.street === t.street && STREETS.every((s) => same(t, t.line[s], c.lines[s], true));

/** What the truth says the picture shows, as line.ts takes it: the line worked out with nothing misread. */
export function chipsOfTruth(t) {
  const inBB = (v) => (t.unit === "bb" ? v : v / t.bb);
  const telling = t.foldsShow && t.folded.length > 0;
  return {
    players: t.players,
    cards: t.board.length / 2,
    over: t.over,
    sb: t.sb / t.bb,
    ante: t.ante / t.bb,
    bbAnte: t.bbAnte / t.bb,
    straddle: t.straddle,
    pot: t.pot === null ? {} : t.potKind === "collected" ? { before: inBB(t.pot) } : { all: inBB(t.pot) },
    seats: Object.entries(t.stacks).map(([pos, v]) => ({ pos, bet: inBB(t.bets[pos] ?? 0), behind: inBB(v), in: pos === t.heroPos ? true : telling ? !t.folded.includes(pos) : null, label: t.labels[pos] ?? null, sure: { bet: true, in: true, label: true } })),
    hero: t.heroPos,
    turn: null,
    near: t.unit === "bb" ? 0.06 : Math.max(0.002, 0.006 / t.bb),
  };
}

/** One table's marks: [what, right or not], for read.mjs to add up. `r` is a reading, `lines` its candidates, `ideal` the
 * candidates from the truth's own chips. */
export function marksOf(t, r, lines, ideal) {
  const out = [];
  const add = (what, ok) => out.push([what, !!ok]);
  const eq = (a, b) => a !== undefined && a !== null && Math.abs(a - b) < 0.006;
  const seats = r.layout?.seats ?? [];
  const by = Object.fromEntries(seats.map((s) => [s.pos, s]));
  add("your cards", (r.hero?.cards ?? []).map((c) => c.code).join("") === t.hero);
  if (t.board) add("board", r.groups.board.map((c) => c.code).join("") === t.board);
  add("dealer button", r.dealer);
  const b = r.blinds?.value;
  add("blinds", eq(b?.sb, t.sb) && eq(b?.bb, t.bb));
  if (t.ante) add("ante", eq(b?.ante, t.ante));
  if (t.bbAnte) add("big blind ante", !b?.anteGuessed && eq(b?.bbAnte, t.bbAnte));
  if (t.straddle) add("straddle", b?.straddle || seats.some((s) => s.label?.kind === "straddle"));
  if (!t.ante && !t.bbAnte && !t.straddle) add("no ante or straddle", !b?.ante && !b?.bbAnte && !b?.straddle);
  add("pot", t.pot === null ? !r.pot : eq(r.pot?.value.value, t.pot));
  add("players", seats.length === t.players);
  add("your seat", seats.find((s) => s.hero)?.pos === t.heroPos);
  const telling = t.foldsShow && t.folded.length > 0;
  for (const [p, v] of Object.entries(t.stacks)) {
    const s = by[p];
    add("stacks", !s?.stack.unread && eq(s?.stack.amount.value, v));
    const bet = t.bets[p];
    add(bet ? "bets" : "no bet, none read", bet ? eq(s?.bet?.amount.value, bet) : s && !s.bet);
    if (telling) add("folded or in", s?.in === !t.folded.includes(p));
    if (t.labels[p]) add("action labels", s?.label?.kind === t.labels[p]);
    else add("no label, none read", s && !s.label);
  }
  const street = t.over ? "hand over" : t.street;
  for (const at of ["all", street]) {
    const say = (what, cs, f) => {
      add(`${what}, the likeliest|${at}`, cs[0] && f(t, cs[0]));
      add(`${what}, among those offered|${at}`, cs.some((c) => f(t, c)));
    };
    if (!t.over) say("this street's line", lines, onStreet);
    say("whole line", lines, whole);
    say("whole line but sizes marked assumed", lines, wholeAside);
    say("whole line, had nothing been misread", ideal, whole);
    add(`one line only|${at}`, lines.length === 1);
  }
  // an action marked read is a claim: each must be what was done, in the likeliest line
  const said = lines[0] ? STREETS.flatMap((s) => lines[0].lines[s].map((m) => ({ ...m, s }))).filter((m) => m.basis === "read") : [];
  for (const m of said) add("actions marked read that were played", t.line[m.s].some((x) => x.pos === m.pos && kind(x.action) === kind(m.action) && near(t, x.to, m.to)));
  return out;
}
