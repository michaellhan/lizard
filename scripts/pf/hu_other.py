#!/usr/bin/env python3
"""A second full heads-up solve, read for comparison (W20, docs/ACCURACY.md section 47).

The owner's `preflop` project (~/projects/poker/preflop/solver on the mini; read only) solved a heads-up 100bb game at its
own ranges with another postflop solver and another iteration: 169 classes, six flop pots, 50 flops a round, every turn
and river card dealt, one bet size a street (half the pot on the flop with a 3x raise, 66% on the turn and 75% on the
river with no raises), 2.5bb opens, 10bb 3bets, 22bb 4bets, 5% rake capped at 0.5bb. Nothing of it is used here but its
output files, which this reads:

- strategy_<k>.txt: "node action hand frequency" lines, the strategy round k starts from;
- round_<k>/<pot>_<i>.txt: one flop of round k. After a line with its exploitability and time, 4 x 169 numbers: the small
  blind's mass by class and mass x value, then the big blind's; values in bb net of the chips put in before the flop.

    python scripts/pf/hu_other.py start --strategy strategy_20.txt --out START.npz      # for hu_fixed_point.py --start
    python scripts/pf/hu_other.py values --runs RUNS/hu --round 20 --features FEATURES --out VALUES.npz
    python scripts/pf/hu_other.py compare --side theirs=VALUES.npz --side "theirs, our flops=RUN:0" --side ours=RUN \\
        --side lz4=RUN2:0
"""
from __future__ import annotations

import argparse
import itertools
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path[:0] = [p for p in (os.path.join(ROOT, "solver"), ROOT, os.path.dirname(os.path.abspath(__file__)))
                if p not in sys.path]

import numpy as np  # noqa: E402

import hu_fixed_point as F  # noqa: E402
import hu_game as H  # noqa: E402
from gto.pf_classes import CLASS_INDEX, CLASS_OF  # noqa: E402

K = H.K
R = "23456789TJQKA"
# their class order: rank x 13 + rank, the higher rank first for suited hands and last for offsuit ones
ORDER = np.array([CLASS_INDEX[R[x] * 2 if x == y else (R[x] + R[y] + "s" if x > y else R[y] + R[x] + "o")]
                  for x in range(13) for y in range(13)])
NODES = {"sb_open": "", "bb_vs_open": "r2.5", "sb_vs_3bet": "r2.5-r10", "bb_vs_4bet": "r2.5-r10-r22",
         "sb_vs_jam": "r2.5-r10-r22-r100", "bb_vs_limp": "c", "sb_vs_iso": "c-r4", "bb_vs_limp3bet": "c-r4-r12",
         "sb_vs_limpjam": "c-r4-r12-r100"}
ACTIONS = {"fold": "fold", "call": "call", "limp": "call", "check": "call", "raise": "raise"}
POTS = {"limp": "c-c", "limp_raise": "c-r4-c", "limp_3bet": "c-r4-r12-c", "open": "r2.5-c", "threebet": "r2.5-r10-c",
        "fourbet": "r2.5-r10-r22-c"}


def strategy(path: str, game: H.Game) -> H.Profile:
    """A strategy_<k>.txt as a hu_game profile. Hands it has no line for (never there) fold or check."""
    nodes = {n.key: n for n in game.decs}
    prof = {k: np.zeros((len(n.names), K)) for k, n in nodes.items()}
    with open(path) as f:
        for line in f:
            node, act, hand, freq = line.split()
            key = NODES[node]
            prof[key][nodes[key].names.index(ACTIONS[act]), CLASS_INDEX[hand]] += float(freq)
    for x in prof.values():
        x[0, x.sum(0) < 1e-9] = 1.0
        x /= x.sum(0)
    return prof


def flops_of(k: int, n: int = 50, shift_from: int = 11):
    """The flops of their round k, in order, as this repo's canonical flops. Their rule, from their notes: the canonical
    flops sorted by their ranks from the top and their suits, and the one at (i + u) / n of the weight for i = 0..n-1, with
    u a half, and from round `shift_from` on a golden-ratio step further each round. `check_flops` tests it on the
    masses in the files."""
    from gto import flop_library as fl
    u = 0.5 if k < shift_from else (0.5 + (k - shift_from + 1) * 0.618033988749895) % 1.0
    perms = list(itertools.permutations(range(4)))
    groups = {}
    for a, b, c in itertools.combinations(range(52), 3):
        best = min(tuple(sorted(x // 4 * 4 + p[x % 4] for x in (a, b, c))) for p in perms)
        groups[best] = groups.get(best, 0) + 1

    def key(f):
        lo, mid, hi = f
        s = [x % 4 for x in f]
        kinds = 1 + (s[1] != s[0]) + (s[2] != s[0] and s[2] != s[1])
        return hi // 4, mid // 4, lo // 4, kinds
    order = sorted(sorted(groups), key=key)
    tot, acc, i, out = sum(groups.values()), 0.0, 0, []
    for f in order:
        acc += groups[f]
        while i < n and (i + u) / n * tot <= acc:
            out.append(f)
            i += 1
    mine = {}
    for f in fl.all_flops():                                               # (the same classes of flops, other members)
        mine[min(tuple(sorted(x // 4 * 4 + p[x % 4] for x in f)) for p in perms)] = tuple(f)
    return [mine[f] for f in out]


def read_flop(path: str):
    """(mass (2, K), value (2, K) in bb net, by this repo's classes, exploitability % of the pot)."""
    with open(path) as f:
        head = f.readline().split()
        x = np.array(f.readline().split(), float).reshape(4, K)
    m, v = np.zeros((2, K)), np.zeros((2, K))
    for p in (0, 1):
        m[p, ORDER] = x[2 * p]
        v[p, ORDER] = x[2 * p + 1] / np.maximum(x[2 * p], 1e-300)
    return m, v, float(head[0])


def check_flops(flops, masses) -> float:
    """The share of flops whose masses fit: a pair that the flop holds one card of has half its usual combos or fewer."""
    ok = []
    for f, m in zip(flops, masses):
        ranks = {c // 4 for c in f}
        per = m.sum(0) / H.N_IN
        pairs = np.array([per[CLASS_INDEX[R[r] * 2]] for r in range(13)])
        ref = np.array([np.median([x.sum(0)[CLASS_INDEX[R[r] * 2]] / 6 for x in masses]) for r in range(13)])
        low = {r for r in range(13) if pairs[r] < 0.75 * ref[r]}
        ok.append(low == ranks)
    return float(np.mean(ok))


def values(runs: str, k: int, game: H.Game, feat, n: int = 50, shift_from: int = 11) -> dict:
    """Their round k as a round of hu_fixed_point's: every pot's shares by class at strategy_<k>'s ranges, over all 1,755
    flops by this repo's estimator (avg), with its error (se), each flop's residual (resid) and the flops' plain mean
    (plain)."""
    prof = strategy(os.path.join(runs, f"strategy_{k}.txt"), game)
    reach = game.reaches(prof)
    fl = flops_of(k, n, shift_from)
    solved, rng, fits = {}, {}, []
    nodes = {x.key: x for x in game.flops}
    for name, key in POTS.items():
        inv = nodes[key].inv
        rows = [read_flop(os.path.join(runs, f"round_{k}", f"{name}_{i}.txt")) for i in range(n)]
        fits.append(check_flops(fl, [r[0] for r in rows]))
        rng[key] = np.stack([F.floor(reach[key][p], 1e-3) for p in (0, 1)])
        solved[key] = []
        for f, (m, v, _) in zip(fl, rows):
            x = np.where(m > 0, (v + inv[0]) / sum(inv), 0.0)[:, CLASS_OF].astype(np.float32)
            solved[key].append({"avg": x, "br": x})
    v = F.flop_values(feat, fl, solved, rng)
    return dict(prof=prof, range=rng, fits=fits, **{w: {k2: x[w] for k2, x in v.items()}
                                                     for w in ("avg", "se", "resid", "plain")})


def save(path: str, rnd: dict):
    F._save(path, fits=np.array(rnd["fits"]), **{f"{w}:{k}": x for w in ("prof", "range", "avg", "se", "resid", "plain")
                                                for k, x in rnd[w].items()})


def load(path: str) -> dict:
    out = {}
    with np.load(path) as z:
        for n in z.files:
            if ":" in n:
                a, b = n.split(":", 1)
                out.setdefault(a, {})[b] = z[n]
    return out


def loses(game: H.Game, mine: H.Profile, opp: H.Profile, share) -> list:
    """What each seat gives up playing `mine` against the other seat's `opp`, beside its best reply, mbb a hand, with the
    flop values solved at `opp`'s ranges (which is all they depend on: exact, whatever `mine` brings there)."""
    out = []
    for p in (0, 1):
        both = {n.key: (mine if n.player == p else opp)[n.key] for n in game.decs}
        out.append(1000 * (game.value(opp, p, share, br=True) - game.value(both, p, share)))
    return out


def ev_gap(game: H.Game, a: dict, b: dict, least: float = 0.1) -> dict:
    """How far two solves' EV losses are, by decision: `a` and `b` each {"prof", "avg" or "pairs"}; over the hands and plays
    either makes `least` of the time or more, weighted by how often they come up under `b`: mean |difference| in bb."""
    qa, qb = (game.action_evs(x["prof"], x.get("avg"), x.get("pairs")) for x in (a, b))
    w, out = H.arrival(game, b["prof"]), {}
    for n in game.decs:
        la, lb = (np.nanmax(q[n.key], 0) - q[n.key] for q in (qa, qb))
        ok = np.isfinite(la) & np.isfinite(lb) & (np.maximum(a["prof"][n.key], b["prof"][n.key]) >= least)
        ww = np.where(ok, w[n.key][None, :], 0.0)
        out[n.key] = float((ww * np.abs(np.where(ok, la - lb, 0.0))).sum() / max(ww.sum(), 1e-300))
    return out


def pot_gap(game: H.Game, a: dict, b: dict) -> dict:
    """Two sets of flop values at the same ranges: each seat's share of each pot, and how far they are by class (RMS)."""
    out = {}
    for key, r in b["range"].items():
        o = out[key] = {}
        for p in (0, 1):
            w = H.N_IN * r[p] * (H.DEAL * r[1 - p][None, :]).sum(1)
            x, y = a["avg"][key][p], b["avg"][key][p]
            o[H.SEATS[p]] = dict(a=float(w @ x / w.sum()), b=float(w @ y / w.sum()),
                                 by_class=float(np.sqrt(w @ (x - y) ** 2 / w.sum())),
                                 se=float(np.sqrt(w @ (a["se"][key][p] ** 2 + b["se"][key][p] ** 2) / w.sum())))
    return out


def compare(game: H.Game, sides: dict) -> dict:
    """The strategies against each other. `sides`: {name: round}, each a strategy with the flop values solved at its own
    ranges (a name may come twice with two solvers' values, e.g. "theirs" and "theirs, our flops")."""
    names = list(sides)
    out = {"value": {}, "loses": {}, "distance": {}, "frequencies": {}, "ev_gap": {}}
    for b in names:
        s = sides[b]
        out["value"][b] = [game.value(s["prof"], p, s["avg"]) for p in (0, 1)]
        out["frequencies"][b] = H.frequencies(game, s["prof"])
        for a in names:
            out["loses"][f"{a} | against {b}"] = loses(game, sides[a]["prof"], s["prof"], s["avg"])
            if a != b:
                d, w = H.distance(game, sides[a]["prof"], s["prof"]), H.arrival(game, s["prof"])
                w = {k: float(x.sum()) for k, x in w.items()}
                out["distance"][f"{a} | {b}"] = dict(d, all=sum(d[k] * w[k] for k in d) / sum(w.values()))
                e = ev_gap(game, sides[a], s)
                out["ev_gap"][f"{a} | {b}"] = dict(e, all=sum(e[k] * w[k] for k in e) / sum(w.values()))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("start")
    s.add_argument("--strategy", required=True, nargs="+", help="several: their average, as their charts take it (the "
                   "ranges' mean, not the frequencies')")
    s.add_argument("--spec", default="preflop")
    s.add_argument("--out", required=True)
    s = sub.add_parser("values")
    s.add_argument("--runs", required=True)
    s.add_argument("--round", type=int, required=True)
    s.add_argument("--spec", default="preflop")
    s.add_argument("--shift-from", type=int, default=11, help="the round their samples start moving (hu_r0: 0)")
    s.add_argument("--features", required=True)
    s.add_argument("--out", required=True)
    s = sub.add_parser("compare")
    s.add_argument("--spec", default="preflop")
    s.add_argument("--side", action="append", required=True, metavar="NAME=RUN[:ROUND] or NAME=VALUES.npz")
    s.add_argument("--out")
    a = ap.parse_args()
    game = H.Game(H.SPECS[a.spec])
    if a.cmd == "start":
        prof = strategy(a.strategy[0], game)
        for i, x in enumerate(a.strategy[1:], 2):
            prof = game.mix(prof, strategy(x, game), 1 / i)
        F._save(a.out, **{f"prof:{k}": x for k, x in prof.items()})
    if a.cmd == "values":
        import flop_sample as FS
        rnd = values(a.runs, a.round, game, FS.Features(a.features), shift_from=a.shift_from)
        print("flops matched by their masses:", [round(x, 2) for x in rnd["fits"]])
        save(a.out, rnd)
    if a.cmd == "compare":
        sides = {}
        for x in a.side:
            name, path = x.split("=", 1)
            run, _, k = path.partition(":")
            sides[name] = load(path) if path.endswith(".npz") else F.load_round(run, int(k or -1))
        out = compare(game, sides)
        names = list(sides)
        out["pots"] = {f"{x} | {y}": pot_gap(game, sides[x], sides[y]) for x in names for y in names
                       if x < y and all(np.abs(sides[x]["prof"][k] - sides[y]["prof"][k]).max() < 1e-6 for k in NODES.values())}
        F._report(out, a.out)


if __name__ == "__main__":
    main()
