"""The stored tournament spots' heavy checks, in child processes (scripts/engine/test_pf_icm_stored.py runs them): each
spot's file is its game's tree (pf_study.unpack against the game built from its request, its distance from equilibrium
the manifest's), and the worker answers it from the file as Practice asks (Advisor.advise with study and preflop_solve:
a node, stored and done, its notes and limits).

Why children: building a game holds its prize model's tables (upstream gto/icm.py's finishing-order layers, cached for
the process's life, a dozen sizes over the sets), so one process checking every spot grew to 1.07 GB; a child checks
a batch (batches_of: BATCH spots at most, fewer for 9-player prize models and big trees) and exits, which frees them.
One spot alone takes up to 0.67 GB (6 left at 50bb, 8,357 nodes); reading all 3,595 spots, a child peaks at 0.84 GB, and
the two tests (this and the order test) at 0.91 GB (2026-12-15). Two at once at most.

    .venv/bin/python scripts/pf_icm/check_stored.py [--all] [--jobs 2]   # a sample (or every spot); a line a problem

`sample(manifest)`: every stage preset, every sixth spot of each set in the manifest's order, and each set's biggest game
at every table size, so a full check (3,600 spots, about 10 minutes) is for a build and the sample (about 650) for CI.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BATCH = 15          # spots a child checks before it exits (its tables freed): 60 reached 0.96 GB, one spot 0.48 at most
BIG_BATCH = 3
NODES = 20_000      # and nodes: 15 of the 6-left 50bb spots (about 75,000 nodes) reached 1.3 GB, one (8,357) 0.67 GB


def sample(manifest: list) -> list:
    """The names the default check takes: the stage presets, every sixth spot of each set, each set's biggest game at
    every table size."""
    out, seen, big = [], {}, {}
    for e in manifest:
        k = seen[e["set"]] = seen.get(e["set"], -1) + 1
        if e["set"] == "stage" or k % 6 == 0:
            out.append(e["name"])
        b = big.get((e["set"], e["players"]))
        if b is None or e["nodes"] > b["nodes"]:
            big[(e["set"], e["players"])] = e
    out += [e["name"] for e in big.values() if e["name"] not in out]
    return out


def check(names: list) -> dict:
    """{name: [problems]} for these manifest entries (in this process)."""
    sys.path.insert(0, str(ROOT / "solver"))
    sys.path.insert(0, str(ROOT))
    from engine import pf_icm_stored as ST
    from engine import pf_icm_study as IS
    from gto import pf_study as PS
    from gto.advisor import Advisor
    from gto.preflop import SEATS
    manifest = {e["name"]: e for e in json.loads(Path(ST.MANIFEST).read_text())}
    out = {}
    for name in names:
        e = manifest[name]
        bad = []
        spec, why = IS.spec_of(Advisor(), {**e["request"], "bb": 1.0})
        if why or spec is None:
            out[name] = [f"no game: {why}"]
            continue
        if spec.key != e["key"]:
            bad.append(f"key {spec.key}, the manifest's {e['key']}")
        blob = ST.read(spec.key)
        if blob is None:
            out[name] = bad + [f"engine/pf_icm/{spec.key}.bin is missing"]
            continue
        try:
            PS.unpack(spec.game(), blob)       # raises where the tree doesn't match
        except Exception as x:   # noqa: BLE001
            bad.append(f"the file isn't the game's tree: {x}")
        if abs(PS.stored_mbb(blob) - e["mbb"]) > 0.005:
            bad.append(f"the file's mbb {PS.stored_mbb(blob)}, the manifest's {e['mbb']}")
        IS._HELD.clear()
        a = Advisor().advise({**e["request"], "bb": 1.0, "street": "preflop", "board": "", "hole": "AhKd",
                              "hero": SEATS[e["players"]][0], "preflop": [], "study": True, "preflop_solve": True})
        if a.get("study") != "node":
            bad.append(f"answered {a.get('study')!r}, not from the file: {a.get('error') or a.get('notes')}")
        else:
            if not (a["pf_solve"].get("stored") and a["pf_solve"].get("done") and a.get("pf_icm")):
                bad.append(f"not a stored, finished prize solve: {a['pf_solve']}")
            if e["set"] != "chips" and not a["notes"][0].startswith("tournament:"):
                bad.append(f"the first note isn't the tournament's: {a['notes'][:1]}")
            if abs(sum(x["freq"] for x in a["actions"]) - 1.0) > 0.005:
                bad.append("the actions' frequencies don't add up to 1")
            if ("pf_limits" in a) != (e["players"] >= 7):
                bad.append(f"pf_limits {a.get('pf_limits')!r} at {e['players']} players")
        if bad:
            out[name] = bad
    return out


def batches_of(names: list, m: dict) -> list:
    """names in children's batches, in order: up to BIG_BATCH of those whose prize model is 9 players or more, then up to
    BATCH of the rest, each batch NODES nodes at most (a spot over it alone)."""
    big = [n for n in names if m[n]["players"] >= 8 or "field" in m[n]["request"]]
    small = [n for n in names if n not in set(big)]
    out = []
    for group, most in ((big, BIG_BATCH), (small, BATCH)):
        cur, nodes = [], 0
        for n in group:
            if cur and (len(cur) == most or nodes + m[n]["nodes"] > NODES):
                out.append(cur)
                cur, nodes = [], 0
            cur.append(n)
            nodes += m[n]["nodes"]
        if cur:
            out.append(cur)
    return out


def in_children(script, names: list, jobs: int = 2) -> list:
    """`script --child` over names in child processes, up to `jobs` at once, each given a batch as JSON on its stdin:
    [(batch, its stdout's JSON, or None where the child failed)]. Batches by batches_of: BIG_BATCH for the spots whose
    prize model is 9 players or more (8 or 9 at the table, or other tables' stand-ins), whose finishing-order tables are
    the big ones (the ten stage presets in one child reached 0.88 GB), and NODES nodes at most, as a child's trees and
    tables grow with the distinct games it reads. Also scripts/engine/test_pf_icm_order.py's."""
    sys.path.insert(0, str(ROOT / "solver"))
    sys.path.insert(0, str(ROOT))
    from engine import pf_icm_stored as ST
    m = {e["name"]: e for e in json.loads(Path(ST.MANIFEST).read_text())}
    batches = batches_of(names, m)
    out, running = [], []
    while batches or running:
        while batches and len(running) < max(1, min(2, jobs)):
            b = batches.pop(0)
            p = subprocess.Popen([sys.executable, "-B", str(script), "--child"], stdin=subprocess.PIPE,
                                 stdout=subprocess.PIPE, text=True)
            p.stdin.write(json.dumps(b))
            p.stdin.close()
            running.append((b, p))
        b, p = running.pop(0)
        res = p.stdout.read()
        p.stdout.close()
        p.wait()
        out.append((b, None if p.returncode else json.loads(res)))
    return out


def run(names: list, jobs: int = 2) -> dict:
    """check() over names in child processes (in_children): {name: [problems]}."""
    out = {}
    for b, res in in_children(__file__, names, jobs):
        out.update(res if res is not None else {n: ["the child checking it failed"] for n in b})
    return out


if __name__ == "__main__":
    if "--child" in sys.argv:
        print(json.dumps(check(json.loads(sys.stdin.read()))))
        sys.exit(0)
    sys.path.insert(0, str(ROOT / "solver"))
    sys.path.insert(0, str(ROOT))
    from engine import pf_icm_stored as ST
    m = json.loads(Path(ST.MANIFEST).read_text())
    names = [e["name"] for e in m] if "--all" in sys.argv else sample(m)
    jobs = int(sys.argv[sys.argv.index("--jobs") + 1]) if "--jobs" in sys.argv else 2
    bad = run(names, jobs)
    for n, why in bad.items():
        for w in why:
            print(f"{n}: {w}")
    print(f"{len(names)} spots checked, {len(bad)} with problems")
    sys.exit(1 if bad else 0)
