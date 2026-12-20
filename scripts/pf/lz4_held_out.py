#!/usr/bin/env python3
"""lz4's held-out error on the game a 6-max 100bb solve would replace it in (W20, docs/GAP_PLAN.md): the mark that solve has to
meet, as lz4 was fitted to the published spots it is scored on and a solve on flop values at its own ranges isn't.

    python scripts/pf/lz4_held_out.py run --dir OUT --workers 16       # on Modal: 22 solves, each 2 to 3 minutes and 0.75 GB
    python scripts/pf/lz4_held_out.py table --dir OUT

lz4's recipe again, on half the spots: its ten corrections fitted by one ridge-regularised step from the 11 recorded
one-at-a-time solves of the references' own game (calib_runs.jsonl, calibrate.py; at RIDGE the step on all 26 spots is lz4's
own, to the last digit, which `fits` checks), then its `ext` 2 and `s2` = `s3` = 0.5. Those three were chosen on all 26
spots, so the error here is, if anything, kind to lz4. Each fit is solved on the game to be replaced (6-max 100bb, the charts'
raise sizes, 5% capped at 3bb) and scored on the spots it wasn't fitted to. One split of 26 spots is noisy, so there are
SPLITS random halvings (each kind of spot halved on its own, as lz4's fixed one), each scored both ways: a halving's error is
over all 26 spots, every one held out.
"""
import argparse
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path[:0] = [p for p in (os.path.join(ROOT, "solver"), os.path.join(ROOT, "solver", "scripts"), ROOT, HERE) if p not in sys.path]

import numpy as np  # noqa: E402

import calibrate as C  # noqa: E402

FREE = ("d1_ip", "d1_oop", "d2_ip", "d2_oop", "d3", "k1", "k2", "k3", "r1", "r2")
SHAPE = {"ext": 2.0, "s2": 0.5, "s3": 0.5}
RIDGE, SPLITS, SEED, ITERS = 0.5, 10, 20, 700
CAP, REF_CAP = 3.0, 4.0


def base_runs():
    """The recorded solves the fit reads: the library's values as they are, and each correction moved alone."""
    with open(os.path.join(HERE, "calib_runs.jsonl")) as f:
        runs = [json.loads(x) for x in f if x.strip()]
    one = {}
    for r in runs:
        p = r["params"]
        if r.get("rake") is None and r["iters"] == ITERS and len(p) <= 1 and set(p) <= set(FREE):
            one.setdefault(next(iter(p), ""), r)
    return one


def fit(mask_of=None) -> dict:
    """lz4's corrections from the spots `mask_of` takes (a reference's name -> bool; None: all 26)."""
    from engine.pf_model import Params
    runs, at0 = base_runs(), Params()
    y0, want, _, idx = C.vec(runs[""])
    names = [r["name"] for r in C.certain_refs()]
    on = np.array([mask_of is None or bool(mask_of(names[i])) for i in idx])
    steps = np.array([runs[n]["params"][n] - getattr(at0, n) for n in FREE])
    old = np.seterr(all="ignore")                                          # (macOS Accelerate's spurious matmul warnings)
    J = np.stack([C.vec(runs[n])[0] - y0 for n in FREE], 1)[on]            # (a column a correction, in units of its step)
    x = np.linalg.solve(J.T @ J + RIDGE ** 2 * on.sum() / 1e4 * np.eye(len(FREE)), J.T @ (want - y0)[on])
    np.seterr(**old)
    return {n: round(float(getattr(at0, n) + v * s), 6) for n, v, s in zip(FREE, x, steps)}


def halvings(splits: int = SPLITS, seed: int = SEED):
    """[(one half's names, the other's)]: each kind of spot (first in, facing an open, facing a 3bet) halved at random; where
    a kind has an odd number, its halves take turns at the spare one."""
    rng, out = np.random.default_rng(seed), []
    for _ in range(splits):
        half, spare = (set(), set()), int(rng.integers(2))
        for kind in C.KIND:
            rs = [r["name"] for r in C.certain_refs() if C.kind_of(r) == kind]
            rs = [rs[i] for i in rng.permutation(len(rs))]
            n = len(rs) // 2 + (len(rs) % 2) * spare
            spare ^= len(rs) % 2
            half[0].update(rs[:n])
            half[1].update(rs[n:])
        out.append(half)
    return out


def jobs():
    """[(name, params, rake cap)]: each half's fit, and lz4 as shipped at the game's rake cap and the references'."""
    from engine import pf_calib
    out = [(f"s{i}-{h}", dict(fit(lambda n, on=half[h]: n in on), **SHAPE), CAP)
           for i, half in enumerate(halvings()) for h in (0, 1)]
    return out + [("lz4", pf_calib.PARAMS, CAP), ("lz4-cap4", pf_calib.PARAMS, REF_CAP)]


def solve(job):
    d, name, params, cap = job
    path = os.path.join(d, f"{name}.json")
    if not os.path.exists(path):
        import gto.native  # noqa: F401
        from engine import pf_solve as S
        from engine.pf_model import Params
        t0 = time.time()
        spec = S.Spec(6, (100.0,), rake=(0.05, cap), chart=True)
        g = spec.game(model_params=Params.of(params))
        for t in range(1, ITERS + 1):
            g.iterate(t)
        out = dict(C.measure(g, spec, ITERS), params=params, cap=cap, seconds=round(time.time() - t0, 1))
        with open(path + ".tmp", "w") as f:
            json.dump(out, f)
        os.replace(path + ".tmp", path)
    return name


def table(d: str) -> dict:
    def run(name):
        with open(os.path.join(d, f"{name}.json")) as f:
            return json.load(f)

    rows = []
    for i, half in enumerate(halvings()):
        r = [run(f"s{i}-{h}") for h in (0, 1)]                             # fitted on half 0, on half 1
        merged = {"refs": {n: r[1 - h]["refs"][n] for h in (0, 1) for n in half[h] if n in r[1 - h]["refs"]}}
        s = C.score(merged)
        fitted = np.mean([C.score(r[h], half[h])["mae"] for h in (0, 1)])
        rows.append(dict(held_out=s["mae"], out=s["miss"], fitted=float(fitted), ways=[C.score(r[1 - h], half[h])["mae"] for h in (0, 1)]))
    x = np.array([r["held_out"] for r in rows])
    lz, lz4cap = run("lz4"), run("lz4-cap4")
    caps = {}
    for r in C.certain_refs():
        caps.setdefault(str(r["rake"]), []).append(r["name"])
    return {"held_out_points": round(float(x.mean()), 3), "sd_of_halvings": round(float(x.std(ddof=1)), 3),
            "lowest_highest": [round(float(x.min()), 3), round(float(x.max()), 3)],
            "spots_out_held_out": [r["out"] for r in rows], "halvings": [{k: np.round(v, 3).tolist() for k, v in r.items()} for r in rows],
            "lz4_in_sample": dict(C.score(lz), facts_off=lz["facts_off"], vs3bet_out_of_order=lz["vs3bet"]["out_of_order"]),
            "lz4_in_sample_cap4": dict(C.score(lz4cap), facts_off=lz4cap["facts_off"], vs3bet_out_of_order=lz4cap["vs3bet"]["out_of_order"]),
            "by_kind": {k: C.score(lz, {r["name"] for r in C.certain_refs() if C.kind_of(r) == k}) for k in C.KIND},
            "spots_by_rake": {k: len(v) for k, v in caps.items()}}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for c in ("run", "table"):
        p = sub.add_parser(c)
        p.add_argument("--dir", required=True)
        p.add_argument("--workers", type=int, default=1)
    a = ap.parse_args()
    if a.cmd == "run":
        import gto.native  # noqa: F401  (compiled once, before the workers want it)
        import multiprocessing as mp
        os.makedirs(a.dir, exist_ok=True)
        with mp.get_context("spawn").Pool(a.workers, maxtasksperchild=1) as pool:
            for n in pool.imap_unordered(solve, [(a.dir, *j) for j in jobs()]):
                print(n, flush=True)
    print(json.dumps(table(a.dir), indent=1), flush=True)


if __name__ == "__main__":
    main()
