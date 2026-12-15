#!/usr/bin/env python3
"""What the browser's own preflop solve says of the same decisions, solved with every action tried a little
(engine/pf_tremble.py) and without (docs/ACCURACY.md section 51).

Tables are drawn as own_stacks.py draws them ("site6", "short6", "site9"), and "even6": equal stacks of 18 to 75bb with the
opens and 3bets at a hand's own sizes, as a site's hands ask for (section 46). At each table hands are dealt and played on
the game's tree (own_stacks.dealt: the other seats by the charts, the hero once by the charts and once every option evenly)
and each decision is graded on several solves of that one game, as the page grades it (web/src/grading/grade.ts):

  plain   no trembling, from the uniform start: the browser's solve until section 51
  start   the same from a random start: whether another start ends where "plain" does
  trem    trembling alone: the regrets at a node the others seldom come to not scaled up
  full    those of every node scaled up to what they'd be if the others always came there
  now     as the browser solves it (pf_solve.Solve)
  kept    "now" as the browser hands it back from its cache (packed)
  slow    "trem" from a random start, to --ref iterations: the check on "ref" that isn't solved its way
  ref     "now" from a random start, to --ref iterations: what the others are held to

and "grid": the stored games at the charts' sizes (grid-0 and on: GRID), where "file" is the solve the site ships.

    .venv/bin/python -B scripts/pf/live_solve.py --dir DIR --tables site6:20,short6:20,site9:6,even6:8 [--only short6-3] [--seed N] [--ways plain,now,kept,ref]
    .venv/bin/python -B scripts/pf/live_solve.py --dir DIR --part report

Writes DIR/<table>.json a table (its solves, its decisions' grades, and each graded node's moves the range makes under
UNTRAINED_SHARE with the strongest hand's EV of them); one already there is skipped. One process, under 1.5 GB.
"""
from __future__ import annotations

import argparse
import collections
import glob
import json
import math
import os
import random
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import own_stacks as O  # noqa: E402
import size_tolerance as T  # noqa: E402
from engine import pf_solve as S  # noqa: E402
from engine import pf_tremble as TR  # noqa: E402
from gto.preflop import SEATS  # noqa: E402

WAYS = ("file", "plain", "start", "trem", "full", "now", "kept", "slow", "ref")
GRID = sorted((s for s in S.stored_games() + S.forced_games() if s.chart and s.key in S.STORED_KEYS), key=lambda s: (s.players, s.key))
MISTAKE = T.ORDER.index("Mistake")


def game(kind: str, k: int, seed: int) -> S.Spec:
    """The k-th table of a kind."""
    if kind == "grid":
        return GRID[k]
    tree = {"sizing": "chart"}
    if kind == "even6":
        rnd = random.Random(f"{seed}:{kind}:{k}")
        st = [O.half(math.exp(rnd.uniform(math.log(18), math.log(75))))] * 6
        tree["at"] = {"open": round(rnd.uniform(2.0, 3.0), 2), "ip_3bet": round(rnd.uniform(2.6, 3.6), 2)}
    else:
        st = O.table(kind, k, seed)
    n = len(st)
    spec, why = S.spec_of({"players": n, "stack": st[0], "stacks": dict(zip(SEATS[n], st)), "pf_tree": tree})
    if spec is None:
        raise SystemExit(f"{st}: {why}")
    return spec


def forced(spec: S.Spec) -> dict:
    """The table's ante, straddle and rake, as the advice takes them."""
    return {**({"ante": spec.ante} if spec.ante else {}), **({"straddle": True} if spec.straddle else {}),
            **({"rake": spec.rake[0], "rake_cap": spec.rake[1]} if spec.rake else {})}


def solved(spec, way: str, seed: int, ref: int):
    if way == "file":
        s = S.Solve(spec, S.read_stored(spec.key))
        return s, {"key": spec.key, "iterations": s.iters, "mbb": round(s.mbb, 3)}
    c0 = time.process_time()
    s = S.Solve(spec)
    g = s.game
    if way in ("plain", "start"):
        g.tremble, g.taught = 0.0, False
    elif way in ("trem", "slow"):
        g._come = lambda reach: 1.0
    elif way == "full":
        own = g._come
        g._come = lambda reach: own(reach) * TR.SELDOM
    if way in ("start", "slow", "ref"):
        # (small: a node's first training outweighs it)
        g.regret = 1e-9 * np.random.default_rng([seed, WAYS.index(way)]).random(g.regret.shape) * g.valid[:, :, None]
    while not s.done:
        s.run(30.0)
    if way in ("slow", "ref"):
        O.tighter(s, ref)
    return s, {"key": spec.key, "iterations": s.iters, "mbb": round(s.mbb, 3), "cpu": round(time.process_time() - c0, 1)}


def rare(r) -> list:
    """The moves at a node the range makes under UNTRAINED_SHARE: [kind, share, the strongest hand, its EV of the move less
    folding's, and less its best's, the pot]."""
    names = r["grid"]["actions"]
    fold = names.index("fold") if "fold" in names else -1
    best, top = -math.inf, None
    for c, x in r["grid"]["cells"].items():
        m = max(x["ev"]) - (x["ev"][fold] if fold >= 0 else 0.0)
        if m > best:
            best, top = m, (c, x["ev"])
    if top is None:
        return []
    c, ev = top
    return [[a["action"], a["freq"], c, round(ev[i] - (ev[fold] if fold >= 0 else 0.0), 2), round(ev[i] - max(ev), 2), r["pot_bb"]]
            for i, a in enumerate(r["actions"]) if a["action"] != "fold" and a["freq"] < T.UNTRAINED_SHARE]


def line_key(line) -> str:
    return " ".join(f"{m['pos']}:{m['action']}{m.get('to', '')}" for m in line if m["action"] != "fold") + f"/{len(line)}"


def one(adv, name: str, a) -> dict:
    kind, k = name.rsplit("-", 1)
    spec = game(kind, int(k), a.seed)
    st = spec.seat_stacks()
    tree = S.Solve(spec)
    ds = [d for pol in ("chart", "uniform") for d in O.dealt(adv, tree, st, a.hands, pol, a.seed + int(k), forced(spec))]
    del tree
    out = {"table": name, "stacks": st, "game": spec.label(), "solves": {}, "rare": {}, "decisions": [
        {"line": line_key(d["line"]), **{x: d[x] for x in ("pol", "hero", "hole", "kind")}, "got": {}} for d in ds]}
    ways = [w for w in WAYS if w in a.ways.split(",")]
    keep = None
    if a.base:
        # (another run's grades of the same decisions, carried over: its ways by the names they have here)
        with open(os.path.join(a.base, f"{name}.json")) as f:
            old = json.load(f)
        assert [(d["line"], d["hole"], d["kind"]) for d in old["decisions"]] == [(d["line"], d["hole"], d["kind"]) for d in out["decisions"]], name
        for was, way in (x.split("=") for x in a.carry.split(",")):
            if was not in old["solves"]:
                continue
            out["solves"][way], out["rare"][way] = old["solves"][was], old["rare"][was]
            for d, x in zip(old["decisions"], out["decisions"]):
                x["got"][way] = d["got"][was]
    for way in ways:
        if way == "kept":
            sol, row = S.Solve(keep[0], keep[1]), {"mb": round(len(keep[1]) / 1e6, 3)}
        else:
            sol, row = solved(spec, way, a.seed + int(k), a.ref)
        if way == "now" and "kept" in ways:
            keep = (sol.spec, TR.pack(sol.game, sol.mbb))
            row["mb_folds"] = round(len(S.PS.pack(sol.game, sol.mbb)) / 1e6, 3)
        rd = O.Reader(sol)
        seen = out["rare"][way] = {}
        for d, x in zip(ds, out["decisions"]):
            got = O.grade(rd, d["line"], d["hero"], d["hole"], d["kind"])
            x["got"][way] = got if isinstance(got, str) else got[:2] + [round(got[2], 2)]
            if x["line"] not in seen:
                r, why, _ = rd.node(d["line"])
                seen[x["line"]] = [why, rare(r) if why != "off-tree" else []]
        out["solves"][way] = row
        print(f"  {name} {way}: {row}", flush=True)
        del sol, rd
    return out


def tables_of(dirs):
    for d in dirs:
        for p in sorted(glob.glob(os.path.join(d, "*.json"))):
            with open(p) as f:
                yield json.load(f)


def report(dirs, ref="ref"):
    """Each way's grades against the reference solve's, and what it leaves to the chart."""
    out, cpu = collections.defaultdict(collections.Counter), collections.defaultdict(list)
    worst = []
    for t in tables_of(dirs):
        kind = t["table"].rsplit("-", 1)[0]
        for w, row in t["solves"].items():
            cpu[kind, w].append((row.get("cpu", 0), row.get("iterations", 0), row.get("mbb", 0)))
        bad = collections.Counter()
        for d in t["decisions"]:
            b = d["got"].get(ref)
            if b is None:
                continue
            for w, g in d["got"].items():
                for key in ((kind, w), ("all", w)):
                    c = out[key]
                    c["all"] += 1
                    if isinstance(g, str):
                        c["chart"] += 1
                        c[f"chart: {g}"] += 1
                        continue
                    if isinstance(b, str):
                        c["no ref"] += 1
                        continue
                    i, j = T.ORDER.index(g[0]), T.ORDER.index(b[0])
                    c["n"] += 1
                    c["same"] += i == j
                    c["two"] += abs(i - j) >= 2
                    c["false"] += i >= MISTAKE and j <= 1
                    c["missed"] += j >= MISTAKE and i <= 1
                    c["diff"] += abs(g[1] - b[1])
                    bad[w] += key[0] == "all" and i >= MISTAKE and j <= 1
        worst.append((t["table"], t["game"], dict(bad)))
    print("| Tables | Solve | Decisions | Left to the chart | Same grade | Two or more apart | False Mistake | Missed Mistake | Mean loss difference (% of pot) |")
    print("|---|---|---:|---:|---:|---:|---:|---:|---:|")
    for (kind, w), c in sorted(out.items(), key=lambda x: (x[0][0], WAYS.index(x[0][1]))):
        n = max(1, c["n"])
        print(f"| {kind} | {w} | {c['all']:,} | {100 * c['chart'] / c['all']:.2f}% | {100 * c['same'] / n:.1f}% | {100 * c['two'] / n:.2f}% | "
              f"{c['false']} ({100 * c['false'] / n:.3f}%) | {c['missed']} ({100 * c['missed'] / n:.3f}%) | {c['diff'] / n:.2f} |")
    print("\nleft to the chart, by reason: " + "; ".join(
        f"{w}: " + ", ".join(f"{k[7:]} {v}" for k, v in sorted(out['all', w].items()) if k.startswith("chart: ")) for w in WAYS if ("all", w) in out))
    print("\ncpu s, iterations, mbb (means): " + "; ".join(
        f"{k} {w} " + " / ".join(f"{np.mean([x[i] for x in xs]):.1f}" for i in range(3)) for (k, w), xs in sorted(cpu.items())))
    print("\ntables with false Mistakes:")
    for name, st, bad in worst:
        if any(v >= 5 for v in bad.values()):
            print(f"  {name} {st}: {bad}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dir", required=True, nargs="+")
    ap.add_argument("--part", default="play", choices=("play", "report"))
    ap.add_argument("--tables", default="site6:16,short6:6,site9:4")
    ap.add_argument("--only")
    ap.add_argument("--hands", type=int, default=3000)
    ap.add_argument("--seed", type=int, default=20261216)
    ap.add_argument("--ref", type=int, default=3000)
    ap.add_argument("--ways", default="plain,now,kept,ref")
    ap.add_argument("--base", help="a DIR of the same tables and seed whose grades --carry brings over: was=way,...")
    ap.add_argument("--carry", default="plain=plain,start=start,now=trem,ref=slow")
    ap.add_argument("--against", default="ref", help="report: the solve the others are held to")
    a = ap.parse_args()
    if a.part == "report":
        return report(a.dir, a.against)
    os.makedirs(a.dir[0], exist_ok=True)
    adv = T.Advisor()
    for name in (f"{k}-{i}" for k, n in (x.split(":") for x in a.tables.split(",")) for i in range(int(n))):
        path = os.path.join(a.dir[0], f"{name}.json")
        if (a.only and name not in a.only.split(",")) or os.path.exists(path):
            continue
        res = one(adv, name, a)
        with open(path + ".part", "w") as f:
            json.dump(res, f, separators=(",", ":"))
        os.replace(path + ".part", path)


if __name__ == "__main__":
    main()
