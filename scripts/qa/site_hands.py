#!/usr/bin/env python3
"""Site-style hand histories with mixed raise sizes, to measure how much of an imported session the preflop grade reads
(docs/ACCURACY.md section 46): PokerStars' format, seeded, so the same command writes the same hands.

These are generated hands, not a player's: the repo holds no real session. Who folds, calls and raises comes from the
charts (gto/advisor.py Advisor.advise, as Practice's table plays), but for a weak player's limps; how much each raise
is comes from the player's own habits, one of four kinds drawn per seat:

  small     opens 2 to 2.3bb, 3bets 2.7-3.1x (3.5-4x from the blinds), 4bets 2.1-2.3x
  standard  opens 2.5bb, 3bets 3x (4x), 4bets 2.2-2.4x: the charts' own sizes
  three     opens 3bb, 3bets 3.2-3.5x (4.2-4.6x), 4bets 2.4-2.7x
  weak      opens 2, 3, 3.5, 4 or 5bb, limps some hands the charts fold, 3bets 2 to 5x, 4bets 2 to 3x or all-in

A squeeze adds a bet a caller and a raise over limpers a blind a limper. The shares of each kind and the stacks are
assumptions (SETS below), picked to look like a small-stakes site: they are not measured from one. After the flop the
hands are checked down: only preflop is graded.

    .venv/bin/python -B scripts/qa/site_hands.py --out DIR [--set 6max,hu,9max] [--hands N] [--seed S]
"""
from __future__ import annotations

import argparse
import os
import random
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path[:0] = [os.path.join(ROOT, "solver"), ROOT]

RANKS = "23456789TJQKA"
DECK = [r + s for r in RANKS for s in "shdc"]
HERO = "HeroName"
# (hands, players, $ a big blind, the shares of small / standard / three / weak, hero's kind)
SETS = {
    "6max": (300, 6, 0.50, (0.35, 0.25, 0.25, 0.15), "small"),
    "hu": (80, 2, 1.00, (0.40, 0.20, 0.30, 0.10), "standard"),
    "9max": (120, 9, 0.50, (0.30, 0.20, 0.30, 0.20), "three"),
}
KINDS = ("small", "standard", "three", "weak")


def stack_of(rnd: random.Random, hero: bool) -> float:
    """A seat's stack, bb: most near the 100bb buy-in, some short, some deep. Hero tops up."""
    x = rnd.random()
    if hero:
        return round(rnd.uniform(98, 112), 1) if x < 0.75 else round(rnd.uniform(112, 190), 1)
    if x < 0.40:
        return 100.0
    if x < 0.62:
        return round(rnd.uniform(92, 110), 1)
    if x < 0.80:
        return round(rnd.uniform(35, 90), 1)
    return round(rnd.uniform(110, 230), 1)


def weak_limps(rnd: random.Random, hole) -> bool:
    """A weak player's limp with a hand the charts fold: pairs, suited, or two broadway cards, half the time."""
    a, b = (RANKS.index(c[0]) for c in hole)
    return (a == b or hole[0][1] == hole[1][1] or min(a, b) >= 8) and rnd.random() < 0.5


class Table:
    """One hand's preflop, played out: the charts' kinds at the players' sizes."""

    def __init__(self, adv, rnd, players, shares, hero_kind):
        from gto.preflop import SEATS
        self.adv, self.rnd = adv, rnd
        self.pos = list(SEATS[players])
        self.hero = rnd.choice(self.pos)
        self.kind = {p: hero_kind if p == self.hero else rnd.choices(KINDS, shares)[0] for p in self.pos}
        self.stack = {p: stack_of(rnd, p == self.hero) for p in self.pos}
        deck = DECK[:]
        rnd.shuffle(deck)
        self.holes = {p: (deck[2 * i], deck[2 * i + 1]) for i, p in enumerate(self.pos)}
        self.board = deck[40:45]
        self.line = []

    def raise_to(self, p, cur, n_raises, bets, live, last, limpers) -> float:
        rnd, kind, blind = self.rnd, self.kind[p], p in self.pos[-2:]
        u = rnd.uniform
        if n_raises == 0:
            x = {"small": rnd.choice([2.0, 2.2, 2.25, 2.3]) if p != "SB" else rnd.choice([2.5, 3.0]), "standard": 3.0 if p == "SB" and len(self.pos) > 2 else 2.5,
                 "three": 3.0, "weak": rnd.choice([2.0, 3.0, 3.0, 3.5, 4.0, 5.0])}[kind]
            return x + limpers * (1.0 + (0.5 if blind else 0.0)) + (0.5 if limpers else 0.0)
        callers = sum(1 for q in live if q != p and q != last and bets[q] >= cur - 1e-9)
        if n_raises == 1:
            lo, hi = {"small": (2.7, 3.1), "standard": (3.0, 3.0), "three": (3.2, 3.5), "weak": (2.0, 5.0)}[kind]
            return cur * (u(lo, hi) + (u(0.8, 1.1) if blind and kind != "weak" else 0.0)) + callers * cur
        lo, hi = {"small": (2.1, 2.3), "standard": (2.2, 2.4), "three": (2.4, 2.7), "weak": (2.0, 3.0)}[kind]
        return cur * u(lo, hi) + callers * cur

    def play(self):
        pos, rnd = self.pos, self.rnd
        bets = {p: 0.0 for p in pos}
        bets[pos[-2]], bets[pos[-1]] = 0.5, 1.0
        live, acted, allin = list(pos), set(), set()
        last, n_raises, cur, step, limpers = None, 0, 1.0, 1.0, 0
        i = 0
        order = pos if len(pos) > 2 else pos
        while True:
            todo = [p for p in live if p not in allin and (p not in acted or bets[p] < cur - 1e-9)]
            if len(live) == 1 or not todo or (len([p for p in live if p not in allin]) == 1 and bets[todo[0]] >= cur - 1e-9):
                break
            p = order[i % len(order)]
            i += 1
            if p not in todo:
                continue
            room = self.stack[p]
            req = dict(players=len(pos), stack=100.0, stacks=dict(self.stack), board="", preflop=[dict(m) for m in self.line], flop=[], turn=[], river=[],
                       hero=p, hole="".join(self.holes[p]))
            res = self.adv.advise(req)
            opts = res.get("actions") or []
            if not opts:
                return None
            o = rnd.choices(opts, [max(1e-9, float(x.get("freq") or 0.0)) for x in opts])[0]
            k = str(o["action"]).split()[0]
            k = "raise" if k in ("raise", "bet") else k
            if n_raises == 0 and k == "fold" and self.kind[p] == "weak" and bets[p] < cur and weak_limps(rnd, self.holes[p]):
                k = "call"
            if k == "fold" and bets[p] >= cur - 1e-9:
                k = "check"
            if k == "check" and bets[p] < cur - 1e-9:
                k = "fold"
            can = any(q != p and q not in allin for q in live)
            if k in ("raise", "all-in") and (not can or room <= cur + 1e-9 or n_raises >= 5):
                k = "call"
            if k in ("raise", "all-in"):
                to = self.raise_to(p, cur, n_raises, bets, live, last, limpers)
                # (over a 3bet the charts' all-in, and a raise of 45% of the stack or more; a weak player's 4bet shove;
                # a fifth raise is one)
                jam = k == "all-in" or to >= 0.45 * room or n_raises >= 4 or (n_raises == 3 and room <= 160) \
                    or (self.kind[p] == "weak" and n_raises >= 2 and rnd.random() < 0.5)
                to = room if jam else round(min(room, max(to, cur + step)), 2)
                if to >= room - 1e-9:
                    to = room
                    allin.add(p)
                step = max(step, to - cur) if to > cur else step
                cur, last, n_raises = max(cur, to), p, n_raises + 1
                bets[p] = to
                acted = {p}
                self.line.append({"pos": p, "action": "all-in" if p in allin else "raise", "to": to})
            elif k == "call":
                if n_raises == 0 and bets[p] < cur - 1e-9:
                    limpers += 1
                bets[p] = min(cur, room)
                if bets[p] >= room - 1e-9:
                    allin.add(p)
                acted.add(p)
                self.line.append({"pos": p, "action": "call"})
            elif k == "check":
                acted.add(p)
                self.line.append({"pos": p, "action": "check"})
            else:
                live.remove(p)
                acted.add(p)
                self.line.append({"pos": p, "action": "fold"})
        self.bets, self.live, self.allin = bets, live, allin
        return self


def text(t: Table, no: int, bb: float) -> str:
    """The hand in PokerStars' words; checked down after the flop."""
    n = len(t.pos)
    money = lambda x: f"${round(x * bb, 2):.2f}".replace(".00", "")   # noqa: E731
    name = {p: HERO if p == t.hero else f"{t.kind[p]}_{i}{no % 97}" for i, p in enumerate(t.pos)}
    seat = {p: i + 1 for i, p in enumerate(t.pos)}
    button = t.pos[-3] if n > 2 else "SB"
    out = [f"PokerStars Hand #{900000000000 + no}:  Hold'em No Limit ({money(0.5)}/{money(1.0)} USD) - 2026/11/{1 + no % 28:02d} {no % 24:02d}:14:07 CET [2026/11/{1 + no % 28:02d} {no % 24:02d}:14:07 ET]",
           f"Table 'Mixed {n}' {n}-max Seat #{seat[button]} is the button"]
    out += [f"Seat {seat[p]}: {name[p]} ({money(t.stack[p])} in chips)" for p in t.pos]
    out += [f"{name[t.pos[-2]]}: posts small blind {money(0.5)}", f"{name[t.pos[-1]]}: posts big blind {money(1.0)}",
            "*** HOLE CARDS ***", f"Dealt to {HERO} [{' '.join(t.holes[t.hero])}]"]
    put = {p: 0.0 for p in t.pos}
    put[t.pos[-2]], put[t.pos[-1]] = 0.5, 1.0
    cur = 1.0
    for m in t.line:
        p, a = m["pos"], m["action"]
        if a in ("fold", "check"):
            out.append(f"{name[p]}: {a}s")
            continue
        to = min(cur, t.stack[p]) if a == "call" else m["to"]
        end = " and is all-in" if to >= t.stack[p] - 1e-9 else ""
        c = lambda x: round(x * bb, 2)   # noqa: E731
        if a == "call":
            out.append(f"{name[p]}: calls ${c(to) - c(put[p]):.2f}".replace(".00", "") + end)
        else:
            out.append(f"{name[p]}: raises ${c(to) - c(cur):.2f}".replace(".00", "") + f" to ${c(to):.2f}".replace(".00", "") + end)
            cur = to
        put[p] = to
    live = t.live
    top = max(live, key=lambda p: put[p])
    second = sorted(put.values())[-2]
    back = max(0.0, put[top] - second)
    if back > 1e-9:
        out.append(f"Uncalled bet (${round(back * bb, 2):.2f})".replace(".00", "") + f" returned to {name[top]}")
    pot = money(sum(put.values()) - back)
    if len(live) == 1:
        out += [f"{name[live[0]]} collected {pot} from pot", f"{name[live[0]]}: doesn't show hand", "*** SUMMARY ***", f"Total pot {pot} | Rake $0"]
        return "\n".join(out) + "\n"
    b = t.board
    for label, cards in (("FLOP", f"[{' '.join(b[:3])}]"), ("TURN", f"[{' '.join(b[:3])}] [{b[3]}]"), ("RIVER", f"[{' '.join(b[:4])}] [{b[4]}]")):
        out.append(f"*** {label} *** {cards}")
        free = [p for p in live if p not in t.allin]
        if len(free) > 1:
            # (the blinds first after the flop; heads-up, the big blind)
            first = t.pos[-2:] + t.pos[:-2] if n > 2 else ["BB", "SB"]
            out += [f"{name[p]}: checks" for p in first if p in free]
    out.append("*** SHOW DOWN ***")
    out += [f"{name[p]}: shows [{' '.join(t.holes[p])}] (a hand)" for p in live]
    out += [f"{name[live[0]]} collected {pot} from pot", "*** SUMMARY ***", f"Total pot {pot} | Rake $0", f"Board [{' '.join(b)}]"]
    return "\n".join(out) + "\n"


def make(which: str, hands: int, seed: int):
    """The set's hands, and how many preflop decisions of hero's they hold."""
    from gto.advisor import Advisor
    import engine.pf_stored  # noqa: F401  (the charts as the worker serves them)
    import engine.pf_charts  # noqa: F401
    dflt, players, bb, shares, hero = SETS[which]
    rnd = random.Random(f"{which}:{seed}")
    adv = Advisor()
    out, no, n = [], 0, 0
    while len(out) < (hands or dflt):
        no += 1
        t = Table(adv, rnd, players, shares, hero).play()
        mine = sum(1 for m in t.line if m["pos"] == t.hero) if t else 0
        if not mine:
            continue                               # (nothing to grade: a walk)
        n += mine
        out.append(text(t, 1000 * (1 + list(SETS).index(which)) * 100 + no, bb))
    return out, n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--set", default=",".join(SETS))
    ap.add_argument("--hands", type=int, default=0)
    ap.add_argument("--seed", type=int, default=1)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    for which in a.set.split(","):
        hands, n = make(which, a.hands, a.seed)
        with open(os.path.join(a.out, f"site_{which}.txt"), "w") as f:
            f.write("\n\n".join(hands))
        print(f"{which}: {len(hands)} hands, {n} of hero's preflop decisions")


if __name__ == "__main__":
    main()
