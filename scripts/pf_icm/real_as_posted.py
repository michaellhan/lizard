"""The real final tables' stored solves (engine/pf_icm_stored.py REAL_SET) against the blinds and antes as they were posted:
docs/ACCURACY.md 48.

The stored game posts a small blind of 0.5bb and takes a big-blind ante as each seat's share of 1bb, as every tournament
spot here does. At these tables the big blind put in the whole ante, and at four of them the small blind wasn't half the
big one. For each table this solves the game as posted (`small_blind`, and the ante the big blind's alone), and the game
with only the small blind changed where it differs, 1,500 iterations as the stored ones, and reports, for each:

  stored_mbb   how far the stored strategy is from equilibrium in that game (mbb a hand a seat: what each seat could gain
               at most against the others), where the two games' trees are the same; own_mbb, that game's own solve's
  first_in     the share of hands each seat plays first in (opens, completes or jams), the stored solve's and that game's,
               with the mean and the biggest difference in points

    .venv/bin/python scripts/pf_icm/real_as_posted.py run [--out FILE]        # each table in its own process, one at a time
    .venv/bin/python scripts/pf_icm/real_as_posted.py table ID                # one table, its line as json

About 2 minutes of CPU a game, 0.9 GB at most: on the mini under `heavy`. Writes scripts/pf_icm/real_as_posted.json.
"""
import json
import resource
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "solver"))
sys.path.insert(0, str(ROOT))

OUT = Path(__file__).with_suffix(".json")


def tables() -> list:
    from engine import pf_icm_stored as ST
    return json.loads(Path(ST.REAL_TABLES).read_text())


def signature(root) -> list:
    """The tree's shape: every node's player and moves, in order (the amounts may differ)."""
    from gto import pf_game as G
    return [(nd.kind, nd.player, tuple(nd.names or ())) for nd in G.walk(root)]


def first_in(g, s) -> dict:
    """The share of hands each seat plays when it's folded to, the big blind left out."""
    from gto import pf_game as G
    out, nd = {}, g.root
    while nd.kind == "dec" and "fold" in nd.names and len(out) < g.n - 1:
        f = float((s[g.dec_of[nd.index], nd.names.index("fold")] * G.PRIOR).sum() / G.PRIOR.sum())
        out[g.positions[nd.player]] = round(1 - f, 4)
        nd = nd.children[nd.names.index("fold")]
    return out


def table(tid: str) -> dict:
    import gto.native  # noqa: F401  (BLAS on one thread)
    from engine import pf_icm as I
    from engine import pf_icm_stored as ST
    from engine import pf_icm_study as IS
    from gto import pf_study as PS
    from gto.advisor import Advisor
    t = next(x for x in tables() if x["id"] == tid)
    stage = ST.real_stage(t)
    spec, why = IS.spec_of(Advisor(), {**ST.request(stage), "bb": 1.0})
    if spec is None:
        raise SystemExit(f"{tid}: {why}")
    blob = ST.read(spec.key)
    if blob is None:
        raise SystemExit(f"{tid}: {spec.key} isn't built")
    g = spec.game()
    kept = PS.unpack(g, blob)
    shape, base = signature(g.root), first_in(g, kept)
    out = {"id": tid, "name": stage[0], "key": spec.key, "nodes": g.N, "mbb": round(PS.stored_mbb(blob), 3), "first_in": base}
    del g
    sb = t["blinds"][0] / t["blinds"][1]
    n, pos = spec.players, spec.positions()
    alone = [0.0] * (n - 1) + [1.0] if t["ante"]["kind"] == "bb" else [t["ante"]["chips"] / t["blinds"][1]] * n
    games = {}
    if abs(sb - 0.5) > 1e-9:
        games["small_blind"] = (sb, list(spec.antes))
    if t["ante"]["kind"] == "bb":
        games["as_posted"] = (sb, alone)
    for name, (small, antes) in games.items():
        t0 = time.process_time()
        g = I.game(pos, list(spec.stacks), antes, icm_model=spec.model, cold4=spec.cold4, small_blind=small)
        g.avg_power = PS.AVG_POWER
        same = signature(g.root) == shape
        for i in range(1, PS.STORED_ITERS + 1):
            g.iterate(i)
        own = first_in(g, g.average())
        mbb = lambda: round(1000.0 * sum(g.exploitability(per_seat=True)) / n, 3)   # noqa: E731
        row = {"small_blind": round(small, 4), "antes": antes, "same_tree": same, "nodes": g.N, "own_mbb": mbb(), "first_in": own}
        if same:
            g.ssum = kept.copy()
            row["stored_mbb"] = mbb()
        d = [100 * abs(own[p] - base[p]) for p in base]
        row["first_in_points"] = {"mean": round(sum(d) / len(d), 2), "max": round(max(d), 2)}
        row["cpu_s"] = round(time.process_time() - t0, 1)
        out[name] = row
        del g
    out["peak_mb"] = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1 << 20 if sys.platform == "darwin" else 1 << 10))
    return out


if __name__ == "__main__":
    args = sys.argv[1:] or ["run"]
    if args[0] == "table":
        print(json.dumps(table(args[1])), flush=True)
    else:
        path = Path(args[args.index("--out") + 1]) if "--out" in args else OUT
        rows = []
        for t in tables():
            r = subprocess.run([sys.executable, __file__, "table", t["id"]], capture_output=True, text=True)
            if r.returncode:
                raise SystemExit(f"{t['id']}: {r.stderr[-2000:]}")
            rows.append(json.loads(r.stdout.splitlines()[-1]))
            print(r.stdout.splitlines()[-1], flush=True)
            path.write_text(json.dumps(rows, indent=1) + "\n")
