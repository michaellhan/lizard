#!/usr/bin/env python3
"""Per-class flop values of every heads-up spot of a library stage, for the preflop model on solved flop values (lz5,
engine/pf_flopvals.py; docs/ACCURACY.md section 40).

For each heads-up spot of the stage's index.json (6-max 100bb, the other depths and table sizes, heads-up), every stored
flop of its largest whole representative set is read with upstream's reader (solver/scripts/pf_library_values.py
spot_values: each combo's pot share at the flop root from the entry's stored strategies and EVs, weighted by how often it
meets the flop, summed by hand class), once over all of them and, where a spot's entries are split between the library's
two trees (the river dealt, and the river bet blind on the turn's boards: the index's `old`), once over each tree's own
flops. Read only; writes one JSON file.

    python scripts/pf/library_values.py --lib library-build/stage --out libvals.json [--spots a,b] [--on a:b,...]

`--on a:b` reads spot a on the flops it shares with spot b instead (as "a@b"): the depth factors compare a spot with
its other depths on the same flops.

The output, per spot: id, game, seats [oop, ip], pot, stack, line, fp, flops read, how many of them on the old tree, and
per side (oop, ip) the class shares, deal weights and range (pf_classes.CLASSES order), for "all" and, split, "new" and
"old".
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path[:0] = [os.path.join(ROOT, "solver"), os.path.join(ROOT, "solver", "scripts")]

import numpy as np  # noqa: E402


def side_json(v: dict) -> dict:
    return {s: {"share": [round(float(x), 6) for x in v[s]["share"]], "w": [round(float(x), 8) for x in v[s]["w"]],
                "range": [round(float(x), 5) for x in v[s]["range"]]} for s in ("oop", "ip")}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lib", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--spots", default="")
    ap.add_argument("--on", default="", help="a:b,... read spot a on the flops it shares with spot b")
    a = ap.parse_args()
    import pf_library_values as L
    idx = json.load(open(os.path.join(a.lib, "index.json")))
    want = {x for x in a.spots.split(",") if x}
    on = [tuple(x.split(":")) for x in a.on.split(",") if x]
    by_id = {sp["id"]: sp for sp in idx["spots"]}
    todo = []
    for x, y in on:
        both = set(L.flop_set(by_id[y]["flops"]))
        todo.append((f"{x}@{y}", dict(by_id[x], flops=[n for n in L.flop_set(by_id[x]["flops"]) if n in both])))
    if not on:
        todo = [(sp["id"], sp) for sp in idx["spots"]]
    out = {}
    for key, sp in todo:
        sid = sp["id"]
        if want and sid not in want and not on:
            continue
        if len(sp.get("seats") or []) != 2:
            continue
        ranges = json.load(open(os.path.join(a.lib, sid, "ranges.json")))
        if ranges.get("fp") != sp.get("fp"):
            print(f"{sid}: ranges.json fingerprint isn't the index's: skipped", flush=True)
            continue
        old = set(sp.get("old") or [])
        names = L.flop_set(sp["flops"])
        t0 = time.time()
        rec = {"id": sid, "game": sp.get("game"), "seats": sp["seats"], "pot": float(sp["pot"]),
               "stack": float(sp["stack"]), "line": sp.get("line"), "fp": sp["fp"], "flops": len(names),
               "old_flops": len([n for n in names if n in old])}
        v = L.spot_values(a.lib, dict(sp, flops=names), ranges)
        rec["all"] = side_json(v)
        if 0 < rec["old_flops"] < len(names):
            for part, keep in (("new", [n for n in names if n not in old]), ("old", [n for n in names if n in old])):
                rec[part + "_flops"] = len(keep)
                rec[part] = side_json(L.spot_values(a.lib, dict(sp, flops=keep), ranges))
        out[key] = rec
        r = [np.dot(rec["all"][s]["w"], rec["all"][s]["share"]) for s in ("oop", "ip")]
        print(f"{key}: {len(names)} flops ({rec['old_flops']} old) in {time.time() - t0:.1f}s; range shares "
              f"{r[0]:.4f} + {r[1]:.4f} = {r[0] + r[1]:.4f}", flush=True)
    with open(a.out, "w") as f:
        json.dump(out, f)
    print(f"wrote {a.out}: {len(out)} spots", flush=True)


if __name__ == "__main__":
    main()
