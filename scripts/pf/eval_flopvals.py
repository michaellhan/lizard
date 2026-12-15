#!/usr/bin/env python3
"""lz5 (engine/pf_flopvals.py) against lz4 (engine/pf_model.py) on the published 6-max 100bb solves (docs/ACCURACY.md
section 40): each model's game solved at the references' rake and scored as scripts/pf/calibrate.py scores (the
references' mean error in points, the spots out of tolerance, the hand facts, the opener facing a 3bet), with each
reference's hero EV per class, each seat's EV and the share of flops each source values.

    heavy python scripts/pf/eval_flopvals.py --models lz4,lz5,lz5x --iters 700 --out runs.jsonl
    python scripts/pf/eval_flopvals.py --table runs.jsonl            # the comparison (no solving)

Models: lz4 (pf_calib's corrections), lz5 (solved flop values), and either with "x" (removal across seats: pf_engine's
`cross`) or "s" (lz5 with lz4's 3bet/4bet smoothing, s2 = s3 = 0.5); "p<digits>" values only those pot types (1
single-raised and limped, 2 3bet, 3 4bet) from solves, the rest by lz4's model (lz5p1: single-raised pots alone). A solve is ~2-3 minutes and ~0.75 GB.

`--rake-growth` (W16c, docs/ACCURACY.md section 45; an experiment, nothing shipped): the rake a pot that sees a flop is
charged. The engine charges rate x min(RAKE_GROWTH x pot, pot + 2 x behind), to the cap, with advisor.RAKE_GROWTH = 2.5
in every pot. Here the growth is read off knots "spr=growth,spr=growth,..." by the pot's stack-to-pot ratio at the flop
(behind / pot), linear in log SPR and flat past the end knots: the growth the exact flop solves measured
(scripts/benchmarks/flop_exact.py with a rake: the expected rake over rate x pot) at each pot type's SPR. A single number
is a constant growth.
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


SHIFT_NAMES = ("d1_ip", "d1_oop", "d2_ip", "d2_oop", "d3")


def shift_of(params: dict) -> dict:
    """{(pot type, aggressor in position): share moved to the aggressor} from {"d1_ip": .., ..} (lz4's names)."""
    out = {}
    for k, v in (params or {}).items():
        if k == "d3":
            out[(3, True)] = out[(3, False)] = float(v)
        elif k in SHIFT_NAMES:
            out[(int(k[1]), k.endswith("_ip"))] = float(v)
    return out


def model_at(name: str, players: int, params: dict = None):
    from engine import pf_model as M
    from engine import pf_flopvals as F
    if name.startswith("lz4"):
        p = M.load_params()
        return lambda d: M.flop_model(d, p)
    smooth = {2: 0.5, 3: 0.5} if "s" in name[3:] else {}
    pots = None
    if "p" in name[3:]:
        import re
        pots = tuple(int(x) for x in re.search(r"p(\d+)", name).group(1))
        if 1 in pots:
            pots = pots + (0,)
    shift = shift_of(params)
    return lambda d: F.SolvedModel(d, players, fallback=M.flop_model(d), smooth=smooth, pots=pots, shift=shift)


def parse_growth(text: str):
    """[(spr, growth), ...] sorted by SPR from "spr=growth,..." (or a single growth), or None for the engine's own."""
    if not text:
        return None
    if "=" not in text:
        return [(1.0, float(text))]
    knots = sorted((float(a), float(b)) for a, b in (k.split("=") for k in text.split(",")))
    return knots


def game_class(growth):
    """pf_engine.Game, or a subclass whose flop pots are charged the rake by `growth` (parse_growth's knots)."""
    from engine import pf_engine as E
    if not growth:
        return E.Game
    xs = np.log([k[0] for k in growth])
    ys = np.array([k[1] for k in growth])

    class RakeGrowthGame(E.Game):
        def _pe(self, pot: float, behind: float) -> float:
            if not self.rake:
                return pot
            rate, cap = self.rake
            g = float(np.interp(np.log(max(behind, 1e-9) / pot), xs, ys))
            r = rate * min(g * pot, pot + 2 * behind)
            return pot - (r if cap is None else min(r, cap))

    return RakeGrowthGame


def build(name: str, players: int = 6, stack: float = 100.0, rake=RAKE, params: dict = None, chart: bool = False,
          growth=None):
    import gto.native  # noqa: F401
    from engine import pf_solve as S
    from gto import pf_study as PS
    spec = S.Spec(players, (stack,), rake=rake, chart=chart)     # chart: every raise at the charts' (and library's) sizes
    root, pos = spec.build()
    g = game_class(growth)(root, pos, model_at(name, players, params), spec.seat_stacks(), rake=spec.rake,
                           ante=spec.ante, cross="x" in name[3:])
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


def outside(g) -> dict:
    """Per pot type: the share of heads-up flops (by the line's chance) lz5 values from a spot, and of those the share
    of the aggressor's and of the caller's range (each class's mass) on classes outside the spot's library range,
    whose values are the pair fit's extrapolation (ext 2), not a solve's."""
    from engine import pf_flopvals as F
    s = g.average()
    reach = g._down(s)
    RT = reach[g.terms]
    p = RT.sum(2).prod(1)
    acc: dict = {}
    for gk, S, rows, a, c, *_ in g.hu:
        if gk == ("allin",):
            continue
        m = g._model(gk[-1])
        src = m.source(gk[:-1]) if hasattr(m, "source") else {"spot": None}
        if src["spot"] is None:
            continue
        sp = F.spots()[src["spot"]]
        ra, rc = RT[rows, a], RT[rows, c]
        fa = (ra * ~np.asarray(sp.ina, bool)).sum(1) / np.maximum(ra.sum(1), 1e-300)
        fc = (rc * ~np.asarray(sp.inc, bool)).sum(1) / np.maximum(rc.sum(1), 1e-300)
        x = acc.setdefault(int(gk[0]), [0.0, 0.0, 0.0])
        x[0] += float(p[rows].sum())
        x[1] += float((p[rows] * fa).sum())
        x[2] += float((p[rows] * fc).sum())
    tot = sum(v[0] for v in acc.values())
    return {t: {"share": round(v[0] / max(tot, 1e-300), 4), "aggressor": round(v[1] / max(v[0], 1e-300), 4),
                "caller": round(v[2] / max(v[0], 1e-300), 4)} for t, v in sorted(acc.items())}


def walk_line(g, line: str):
    """The node after a library spot's line ("UTG:f,...,BTN:r2.5,SB:f,BB:c"), or None if the tree has no such line."""
    node = g.root
    for x in line.split(","):
        seat, act = x.split(":")
        while node.kind == "dec" and g.positions[node.player] != seat:
            node = node.children[node.names.index("fold")]
        if node.kind != "dec":
            return None
        want = {"f": ["fold"], "c": ["call", "check"], "x": ["check", "call"]}.get(act[0], ["raise", "all-in"])
        nm = next((n for n in node.names if n in want), None)
        if nm is None:
            return None
        node = node.children[node.names.index(nm)]
    return node


def range_tv(g) -> dict:
    """Per heads-up library spot at this table and depth: how far the solve's ranges at its flop are from the library's
    (total variation distance of the two players' combos, (oop, ip)), the flop's chance, and the solve's ranges."""
    from engine import pf_flopvals as F
    reach = g.reach()
    vals = getattr(F, "_LIBVALS", None)
    out = {}
    for sid, sp in F.spots().items():
        if sp.players != g.n or sp.depth != round(float(g.stacks.min()), 1):
            continue
        if vals is None or sid not in vals:
            continue
        v = vals[sid]
        nd = walk_line(g, v["line"])
        if nd is None or nd.kind == "dec":
            continue
        d = []
        for side, seat in zip(("oop", "ip"), v["seats"]):
            q = g.positions.index(seat)
            r = reach[nd.index, q]          # each class's mass (the prior's combos times the line's play)
            lib = np.asarray(v["all"][side]["range"], float)
            d.append(round(0.5 * float(np.abs(r / max(r.sum(), 1e-12) - lib / max(lib.sum(), 1e-12)).sum()), 4))
        out[sid] = d
    return out


def cmd_eval(a):
    import calibrate as C
    if a.vals:
        from engine import pf_flopvals as F
        F._LIBVALS = json.load(open(a.vals))
    plist = json.loads(a.params) if a.params else [None]
    for name, params in [(n, p) for n in a.models.split(",") for p in plist]:
        t0 = time.time()
        growth = parse_growth(a.rake_growth)
        g, spec = build(name, a.players, a.stack, params=params, chart=a.chart, growth=growth)
        tb = time.time() - t0
        for t in range(1, a.iters + 1):
            g.iterate(t)
        ts = time.time() - t0 - tb
        m = C.measure(g, spec, a.iters)
        mbb = 1000 * sum(g.exploitability(per_seat=True)) / g.n
        rec = {"model": name, "params": params, "iters": a.iters, "chart": a.chart, "rake": RAKE, "rake_growth": growth,
               "build_s": round(tb, 1), "solve_s": round(ts, 1),
               "mbb": round(mbb, 3), "seat_ev": [round(float(x), 4) for x in g.values()], **m,
               "score": C.score(m), "facts_off_n": C.facts_off(m), "sources": sources(g), "hero": hero_evs(g),
               "range_tv": range_tv(g), "outside": outside(g) if name.startswith("lz5") else {}}
        with open(a.out, "a") as f:
            f.write(json.dumps(rec) + "\n")
        v = m.get("vs3bet", {})
        print(f"{name} {json.dumps(params) if params else ''}{' growth ' + a.rake_growth if growth else ''}: "
              f"{rec['score']['mae']:.3f} points, {rec['score']['miss']} out of {rec['score']['n']}, facts "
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
        gr = r.get("rake_growth")
        print(f"{r['model']:6s} {json.dumps(r.get('params')) if r.get('params') else ''}"
              f"{' growth ' + ','.join(f'{a:g}={b:g}' for a, b in gr) if gr else ''} {r['iters']:5d} it: {sc['mae']:.3f} points ({hs[0]['mae']:.3f} / {hs[1]['mae']:.3f} "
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


def cmd_fit(a):
    """The level shifts (SHIFT_NAMES) that bring a model's solve nearest the references, linearised from one-at-a-time
    runs (calibrate.py's method: ridge on the parameters in units of their perturbation), fitted on all the references
    and on each half; with --held, the held-out error from the verifying runs at the two half fits."""
    import calibrate as C
    runs = [json.loads(x) for x in open(a.fit) if x.strip()]
    runs = [r for r in runs if r["model"] == a.models.split(",")[0] and r["iters"] == a.iters]

    def pv(r):
        return np.array([float((r.get("params") or {}).get(n, 0.0)) for n in SHIFT_NAMES])
    base = next(r for r in runs if not pv(r).any())
    y0, w, tol, idx = C.vec(base)
    refs = C.certain_refs()
    folds = np.array([C.fold_of(refs[i]) for i in idx])
    J, names, hs = [], [], []
    for j, n in enumerate(SHIFT_NAMES):
        r = next((r for r in runs if np.count_nonzero(pv(r)) == 1 and pv(r)[j] != 0), None)
        if r is None:
            continue
        h = pv(r)[j]
        J.append((C.vec(r)[0] - y0) / h * abs(h))
        names.append(n)
        hs.append(abs(h))
    J = np.array(J).T

    def fit(mask):
        A, b = J[mask], (w - y0)[mask]
        lam = a.ridge ** 2 * len(b) / 1e4
        x = np.linalg.solve(A.T @ A + lam * np.eye(A.shape[1]), A.T @ b)
        return x, {n: round(float(x[i] * hs[i]), 4) for i, n in enumerate(names)}

    print(f"base {C.score(base)['mae']:.3f} points; parameters {names}")
    out = {}
    for label, mask in (("all", np.ones(len(w), bool)), ("half0", folds == 0), ("half1", folds == 1)):
        x, p = fit(mask)
        pred = y0 + J @ x
        e_in = np.abs(pred - w)[mask].mean() * 100
        e_out = np.abs(pred - w)[~mask].mean() * 100 if (~mask).any() else float("nan")
        print(f"fit on {label}: predicted {e_in:.3f} points fitted, {e_out:.3f} held out; {json.dumps(p)}")
        out[label] = p
    if a.held:
        def at(p):
            return next(r for r in runs if np.allclose(pv(r), [p.get(n, 0.0) for n in SHIFT_NAMES], atol=1e-4))
        held = json.loads(a.held)
        r0, r1 = at(held["half0"]), at(held["half1"])
        nm = [{x["name"] for x in refs if C.fold_of(x) == f} for f in (0, 1)]
        merged = {"refs": {**{k: v for k, v in r1["refs"].items() if k in nm[0]},
                           **{k: v for k, v in r0["refs"].items() if k in nm[1]}}}
        print(f"held out (each half in the solve fitted on the other): {C.score(merged)}")
    print(json.dumps(out))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default="lz4,lz5")
    ap.add_argument("--iters", type=int, default=700)
    ap.add_argument("--players", type=int, default=6)
    ap.add_argument("--stack", type=float, default=100.0)
    ap.add_argument("--chart", action="store_true", help="the tree at the charts' raise sizes (the library's pots: 3bets "
                    "to 3x in position and 4x from the blinds) instead of the stored games' tree")
    ap.add_argument("--out", default="")
    ap.add_argument("--params", default="", help="a JSON list of shift dicts (d1_ip, d1_oop, d2_ip, d2_oop, d3): "
                    "each model solved once per dict (measurement only)")
    ap.add_argument("--table", default="")
    ap.add_argument("--spots", action="store_true")
    ap.add_argument("--fit", default="", help="runs file: fit the level shifts (see cmd_fit)")
    ap.add_argument("--ridge", type=float, default=1.0)
    ap.add_argument("--held", default="", help='{"half0": {...}, "half1": {...}}: the half fits to score held out')
    ap.add_argument("--vals", default="", help="scripts/pf/library_values.py's JSON: the library's ranges (range_tv)")
    ap.add_argument("--rake-growth", default="", help='"spr=growth,..." or one growth: the rake a flop pot is charged '
                    "(an experiment; default the engine's RAKE_GROWTH in every pot)")
    a = ap.parse_args()
    if a.fit:
        cmd_fit(a)
    elif a.table:
        cmd_table(a)
    else:
        cmd_eval(a)


if __name__ == "__main__":
    main()
