#!/usr/bin/env python3
"""How stable the preflop solve's EVs for a class off its range are (engine/offrange.py), against the same solve run on.

For each game: a fresh solve (engine/pf_solve.py's Solve, the worker's) read at 250, 500, 1,000 and 2,000 iterations, and
where the game is stored, the stored solve too. At every decision node where engine/offrange.py would answer (not rough,
every seat still in trained to it), every class's EV of each move is read, those the range holds (on its path, w over
pf_study.LIVE_W) and those it doesn't (off its path, the ones engine/offrange.py adds). Each read is compared with the
2,000-iteration one: the EV gap of each move to the class's best (what the grade reads), in % of the pot; whether the
best move is the same; and the verdict at the preflop solve's noise (web/src/grading/grade.ts pfNoisePct:
4 + 2.75 ln(pot) % of the pot; OK within it, else Inaccuracy under 2% past it, Mistake under 8%, Blunder).

    heavy .venv/bin/python -B scripts/pf/offrange_stability.py [--games hu50,3m40,6m100] [--out FILE.json]

6-max takes about 6 minutes and ~0.8 GB natively; the others seconds. docs/ACCURACY.md section 40.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "solver"))
sys.path.insert(0, ROOT)

import numpy as np  # noqa: E402

from gto import pf_game as G  # noqa: E402
from gto import pf_study as PS  # noqa: E402
from gto.pf_classes import CLASSES  # noqa: E402

import engine.pf_stored  # noqa: E402,F401
from engine import offrange as O  # noqa: E402
from engine import pf_solve as S  # noqa: E402

GAMES = {
    "hu50": S.chart_sized(S.Spec(2, (50.0,))),
    "hu35": S.chart_sized(S.Spec(2, (35.0,))),
    "3m40": S.chart_sized(S.Spec(3, (40.0,))),
    "3m35": S.chart_sized(S.Spec(3, (35.0,))),
    "6m100": S.chart_sized(S.Spec(6, (100.0,))),
    "6m35": S.chart_sized(S.Spec(6, (35.0,))),
}
CHECKS = (250, 500, 1000, 2000)
REF = 2000


def noise_pct(pot: float) -> float:
    return 4 + 2.75 * math.log(max(pot, 1.0))


def verdict(gap: float, pot: float) -> int:
    """0 OK, 1 Inaccuracy, 2 Mistake, 3 Blunder (grade.ts at the preflop solve's noise, by EV alone)."""
    past = max(0.0, gap - pot * noise_pct(pot) / 100) / pot * 100
    return 0 if past <= 0.05 else 1 if past < 2 else 2 if past < 8 else 3


def read(s) -> dict:
    """{(node index, class): (on path, pot, [ev by move], [move allowed])} at every node offrange.py would answer."""
    g = s.game
    s._vals = None
    _s, reach0, _M, _V = s._values()
    out = {}
    for node in G.walk(g.root):
        if node.kind != "dec":
            continue
        folded = {x for x, act, _ in node.line if act == "fold"}
        live = [q for q, x in enumerate(g.positions) if x not in folded]
        if any(reach0[node.index, q].sum() < 1e-9 for q in live):
            continue
        res = s.node(O.line_of(node))
        if res.get("study") != "node" or res.get("rough"):
            continue
        _n, _notes, bets = s.walk(O.line_of(node))
        evs, reach, norm, never = O.node_evs(s, node, bets)
        if O.why_not(s, node, reach, never, False):
            continue
        ok = O.trained_moves(s, node, reach)
        order = O.order_of(node)
        pot = float(res["pot_bb"])
        w = reach[node.index, node.player] / G.PRIOR
        for i, c in enumerate(CLASSES):
            if not norm[i] > 1e-12:
                continue
            out[(node.index, c)] = (bool(w[i] > PS.LIVE_W), pot, [float(evs[a, i]) for a in order], [bool(ok[a]) for a in order])
    return out


def compare(a: dict, ref: dict) -> dict:
    rows = {True: [], False: []}
    for key, (on, pot, ev, ok) in a.items():
        r = ref.get(key)
        if r is None:
            continue
        rev, rok = r[2], r[3]
        allow = [x and y for x, y in zip(ok, rok)]
        if not any(allow):
            continue
        top = max(e for e, k in zip(ev, allow) if k)
        rtop = max(e for e, k in zip(rev, allow) if k)
        best = max((j for j in range(len(ev)) if allow[j]), key=lambda j: ev[j])
        rbest = max((j for j in range(len(rev)) if allow[j]), key=lambda j: rev[j])
        for j in range(len(ev)):
            if not allow[j]:
                continue
            g1, g2 = top - ev[j], rtop - rev[j]
            rows[r[0]].append((abs(g1 - g2) / pot * 100, verdict(g1, pot) == verdict(g2, pot),
                               (verdict(g1, pot) >= 2) and verdict(g2, pot) == 0, best == rbest, j == best))
    out = {}
    for on, xs in rows.items():
        if not xs:
            continue
        d = np.array([x[0] for x in xs])
        out["on" if on else "off"] = {
            "pairs": len(xs),
            "gap_err_p50": round(float(np.percentile(d, 50)), 3),
            "gap_err_p90": round(float(np.percentile(d, 90)), 3),
            "gap_err_p95": round(float(np.percentile(d, 95)), 3),
            "verdict_same": round(100 * sum(x[1] for x in xs) / len(xs), 2),
            "mistake_but_ref_ok": round(100 * sum(x[2] for x in xs) / len(xs), 3),
            "best_same": round(100 * sum(x[3] for x in xs if x[4]) / max(1, sum(1 for x in xs if x[4])), 2),
        }
    return out


def run_game(name: str, spec) -> dict:
    t0 = time.time()
    s = S.Solve(spec)
    reads, mbb = {}, {}
    for n in CHECKS:
        while s.iters < n:
            s.game.iterate(s.iters + 1)
            s.iters += 1
        s._vals = None
        s.measure()
        mbb[n] = round(s.mbb, 3)
        reads[n] = read(s)
        print(f"{name}: {n} iterations, {mbb[n]} mbb, {len(reads[n])} class-nodes, {time.time() - t0:.0f}s", file=sys.stderr, flush=True)
    ref = reads[REF]
    out = {"game": spec.key, "label": spec.label(), "mbb": mbb,
           "class_nodes": {"on": sum(1 for v in ref.values() if v[0]), "off": sum(1 for v in ref.values() if not v[0])},
           "vs_2000": {n: compare(reads[n], ref) for n in CHECKS if n != REF}}
    del s
    blob = S.read_stored(spec.key)
    if blob is not None:
        st = S.Solve(spec, blob)
        out["stored_vs_2000"] = compare(read(st), ref)
        out["stored_mbb"] = st.mbb
        del st
    out["seconds"] = round(time.time() - t0)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--games", default="hu50,3m40,6m100")
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    res = [run_game(n, GAMES[n]) for n in a.games.split(",")]
    js = json.dumps(res, indent=1)
    if a.out:
        with open(a.out, "w") as f:
            f.write(js)
    print(js)


if __name__ == "__main__":
    main()
