#!/usr/bin/env python3
"""Which postflop is right (W16b, docs/ACCURACY.md 41): the flop library's stored values against exact solves of the
same spots on the independent reference (scripts/benchmarks/flop_exact.py), and both against lz4's calibrated model.

    python scripts/pf/exact_flops.py prep --lib library-build/stage --spot 3bp_bb_btn --flops 24 --out job.json \\
        [--menu library|rich] [--target 0.2] [--workers 3]
    heavy python scripts/benchmarks/flop_exact.py job.json out/3bp_bb_btn-library        # the reference's solves
    python scripts/pf/exact_flops.py compare --lib library-build/stage --vals libvals.json --job job.json \\
        --exact out/3bp_bb_btn-library [--rich out/3bp_bb_btn-rich] [--json result.json]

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
on the same flops. Per-class errors are means of |error| over the side's deals (classes the library's range holds);
their standard errors come from resampling the flops (bootstrap).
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
        raise SystemExit("a raked spot: the reference's flop has no rake")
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
    job = {"spot": a.spot, "seats": sp["seats"], "line": sp.get("line"), "pot": float(sp["pot"]),
           "stack": float(sp["stack"]), "menu_name": a.menu,
           "menu": library_menu(sp["tree"]) if a.menu == "library" else RICH,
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
    return out, gap, dict(zip(root["names"], np.round(freq, 4).tolist()))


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

    runs = {"exact": a.exact}
    if a.rich:
        runs["rich"] = a.rich
    flops = [f for f in job["flops"] if all(os.path.exists(os.path.join(d, f + ".json")) for d in runs.values())]
    if not flops:
        raise SystemExit("no flop solved by every run yet")
    m = len(flops)
    # N[run][p]: (m, K) deal-weighted share sums; D[p]: (m, K) deals
    N = {k: [np.zeros((m, K)), np.zeros((m, K))] for k in ["library"] + list(runs)}
    D = {k: [np.zeros((m, K)), np.zeros((m, K))] for k in ["library"] + list(runs)}
    meta = {k: [] for k in runs}
    gaps, roots = [], []
    for i, f in enumerate(flops):
        lsum, gap, rootf = library_sums(a.lib, spot, f, full, K)
        gaps.append(gap)
        roots.append(rootf)
        for p in (0, 1):
            N["library"][p][i], D["library"][p][i] = lsum[p]
        for k, d in runs.items():
            es, info = exact_sums(os.path.join(d, f + ".json"), K)
            meta[k].append(info)
            for p in (0, 1):
                N[k][p][i], D[k][p][i] = es[p]
    for k in runs:
        for p in (0, 1):
            rel = np.abs(D[k][p] - D["library"][p]).sum() / D["library"][p].sum()
            if rel > 1e-3:
                raise SystemExit(f"{k}: deal weights differ from the library's by {rel:.2e} (side {p})")
    Dl = D["library"]

    def total(Nk, p, rows=slice(None)):
        return Nk[p][rows].sum(1), Dl[p][rows].sum(1)

    def diff_total(A, B, p):
        return ratio_se(A[p].sum(1) - B[p].sum(1), Dl[p].sum(1))

    w_all = [np.asarray(vals[s]["w"], float) for s in sides]
    lib_all = [np.asarray(vals[s]["share"], float) for s in sides]
    res = {"spot": sid, "seats": spot["seats"], "aggressor": sides[aggr], "flops": flops, "m": m,
           "pot": job["pot"], "stack": job["stack"], "library_flops": libvals["flops"],
           "old_flops_in_sample": len(set(job.get("old", [])) & set(flops)),
           "exact_iters": [x["iters"] for x in meta["exact"]], "exact_expl_pct": [x["expl_pct"] for x in meta["exact"]],
           "exact_cpu_s": [x["cpu_s"] for x in meta["exact"]], "exact_rss_mb": [x["peak_rss_mb"] for x in meta["exact"]],
           "library_zero_sum_gap": [float(g) for g in gaps]}
    if "rich" in runs:
        res.update({"rich_iters": [x["iters"] for x in meta["rich"]],
                    "rich_expl_pct": [x["expl_pct"] for x in meta["rich"]],
                    "rich_cpu_s": [x["cpu_s"] for x in meta["rich"]],
                    "rich_rss_mb": [x["peak_rss_mb"] for x in meta["rich"]]})
    rng = np.random.default_rng(0)
    B = a.boot
    boots = rng.integers(0, m, size=(B, m))
    print(f"\n{sid} ({spot['seats'][0]} oop, {spot['seats'][1]} ip; aggressor {sides[aggr]}): pot {job['pot']}, stack "
          f"{job['stack']}, {m} flops solved exactly (of {len(job['flops'])}), "
          f"{res['old_flops_in_sample']} of them on the library's river-blind tree")
    print(f"  exact solves: {np.mean(res['exact_iters']):.0f} iterations on average, exploitability "
          f"{np.mean(res['exact_expl_pct']):.3f}% of the pot on average (max {np.max(res['exact_expl_pct']):.3f}), "
          f"{sum(res['exact_cpu_s']) / 3600:.2f} CPU hours")
    out_sides = {}
    for p in (0, 1):
        s = sides[p]
        role = "aggressor" if p == aggr else "caller"
        r = {"role": role}
        # range totals
        L_all = float(w_all[p] @ lib_all[p])
        r["library_all"] = L_all
        r["lz4_all"] = float(w_all[p] @ lz4[p])
        r["library_sample"] = ratio_se(*total(N["library"], p))
        r["exact_sample"] = ratio_se(*total(N["exact"], p))
        dl = diff_total(N["library"], N["exact"], p)
        r["library_minus_exact"] = dl
        r["exact_all"] = (L_all - dl[0], dl[1])
        old = np.array([f in set(job.get("old", [])) for f in flops])
        if 0 < old.sum() < m:
            r["library_minus_exact_by_tree"] = {
                t: ratio_se(N["library"][p][sel].sum(1) - N["exact"][p][sel].sum(1), Dl[p][sel].sum(1)) + (int(sel.sum()),)
                for t, sel in (("river dealt", ~old), ("river blind", old))}
        if "rich" in runs:
            r["rich_sample"] = ratio_se(*total(N["rich"], p))
            dm = diff_total(N["rich"], N["exact"], p)
            r["rich_minus_exact"] = dm
            lr = diff_total(N["library"], N["rich"], p)               # library minus rich, paired: rich = L_all - it
            r["rich_all"] = (L_all - lr[0], lr[1])
        # per class: library minus exact (paired), so exact over all flops, and the errors against lz4
        mask = w_all[p] > 0
        dc_num = N["library"][p] - N["exact"][p]
        dc = dc_num.sum(0) / np.maximum(Dl[p].sum(0), 1e-300)
        ex_all = lib_all[p] - dc

        def mae(x, y):
            return float((w_all[p][mask] * np.abs(x[mask] - y[mask])).sum() / w_all[p][mask].sum())

        def signed(x, y):
            return float((w_all[p][mask] * (x[mask] - y[mask])).sum() / w_all[p][mask].sum())

        bs = {"lib_vs_exact": [], "exact_vs_lz4": [], "exact_vs_lz4_signed": []}
        for b in boots:
            dcb = dc_num[b].sum(0) / np.maximum(Dl[p][b].sum(0), 1e-300)
            exb = lib_all[p] - dcb
            bs["lib_vs_exact"].append(mae(lib_all[p], exb))
            bs["exact_vs_lz4"].append(mae(exb, lz4[p]))
            bs["exact_vs_lz4_signed"].append(signed(exb, lz4[p]))
        r["class_mae"] = {"library_vs_lz4": mae(lib_all[p], lz4[p]),
                          "library_vs_exact": (mae(lib_all[p], ex_all), float(np.std(bs["lib_vs_exact"]))),
                          "exact_vs_lz4": (mae(ex_all, lz4[p]), float(np.std(bs["exact_vs_lz4"])))}
        r["class_signed"] = {"library_vs_lz4": signed(lib_all[p], lz4[p]),
                             "exact_vs_lz4": (signed(ex_all, lz4[p]), float(np.std(bs["exact_vs_lz4_signed"])))}
        if "rich" in runs:
            dr_num = N["rich"][p] - N["exact"][p]
            dr = dr_num.sum(0) / np.maximum(Dl[p].sum(0), 1e-300)
            rich_all = ex_all + dr
            bs_r = []
            for b in boots:
                dcb = dc_num[b].sum(0) / np.maximum(Dl[p][b].sum(0), 1e-300)
                drb = dr_num[b].sum(0) / np.maximum(Dl[p][b].sum(0), 1e-300)
                bs_r.append(mae(lib_all[p] - dcb + drb, lz4[p]))
            r["class_mae"]["rich_vs_lz4"] = (mae(rich_all, lz4[p]), float(np.std(bs_r)))
            r["class_signed"]["rich_vs_lz4"] = signed(rich_all, lz4[p])
        # the classes with the most deals: library, exact (all flops), lz4, and library minus exact's standard error
        dc_se = np.array([ratio_se(dc_num[:, c], Dl[p][:, c])[1] if Dl[p][:, c].sum() > 0 else 0.0 for c in range(K)])
        top = [int(c) for c in np.argsort(-w_all[p])[:a.top] if w_all[p][c] > 0]
        r["classes"] = [{"class": CLASSES[c], "w": float(w_all[p][c]), "library": float(lib_all[p][c]),
                         "exact": float(ex_all[c]), "exact_se": float(dc_se[c]), "lz4": float(lz4[p][c]),
                         **({"rich": float(rich_all[c])} if "rich" in runs else {})} for c in top]
        out_sides[s] = r
        L, E, Z = r["library_all"], r["exact_all"], r["lz4_all"]
        print(f"  {s} ({role}): share over all flops: library {L:.4f}, exact {E[0]:.4f} +- {E[1]:.4f}, lz4 {Z:.4f}"
              + (f", exact on the rich menu {r['rich_all'][0]:.4f} +- {r['rich_all'][1]:.4f}" if "rich" in runs else ""))
        print(f"      on the {m} flops: library {r['library_sample'][0]:.4f}, exact {r['exact_sample'][0]:.4f}; library "
              f"minus exact {dl[0]:+.4f} +- {dl[1]:.4f}" + (f"; rich minus library menu {r['rich_minus_exact'][0]:+.4f} "
                                                            f"+- {r['rich_minus_exact'][1]:.4f}" if "rich" in runs else ""))
        if "library_minus_exact_by_tree" in r:
            print("      library minus exact by the library's tree: " + "; ".join(
                f"{t} ({x[2]} flops) {x[0]:+.4f} +- {x[1]:.4f}" for t, x in r["library_minus_exact_by_tree"].items()))
        cm, cs = r["class_mae"], r["class_signed"]
        print(f"      per class, mean |error|: library vs lz4 {cm['library_vs_lz4']:.4f} (signed "
              f"{cs['library_vs_lz4']:+.4f}); exact vs lz4 {cm['exact_vs_lz4'][0]:.4f} +- {cm['exact_vs_lz4'][1]:.4f} "
              f"(signed {cs['exact_vs_lz4'][0]:+.4f} +- {cs['exact_vs_lz4'][1]:.4f}); library vs exact "
              f"{cm['library_vs_exact'][0]:.4f} +- {cm['library_vs_exact'][1]:.4f}"
              + (f"; rich vs lz4 {cm['rich_vs_lz4'][0]:.4f} +- {cm['rich_vs_lz4'][1]:.4f} (signed "
                 f"{cs['rich_vs_lz4']:+.4f})" if "rich" in runs else ""))
        print("      " + "  ".join(f"{x['class']} {x['library']:.3f}/{x['exact']:.3f}/{x['lz4']:.3f}" for x in
                                   r["classes"][:8]) + "   (library/exact/lz4)")
    res["sides"] = out_sides
    # the out-of-position player's first action, deal-weighted, averaged over the flops
    lib_root = {}
    for rf in roots:
        for k, v in rf.items():
            lib_root[k] = lib_root.get(k, 0.0) + v / m
    ex_root = {}
    for info in meta["exact"]:
        dec = info["first_decisions"]["/"]
        st = np.asarray(dec["strat"])
        dl0 = np.asarray(info["players"][0]["deal"])
        fr = (st * dl0[None, :]).sum(1) / max(dl0.sum(), 1e-300)
        for k, v in zip(dec["names"], fr):
            ex_root[k] = ex_root.get(k, 0.0) + float(v) / m
    res["oop_root"] = {"library": lib_root, "exact": ex_root}
    print("  oop's first action, deal-weighted mean over the flops: library " +
          ", ".join(f"{k} {v:.3f}" for k, v in lib_root.items()) + "; exact " +
          ", ".join(f"{k} {v:.3f}" for k, v in ex_root.items()))
    per_flop = []
    for i, f in enumerate(flops):
        row = {"flop": f}
        for k in N:
            row[k] = float(N[k][aggr][i].sum() / max(Dl[aggr][i].sum(), 1e-300))
        per_flop.append(row)
    res["per_flop_aggressor"] = per_flop
    print("  per flop, the aggressor's share (library / exact" + (" / rich" if "rich" in runs else "") + "): " +
          "  ".join(f"{r_['flop']} {r_['library']:.3f}/{r_['exact']:.3f}" + (f"/{r_['rich']:.3f}" if "rich" in r_ else "")
                    for r_ in per_flop))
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
    p.add_argument("--out", required=True)
    c = sub.add_parser("compare")
    c.add_argument("--lib", required=True)
    c.add_argument("--vals", required=True, help="W16's libvals.json (scripts/pf/library_values.py)")
    c.add_argument("--job", required=True)
    c.add_argument("--exact", required=True, help="flop_exact.py's output directory on the library's menu")
    c.add_argument("--rich", default="", help="... and on the rich menu (the same flops)")
    c.add_argument("--boot", type=int, default=1000)
    c.add_argument("--top", type=int, default=12)
    c.add_argument("--json", default="")
    a = ap.parse_args()
    {"prep": cmd_prep, "compare": cmd_compare}[a.cmd](a)


if __name__ == "__main__":
    main()
