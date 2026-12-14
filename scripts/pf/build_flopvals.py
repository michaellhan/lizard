#!/usr/bin/env python3
"""Build engine/pf_flopvals_data.py, lz5's flop values (engine/pf_flopvals.py; docs/ACCURACY.md section 40), from the
library's per-class values (scripts/pf/library_values.py's JSON).

    python scripts/pf/build_flopvals.py --vals libvals.json --on libvals_on.json [--out engine/pf_flopvals_data.py]
    python scripts/pf/build_flopvals.py --vals libvals.json --on libvals_on.json --factors   # print the depth factors

Per heads-up spot: its key (pot type, aggressor in position, the two seats), table size and depth, and the pair fit's a
and c (pf_flopvals.fit_ac, ext 2), checked to meet the library's class shares. FACTORS, per pot type and depth: the
least-squares factor taking 100bb's excess over equity to 40bb's and 200bb's over the classes both ranges hold, on the
same flops (`--on`'s "<spot>@<spot>_40bb" readings), weighted by how often a class meets the flop (upstream's
scripts/pf_depth_values.py `fit`), the mean over the spots of a pot type; 20bb is pf_study.DEPTH_SCALE's 20bb over its
40bb times ours; a pot type without such spots takes the nearest one's (limped: single-raised; 4bet: 3bet).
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
from gto import pf_game as G  # noqa: E402
from gto.pf_classes import CLASSES, PAIR_COMPAT, equity_matrix  # noqa: E402

K = len(CLASSES)


def base_of(sid: str) -> str:
    for sfx in ("_40bb", "_200bb"):
        if sid.endswith(sfx):
            return sid[: -len(sfx)]
    return sid


def info(sid: str, v: dict) -> dict:
    g = v.get("game") or {}
    t, aip, A, C = F.spot_key(v["line"], v["seats"])
    return {"t": t, "ip": aip, "aggr": A, "caller": C, "players": int(g.get("players", 6)),
            "depth": float(g.get("stack", 100.0)), "flops": int(v["flops"]), "old": int(v["old_flops"]),
            "base": base_of(sid)}


def excess(v: dict, side: str):
    """(deal weights, each class's share minus its equity against the other side's range) of one side."""
    other = "ip" if side == "oop" else "oop"
    eq = equity_matrix()
    ro = np.asarray(v[other]["range"], float)
    P = PAIR_COMPAT * ro[None, :]
    e = (P * eq).sum(1) / np.maximum(P.sum(1), 1e-12)
    w = np.asarray(v[side]["w"], float)
    return w, np.where(w > 0, np.asarray(v[side]["share"], float) - e, 0.0)


def depth_k(v: dict, b: dict):
    """(k, residual share): the least-squares factor taking b's excess (100bb) to v's over the classes both hold, and
    the share of v's excess (weighted sum of squares) the scaled 100bb's leaves unexplained."""
    num = den = vv = 0.0
    parts = []
    for side in ("oop", "ip"):
        w, x = excess(v, side)
        wb, xb = excess(b, side)
        both = (w > 0) & (wb > 0)
        num += float((w * x * xb)[both].sum())
        den += float((w * xb * xb)[both].sum())
        vv += float((w * x * x)[both].sum())
        parts.append((x, xb, w, both))
    k = num / max(den, 1e-12)
    res = sum(float((w * (x - k * xb) ** 2)[m].sum()) for x, xb, w, m in parts)
    return k, res / max(vv, 1e-12)


def factors(vals: dict, on: dict, verbose: bool = True) -> dict:
    from gto.pf_study import DEPTH_SCALE
    by: dict = {}
    for sid, v in vals.items():
        d = info(sid, v)
        if d["depth"] == 100.0 or d["base"] == sid:
            continue
        ref = on.get(f"{d['base']}@{sid}")
        if ref is None:
            continue
        k, res = depth_k(v["all"], ref["all"])
        by.setdefault(d["t"], {}).setdefault(d["depth"], []).append(k)
        if verbose:
            print(f"{sid}: k {k:.3f} against {d['base']} on its {v['flops']} flops (unexplained {res:.1%})")
    out = {}
    for t in (0, 1, 2, 3):
        src = by.get(t) or by.get(1 if t == 0 else 2) or by.get(1)
        f = {d: float(np.mean(ks)) for d, ks in src.items()}
        f[100.0] = 1.0
        up = DEPTH_SCALE[20][max(t, 1)] / DEPTH_SCALE[40][max(t, 1)]
        f[20.0] = up * f[40.0]
        out[t] = {d: round(x, 4) for d, x in sorted(f.items())}
    if verbose:
        for t, f in out.items():
            print(f"pot type {t}: " + ", ".join(f"{d:g}bb {x:.3f}" for d, x in f.items()))
    return out


def build(vals: dict, on: dict, verbose: bool = True):
    spots = {}
    for sid, v in vals.items():
        d = info(sid, v)
        fkey = (max(d["t"], 1), d["ip"])
        a, c, ina, inc = F.fit_ac(v["all"], d["ip"], key=fkey)
        # check: the fit meets the library's shares (in-range classes) after packing to 1e-4
        aq, cq = F.unpack(F.pack(a)), F.unpack(F.pack(c))
        S = equity_matrix() + aq[:, None] - cq[None, :]
        aside, cside = ("ip", "oop") if d["ip"] else ("oop", "ip")
        ra, rc = np.asarray(v["all"][aside]["range"], float), np.asarray(v["all"][cside]["range"], float)
        P, Q = PAIR_COMPAT * rc[None, :], PAIR_COMPAT * ra[:, None]
        fa = (P * S).sum(1) / np.maximum(P.sum(1), 1e-12)
        fc = (Q * (1 - S)).sum(0) / np.maximum(Q.sum(0), 1e-12)
        gap = F.pot_gap(v["all"])
        ma, mc = np.asarray(v["all"][aside]["share"]) + gap / 2, np.asarray(v["all"][cside]["share"]) + gap / 2
        err = max(float(np.abs(fa - ma)[ina].max()), float(np.abs(fc - mc)[inc].max()))
        if verbose:
            print(f"{sid}: key {d['t']},{'ip' if d['ip'] else 'oop'},{d['aggr']},{d['caller']} {d['players']}max "
                  f"{d['depth']:g}bb {d['flops']} flops ({d['old']} river blind); leftover {gap:+.5f} of the pot, "
                  f"fit off by {err:.5f} at most")
        if err > 2e-4:
            raise SystemExit(f"{sid}: the fit misses the library's shares by {err}")
        spots[sid] = dict(d, a=F.pack(a), c=F.pack(c), ina=F.pack_mask(ina), inc=F.pack_mask(inc), fp=v["fp"])
    return spots, factors(vals, on, verbose)


def write(spots: dict, fac: dict, path: str, src: str):
    lines = ['"""lz5\'s flop values: per heads-up spot of the flop library the pair fit\'s a and c (int16, 1e-4 of the pot,',
             'base64) and in-range masks, and the depth factors. Generated by scripts/pf/build_flopvals.py from ' + src + ';',
             'do not edit (engine/pf_flopvals.py reads it; docs/ACCURACY.md section 40)."""', "",
             "SPOTS = {"]
    for sid in sorted(spots, key=lambda s: (spots[s]["base"], spots[s]["depth"], s)):
        lines.append(f"    {sid!r}: {json.dumps(spots[sid], sort_keys=True)},")
    lines.append("}")
    lines.append("")
    lines.append("FACTORS = " + json.dumps({str(t): {f"{d:g}": x for d, x in f.items()} for t, f in fac.items()}))
    with open(path, "w") as f:
        f.write("\n".join(lines).replace(": true", ": True").replace(": false", ": False") + "\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vals", required=True)
    ap.add_argument("--on", required=True)
    ap.add_argument("--out", default=os.path.join(ROOT, "engine", "pf_flopvals_data.py"))
    ap.add_argument("--factors", action="store_true")
    a = ap.parse_args()
    vals, on = json.load(open(a.vals)), json.load(open(a.on))
    if a.factors:
        factors(vals, on)
        return
    spots, fac = build(vals, on)
    write(spots, fac, a.out, f"the stage's {len(spots)} heads-up spots")
    print(f"wrote {a.out}: {len(spots)} spots")


if __name__ == "__main__":
    main()
