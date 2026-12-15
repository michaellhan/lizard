#!/usr/bin/env python3
"""Which postflop is right (W16b, docs/ACCURACY.md 43): the flop library's stored values against exact solves of the
same spots on the independent reference (scripts/benchmarks/flop_exact.py), and both against lz4's calibrated model.

    python scripts/pf/exact_flops.py prep --lib library-build/stage --spot 3bp_bb_btn --flops 24 --out job.json \\
        [--menu library|rich] [--rake 0.05,4] [--every 2] [--target 0.2] [--workers 3]
    heavy python scripts/benchmarks/flop_exact.py job.json out/3bp_bb_btn-library        # the reference's solves
    python scripts/pf/exact_flops.py compare --lib library-build/stage --vals libvals.json --job job.json \\
        --exact out/3bp_bb_btn-library [--rich out/3bp_bb_btn-rich] [--raked out/3bp_bb_btn-raked] [--json result.json]

`prep` writes the reference's job: the spot's pot, stack and ranges as the library stage has them (its ranges.json), the
bet-size menu (`library`: the stage's tree sizes; `rich`: three flop sizes, two turn, three river, raises, all-in offered
from four times the pot down), and the flops: fl.representative_flops(n), a systematic sample of the 1,755 flops by
weight in texture order, each standing for 22100/n flops (as resolve_at_game.py samples them).

`compare` reads, on each solved flop, the stored entry's per-combo pot shares at the flop root with upstream's reader
(pf_library_values.entry_values) and the reference's, sums both by hand class with the same deal weights, and reports per
side: the library's share over all its flops (libvals.json, W16), the paired difference library minus exact on the
solved flops, so the exact share over all flops (the library's less the difference; standard errors from the flops'
spread, a ratio estimator's linearization), and lz4's (pf_model.flop_model at 100bb against the other side's class range,
as resolve_at_game.py compare reads it); with --rich, the exact share on the richer menu less on the library's, paired
on the flops the rich run has; with --raked (the library's menu with a rake), the rake's share of the pot and the
aggressor's fraction of what it leaves less its unraked share, paired likewise. Per-class errors are means of |error|
over the side's deals (classes the library's range holds); their standard errors come from resampling the flops
(bootstrap).
"""
from __future__ import annotations

import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path[:0] = [os.path.join(ROOT, "solver"), os.path.join(ROOT, "solver", "scripts"), ROOT,
                os.path.dirname(os.path.abspath(__file__))]

import numpy as np  # noqa: E402

RICH = {"bets": {"flop": [0.33, 0.75, 1.25], "turn": [0.5, 1.0], "river": [0.5, 1.0, 1.5]},
        "raises": {"flop": [0.5], "turn": [0.75], "river": [0.75]}, "max_raises": 2, "allin_spr": 4.0}


def library_menu(tree: dict) -> dict:
    s = tree["sizes"]
    return {"bets": {"flop": s["flop_bet"], "turn": s["bet_turn"], "river": s["bet_river"]},
            "raises": {"flop": s["flop_raise"], "turn": s["raise_turn"], "river": s["raise_river"]},
            "max_raises": s["max_raises"], "allin_spr": s["allin_spr"]}


def cmd_prep(a):
    from gto import flop_library as fl
    from gto.cards import ALL_COMBOS, combo_str
    idx = json.load(open(os.path.join(a.lib, "index.json")))
    sp = {s["id"]: s for s in idx["spots"]}[a.spot]
    ranges = json.load(open(os.path.join(a.lib, a.spot, "ranges.json")))
    if ranges.get("fp") != sp.get("fp"):
        raise SystemExit("ranges.json's fingerprint isn't the index's")
    if (sp["tree"]["sizes"].get("rake") or 0) != 0:
        raise SystemExit("a raked spot: the library's 6-max entries have no rake")
    rake = [float(x) for x in a.rake.split(",")] if a.rake else None
    rr = [{combo_str(cb): w / 10000.0 for cb, w in zip(ALL_COMBOS, ranges["w"][p]) if w > 0} for p in (0, 1)]
    flops = [fl.cards_str(f) for f in fl.representative_flops(a.flops)]
    have = set(sp["flops"])
    if any(f not in have for f in flops):
        # a spot on a smaller set (552 or 184): every k-th of its own set in texture order, each flop as much
        for big in (1755, 552, 184):
            rep = [fl.cards_str(f) for f in fl.representative_flops(big)]
            if all(f in have for f in rep):
                break
        flops = [rep[int((j + 0.5) * len(rep) / a.flops)] for j in range(a.flops)]
    missing = [f for f in flops if f not in have]
    if missing:
        raise SystemExit(f"not in the library: {missing[:5]}")
    flops = flops[::a.every]                                 # a subsample of the sample: every k-th, texture order
    job = {"spot": a.spot, "seats": sp["seats"], "line": sp.get("line"), "pot": float(sp["pot"]),
           "stack": float(sp["stack"]), "menu_name": a.menu,
           "menu": library_menu(sp["tree"]) if a.menu == "library" else RICH, "rake": rake,
           "library_tree": sp["tree"], "old": sorted(set(sp.get("old") or []) & set(flops)),
           "ranges": rr, "flops": flops, "target_pct": a.target, "min_iters": a.min_iters,
           "check_every": a.check_every, "max_iters": a.max_iters, "workers": a.workers, "chunk": a.chunk,
           "dtype": "float32"}
    with open(a.out, "w") as f:
        json.dump(job, f)
    print(f"{a.spot} {a.menu}: {len(flops)} flops, pot {job['pot']}, stack {job['stack']}, combos "
          f"{len(rr[0])}/{len(rr[1])}, {len(job['old'])} of the flops on the library's river-blind tree")


# ------------------------------------------------------------------------------------------------ compare
def class_sums(ix: np.ndarray, d: np.ndarray, share: np.ndarray, K: int, CLASS_OF):
    return (np.bincount(CLASS_OF[ix], weights=d * share, minlength=K), np.bincount(CLASS_OF[ix], weights=d,
                                                                                   minlength=K))


def exact_sums(path: str, K: int):
    from gto.cards import COMBO_INDEX, card
    from gto.pf_classes import CLASS_OF
    d = json.load(open(path))
    out = []
    for p in (0, 1):
        pl = d["players"][p]
        ix = np.array([COMBO_INDEX[tuple(sorted((card(n[:2]), card(n[2:]))))] for n in pl["names"]])
        out.append(class_sums(ix, np.asarray(pl["deal"]), np.asarray(pl["share"]), K, CLASS_OF))
    return out, d


def library_sums(lib: str, spot: dict, flop: str, full, K: int):
    import pf_library_values as L
    from gto import flop_library as fl
    from gto.pf_classes import CLASS_OF
    with open(os.path.join(lib, spot["id"], flop + ".bin"), "rb") as f:
        e = fl.decode(f.read())
    per, gap = L.entry_values(e, full[0], full[1], float(spot["pot"]))
    out = []
    for p, (ix, share, dw) in enumerate(per):
        out.append(class_sums(ix, dw * full[p][ix], share, K, CLASS_OF))
    root = {tuple(nd["path"]): nd for nd in e["nodes"]}[()]
    ix0, _, dw0 = per[0]
    freq = (root["strat"] * (dw0 * full[0][ix0])[None, :]).sum(1) / max(float((dw0 * full[0][ix0]).sum()), 1e-300)
    head = e.get("head", {})
    return out, gap, dict(zip(root["names"], np.round(freq, 4).tolist())), (head.get("iters"), head.get("expl"))


def ratio_se(num: np.ndarray, den: np.ndarray):
    """sum(num) / sum(den) over flops, and its standard error (linearized; flops as a simple random sample)."""
    m = len(num)
    R = num.sum() / max(den.sum(), 1e-300)
    z = num - R * den
    se = np.sqrt(m / max(m - 1, 1) * (z ** 2).sum()) / max(den.sum(), 1e-300)
    return float(R), float(se)


def cmd_compare(a):
    from engine import pf_flopvals as F
    from engine import pf_model as M
    from gto.pf_classes import CLASS_OF, CLASSES
    from resolve_at_game import predict
    K = int(CLASS_OF.max()) + 1
    job = json.load(open(a.job))
    sid = job["spot"]
    idx = json.load(open(os.path.join(a.lib, "index.json")))
    spot = {s["id"]: s for s in idx["spots"]}[sid]
    ranges = json.load(open(os.path.join(a.lib, sid, "ranges.json")))
    full = [np.asarray(ranges["w"][p], float) / 10000.0 for p in (0, 1)]
    libvals = json.load(open(a.vals))[sid]
    vals = libvals["all"]
    sp = F.spots()[sid]
    aggr = 1 if sp.ip else 0                                  # the aggressor's side: 0 oop, 1 ip
    sides = ("oop", "ip")
    lz4m = M.flop_model(100.0, M.load_params())
    S4 = lz4m.share((sp.t, sp.ip, sp.aggr, sp.caller))
    rcls = [np.asarray(vals[s]["range"], float) for s in sides]
    lz4 = [predict(S4, rcls[1 - p], p == aggr) for p in (0, 1)]
    w_all = [np.asarray(vals[s]["w"], float) for s in sides]
    lib_all = [np.asarray(vals[s]["share"], float) for s in sides]

    flops = [f for f in job["flops"] if os.path.exists(os.path.join(a.exact, f + ".json"))]
    if not flops:
        raise SystemExit("no flop solved yet")
    m = len(flops)

    def load(d, names):
        N, D, infos = [np.zeros((len(names), K)) for _ in (0, 1)], [np.zeros((len(names), K)) for _ in (0, 1)], []
        for i, f in enumerate(names):
            es, info = exact_sums(os.path.join(d, f + ".json"), K)
            infos.append(info)
            for p in (0, 1):
                N[p][i], D[p][i] = es[p]
        return N, D, infos

    Nl, Dl = [np.zeros((m, K)) for _ in (0, 1)], [np.zeros((m, K)) for _ in (0, 1)]
    gaps, roots, lib_conv = [], [], []
    for i, f in enumerate(flops):
        lsum, gap, rootf, conv = library_sums(a.lib, spot, f, full, K)
        gaps.append(gap)
        lib_conv.append(conv)
        roots.append(rootf)
        for p in (0, 1):
            Nl[p][i], Dl[p][i] = lsum[p]
    Ne, De, infos = load(a.exact, flops)
    deal_rel = 0.0
    for p in (0, 1):
        rel = np.abs(De[p] - Dl[p]).sum() / Dl[p].sum()
        deal_rel = max(deal_rel, float(rel))
        if rel > 1e-3:
            raise SystemExit(f"deal weights differ from the library's by {rel:.2e} (side {p})")
    rng = np.random.default_rng(0)

    def rows_of(names):
        return np.array([flops.index(f) for f in names])

    def summary(infos_):
        return {"iters": [x["iters"] for x in infos_], "expl_pct": [x["expl_pct"] for x in infos_],
                "cpu_s": [x["cpu_s"] for x in infos_], "peak_rss_mb": [x["peak_rss_mb"] for x in infos_],
                "history": {x["flop"]: x["history"] for x in infos_}}

    res = {"spot": sid, "seats": spot["seats"], "aggressor": sides[aggr], "flops": flops, "m": m,
           "pot": job["pot"], "stack": job["stack"], "library_flops": libvals["flops"],
           "old_flops_in_sample": len(set(job.get("old", [])) & set(flops)), "exact": summary(infos),
           "library_zero_sum_gap": [float(g) for g in gaps],
           "deal_weights_rel_diff": deal_rel,
           "library_solves": {"iters": [c[0] for c in lib_conv], "expl_pct": [c[1] for c in lib_conv]}}
    ex = res["exact"]
    print(f"\n{sid} ({spot['seats'][0]} oop, {spot['seats'][1]} ip; aggressor {sides[aggr]}): pot {job['pot']}, stack "
          f"{job['stack']}, {m} flops solved exactly (of {len(job['flops'])}), "
          f"{res['old_flops_in_sample']} of them on the library's river-blind tree; deal weights equal the library's to "
          f"{deal_rel:.1e}")
    print(f"  exact solves: {np.mean(ex['iters']):.0f} iterations on average, exploitability "
          f"{np.mean(ex['expl_pct']):.3f}% of the pot on average (max {np.max(ex['expl_pct']):.3f}), "
          f"{sum(ex['cpu_s']) / 3600:.2f} CPU hours, peak {max(max(x) for x in ex['peak_rss_mb'])} MB a process")
    lc = res["library_solves"]
    if all(x is not None for x in lc["iters"] + lc["expl_pct"]):
        print(f"  the library's solves of the same flops: {np.mean(lc['iters']):.0f} iterations on average, exploitability "
              f"{np.mean(lc['expl_pct']):.3f}% of the pot on average (its own measure; max {np.max(lc['expl_pct']):.3f})")
    old = np.array([f in set(job.get("old", [])) for f in flops])
    boots = rng.integers(0, m, size=(a.boot, m))
    ex_all, out_sides = [None, None], {}
    for p in (0, 1):
        s = sides[p]
        mask = w_all[p] > 0

        def mae(x, y):
            return float((w_all[p][mask] * np.abs(x[mask] - y[mask])).sum() / w_all[p][mask].sum())

        def signed(x, y):
            return float((w_all[p][mask] * (x[mask] - y[mask])).sum() / w_all[p][mask].sum())

        r = {"role": "aggressor" if p == aggr else "caller"}
        L_all = float(w_all[p] @ lib_all[p])
        r["library_all"], r["lz4_all"] = L_all, float(w_all[p] @ lz4[p])
        r["library_sample"] = ratio_se(Nl[p].sum(1), Dl[p].sum(1))
        r["exact_sample"] = ratio_se(Ne[p].sum(1), Dl[p].sum(1))
        dl = ratio_se(Nl[p].sum(1) - Ne[p].sum(1), Dl[p].sum(1))
        r["library_minus_exact"] = dl
        r["exact_all"] = (L_all - dl[0], dl[1])
        if 0 < old.sum() < m:
            r["library_minus_exact_by_tree"] = {
                t: ratio_se(Nl[p][sel].sum(1) - Ne[p][sel].sum(1), Dl[p][sel].sum(1)) + (int(sel.sum()),)
                for t, sel in (("river dealt", ~old), ("river blind", old))}
        dc_num = Nl[p] - Ne[p]
        ex_all[p] = lib_all[p] - dc_num.sum(0) / np.maximum(Dl[p].sum(0), 1e-300)
        bs = np.array([[mae(lib_all[p], lib_all[p] - dc_num[b].sum(0) / np.maximum(Dl[p][b].sum(0), 1e-300)),
                        mae(lib_all[p] - dc_num[b].sum(0) / np.maximum(Dl[p][b].sum(0), 1e-300), lz4[p]),
                        signed(lib_all[p] - dc_num[b].sum(0) / np.maximum(Dl[p][b].sum(0), 1e-300), lz4[p])]
                       for b in boots])
        r["class_mae"] = {"library_vs_lz4": mae(lib_all[p], lz4[p]),
                          "library_vs_exact": (mae(lib_all[p], ex_all[p]), float(bs[:, 0].std())),
                          "exact_vs_lz4": (mae(ex_all[p], lz4[p]), float(bs[:, 1].std()))}
        r["class_signed"] = {"library_vs_lz4": signed(lib_all[p], lz4[p]),
                             "exact_vs_lz4": (signed(ex_all[p], lz4[p]), float(bs[:, 2].std()))}
        dc_se = np.array([ratio_se(dc_num[:, c], Dl[p][:, c])[1] if Dl[p][:, c].sum() > 0 else 0.0 for c in range(K)])
        top = [int(c) for c in np.argsort(-w_all[p])[:a.top] if w_all[p][c] > 0]
        r["classes"] = [{"class": CLASSES[c], "w": float(w_all[p][c]), "library": float(lib_all[p][c]),
                         "exact": float(ex_all[p][c]), "exact_se": float(dc_se[c]), "lz4": float(lz4[p][c])}
                        for c in top]
        out_sides[s] = r
        E = r["exact_all"]
        print(f"  {s} ({r['role']}): share over all flops: library {L_all:.4f}, exact {E[0]:.4f} +- {E[1]:.4f}, lz4 "
              f"{r['lz4_all']:.4f}")
        print(f"      on the {m} flops: library {r['library_sample'][0]:.4f}, exact {r['exact_sample'][0]:.4f}; library "
              f"minus exact {dl[0]:+.4f} +- {dl[1]:.4f}")
        if "library_minus_exact_by_tree" in r:
            print("      library minus exact by the library's tree: " + "; ".join(
                f"{t} ({x[2]} flops) {x[0]:+.4f} +- {x[1]:.4f}" for t, x in r["library_minus_exact_by_tree"].items()))
        cm, cs = r["class_mae"], r["class_signed"]
        print(f"      per class, mean |error|: library vs lz4 {cm['library_vs_lz4']:.4f} (signed "
              f"{cs['library_vs_lz4']:+.4f}); exact vs lz4 {cm['exact_vs_lz4'][0]:.4f} +- {cm['exact_vs_lz4'][1]:.4f} "
              f"(signed {cs['exact_vs_lz4'][0]:+.4f} +- {cs['exact_vs_lz4'][1]:.4f}); library vs exact "
              f"{cm['library_vs_exact'][0]:.4f} +- {cm['library_vs_exact'][1]:.4f}")
        print("      " + "  ".join(f"{x['class']} {x['library']:.3f}/{x['exact']:.3f}/{x['lz4']:.3f}" for x in
                                   r["classes"][:8]) + "   (library/exact/lz4)")

    # another menu or the rake, paired with the exact solves on the flops it has
    for kind, d in (("rich", a.rich), ("raked", a.raked)):
        if not d:
            continue
        sub = [f for f in flops if os.path.exists(os.path.join(d, f + ".json"))]
        if not sub:
            continue
        ix = rows_of(sub)
        Nx, Dx, infx = load(d, sub)
        res[kind] = {"flops": sub, **summary(infx)}
        q = len(sub)
        bx = rng.integers(0, q, size=(a.boot, q))
        print(f"  {kind}: {q} flops, {np.mean(res[kind]['iters']):.0f} iterations, exploitability "
              f"{np.mean(res[kind]['expl_pct']):.3f}% (max {np.max(res[kind]['expl_pct']):.3f}), "
              f"{sum(res[kind]['cpu_s']) / 3600:.2f} CPU hours, peak {max(max(x) for x in res[kind]['peak_rss_mb'])} MB")
        if kind == "raked":
            # each side's share of the pot, and the aggressor's fraction of what the rake leaves: the preflop engine
            # scales every class's unraked share by the pot less the rake (pf_game._pot_eff), i.e. assumes this
            # fraction is the unraked share
            A, C = Nx[aggr].sum(1), Nx[1 - aggr].sum(1)
            Dt = Dl[aggr][ix].sum(1)
            frac = A.sum() / (A + C).sum()
            base = Ne[aggr][ix].sum() / Dt.sum()
            bsf = [A[b].sum() / (A[b] + C[b]).sum() - Ne[aggr][ix][b].sum() / Dt[b].sum() for b in bx]
            kept = float((A + C).sum() / Dt.sum())
            res[kind]["kept"] = kept
            res[kind]["aggressor_fraction_minus_unraked"] = (float(frac - base), float(np.std(bsf)))
            res[kind]["aggressor_share"] = float(A.sum() / Dt.sum())
            res[kind]["caller_share"] = float(C.sum() / Dt.sum())
            print(f"      the rake takes {1 - kept:.4f} of the pot; aggressor {A.sum() / Dt.sum():.4f}, caller "
                  f"{C.sum() / Dt.sum():.4f}; the aggressor's fraction of what is left minus its unraked share "
                  f"{frac - base:+.4f} +- {np.std(bsf):.4f}")
            for p in (0, 1):
                cls_x = (Nx[p].sum(0) / np.maximum(Dl[p][ix].sum(0), 1e-300)) / kept
                cls_e = Ne[p][ix].sum(0) / np.maximum(Dl[p][ix].sum(0), 1e-300)
                mask = w_all[p] > 0
                d_ = float((w_all[p][mask] * (cls_x - cls_e)[mask]).sum() / w_all[p][mask].sum())
                res[kind].setdefault("class_signed_vs_unraked", {})[sides[p]] = d_
            continue
        for p in (0, 1):
            s = sides[p]
            r = out_sides[s]
            mask = w_all[p] > 0
            dm = ratio_se(Nx[p].sum(1) - Ne[p][ix].sum(1), Dl[p][ix].sum(1))
            r[kind + "_minus_exact"] = dm
            r[kind + "_all"] = (r["exact_all"][0] + dm[0], float(np.hypot(r["exact_all"][1], dm[1])))
            dr = (Nx[p] - Ne[p][ix]).sum(0) / np.maximum(Dl[p][ix].sum(0), 1e-300)
            cls = ex_all[p] + dr
            r["class_mae"][kind + "_vs_lz4"] = float((w_all[p][mask] * np.abs(cls - lz4[p])[mask]).sum() /
                                                    w_all[p][mask].sum())
            r["class_signed"][kind + "_vs_lz4"] = float((w_all[p][mask] * (cls - lz4[p])[mask]).sum() /
                                                       w_all[p][mask].sum())
            r["class_mae"][kind + "_vs_exact"] = float((w_all[p][mask] * np.abs(dr)[mask]).sum() / w_all[p][mask].sum())
            for x in r["classes"]:
                x[kind] = float(cls[CLASSES.index(x["class"])])
            print(f"      {s} ({r['role']}): {kind} minus the library's menu {dm[0]:+.4f} +- {dm[1]:.4f}, so over all "
                  f"flops {r[kind + '_all'][0]:.4f} +- {r[kind + '_all'][1]:.4f}; per class |{kind} - exact| "
                  f"{r['class_mae'][kind + '_vs_exact']:.4f}, vs lz4 {r['class_mae'][kind + '_vs_lz4']:.4f} (signed "
                  f"{r['class_signed'][kind + '_vs_lz4']:+.4f})")
    res["sides"] = out_sides
    # the out-of-position player's first action, deal-weighted, averaged over the flops
    lib_root, ex_root = {}, {}
    for rf in roots:
        for k, v in rf.items():
            lib_root[k] = lib_root.get(k, 0.0) + v / m
    for info in infos:
        dec = info["first_decisions"]["/"]
        dl0 = np.asarray(info["players"][0]["deal"])
        fr = (np.asarray(dec["strat"]) * dl0[None, :]).sum(1) / max(dl0.sum(), 1e-300)
        for k, v in zip(dec["names"], fr):
            ex_root[k] = ex_root.get(k, 0.0) + float(v) / m
    res["oop_root"] = {"library": lib_root, "exact": ex_root}
    print("  oop's first action, deal-weighted mean over the flops: library " +
          ", ".join(f"{k} {v:.3f}" for k, v in lib_root.items()) + "; exact " +
          ", ".join(f"{k} {v:.3f}" for k, v in ex_root.items()))
    res["per_flop_aggressor"] = [{"flop": f, "library": float(Nl[aggr][i].sum() / Dl[aggr][i].sum()),
                                  "exact": float(Ne[aggr][i].sum() / Dl[aggr][i].sum())} for i, f in enumerate(flops)]
    print("  per flop, the aggressor's share (library / exact): " +
          "  ".join(f"{x['flop']} {x['library']:.3f}/{x['exact']:.3f}" for x in res["per_flop_aggressor"]))
    if a.json:
        with open(a.json, "w") as f:
            json.dump(res, f, indent=1)


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("prep")
    p.add_argument("--lib", required=True)
    p.add_argument("--spot", required=True)
    p.add_argument("--flops", type=int, default=24)
    p.add_argument("--menu", default="library", choices=("library", "rich"))
    p.add_argument("--target", type=float, default=0.2, help="exploitability to stop at, %% of the pot")
    p.add_argument("--min-iters", type=int, default=100)
    p.add_argument("--check-every", type=int, default=50)
    p.add_argument("--max-iters", type=int, default=800)
    p.add_argument("--workers", type=int, default=3)
    p.add_argument("--chunk", type=int, default=2)
    p.add_argument("--rake", default="", help="rate,cap (e.g. 0.05,4: the published solves' rake)")
    p.add_argument("--every", type=int, default=1, help="every k-th flop of the n-flop sample only")
    p.add_argument("--out", required=True)
    c = sub.add_parser("compare")
    c.add_argument("--lib", required=True)
    c.add_argument("--vals", required=True, help="W16's libvals.json (scripts/pf/library_values.py)")
    c.add_argument("--job", required=True)
    c.add_argument("--exact", required=True, help="flop_exact.py's output directory on the library's menu")
    c.add_argument("--rich", default="", help="... and on the rich menu (paired on the flops it has)")
    c.add_argument("--raked", default="", help="... and with the rake (the library's menu, paired likewise)")
    c.add_argument("--boot", type=int, default=1000)
    c.add_argument("--top", type=int, default=12)
    c.add_argument("--json", default="")
    a = ap.parse_args()
    {"prep": cmd_prep, "compare": cmd_compare}[a.cmd](a)


if __name__ == "__main__":
    main()
