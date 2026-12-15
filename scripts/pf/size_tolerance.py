#!/usr/bin/env python3
"""How far a raise may be from the preflop solve's size for the solve to grade the decisions after it, or the raise
itself: the tolerance a site's hand is read with (web/src/features/practice/pfGrade.ts PF_SIZE_TOL; docs/ACCURACY.md
section 41.5).

The grade reads a site's hand off a game at the charts' raise sizes (stored, or solved in the browser), where a hand's
raises are rarely those: a 2.2bb open, an 11bb 3bet where the tree's is 10bb. The worker's walk (pf_study.Solve.walk)
follows such a line by kind, each raise at the solve's own size ("SB's raise to 2.5bb is played as the solve's size,
3bb"), and until now the grade left every decision after one to the charts. This measures what reading it anyway costs.

For each game a base solve at the charts' sizes on the tree's own sizing (pf_engine.build sizing="tree" with open 2.5bb,
SB 3bb, 3bets 3x and 4x from the blinds, the big blind's over the small blind 10/3, 4bets 2.3x: the charts' rule but
for its rounding and a cold 4bet's added chips) and variants with one of those sizes moved, each solved fresh. Hands are
dealt and played on each variant's tree, every raise at its size (the moves' kinds from the charts, Advisor.play and
Advisor.advise, as Practice's table; or, for your seat, any move evenly), and at each of your decisions the variant's
solve (the game the hand was played in: the truth) and the base's (what the grade reads, the line walked at its sizes)
are read as pfGrade.ts reads a node (the same seat, not rough, no untrained move, your class in the range) and your
move graded on each as grade.ts grades the preflop solve (Best within 0.011bb; Correct played 10%+ or within the noise,
4 + 2.75 ln(pot) % of the pot; else the excess against 2% and 8%). The deviation of a decision is the largest
|hand's size / solve's size - 1| over the raises on the line and your own if you raise.

    heavy .venv/bin/python -B scripts/pf/size_tolerance.py [--games hu100,hu50,6m100] [--hands 4000] [--iters 1000]
        [--out FILE.json]

6-max 100bb: about 2 minutes a solve natively (13 solves), under 1 GB (each solve kept packed). docs/ACCURACY.md
section 41.5.
"""
from __future__ import annotations

import argparse
import collections
import json
import math
import os
import random
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "solver"))
sys.path.insert(0, ROOT)

from gto import pf_study as PS  # noqa: E402
from gto.advisor import Advisor  # noqa: E402

import engine.pf_stored  # noqa: E402,F401
import engine.pf_charts  # noqa: E402,F401  (the charts as the worker serves them)
from engine import pf_solve as S  # noqa: E402

RANKS = "23456789TJQKA"
DECK = [r + s for r in RANKS for s in "shdc"]
TOL, MIX, INACCURACY_PCT, MISTAKE_PCT = 0.011, 0.1, 2.0, 8.0     # web/src/grading/grade.ts
UNTRAINED_SHARE, UNTRAINED_LOSS, UNTRAINED_POT = 0.005, 0.5, 0.1   # pfGrade.ts
ORDER = ["Best", "Correct", "Inaccuracy", "Mistake", "Blunder"]
BASE = (("blind_3bet", 4.0),)                                  # the charts' 4x from the blinds (the tree's own is 4.8x)
MOVED = re.compile(r"raise to ([\d.]+)bb is played as the solve's size, ([\d.]+)bb")
BUCKETS = (0.0, 0.05, 0.10, 0.15, 0.20, 0.30, 9.9)
AGGR = ("raise", "all-in")

# each game: (players, depth, [the variants: one size moved])
GAMES = {
    "hu100": (2, 100.0, [("sb_open", 2.5), ("sb_open", 2.75), ("sb_open", 2.85), ("sb_open", 3.3), ("four_x", 2.0),
                         ("four_x", 2.2), ("four_x", 2.6)]),
    "hu50": (2, 50.0, [("sb_open", 2.5), ("sb_open", 2.75), ("sb_open", 2.85), ("sb_open", 3.3)]),
    "6m100": (6, 100.0, [("open", 2.2), ("open", 2.4), ("open", 2.75), ("open", 3.0), ("ip_3bet", 2.6), ("ip_3bet", 3.15),
                         ("ip_3bet", 3.5), ("blind_3bet", 3.4), ("blind_3bet", 4.6), ("four_x", 2.0), ("four_x", 2.2),
                         ("four_x", 2.6)]),
}


def class_of(hole: str) -> str:
    a, b = hole[:2], hole[2:]
    if RANKS.index(a[0]) < RANKS.index(b[0]):
        a, b = b, a
    return a[0] + b[0] if a[0] == b[0] else a[0] + b[0] + ("s" if a[1] == b[1] else "o")


def solve(players: int, depth: float, sizes, iters: int):
    spec = S.Spec(players, (depth,), sizes=tuple(sorted(sizes)))
    g = spec.game()
    t0 = time.time()
    for k in range(1, iters + 1):
        g.iterate(k)
    s = S.Solve(spec, PS.pack(g))
    del g
    s.measure()
    return s, round(s.mbb, 3), round(time.time() - t0)


def untrained(r) -> bool:
    """pfGrade.ts untrainedMoves: a move the range all but never makes that even its best class loses by, or short of all-in
    wins next to nothing by where it has a better one."""
    names = r["grid"]["actions"]
    fold = names.index("fold") if "fold" in names else -1

    def rel(ev, i):
        return ev[i] - (ev[fold] if fold >= 0 else 0.0)
    best, top = -math.inf, None
    for c in r["grid"]["cells"].values():
        ev = c.get("ev")
        if not ev or len(ev) != len(names):
            continue
        m = max(rel(ev, i) for i in range(len(ev)))
        if m > best:
            best, top = m, ev
    if top is None:
        return False
    return any(a["action"] != "fold" and i < len(names) and names[i] == a["action"] and a.get("freq", 1) < UNTRAINED_SHARE
               and (rel(top, i) <= -UNTRAINED_LOSS or (a["action"] != "all-in" and rel(top, i) < UNTRAINED_POT * r["pot_bb"] and best - rel(top, i) > UNTRAINED_POT * r["pot_bb"]))
               for i, a in enumerate(r["actions"]))


def read(sol, line, hero, hole, kind):
    """(EVs, freqs, your move's index, pot, the node's raise size, the walk's notes) as pfGrade.ts reads it, or why not."""
    r = sol.node([dict(m) for m in line])
    if r.get("error") or r.get("study") != "node":
        return "off-tree"
    if r.get("actor") != hero:
        return "off-tree"
    if r.get("rough"):
        return "rough"
    if untrained(r):
        return "untrained"
    cell = r["grid"]["cells"].get(class_of(hole))
    if cell is None:
        return "class-gone"
    acts = r["actions"]
    names = r["grid"]["actions"]
    want = AGGR if kind in AGGR else ("call", "check") if kind == "call" else (kind,)
    hit = next((i for i, a in enumerate(acts) if a["action"] in want), None)
    if hit is None:
        return "no-move"
    order = [names.index(a["action"]) for a in acts]
    to = acts[hit].get("amount_bb") if kind in AGGR else None
    return [cell["ev"][k] for k in order], [cell["f"][k] for k in order], hit, float(r["pot_bb"]), to, r.get("notes", [])


def verdict(evs, freqs, a, pot) -> str:
    """grade.ts on the preflop solve, by EV: Best within TOL; Correct played MIX+ or within the noise; the excess graded."""
    gap = max(0.0, max(evs) - evs[a])
    if gap <= TOL:
        return "Best"
    noise = pot * (4 + 2.75 * math.log(max(pot, 1.0))) / 100
    if freqs[a] >= MIX or gap <= noise:
        return "Correct"
    past = (gap - noise) / pot * 100
    return "Inaccuracy" if past < INACCURACY_PCT else "Mistake" if past < MISTAKE_PCT else "Blunder"


def bucket(dev: float) -> str:
    if dev <= 1e-9:
        return "0 (same sizes)"
    for lo, hi in zip(BUCKETS, BUCKETS[1:]):
        if dev <= hi + 1e-9:
            return f"{lo:.0%}-{hi:.0%}" if hi < 9 else f">{lo:.0%}"
    return "?"


def play(adv, var, base, players, depth, hands, policy, seed, tally, cant):
    """Hands played on the variant's tree; each of your decisions graded on the variant's solve and the base's."""
    rnd = random.Random(seed)
    pos = var.game.positions
    for h in range(hands):
        deck = DECK[:]
        rnd.shuffle(deck)
        holes = {p: deck[2 * i] + deck[2 * i + 1] for i, p in enumerate(pos)}
        hero = pos[(h * 7 + 3) % len(pos)]
        line = []
        while True:
            node, _notes, _bets = var.walk(line)
            if node is None or node.kind != "dec":
                break
            p = pos[node.player]
            names = node.names
            req = dict(players=players, stack=depth, board="", preflop=[dict(m) for m in line], flop=[], turn=[],
                       river=[], hero=hero, hole=holes[hero])
            if p != hero:
                try:
                    mv = adv.play(req, p, holes[p], rnd.randrange(1 << 30))
                    k = str(mv.get("action", "fold")).split()[0]
                except Exception:
                    break
                kind = ("raise" if "raise" in names else "all-in" if "all-in" in names else "call") if k in ("raise", "all-in", "bet") \
                    else "call" if k in ("call", "check") else "fold"
                if kind not in names:
                    break                      # (the tree has no such move: the hand leaves the measure)
            else:
                if policy == "uniform":
                    kind = rnd.choice(names)
                else:
                    try:
                        opts = adv.advise(req)["actions"]
                    except Exception:
                        break
                    w = collections.Counter()
                    for o in opts:
                        k = str(o["action"]).split()[0]
                        k = ("raise" if "raise" in names else "all-in") if k in ("raise", "all-in", "bet") else "call" if k in ("call", "check") else "fold"
                        if k in names:
                            w[k] += max(0.0, o.get("freq") or 0.0)
                    if not w or sum(w.values()) <= 0:
                        break
                    ks = list(w)
                    kind = rnd.choices(ks, [w[k] for k in ks])[0]
                tv = read(var, line, hero, holes[hero], kind)
                tb = read(base, line, hero, holes[hero], kind)
                if isinstance(tv, str):
                    cant["variant: " + tv] += 1
                elif isinstance(tb, str):
                    cant["base: " + tb] += 1
                else:
                    ev1, f1, a1, pot1, to1, _ = tv
                    ev2, f2, a2, pot2, to2, notes = tb
                    devs = [abs(float(x) / float(y) - 1) for x, y in MOVED.findall(" ".join(notes))]
                    if to1 and to2:
                        devs.append(abs(to1 / to2 - 1))
                    dev = max(devs, default=0.0)
                    v1, v2 = verdict(ev1, f1, a1, pot1), verdict(ev2, f2, a2, pot2)
                    l1 = max(0.0, max(ev1) - ev1[a1]) / pot1 * 100
                    l2 = max(0.0, max(ev2) - ev2[a2]) / pot2 * 100
                    c = tally[bucket(dev)]
                    c["n"] += 1
                    c["same"] += v1 == v2
                    c["ok same"] += (v1 in ("Best", "Correct")) == (v2 in ("Best", "Correct"))
                    c["two+ apart"] += abs(ORDER.index(v1) - ORDER.index(v2)) >= 2
                    c["mistake but truth ok"] += v2 in ("Mistake", "Blunder") and v1 in ("Best", "Correct")
                    c["loss diff pct"] += abs(l1 - l2)
                    cant["both"] += 1
            idx = names.index(kind)
            child = node.children[idx]
            if kind == "fold":
                line.append({"pos": p, "action": "fold"})
                if p == hero:
                    break
            elif kind == "call":
                line.append({"pos": p, "action": "call"})
            else:
                line.append({"pos": p, "action": kind, "to": child.line[-1][2]})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--games", default="hu100,hu50,6m100")
    ap.add_argument("--hands", type=int, default=4000)
    ap.add_argument("--iters", type=int, default=1000)
    ap.add_argument("--policy", default="chart,uniform")
    ap.add_argument("--seed", type=int, default=20261214)
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    adv = Advisor()
    out = {}
    for name in a.games.split(","):
        players, depth, variants = GAMES[name]
        base, mbb, secs = solve(players, depth, BASE, a.iters)
        print(f"== {name}: base {mbb} mbb, {secs}s", flush=True)
        res = {"base_mbb": mbb, "variants": {}, "by_deviation": {}}
        pooled = {pol: collections.defaultdict(collections.Counter) for pol in a.policy.split(",")}
        for key, val in variants:
            sizes = dict(BASE)
            sizes[key] = val
            var, vmbb, vsecs = solve(players, depth, sizes.items(), a.iters)
            row = {"mbb": vmbb, "seconds": vsecs}
            for pol in a.policy.split(","):
                tally = collections.defaultdict(collections.Counter)
                cant = collections.Counter()
                play(adv, var, base, players, depth, a.hands, pol, a.seed, tally, cant)
                for b, c in tally.items():
                    pooled[pol][b].update(c)
                row[pol] = {"reads": dict(cant), "by_deviation": {b: dict(c) for b, c in tally.items()}}
                print(f"  {key} {val:g} ({vmbb} mbb, {vsecs}s) {pol}: " + ", ".join(f"{k} {v}" for k, v in cant.most_common()), flush=True)
            res["variants"][f"{key}={val:g}"] = row
            del var
        for pol, tally in pooled.items():
            rows = {}
            print(f"== {name} by deviation, {pol}", flush=True)
            for b in sorted(tally, key=lambda s: -1.0 if s.startswith("0 ") else float(s.strip(">").split("-")[0].rstrip("%"))):
                c = tally[b]
                n = c["n"]
                rows[b] = {"n": n, "same": round(100 * c["same"] / n, 1), "ok_same": round(100 * c["ok same"] / n, 1),
                           "two_apart": round(100 * c["two+ apart"] / n, 2),
                           "mistake_but_truth_ok": round(100 * c["mistake but truth ok"] / n, 2),
                           "loss_diff_pct_mean": round(c["loss diff pct"] / n, 3)}
                print(f"  {b:15s} n {n:6d}  same verdict {rows[b]['same']:5.1f}%  OK alike {rows[b]['ok_same']:5.1f}%  "
                      f"two+ apart {rows[b]['two_apart']:5.2f}%  Mistake+ where truth OK {rows[b]['mistake_but_truth_ok']:5.2f}%  "
                      f"|loss diff| {rows[b]['loss_diff_pct_mean']:.3f}% of the pot", flush=True)
            res["by_deviation"][pol] = rows
        out[name] = res
        del base
        if a.out:                              # (after each game, so a stopped run keeps the games done)
            with open(a.out, "w") as f:
                f.write(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
