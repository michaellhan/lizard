#!/usr/bin/env python3
"""How well flop values move between ranges and seats (lz5, engine/pf_flopvals.py; docs/ACCURACY.md section 40).

The library solved each spot at one pair of ranges; the preflop solve meets other ranges at the same flop, and seats the
library never solved. Here every 100bb heads-up spot of the library is predicted from the others (leave one out: the
spot, and its own other depths, removed) and the prediction is scored against the spot's own solved class values, each
in-range class weighted by how often it meets the flop, both players:

    eq    all-in equity against the target's ranges (no postflop edge)
    copy  the source spot's class share as it is
    mult  the target's equity times the source's realization (share / equity), per class
    add   the source's pair fit (a, c: eq + a[i] - c[j]) against the target's ranges: lz5's transfer
    lz4   lz4's calibrated model (engine/pf_model.py) against the target's ranges
    lz5   lz5's model, the target removed (its own spot choice and fit, as a game would read it)

"src" is the spot lz5 picks without the target; the same-seat pairs across table sizes (6-max and 8-max) give the
error a change of ranges alone adds, by how far the ranges moved (total variation distance of the two sides' combos).

    python scripts/pf/flopvals_transfer.py --vals libvals.json [--json out.json]
"""
from __future__ import annotations

import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path[:0] = [ROOT, os.path.join(ROOT, "solver")]

import numpy as np  # noqa: E402

from engine import pf_flopvals as F  # noqa: E402
from gto.pf_classes import PAIR_COMPAT, equity_matrix  # noqa: E402

EQ = equity_matrix()


def sides(v: dict, aip: bool):
    a, c = ("ip", "oop") if aip else ("oop", "ip")
    return v[a], v[c]


def eq_against(r_self_in, r_other):
    P = PAIR_COMPAT * r_other[None, :]
    return (P * EQ).sum(1) / np.maximum(P.sum(1), 1e-12)


def shares(S: np.ndarray, ra: np.ndarray, rc: np.ndarray):
    """(aggressor class shares against rc, caller class shares against ra) of a pair matrix S."""
    P, Q = PAIR_COMPAT * rc[None, :], PAIR_COMPAT * ra[:, None]
    return (P * S).sum(1) / np.maximum(P.sum(1), 1e-12), (Q * (1 - S)).sum(0) / np.maximum(Q.sum(0), 1e-12)


def score(pa, pc, A, C):
    """(weighted mean abs error over both sides' in-range classes, worst class, mean signed error of the aggressor)."""
    out, worst, sgn = 0.0, 0.0, 0.0
    for p, side, k in ((pa, A, 0), (pc, C, 1)):
        w = np.asarray(side["w"], float)
        m = w > 0
        e = p - np.asarray(side["share"], float)
        out += float((w[m] * np.abs(e[m])).sum() / w[m].sum()) / 2
        worst = max(worst, float(np.abs(e[m]).max()))
        if k == 0:
            sgn = float((w[m] * e[m]).sum() / w[m].sum())
    return out, worst, sgn


def tv(r1, r2):
    r1, r2 = np.asarray(r1, float), np.asarray(r2, float)
    return 0.5 * float(np.abs(r1 / r1.sum() - r2 / r2.sum()).sum())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vals", required=True)
    ap.add_argument("--json", default="")
    a = ap.parse_args()
    vals = json.load(open(a.vals))
    from engine import pf_model as M
    lz4 = M.flop_model(100.0)
    allspots = F.spots()
    rows = []
    for sid, v in vals.items():
        sp = allspots[sid]
        if sp.depth != 100.0:
            continue
        A, C = sides(v["all"], sp.ip)
        ra, rc = np.asarray(A["range"], float), np.asarray(C["range"], float)
        ea, ec = eq_against(None, rc), 1 - eq_against(None, ra)
        # lz5 without the target: hide it (and its depth variants) from the spot choice
        hidden = {k: s for k, s in allspots.items() if s.base == sp.base}
        for k in hidden:
            del allspots[k]
        try:
            src, how = F.choose(sp.t, sp.ip, sp.aggr, sp.caller, sp.players)
        finally:
            allspots.update(hidden)
        res = {"id": sid, "t": sp.t, "ip": sp.ip, "players": sp.players, "src": src, "how": how}
        res["eq"] = score(ea, ec, A, C)
        if src is not None:
            s = allspots[src]
            Sv = vals[src]["all"]
            As, Cs = sides(Sv, s.ip)
            ras, rcs = np.asarray(As["range"], float), np.asarray(Cs["range"], float)
            eas, ecs = eq_against(None, rcs), 1 - eq_against(None, ras)
            msa, msc = np.asarray(As["share"], float), np.asarray(Cs["share"], float)
            # copy / mult need the source's value for the class: classes outside its range take the pair fit's
            S = EQ + s.a[:, None] - s.c[None, :]
            fa_s, fc_s = shares(S, ras, rcs)
            msa = np.where(np.asarray(As["w"]) > 0, msa, fa_s)
            msc = np.where(np.asarray(Cs["w"]) > 0, msc, fc_s)
            res["copy"] = score(msa, msc, A, C)
            res["mult"] = score(ea * msa / np.maximum(eas, 1e-9), ec * msc / np.maximum(ecs, 1e-9), A, C)
            res["add"] = score(*shares(S, ra, rc), A, C)
            res["tv"] = (tv(ras, ra), tv(rcs, rc))
        key = (sp.t, sp.ip, sp.aggr, sp.caller) if sp.t > 0 else (1, True, sp.aggr, sp.caller)
        res["lz4"] = score(*shares(lz4.share(key), ra, rc), A, C)
        rows.append(res)

    def show(r, k):
        x = r.get(k)
        return f"{x[0]:.4f}/{x[1]:.3f}" if x else "   -   "
    print(f"{'spot':22s} {'src':20s} {'how':9s} {'tv a/c':11s} " + " ".join(f"{k:>12s}" for k in
                                                                         ("eq", "copy", "mult", "add", "lz4")))
    for r in rows:
        tvs = f"{r['tv'][0]:.2f}/{r['tv'][1]:.2f}" if "tv" in r else "    -    "
        print(f"{r['id']:22s} {str(r['src']):20s} {r['how']:9s} {tvs:11s} " +
              " ".join(f"{show(r, k):>12s}" for k in ("eq", "copy", "mult", "add", "lz4")))
    for grp, test in (("all", lambda r: True), ("6-max", lambda r: r["players"] == 6),
                      ("single-raised", lambda r: r["t"] == 1), ("3bet", lambda r: r["t"] == 2),
                      ("4bet", lambda r: r["t"] == 3)):
        sel = [r for r in rows if test(r) and "add" in r]
        if not sel:
            continue
        print(f"{grp:14s} n={len(sel):2d} " + "  ".join(
            f"{k} {np.mean([r[k][0] for r in sel]):.4f}" for k in ("eq", "copy", "mult", "add", "lz4")))
    if a.json:
        json.dump(rows, open(a.json, "w"), indent=1)


if __name__ == "__main__":
    main()
