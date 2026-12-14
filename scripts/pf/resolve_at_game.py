#!/usr/bin/env python3
"""The transfer error of lz5's flop values measured directly (docs/ACCURACY.md section 40): a library spot solved again
at the ranges the preflop solve itself brings to that flop, against what lz5 reads for those ranges from the library's
solve at the charts' ranges.

    heavy python scripts/pf/resolve_at_game.py ranges --model lz5 --iters 700 --spots 3bp_bb_btn,3bp_btn_co \\
        --vals libvals.json --out game_ranges.json            # the preflop solve's ranges at each spot's flop
    heavy python scripts/pf/resolve_at_game.py solve --ranges game_ranges.json --spot 3bp_bb_btn --flops 40 \\
        --lib library-build/stage --out at_game.json          # solved on the representative flops at those ranges
    python scripts/pf/resolve_at_game.py compare --ranges game_ranges.json --solved at_game.json --vals libvals.json

`solve` solves each flop as the library's builder does (solver/scripts/build_flop_library.py: the library's tree and
config at the spot's pot and stack, 200 iterations and then 100 at a time until under 0.15% of the pot, at most 1,000),
at the preflop solve's ranges (each class's reach, every combo of the class alike), and reads each combo's pot share at
the flop root with upstream's reader (pf_library_values.entry_values). With --lib it also reads the stored entries of
the same flops at the charts' ranges, so both sides of the comparison stand on the same flops. `--which chart` solves
at the charts' ranges instead (a check that a fresh solve reproduces the stored entries). The library's tree needs about
1.4 GB a process for a 3bet pot whatever the ranges; `--tree blind` solves on its older river-blind tree instead (the
river bet blind on the turn's boards, as the library's first 3bet entries were) and solves the same flops at the charts'
ranges too, so the transfer is measured with the tree and the flops held fixed.

`compare` reports, per side, over the preflop solve's range at the flop (each class weighted by its deals there): the
re-solved share, and the error of (a) lz5's values as the game reads them (the pair fit of all the spot's flops), (b) the
same pair fit refitted on the stored entries of the solved flops only (the transfer alone, flops held fixed; with
`--tree blind`, on the chart-range solves of the same flops and tree), (c) lz4's
calibrated model; mean absolute and signed (the level), for classes inside and outside the library's range.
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


def cmd_ranges(a):
    import eval_flopvals as EV
    vals = json.load(open(a.vals))
    g, spec = EV.build(a.model, 6, 100.0)
    for t in range(1, a.iters + 1):
        g.iterate(t)
    reach = g.reach()
    out = {"model": a.model, "iters": a.iters, "spots": {}}
    for sid in a.spots.split(","):
        v = vals[sid]
        nd = EV.walk_line(g, v["line"])
        if nd is None or nd.kind == "dec":
            print(f"{sid}: no such line in the game")
            continue
        r = {}
        for side, seat in zip(("oop", "ip"), v["seats"]):
            r[side] = [round(float(x), 6) for x in reach[nd.index, g.positions.index(seat)]]
        out["spots"][sid] = {"line": v["line"], "seats": v["seats"], "pot": v["pot"], "stack": v["stack"],
                             "class_reach": r}
        print(f"{sid}: reach {[round(float(np.sum(r[s])), 3) for s in ('oop', 'ip')]}")
    with open(a.out, "w") as f:
        json.dump(out, f)


def _solve_one(job):
    sid, line, name, full0, full1, pot, stack, lib, which, tree = job
    from gto import flop_library as fl
    from gto.cards import cards as parse_cards
    from gto.solver import solve
    import pf_library_values as LV
    t0 = time.time()
    if which == "stored":
        with open(os.path.join(lib, sid, name + ".bin"), "rb") as f:
            e = fl.decode(f.read())
        iters, expl = 0, 0.0
    else:
        cfg = fl.library_config(pot, stack) if tree == "river" else fl.library_config()
        sol = solve(parse_cards(name), full0, full1, pot, stack, cfg=cfg, time_budget=1e9, max_iters=200)
        expl = sol.exploitability()
        while expl > 0.15 and sol.iters < 1000:
            sol.extend(1e9, max_iters=min(sol.iters + 100, 1000))
            expl = sol.exploitability()
        meta = {"spot": sid, "fp": [fl.range_fp(full0), fl.range_fp(full1)], "pot": pot, "stack": stack,
                "tree": fl.tree_key(cfg), "seats": ["", ""], "board": name}
        e = fl.decode(fl.encode(sol, meta))
        iters = sol.iters
    per, gap = LV.entry_values(e, full0, full1, float(pot))
    return name, per, gap, iters, expl, time.time() - t0


def accumulate(results, full0, full1):
    """spot_values' sums: per side, class shares weighted by each combo's deals (the flop's weight among all 22100
    times the opponent's mass it can meet)."""
    from gto import flop_library as fl
    from gto.pf_classes import CLASS_OF, to_classes
    K = int(CLASS_OF.max()) + 1
    names = [r[0] for r in results]
    wts = fl.report_weights(names)
    acc, wacc = [np.zeros(K), np.zeros(K)], [np.zeros(K), np.zeros(K)]
    for name, per, *_ in results:
        for p, (ix, share, dw) in enumerate(per):
            d = wts[name] * dw * (full0, full1)[p][ix]
            acc[p] += np.bincount(CLASS_OF[ix], weights=d * share, minlength=K)
            wacc[p] += np.bincount(CLASS_OF[ix], weights=d, minlength=K)
    out = {}
    for p, side in ((0, "oop"), (1, "ip")):
        out[side] = {"share": [float(x) for x in np.where(wacc[p] > 0, acc[p] / np.maximum(wacc[p], 1e-300), 0.0)],
                     "w": [float(x) for x in wacc[p] / max(wacc[p].sum(), 1e-300)],
                     "range": [float(x) for x in to_classes(full0 if p == 0 else full1)]}
    return out


def cmd_solve(a):
    import gto.native  # noqa: F401
    from gto import flop_library as fl
    from gto.pf_classes import CLASS_OF
    R = json.load(open(a.ranges))["spots"][a.spot]
    chart = fl.spot_setup(R["line"])
    pot, stack = (a.pot or chart["pot"]), (a.stack or chart["stack"])
    if a.which == "game":
        # the game's reach is each class's mass (pf_game.PRIOR times the line's play): per combo, over the prior
        from gto.pf_game import PRIOR
        p0 = np.clip(np.asarray(R["class_reach"]["oop"]) / PRIOR, 0.0, 1.0)
        p1 = np.clip(np.asarray(R["class_reach"]["ip"]) / PRIOR, 0.0, 1.0)
        # a class the line reaches with under --min-reach of its combos is left out (a solve over every combo of both
        # players passes 2.5 GB; the library's ranges hold a few hundred): its share of the range is reported
        for side, p in (("oop", p0), ("ip", p1)):
            m = np.asarray(R["class_reach"][side])
            cut = p < a.min_reach
            print(f"{a.spot} {side}: {int((~cut & (p > 0)).sum())} classes kept, {float(m[cut].sum() / max(m.sum(), 1e-300)):.4f}"
                  f" of the range left out (under {a.min_reach} of a class's combos)", flush=True)
            p[cut] = 0.0
        full0, full1 = p0[CLASS_OF], p1[CLASS_OF]
    else:
        full0, full1 = chart["full0"], chart["full1"]
    names = [fl.cards_str(f) for f in fl.representative_flops(a.flops)]
    done = {}
    if os.path.exists(a.out):
        prev = json.load(open(a.out))
        done = {r["name"]: r for r in prev.get("entries", [])}
    entries = list(done.values())
    passes = [(a.which, full0, full1, "solved")]
    if a.lib and a.tree == "river":
        passes.append(("stored", chart["full0"], chart["full1"], "stored"))
    if a.tree == "blind" and a.which == "game":
        # the same flops solved at the charts' ranges on the same tree: the transfer with tree and flops held fixed
        passes.append(("chart", chart["full0"], chart["full1"], "chart"))
    for which, f0, f1, label in passes:
        res = []
        for nm in names:
            key = f"{label}:{nm}"
            if key in done:
                r = done[key]
                per = [(np.asarray(x[0]), np.asarray(x[1]), np.asarray(x[2])) for x in r["per"]]
                res.append((nm, per, r["gap"], r["iters"], r["expl"], r["secs"]))
                continue
            out = _solve_one((a.spot, R["line"], nm, f0, f1, pot, stack, a.lib, which, a.tree))
            res.append(out)
            entries.append({"name": key, "per": [[x.tolist() for x in p] for p in out[1]], "gap": out[2],
                            "iters": out[3], "expl": out[4], "secs": round(out[5], 1)})
            print(f"{a.spot} {label} {nm}: iters {out[3]}, expl {out[4]:.3f}%, gap {out[2]:.4f}, {out[5]:.0f}s",
                  flush=True)
            with open(a.out + ".tmp", "w") as f:
                json.dump({"entries": entries}, f)
            os.replace(a.out + ".tmp", a.out)
        vals = accumulate(res, f0, f1)
        with open(a.out + ".tmp", "w") as f:
            prev = json.load(open(a.out)) if os.path.exists(a.out) else {"entries": entries}
            prev["entries"] = entries
            prev[label] = dict(vals, pot=pot, stack=stack, flops=len(names), which=which)
            prev["spot"] = a.spot
            prev["min_reach"] = a.min_reach if a.which == "game" else 0.0
            prev["tree"] = a.tree
            json.dump(prev, f)
        os.replace(a.out + ".tmp", a.out)


def predict(S, r_opp, aggr: bool):
    """A side's class shares against the other side's class reach r_opp under the pair matrix S (aggressor rows):
    what pf_engine's terminal gives each class."""
    from gto.pf_game import PAIR_COMPAT
    if aggr:
        P = PAIR_COMPAT * r_opp[None, :]
        return (P * S).sum(1) / np.maximum(P.sum(1), 1e-300)
    P = PAIR_COMPAT * r_opp[:, None]
    return (P * (1 - S)).sum(0) / np.maximum(P.sum(0), 1e-300)


def cmd_compare(a):
    from engine import pf_flopvals as F
    from engine import pf_model as M
    from gto.pf_classes import CLASSES
    from gto.pf_game import equity_matrix
    vals = json.load(open(a.vals))
    R = json.load(open(a.ranges))["spots"]
    for path in a.solved.split(","):
        d = json.load(open(path))
        sid = a.spot or d["spot"]
        sp = F.spots()[sid]
        aggr_ip = sp.ip
        key = (sp.t, aggr_ip)
        game = d["solved"]
        eq = equity_matrix()
        preds = {"lz5": eq + sp.a[:, None] - sp.c[None, :]}
        base = "stored" if "stored" in d else ("chart" if "chart" in d else "")
        if base:
            a2, c2, *_ = F.fit_ac(d[base], aggr_ip, key=key)
            preds["lz5, refit on these flops" if base == "stored" else "pair fit of these flops' chart solve"] = \
                eq + a2[:, None] - c2[None, :]
        lz4 = M.flop_model(100.0, M.load_params())
        preds["lz4"] = lz4.share((sp.t, aggr_ip, sp.aggr, sp.caller))
        aggr_side, call_side = ("ip", "oop") if aggr_ip else ("oop", "ip")
        # the opponent's class masses as the re-solve had them (the game's, less the classes --min-reach left out)
        from gto.pf_game import PRIOR
        r = {}
        for s_ in ("oop", "ip"):
            m = np.asarray(R[sid]["class_reach"][s_])
            r[s_] = np.where(m / PRIOR < d.get("min_reach", 0.0), 0.0, m)
        print(f"\n{sid} ({path}): {game['flops']} flops at the preflop solve's ranges, pot {game['pot']}, stack "
              f"{game['stack']}, {d.get('tree', 'river')} tree; aggressor {sp.aggr} ({aggr_side})")
        for side, inmask in ((aggr_side, sp.ina), (call_side, sp.inc)):
            g_share = np.asarray(game[side]["share"])
            w = np.asarray(game[side]["w"])
            opp = call_side if side == aggr_side else aggr_side
            lib_in = np.asarray(inmask, bool)
            win, wout = w * lib_in, w * ~lib_in
            print(f"  {side} ({'aggressor' if side == aggr_side else 'caller'}): re-solved range share "
                  f"{float(w @ g_share):.4f}; {float(wout.sum()):.3f} of its deals on classes outside the library's "
                  f"range; {base or 'stored'} share at the charts' ranges {float(np.asarray(d[base][side]['w']) @ np.asarray(d[base][side]['share'])) if base else float('nan'):.4f}")
            for nm, S in preds.items():
                p = predict(S, r[opp], side == aggr_side)
                e = p - g_share
                def st(m):
                    return (float((m * np.abs(e)).sum() / max(m.sum(), 1e-12)),
                            float((m * e).sum() / max(m.sum(), 1e-12)))
                ia, isg = st(win)
                oa, osg = st(wout)
                aa, asg = st(w)
                worst = np.argsort(-w * np.abs(e))[:4]
                print(f"    {nm:28s} all {aa:.4f} (signed {asg:+.4f}); inside {ia:.4f} ({isg:+.4f}); outside {oa:.4f} "
                      f"({osg:+.4f}); worst {[(CLASSES[i], round(float(e[i]), 3)) for i in worst]}")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("ranges")
    r.add_argument("--model", default="lz5")
    r.add_argument("--iters", type=int, default=700)
    r.add_argument("--spots", required=True)
    r.add_argument("--vals", required=True)
    r.add_argument("--out", required=True)
    s = sub.add_parser("solve")
    s.add_argument("--ranges", required=True)
    s.add_argument("--spot", required=True)
    s.add_argument("--flops", type=int, default=40)
    s.add_argument("--which", default="game", choices=("game", "chart"))
    s.add_argument("--lib", default="", help="the library stage: also read its stored entries of the same flops")
    s.add_argument("--min-reach", type=float, default=0.02, help="leave out classes reached with under this share of "
                   "their combos")
    s.add_argument("--tree", default="river", choices=("river", "blind"),
                   help="river: the library's current tree at the spot's pot and stack (1.4 GB a process for a 3bet "
                   "pot); blind: the older river-blind tree, with the same flops also solved at the charts' ranges")
    s.add_argument("--pot", type=float, default=0.0)
    s.add_argument("--stack", type=float, default=0.0)
    s.add_argument("--out", required=True)
    c = sub.add_parser("compare")
    c.add_argument("--ranges", required=True)
    c.add_argument("--solved", required=True, help="comma separated solve outputs")
    c.add_argument("--vals", required=True)
    c.add_argument("--spot", default="")
    a = ap.parse_args()
    {"ranges": cmd_ranges, "solve": cmd_solve, "compare": cmd_compare}[a.cmd](a)


if __name__ == "__main__":
    main()
