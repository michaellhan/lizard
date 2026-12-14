#!/usr/bin/env python3
"""lz5 (engine/pf_flopvals.py) against lz4 (engine/pf_model.py) on the published 6-max 100bb solves (docs/ACCURACY.md
section 40): each model's game solved at the references' rake and scored as scripts/pf/calibrate.py scores (the
references' mean error in points, the spots out of tolerance, the hand facts, the opener facing a 3bet), with each
reference's hero EV per class, each seat's EV and the share of flops each source values.

    heavy python scripts/pf/eval_flopvals.py --models lz4,lz5,lz5x --iters 700 --out runs.jsonl
    python scripts/pf/eval_flopvals.py --table runs.jsonl            # the comparison (no solving)

Models: lz4 (pf_calib's corrections), lz5 (solved flop values), and either with "x" (removal across seats: pf_engine's
`cross`) or "s" (lz5 with lz4's 3bet/4bet smoothing, s2 = s3 = 0.5). A solve is ~2-3 minutes and ~0.75 GB.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path[:0] = [os.path.join(ROOT, "solver"), os.path.join(ROOT, "solver", "scripts"), ROOT,
                os.path.dirname(os.path.abspath(__file__))]

import numpy as np  # noqa: E402

RAKE = (0.05, 4.0)


def model_at(name: str, players: int):
    from engine import pf_model as M
    from engine import pf_flopvals as F
    if name.startswith("lz4"):
        p = M.load_params()
        return lambda d: M.flop_model(d, p)
    smooth = {2: 0.5, 3: 0.5} if "s" in name[3:] else {}
    return lambda d: F.SolvedModel(d, players, fallback=M.flop_model(d), smooth=smooth)


def build(name: str, players: int = 6, stack: float = 100.0, rake=RAKE):
    import gto.native  # noqa: F401
    from engine import pf_engine as E
    from engine import pf_solve as S
    from gto import pf_study as PS
    spec = S.Spec(players, (stack,), rake=rake)
    root, pos = spec.build()
    g = E.Game(root, pos, model_at(name, players), spec.seat_stacks(), rake=spec.rake, ante=spec.ante,
               cross="x" in name[3:])
    g.avg_power = PS.AVG_POWER
    return g, spec


def node_of(g, r):
    line = [tuple(a.split()[:2]) for a in r["line"].split(", ")] if r["line"] else []
    node = g.root
    for posn, act in line + [(r["hero"], None)]:
        while node.kind == "dec" and g.positions[node.player] != posn:
            node = node.children[node.names.index("fold")]
        if act is not None:
            node = node.children[node.names.index("call" if act == "call" else "raise")]
    return node


def hero_evs(g) -> dict:
    """Per reference: the hero's EV per class at its node (bb, from the start of the hand), and its reach there."""
    from gto.pf_game import _compat
    from tests.preflop_refs import REFS
    s = g.average()
    reach = g._down(s)
    V = g._up(reach, s)
    out = {}
    for r in REFS:
        try:
            nd = node_of(g, r)
        except ValueError:
            continue
        k, p = nd.index, nd.player
        mass = np.ones(V.shape[2])
        for q in range(g.n):
            if q != p:
                mass = mass * _compat(reach[k, q][None, :])[0]
        ev = np.where(mass > 1e-12, V[k, p] / np.maximum(mass, 1e-12), 0.0)
        out[r["name"]] = {"ev": [round(float(x), 4) for x in ev], "reach": [round(float(x), 6) for x in reach[k, p]]}
    return out


def sources(g) -> dict:
    """The share of heads-up flops (by the chance the line is played, every seat's reach) each source values: lz5's
    choose() kinds, "model" for the calibrated fallback, "allin"; and three-way flops."""
    s = g.average()
    reach = g._down(s)
    RT = reach[g.terms]
    p = RT.sum(2).prod(1)                                     # (T,): the chance of each terminal line
    out: dict = {}
    for gk, S, rows, a, c, *_ in g.hu:
        if gk == ("allin",):
            how = "allin"
        else:
            m = g._model(gk[-1])
            how = m.source(gk[:-1])["how"] if hasattr(m, "source") else "lz4"
        out[how] = out.get(how, 0.0) + float(p[rows].sum())
    if g.three is not None:
        out["three-way"] = float(p[g.three[0]].sum())
    tot = sum(out.values())
    return {k: round(v / tot, 4) for k, v in sorted(out.items())}


def cmd_eval(a):
    import calibrate as C
    for name in a.models.split(","):
        t0 = time.time()
        g, spec = build(name, a.players, a.stack)
        tb = time.time() - t0
        for t in range(1, a.iters + 1):
            g.iterate(t)
        ts = time.time() - t0 - tb
        m = C.measure(g, spec, a.iters)
        mbb = 1000 * sum(g.exploitability(per_seat=True)) / g.n
        rec = {"model": name, "iters": a.iters, "rake": RAKE, "build_s": round(tb, 1), "solve_s": round(ts, 1),
               "mbb": round(mbb, 3), "seat_ev": [round(float(x), 4) for x in g.values()], **m,
               "score": C.score(m), "facts_off_n": C.facts_off(m), "sources": sources(g), "hero": hero_evs(g)}
        with open(a.out, "a") as f:
            f.write(json.dumps(rec) + "\n")
        v = m.get("vs3bet", {})
        print(f"{name}: {rec['score']['mae']:.3f} points, {rec['score']['miss']} out of {rec['score']['n']}, facts "
              f"off {rec['facts_off_n']}; vs 3bet gap {v.get('mean_gap') or 0:.3f}, out of order "
              f"{v.get('out_of_order')}, totals {v.get('pub_mae', 0):.3f}; {mbb:.2f} mbb; sources {rec['sources']}; "
              f"{tb:.0f}+{ts:.0f}s", flush=True)
        del g


def cmd_table(a):
    import calibrate as C
    runs = [json.loads(x) for x in open(a.table) if x.strip()]
    base = next((r for r in runs if r["model"] == "lz4" and r["iters"] == runs[0]["iters"]), runs[0])
    from tests.preflop_refs import REFS
    from gto.pf_classes import CLASSES
    certain = [r["name"] for r in REFS if not r["uncertain"]]
    halves = [[n for n in certain if C.fold_of(next(r for r in REFS if r["name"] == n)) == h] for h in (0, 1)]
    for r in runs:
        sc = r["score"]
        hs = [C.score(r, names=h) for h in halves]
        dev = []
        for n in certain:
            if n in r["hero"] and n in base["hero"]:
                w = np.asarray(r["hero"][n]["reach"]) + np.asarray(base["hero"][n]["reach"])
                d = np.abs(np.asarray(r["hero"][n]["ev"]) - np.asarray(base["hero"][n]["ev"]))
                dev.append(float((w * d).sum() / max(w.sum(), 1e-12)))
        print(f"{r['model']:6s} {r['iters']:5d} it: {sc['mae']:.3f} points ({hs[0]['mae']:.3f} / {hs[1]['mae']:.3f} "
              f"by half), {sc['miss']}/{sc['n']} out, facts off {r['facts_off_n']}/15, vs3bet out of order "
              f"{r.get('vs3bet', {}).get('out_of_order')}, gap {r.get('vs3bet', {}).get('mean_gap')}; "
              f"{r['mbb']:.2f} mbb; seat EV {r['seat_ev']}; hero EV vs {base['model']}: mean {np.mean(dev) if dev else 0:.4f}"
              f" bb, max {max(dev) if dev else 0:.4f}; sources {r['sources']}")
    if a.spots:
        names = [n for n in certain if n in base["hero"]]
        print(f"{'spot':28s} " + " ".join(f"{r['model']:>8s}" for r in runs) + "   (hero EV vs " + base["model"] +
              ", reach-weighted |dEV| bb; then refs' errors)")
        for n in names:
            row = []
            for r in runs:
                w = np.asarray(r["hero"][n]["reach"]) + np.asarray(base["hero"][n]["reach"])
                d = np.abs(np.asarray(r["hero"][n]["ev"]) - np.asarray(base["hero"][n]["ev"]))
                row.append(float((w * d).sum() / max(w.sum(), 1e-12)))
            ref = next(x for x in REFS if x["name"] == n)
            errs = [" ".join(f"{k[0]}{r['refs'][n].get(k, 0) - v:+.2f}" for k, v in ref["want"].items()) for r in runs]
            print(f"{n:28s} " + " ".join(f"{x:8.4f}" for x in row) + "   " + " | ".join(errs))
        _ = CLASSES


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default="lz4,lz5")
    ap.add_argument("--iters", type=int, default=700)
    ap.add_argument("--players", type=int, default=6)
    ap.add_argument("--stack", type=float, default=100.0)
    ap.add_argument("--out", default="")
    ap.add_argument("--table", default="")
    ap.add_argument("--spots", action="store_true")
    a = ap.parse_args()
    if a.table:
        cmd_table(a)
    else:
        cmd_eval(a)


if __name__ == "__main__":
    main()
