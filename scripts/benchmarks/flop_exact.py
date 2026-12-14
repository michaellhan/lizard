#!/usr/bin/env python3
"""Exact flop solves on the reference (refsolver.flop: every turn and river dealt, per combo), one flop after another,
for W16b (docs/ACCURACY.md 41). Reference side: nothing here imports the engine.

    python scripts/benchmarks/flop_exact.py JOB.json OUTDIR [--only a,b] [--limit n] [--workers k]

JOB.json (scripts/pf/exact_flops.py prep writes it): spot, pot, stack, menu {bets: {flop, turn, river}, raises: {...},
max_raises, allin_spr}, rake ([rate, cap] or null), ranges [oop {combo: weight}, ip {...}], flops [names], and the
run's settings: target_pct (stop
once the average strategies are this exploitable, in % of the pot), min_iters, check_every, max_iters, workers, chunk.

Writes OUTDIR/<flop>.json per flop (a flop already there is skipped, so a stopped run resumes): iterations, the
exploitability at each check, each player's value and best response, per combo its pot share at the flop root and deal
weight, the average strategies of the flop's first two decisions per combo, time, CPU and peak memory per process.
`history` holds [iterations, exploitability % of the pot, seconds, oop's range share, ip's range share] per check.
"""
from __future__ import annotations

import argparse
import json
import os
import resource
import sys
import time

for _v in ("VECLIB_MAXIMUM_THREADS", "OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_v, "1")
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import numpy as np  # noqa: E402

from refsolver.cards import parse_board  # noqa: E402
from refsolver.flop import FlopGame, Leaf, peak_rss_mb  # noqa: E402
from refsolver.rules import Menu  # noqa: E402

STREETS = ("flop", "turn", "river")


def menu_of(m: dict) -> Menu:
    return Menu({s: list(m["bets"][s]) for s in STREETS}, {s: list(m["raises"][s]) for s in STREETS},
                int(m["max_raises"]), float(m["allin_spr"]))


def cpu_s() -> float:
    a, b = resource.getrusage(resource.RUSAGE_SELF), resource.getrusage(resource.RUSAGE_CHILDREN)
    return a.ru_utime + a.ru_stime + b.ru_utime + b.ru_stime


def first_decisions(g: FlopGame) -> dict:
    """{path: {names, player, strat (A, n) rounded}} for the flop's root and the decisions right below it."""
    avg = g.average()
    out = {}
    root = g.lay.root
    for node in [root] + [k for k in root.kids if not isinstance(k, Leaf)]:
        s = avg[(3, node.id)][0]
        out[node.path or "/"] = {"player": node.player, "names": node.names,
                                 "strat": np.round(s, 4).tolist()}
    return out


def solve_one(job: dict, flop: str, workers: int, log) -> dict:
    t0, c0 = time.time(), cpu_s()
    g = FlopGame(parse_board(flop), job["ranges"], float(job["pot"]), float(job["stack"]), menu_of(job["menu"]),
                 dtype=np.dtype(job.get("dtype", "float32")), workers=workers, chunk=int(job.get("chunk", 4)),
                 iso=True, rake=tuple(job["rake"]) if job.get("rake") else None)
    build_s = time.time() - t0
    target, lo, every, hi = (float(job["target_pct"]), int(job["min_iters"]), int(job["check_every"]),
                             int(job["max_iters"]))
    hist = []
    g.iterate(lo)
    while True:
        gg = g.gains()
        sh = g.shares(gg["cf"])
        rs = [float(sh[p]["deal"] @ sh[p]["share"] / max(sh[p]["deal"].sum(), 1e-300)) for p in (0, 1)]
        hist.append([g.t, round(gg["expl_pct"], 5), round(time.time() - t0, 1), round(rs[0], 6), round(rs[1], 6)])
        log(f"  {flop} it {g.t} expl {gg['expl_pct']:.4f}% pot, range shares {rs[0]:.4f} / {rs[1]:.4f} "
            f"({time.time() - t0:.0f}s)")
        if gg["expl_pct"] <= target or g.t >= hi:
            break
        g.iterate(min(every, hi - g.t))
    sh = g.shares(gg["cf"])
    for p in (0, 1):
        if not np.isfinite(sh[p]["share"]).all():
            raise FloatingPointError(f"{flop}: a share isn't finite")
    rss = [peak_rss_mb()] + (g.worker_rss_mb() if g.conns else [])
    dec = first_decisions(g)
    g.close()
    out = {"flop": flop, "spot": job["spot"], "menu_name": job.get("menu_name"), "rake": job.get("rake"), "pot": job["pot"],
           "stack": job["stack"], "iters": g.t, "expl_pct": gg["expl_pct"], "history": hist,
           "value": gg["value"], "br": gg["br"], "gain": gg["gain"], "pairs": g.deal.pairs,
           "turn_cards": len(g.deal.turns), "symmetries": len(g.deal.sym), "n": g.deal.n,
           "workers": workers, "build_s": round(build_s, 2), "wall_s": round(time.time() - t0, 1),
           "cpu_s": round(cpu_s() - c0, 1), "peak_rss_mb": [round(x) for x in rss],
           "state_mb": [round(b / 1e6) for b in g.shard_bytes],
           "players": [{"names": sh[p]["names"], "share": np.round(sh[p]["share"], 6).tolist(),
                        "deal": np.round(sh[p]["deal"], 8).tolist()} for p in (0, 1)],
           "first_decisions": dec}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("job")
    ap.add_argument("outdir")
    ap.add_argument("--only", default="", help="these flops only (comma-separated)")
    ap.add_argument("--limit", type=int, default=0, help="at most this many flops")
    ap.add_argument("--workers", type=int, default=None, help="worker processes per flop (default: the job's)")
    a = ap.parse_args()
    job = json.load(open(a.job))
    os.makedirs(a.outdir, exist_ok=True)
    flops = list(job["flops"])
    if a.only:
        want = set(a.only.split(","))
        flops = [f for f in flops if f in want]
    if a.limit:
        flops = flops[:a.limit]
    workers = int(job.get("workers", 0) if a.workers is None else a.workers)

    def log(msg):
        print(time.strftime("%H:%M:%S"), msg, flush=True)

    log(f"{job['spot']} {job.get('menu_name')}: {len(flops)} flops, workers {workers}, target {job['target_pct']}%")
    for flop in flops:
        path = os.path.join(a.outdir, flop + ".json")
        if os.path.exists(path):
            continue
        out = solve_one(job, flop, workers, log)
        with open(path + ".tmp", "w") as f:
            json.dump(out, f, separators=(",", ":"))
        os.replace(path + ".tmp", path)
        log(f"{flop}: {out['iters']} it, {out['expl_pct']:.4f}% pot, {out['wall_s']:.0f}s wall, {out['cpu_s']:.0f}s "
            f"cpu, rss {out['peak_rss_mb']} MB")


if __name__ == "__main__":
    main()
