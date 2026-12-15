#!/usr/bin/env python3
"""The preflop games solved at a hand's own raise sizes (engine/pf_solve.py pf_tree "at", "limpers"; docs/ACCURACY.md
section 46): do they converge at unusual sizes, and does a hand graded off the game Analyze asks for it, its sizes put on
web/src/grading/pfLineSizes.ts's grid and the game shared with other lines' sizes, get the grade of the game it was
played in?

Part 1 (`--part converge`): each of a list of games at unusual sizes, solved as the worker solves it (to 1.5 mbb/hand a
seat, the stall rule, at most 2,000 iterations): nodes, iterations, mbb, seconds, and the engine's own estimate.

Part 2 (`--part grid`): for each `TRUTHS` game, every level of raise at a size of its own (no grid point), hands are dealt
and played on its tree as scripts/pf/size_tolerance.py does (that script's deal, reads and verdicts), and each decision is
graded on it (the truth) and on
  grid     the game Analyze asks for such a line: each level at the charts' size within 10% of it, else the nearest point
           of the grid;
  shared   that game with the levels of other lines at other sizes (`mergeSizes`: only a decision's own levels count), so
           read only where the line's raises are within 10%;
  stored   the charts' game, which the grade reads within 10% and which is all there was to read past it.
By the farthest raise on the line from the size it's read at.

Part 3 (`--part allin`): hands at 93bb graded on the 100bb game, decisions facing an all-in: the page reads a line's all-in
at a stack within 10% of the game's (pfGrade.ts pfPlayed `allins`).

    heavy .venv/bin/python -B scripts/pf/own_sizes.py --part converge,grid,allin [--only hu,6m] [--hands 2000] [--out FILE.json]

One process, under 1 GB but for the largest trees of part 1.
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import size_tolerance as T  # noqa: E402  (sets the path for gto and engine)
from engine import pf_solve as S  # noqa: E402

# what the charts' rule is at each level, as a multiplier of the bet faced, and the page's grid (pfLineSizes.ts)
CHART = {"open": 2.5, "sb_open": 3.0, "iso": 3.0, "blind_iso": 4.0, "ip_3bet": 3.0, "blind_3bet": 4.0, "bvb_3bet": 10 / 3,
         "four_x": 2.3, "five_x": 2.3}
WIDE, BLIND, LATE = [2.1, 2.5, 3, 3.5, 4.1, 5], [2.5, 3, 3.5, 4, 4.8, 5.8], [1.9, 2.3, 2.75, 3.3]
GRID = {"open": WIDE, "sb_open": WIDE, "iso": WIDE, "blind_iso": [2.1, *BLIND], "ip_3bet": WIDE, "blind_3bet": BLIND,
        "bvb_3bet": WIDE, "four_x": LATE, "five_x": LATE}

CONVERGE = [
    ("hu", 2, 100, {}), ("hu", 2, 100, {"at": {"sb_open": 2.1}}), ("hu", 2, 100, {"at": {"sb_open": 5}}),
    ("hu", 2, 100, {"at": {"sb_open": 2.5, "bvb_3bet": 5, "four_x": 1.9}}), ("hu", 2, 100, {"at": {"bvb_3bet": "jam"}}),
    ("hu", 2, 40, {"at": {"sb_open": 2.5, "bvb_3bet": 4.1}}),
    ("6m", 6, 100, {}), ("6m", 6, 100, {"at": {"open": 2.1}}), ("6m", 6, 100, {"at": {"open": 3, "ip_3bet": 3.5}}),
    ("6m", 6, 100, {"at": {"open": 5}}), ("6m", 6, 100, {"at": {"ip_3bet": 5, "blind_3bet": 5.8, "four_x": 3.3}}),
    ("6m", 6, 100, {"at": {"ip_3bet": "jam"}}), ("6m", 6, 100, {"at": {"ip_3bet": 2.5, "four_x": 1.9}}),
    ("6m", 6, 40, {"at": {"open": 3.5, "blind_3bet": 4}}), ("6m", 6, 150, {"at": {"open": 3}}),
    ("6m", 6, 100, {"limpers": ["CO", "SB"], "at": {"iso": 5, "blind_iso": 5.8}}), ("6m", 6, 100, {"limpers": ["UTG"]}),
    ("9m", 9, 100, {"at": {"open": 3, "ip_3bet": 3.5}}), ("9m", 9, 100, {"at": {"open": 3}, "flop3": True}),
]

# each game: every level at a size of its own, and the sizes the shared game has at some of them instead
TRUTHS = [
    ("hu", 2, 100.0, {"sb_open": 2.7, "bvb_3bet": 4.4, "four_x": 2.0}, {"four_x": 3.3}),
    ("hu", 2, 100.0, {"sb_open": 2.3, "bvb_3bet": 2.7, "four_x": 2.9}, {"bvb_3bet": 5}),
    ("hu", 2, 100.0, {"sb_open": 3.8, "bvb_3bet": 3.8, "four_x": 2.6}, {"four_x": 1.9}),
    ("hu", 2, 50.0, {"sb_open": 2.3, "bvb_3bet": 4.5, "four_x": 2.1}, {"bvb_3bet": 2.5}),
    ("6m", 6, 100.0, {"open": 3.2, "sb_open": 3.7, "ip_3bet": 2.7, "blind_3bet": 3.3, "bvb_3bet": 2.7, "four_x": 2.0},
     {"sb_open": 2.1, "ip_3bet": 5}),
    ("6m", 6, 100.0, {"open": 2.2, "sb_open": 2.3, "ip_3bet": 3.8, "blind_3bet": 5.3, "bvb_3bet": 4.5, "four_x": 2.5},
     {"blind_3bet": 3, "bvb_3bet": 2.1}),
    ("6m", 6, 100.0, {"open": 3.7, "sb_open": 2.6, "ip_3bet": 3.3, "blind_3bet": 4.4, "bvb_3bet": 3.3, "four_x": 3.0},
     {"sb_open": 5, "four_x": 1.9}),
]


def asked(at):
    """The game Analyze asks for a line raised at these sizes (pfLineSizes.ts): each level against the bet as that game has
    it, the charts' size where the hand's raise is within 10% of it, else the grid's nearest. (The 4bet's by the line that
    3bets from a seat that posted nothing, the blinds' own heads-up; a blind's 3bet line can ask another.)"""
    out = {}

    def put(k, played, faced):
        if abs(played / (CHART[k] * faced) - 1) <= 0.1 + 1e-9:
            return CHART[k] * faced
        out[k] = min(GRID[k], key=lambda g: abs(g * faced / played - 1))
        return out[k] * faced
    opened = {k: put(k, at[k], 1.0) for k in ("open", "sb_open") if k in at}
    third = {k: put(k, at[o] * at[k], opened[o]) for k, o in (("ip_3bet", "open"), ("blind_3bet", "open"), ("bvb_3bet", "sb_open")) if k in at}
    k, o = ("ip_3bet", "open") if "ip_3bet" in at else ("bvb_3bet", "sb_open")
    put("four_x", at[o] * at[k] * at["four_x"], third[k])
    return out


def solved(players, depth, tree):
    """The game solved as the worker solves it."""
    spec, why = S.spec_of({"players": players, "stack": depth, "pf_tree": {"sizing": "chart", **tree}})
    if spec is None:
        raise SystemExit(f"{tree}: {why}")
    t0, c0 = time.time(), time.process_time()
    s = S.Solve(spec)
    while not s.done:
        s.run(30.0)
    return s, {"key": spec.key, "nodes": spec.nodes(), "iterations": s.iters, "mbb": round(s.mbb, 3), "stalled": s.stalled,
               "seconds": round(time.time() - t0, 1), "cpu": round(time.process_time() - c0, 1),
               "estimate_s": round(T.PS.estimate_seconds(spec), 1), "estimate_mb": round(spec.estimate_mb())}


def rows_of(tally):
    rows = {}
    for b in sorted(tally, key=lambda x: -1.0 if x.startswith("0 ") else float(x.strip(">").split("-")[0].rstrip("%"))):
        c, n = tally[b], tally[b]["n"]
        rows[b] = {"n": n, "same": round(100 * c["same"] / n, 1), "ok_same": round(100 * c["ok same"] / n, 1),
                   "two_apart": round(100 * c["two+ apart"] / n, 2),
                   "mistake_but_truth_ok": round(100 * c["mistake but truth ok"] / n, 2),
                   "loss_diff_pct_mean": round(c["loss diff pct"] / n, 3), "counts": dict(c)}
        print(f"    {b:15s} n {n:6d}  same verdict {rows[b]['same']:5.1f}%  OK alike {rows[b]['ok_same']:5.1f}%  two+ apart "
              f"{rows[b]['two_apart']:5.2f}%  Mistake+ where truth OK {rows[b]['mistake_but_truth_ok']:5.2f}%  |loss diff| "
              f"{rows[b]['loss_diff_pct_mean']:.3f}%", flush=True)
    return rows


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--part", default="converge,grid,allin")
    ap.add_argument("--only", default="hu,6m,9m")
    ap.add_argument("--hands", type=int, default=2000)
    ap.add_argument("--policy", default="chart,uniform")
    ap.add_argument("--seed", type=int, default=20261215)
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    parts, only = a.part.split(","), a.only.split(",")
    out = {}

    def keep():
        if a.out:
            with open(a.out, "w") as f:
                f.write(json.dumps(out, indent=1))

    if "converge" in parts:
        out["converge"] = []
        for name, players, depth, tree in CONVERGE:
            if name not in only:
                continue
            s, row = solved(players, depth, tree)
            out["converge"].append(row)
            print(f"{row['key']}: {row['nodes']} nodes, {row['iterations']} its, {row['mbb']} mbb{' (stalled)' if row['stalled'] else ''}, "
                  f"{row['seconds']} s (cpu {row['cpu']}, estimate {row['estimate_s']} s, {row['estimate_mb']} MB)", flush=True)
            del s
            keep()
    if "grid" in parts or "allin" in parts:
        adv = T.Advisor()
    if "grid" in parts:
        out["grid"] = []
        held = {}
        for name, players, depth, at, other in TRUTHS:
            if name not in only:
                continue
            truth, trow = solved(players, depth, {"at": at})
            grid = asked(at)
            games = {"grid": grid, "shared": {**grid, **other}, "stored": {}}
            res = {"at": at, "truth": trow, "asked": {}}
            print(f"== {players} players {depth:g}bb, played at {at} ({trow['mbb']} mbb, {trow['seconds']} s)", flush=True)
            for how, g in games.items():
                k = (players, depth)
                if how == "stored" and k in held:
                    base, brow = held[k]
                else:
                    base, brow = solved(players, depth, {"at": g} if g else {})
                    if how == "stored":
                        held = {k: (base, brow)}
                res["asked"][how] = {"at": g, "solve": brow}
                for pol in a.policy.split(","):
                    tally, cant = collections.defaultdict(collections.Counter), collections.Counter()
                    T.play(adv, truth, base, players, depth, a.hands, pol, a.seed, tally, cant)
                    print(f"  {how} {g} ({brow['mbb']} mbb) {pol}: " + ", ".join(f"{x} {v}" for x, v in cant.most_common()), flush=True)
                    res["asked"][how][pol] = {"reads": dict(cant), "by_deviation": rows_of(tally)}
                del base
            out["grid"].append(res)
            keep()
        pool(out)
        keep()
    if "allin" in parts:
        out["allin"] = []
        for name, players, at in (("hu", 2, {"bvb_3bet": "jam"}), ("hu", 2, {"four_x": "jam"}), ("6m", 6, {"blind_3bet": "jam"})):
            if name not in only:
                continue
            truth, trow = solved(players, 93, {"at": at})
            base, brow = solved(players, 100, {"at": at})
            real = T.read
            # (only the decisions facing an all-in: the line's all-ins are what's read at another stack)
            T.read = lambda sol, line, *r: real(sol, line, *r) if any(m["action"] == "all-in" for m in line) else "no all-in"
            try:
                res = {"at": at, "truth": trow, "asked": brow}
                for pol in a.policy.split(","):
                    tally, cant = collections.defaultdict(collections.Counter), collections.Counter()
                    T.play(adv, truth, base, players, 93, 5 * a.hands, pol, a.seed, tally, cant)
                    print(f"== {players} players, 93bb read at 100bb, {at}, {pol}: " + ", ".join(f"{x} {v}" for x, v in cant.most_common()), flush=True)
                    res[pol] = {"reads": dict(cant), "facing an all-in": rows_of(tally)}
            finally:
                T.read = real
            out["allin"].append(res)
            keep()


def pool(out):
    """Every truth game and both ways of playing, by what was asked and how far the line's raises are."""
    for size in (2, 6):
        for how in ("grid", "shared", "stored"):
            tot = {"same sizes": collections.Counter(), "within 10%": collections.Counter(), "past 10%": collections.Counter()}
            for res in out["grid"]:
                if res["truth"]["key"].split("_")[1] != f"{size}max":
                    continue
                for pol in ("chart", "uniform"):
                    for b, r in res["asked"][how].get(pol, {}).get("by_deviation", {}).items():
                        far = "same sizes" if b.startswith("0 ") else "within 10%" if b in ("0%-5%", "5%-10%") else "past 10%"
                        tot[far].update(r["counts"])
            for far, c in tot.items():
                if not c["n"]:
                    continue
                n = c["n"]
                row = {"n": n, "same": round(100 * c["same"] / n, 1), "two_apart": round(100 * c["two+ apart"] / n, 2),
                       "mistake_but_truth_ok": round(100 * c["mistake but truth ok"] / n, 2), "loss_diff_pct_mean": round(c["loss diff pct"] / n, 3)}
                out.setdefault("pooled", {}).setdefault(f"{size}max", {}).setdefault(how, {})[far] = row
                print(f"pooled {size}max {how:7s} {far:11s} {row}", flush=True)


if __name__ == "__main__":
    main()
