#!/usr/bin/env python3
"""Heads-up 100bb preflop solved on flop values from flop solves at its own ranges (W20, docs/ACCURACY.md section 47).

    heavy python scripts/pf/flop_sample.py build --out FEATURES --workers 4                          # once
    heavy python scripts/pf/hu_fixed_point.py run --dir RUN --spec lizard --features FEATURES \\
        --plan 192x100,32/6x80*18,192x120*2 --workers 3

One round, from a preflop strategy:
1. the ranges it brings to each of its flop pots (scripts/pf/hu_game.py; seven pots with limps, three without);
2. each pot solved on each flop of a subset with the solver's own flop game (gto.solver.solve on the flop library's
   tree), and each hand's share of the pot read off the solved root. Every class is in every solve, the ones the range
   doesn't hold at a trace weight: a hand's value against the opponent doesn't depend on its own weight, so the hands
   that don't play this line get their value there too, and nothing is extrapolated;
3. each class's value over all 1,755 flops from the subset's (scripts/pf/flop_sample.py), with its standard error;
4. what either player could win by changing their play against the other's: the strategy's exploitability in the real
   game (on this flop tree), not in a model of it. It is the convergence test. Taken on the same values it is picked on, it
   counts the flop subset's noise as winnings; picked on seven eighths of the flops and paid on the other (`held`), it
   doesn't;
5. a preflop solve on those values spread over class pairs (hu_game.fit_pairs), and a step from the old strategy toward
   its solution.
A fixed point of this is an equilibrium of the whole game, preflop and postflop together.

--plan is the rounds, comma separated: FLOPSxITERATIONS[*TIMES], or FLOPS/PARTSxITERATIONS for rounds that take turns over
PARTS disjoint subsets of FLOPS flops each (the steps average their noise). Subsets are systematic samples
(gto.flop_library.representative_flops). Every solve is written to RUN/r<round>/ as it finishes and a finished round to
RUN/round<k>.npz, so a stopped run continues where it was (and a longer plan continues a finished one). At most
--workers processes, each under about 1 GB on the river-blind tree.
"""
from __future__ import annotations

import argparse
import json
import os
import resource
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path[:0] = [p for p in (os.path.join(ROOT, "solver"), ROOT, os.path.dirname(os.path.abspath(__file__)))
                if p not in sys.path]

import gto.native  # noqa: E402,F401
import numpy as np  # noqa: E402

import flop_sample as FS  # noqa: E402
import hu_game as H  # noqa: E402
from gto.pf_classes import CLASS_OF  # noqa: E402

K = H.K
TRACE = 1e-5                      # the least weight of a class in a flop solve, against the range's heaviest class
# iterations by pot, times --iters: the deeper the stacks against the pot, the slower a solve settles
ITER_SCALE = {0: 1.5, 1: 1.0, 2: 0.8, 3: 0.6}


# ------------------------------------------------------------------------------------------------------- flop values
def _save(path, **kw):
    tmp = f"{path}.{os.getpid()}.tmp.npz"
    np.savez_compressed(tmp, **kw)
    os.replace(tmp, path)


def tree_config(kind: str, pot: float, stack: float, rake=None):
    """The flop solve's tree: blind (the library's older one: the river bet before its card is known), dealt<k> (the
    library's: every river dealt, k strength buckets a card), bk<k> (the turn and river by k hand buckets: 1/15 the
    work, for trying the iteration out)."""
    from gto import flop_library as fl
    if kind == "blind":
        cfg = fl.library_config()
    elif kind.startswith("dealt"):
        cfg = fl.library_config(pot, stack)
        cfg.river_dealt = int(kind[5:])
    elif kind.startswith("bk"):
        cfg = fl.library_config()
        cfg.river_buckets, cfg.turn_buckets = int(kind[2:]), True
    else:
        raise ValueError(kind)
    if rake:
        cfg.rake_rate, cfg.rake_cap = rake
    return cfg


def floor(r: np.ndarray, trace: float = TRACE) -> np.ndarray:
    """A range on the scale a flop solve takes it: its heaviest class at 1, every class at least `trace` (0: left out)."""
    r = r / max(float(r.max()), 1e-300)
    return np.maximum(r, trace) if trace > 0 else np.where(r < -trace, 0.0, r)


def solve_flop(job: dict) -> dict:
    """One pot on one flop: each player's (2, 1326) share of the pot with every combo, by preflop player (0 the small
    blind), on the average strategies (`avg`) and best-responding to the other's (`br`); 0 for a combo the flop blocks."""
    from gto import core
    from gto.solver import solve
    t0, c0 = time.time(), _cpu()
    pot, stack = job["pot"], job["stack"]
    cfg = tree_config(job["tree"], pot, stack, job.get("rake"))
    full = [job["reach"][1][CLASS_OF], job["reach"][0][CLASS_OF]]          # out of position first: the big blind
    sol = solve(list(job["flop"]), full[0], full[1], pot, stack, cfg=cfg, time_budget=1e9, max_iters=job["iters"])
    u = core.evaluate(sol.solver, [(sol.root, p, sol.r0, sol.r1, m) for p in (0, 1) for m in (core.AVG, core.BR)])
    res = {k: np.zeros((2, 1326), np.float32) for k in ("avg", "br")}
    for p in (0, 1):                                                       # the solver's player p is preflop's 1 - p
        m = np.maximum(sol.solver.compat_sum((sol.r1, sol.r0)[p][None, :])[0].astype(float), 1e-300)
        for k, x in (("avg", u[2 * p][0]), ("br", u[2 * p + 1][0])):
            res[k][1 - p][sol.ctx.active] = (x.astype(float) / m + pot / 2) / pot
    res["info"] = np.array([sol.exploitability(), _cpu() - c0, time.time() - t0, _rss(), sol.cells / 1e6])
    return res


def _cpu():
    r = resource.getrusage(resource.RUSAGE_SELF)
    return r.ru_utime + r.ru_stime


def _rss():
    v = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return v / (1 << 20) if sys.platform == "darwin" else v / 1024


def _work(job):
    if not os.path.exists(job["out"]):
        _save(job["out"], **solve_flop(job))
    return job["out"]


def pots(game: H.Game):
    """Each flop spot: (key, pot, stack behind)."""
    return [(n.key, float(sum(n.inv)), game.spec.stack + game.spec.ante - float(max(n.inv))) for n in game.flops]


def plan(text: str):
    """"192x100,32/6x80*2" -> [(192, 1, 100), (32, 6, 80), (32, 6, 80)]: flops, parts, iterations."""
    out = []
    for x in text.split(","):
        x, _, n = x.partition("*")
        f, _, i = x.partition("x")
        f, _, parts = f.partition("/")
        out += [(int(f), int(parts or 1), int(i))] * int(n or 1)
    return out


def sample_of(n: int, parts: int, k: int):
    """Round k's flops: n of them, one of `parts` disjoint subsets of the n x parts systematic sample, taken in turn."""
    from gto import flop_library as fl
    return fl.representative_flops(n * parts)[k % parts::parts]


class Run:
    """A run's directory, its settings (kept in run.json) and its worker pool. `solver` (a test's) replaces the flop
    solves, `feat` the features file."""

    def __init__(self, d: str, solver=None, feat=None, **kw):
        self.dir = d
        os.makedirs(d, exist_ok=True)
        p = os.path.join(d, "run.json")
        if os.path.exists(p):
            with open(p) as f:
                old = json.load(f)
            if kw.get("spec") is not None and kw["spec"] != old["spec"]:
                raise SystemExit(f"{d} is a run of {old['spec']}, not {kw['spec']}")
            kw = dict(old, **{k: v for k, v in kw.items() if v is not None})
        with open(p + ".tmp", "w") as f:
            json.dump(kw, f, indent=1)
        os.replace(p + ".tmp", p)
        self.kw = kw
        self.spec = H.SPECS[kw["spec"]]
        self.game = H.Game(self.spec)
        self.solver = solver
        self._feat = feat

    @property
    def feat(self):
        if self._feat is None:
            self._feat = FS.Features(self.kw["features"])
        return self._feat

    def solve_spots(self, tag: str, prof, pool, flops, iters, tree=None, only=None, trace=TRACE):
        """Every pot of a strategy on every flop given: {key: [per flop results]} and the ranges solved at."""
        from gto import flop_library as fl
        tree = tree or self.kw["tree"]
        reach = self.game.reaches(prof)
        d = os.path.join(self.dir, tag)
        os.makedirs(d, exist_ok=True)
        jobs, rng = [], {}
        raises = {n.key: n.raises for n in self.game.flops}
        for key, pot, stack in pots(self.game):
            if only and key not in only:
                continue
            rng[key] = np.stack([floor(reach[key][p], trace) for p in (0, 1)])
            for f in flops:
                jobs.append(dict(key=key, flop=f, pot=pot, stack=stack, reach=rng[key], tree=tree, rake=self.spec.rake,
                                 iters=max(20, int(round(iters * ITER_SCALE[raises[key]]))),
                                 out=os.path.join(d, f"{key}_{fl.cards_str(f)}.npz")))
        if self.solver is not None:
            return {k: [self.solver(j) for j in jobs if j["key"] == k] for k in rng}, rng
        todo = [j for j in jobs if not os.path.exists(j["out"])]
        t0 = time.time()
        for i, _ in enumerate(pool.imap_unordered(_work, todo), 1):
            if i % 200 == 0:
                print(f"  {tag}: {i}/{len(todo)} solves, {time.time() - t0:.0f}s", flush=True)
        res = {}
        for j in jobs:
            with np.load(j["out"]) as z:
                res.setdefault(j["key"], []).append({k: z[k] for k in z.files})
        return res, rng


def flop_values(feat, sample, solved, rng):
    """Each pot's class values from its flops' solves: {key: {"avg", "br", "se": (2, K), "resid": (2, F, K)}}."""
    keys = list(solved)
    pairs = [(k, p) for k in keys for p in (0, 1)]
    e = FS.estimate(feat, sample, [np.stack([s["avg"][p] for s in solved[k]]) for k, p in pairs],
                    [rng[k][1 - p] for k, p in pairs], [rng[k][p] for k, p in pairs])
    out = {k: {x: np.zeros((2, K)) for x in ("avg", "br", "se", "plain")} for k in keys}
    for j, (k, p) in enumerate(pairs):
        o = out[k]
        o["avg"][p], o["se"][p], o["plain"][p] = e["value"][j], e["se"][j], e["plain"][j]
        o.setdefault("resid", [None, None])[p] = e["resid"][j]
        o.setdefault("sd", [None, None])[p] = e["sd"][j]
        num, den = np.zeros(K), np.zeros(K)                                 # what best-responding after the flop adds
        for f, s in zip(sample, solved[k]):
            m = (FS.meet(f) @ rng[k][1 - p].astype(np.float32)).astype(float)
            num += np.bincount(CLASS_OF, weights=m * (s["br"][p] - s["avg"][p]), minlength=K)
            den += np.bincount(CLASS_OF, weights=m, minlength=K)
        o["br"][p] = o["avg"][p] + num / np.maximum(den, 1e-300)
    for o in out.values():
        o["resid"], o["sd"] = np.stack(o["resid"]), np.stack(o["sd"])
    return out


def subset_values(vals, keep):
    """The values the flops `keep` (a mask) alone give, from the whole subset's and each flop's residual."""
    keep = np.asarray(keep, bool)
    F, n = len(keep), keep.sum()
    return {k: v["avg"] + v["resid"][:, keep].sum(1) * F / n for k, v in vals.items()}


def held_out_gains(game, prof, vals, folds: int = 8):
    """Each player's winnings from a reply picked on the other folds' flops and paid on one fold's, the folds' mean and
    its standard error, mbb a hand: (gain, se) per player."""
    F = next(iter(vals.values()))["resid"].shape[1]
    folds = min(folds, F)
    out = []
    for p in (0, 1):
        g = []
        for q in range(folds):
            on = np.arange(F) % folds == q
            reply = game.best_reply(prof, p, subset_values(vals, ~on))
            pay = subset_values(vals, on)
            g.append(1000 * (game.value(reply, p, pay) - game.value(prof, p, pay)))
        out.append((float(np.mean(g)), float(np.std(g, ddof=1) / np.sqrt(folds))))
    return out


def start_profile(spec: H.Spec, how: str) -> H.Profile:
    """lz4: the engine's heads-up game at these sizes and rake. equity: every flop pot checked down."""
    game = H.Game(spec)
    if how == "lz4":
        return lz4_profile(spec)[0]
    if how == "equity":
        eq = H.equity_matrix()
        return game.solve({n.key: (eq, eq) for n in game.flops}, 1500)
    with np.load(how) as z:
        return {k[5:]: z[k] for k in z.files if k.startswith("prof:")}


def lz4_game(spec: H.Spec, iters: int = 1500):
    """The engine's heads-up game (lz4's flop values) at a spec's sizes, solved."""
    from engine import pf_engine as E, pf_model as M, pf_solve as P
    o, l = spec.open, spec.limp or (3.5, 10.5)
    sizes = (("sb_open", o[0]), ("bvb_3bet", o[1] / o[0]), ("four_x", o[2] / o[1]), ("iso", l[0]),
             ("limp_3bet", l[1] / l[0]))
    ps = P.Spec(2, (spec.stack + spec.ante,), ante=spec.ante, rake=spec.rake, sizes=sizes)
    root, pos = ps.build()
    if not spec.limp:
        i = root.names.index("call")
        del root.names[i], root.children[i]
    g = E.Game(root, pos, M.flop_model, ps.seat_stacks(), rake=ps.rake, ante=ps.ante)
    g.solve(iters)
    return g


def lz4_profile(spec: H.Spec, iters: int = 1500):
    g = lz4_game(spec, iters)
    avg, out = g.average(), {}

    def rec(a, b):
        if b.kind == "dec":
            assert [x if x != "all-in" else "raise" for x in a.names] == b.names, (a.names, b.names, b.key)
            out[b.key] = avg[g.dec_of[a.index], :len(b.names)].copy()
            for x, y in zip(a.children, b.kids):
                rec(x, y)
        else:
            assert np.allclose(a.inv, b.inv, atol=1e-6), (a.inv, b.inv, b.key)
    rec(g.root, H.tree(spec))
    return out, g


def evaluate(run: Run, prof, sample, solved, rng):
    """The values at a strategy's own ranges and what they say of it."""
    vals = flop_values(run.feat, sample, solved, rng)
    avg, br = ({k: v[x] for k, v in vals.items()} for x in ("avg", "br"))
    g = run.game
    pre, full = g.gains(prof, avg), g.gains(prof, avg, br_share=br)
    held = held_out_gains(g, prof, vals)
    info = {k: np.stack([s["info"] for s in solved[k]]) for k in solved if "info" in solved[k][0]}
    st = dict(flops=len(sample), value=[g.value(prof, p, avg) for p in (0, 1)], gain=[1000 * x for x in pre],
              gain_post=[1000 * x for x in full], held=[h[0] for h in held], held_se=[h[1] for h in held],
              freq=H.frequencies(g, prof), cpu=float(sum(x[:, 1].sum() for x in info.values())),
              rss=float(max([x[:, 3].max() for x in info.values()] or [0])),
              postflop={k: float(x[:, 0].mean()) for k, x in info.items()},
              se={k: np.median(v["se"], axis=1).tolist() for k, v in vals.items()},
              sd={k: v["sd"].tolist() for k, v in vals.items()})
    return avg, vals, st


def step_size(k: int, first: float = 0.5) -> float:
    """Round k's step: `first` for a dozen rounds, which forgets the start, then 4 / (k - 4), which averages what the
    later rounds' solutions swing between (and their flops' noise). Full steps don't settle: a flop pot's values move
    against a range that grows, which the pair model doesn't know, so its solution overshoots."""
    return min(first, 4.0 / max(k - 4, 1))


def iterate(run: Run, pool, start: str, step: float, log=print):
    """The plan's rounds, continuing from what is on disk."""
    path = lambda k: os.path.join(run.dir, f"round{k}.npz")                # noqa: E731
    hist, k = [], 0
    while os.path.exists(path(k)):
        with np.load(path(k)) as z:
            hist.append(json.loads(str(z["stats"])))
        k += 1
    if k:
        with np.load(path(k - 1)) as z:
            prof = {n[5:]: z[n] for n in z.files if n.startswith("next:")}
    else:
        prof = start_profile(run.spec, start)
    for k, (nf, parts, iters) in list(enumerate(plan(run.kw["plan"])))[k:]:
        t0, c0 = time.time(), _cpu()
        sample = sample_of(nf, parts, k) if run.solver is None else run.feat.flops
        solved, rng = run.solve_spots(f"r{k}", prof, pool, sample, iters)
        avg, vals, st = evaluate(run, prof, sample, solved, rng)
        hist.append(st)
        a = step_size(k, step)
        target = run.game.solve({key: H.fit_pairs(avg[key], rng[key]) for key in avg}, 2000)
        nxt = run.game.mix(prof, target, a)
        st.update(step=a, round=k, tree=run.kw["tree"], iters=iters, wall=time.time() - t0, cpu_main=_cpu() - c0,
                  target=H.frequencies(run.game, target),
                  moved=H.distance(run.game, nxt, prof), to_target=H.distance(run.game, target, prof))
        _save(path(k), stats=np.array(json.dumps(st)), **{f"prof:{n}": x for n, x in prof.items()},
              **{f"next:{n}": x for n, x in nxt.items()}, **{f"range:{n}": x for n, x in rng.items()},
              **{f"{w}:{n}": v[w].astype(np.float32 if w == "resid" else float) for n, v in vals.items()
                 for w in ("avg", "br", "se", "resid")})
        log(f"round {k}: {len(sample)} flops; loses {st['gain'][0]:.1f} + {st['gain'][1]:.1f} mbb/hand, held out "
            f"{st['held'][0]:.1f} +- {st['held_se'][0]:.1f} + {st['held'][1]:.1f} +- {st['held_se'][1]:.1f} "
            f"(with postflop {st['gain_post'][0]:.1f} + {st['gain_post'][1]:.1f}); value {st['value'][0]:+.4f}; step {a:.3g}; "
            f"SB f/c/r {' '.join(f'{x:.1f}' for x in st['freq'][''])}; BB vs raise "
            f"{' '.join(f'{x:.1f}' for x in next(v for q, v in st['freq'].items() if q.startswith('r')))}; "
            f"cpu {st['cpu']:.0f} + {st['cpu_main']:.0f}s, {st['rss']:.0f} MB, {st['wall']:.0f}s")
        prof = nxt
    return hist


def load_round(d: str, k: int = -1):
    ks = sorted(int(f[5:-4]) for f in os.listdir(d) if f.startswith("round") and f.endswith(".npz"))
    k = ks[k] if k < 0 else k
    out = {"prof": {}, "next": {}, "avg": {}, "br": {}, "se": {}, "resid": {}, "range": {}, "round": k}
    with np.load(os.path.join(d, f"round{k}.npz")) as z:
        for n in z.files:
            if n == "stats":
                out["stats"] = json.loads(str(z[n]))
            else:
                a, b = n.split(":", 1)
                out[a][b] = z[n]
    return out


def make_pool(workers: int):
    import multiprocessing as mp
    return mp.get_context("spawn").Pool(workers, maxtasksperchild=12)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--dir", required=True)
    r.add_argument("--spec", choices=sorted(H.SPECS))
    r.add_argument("--features")
    r.add_argument("--plan", help="the rounds: see above")
    r.add_argument("--tree")
    r.add_argument("--start", default="lz4", help="lz4, equity, or a round's .npz")
    r.add_argument("--step", type=float, default=0.5)
    r.add_argument("--workers", type=int, default=3)
    a = ap.parse_args()
    if a.cmd == "run":
        new = not os.path.exists(os.path.join(a.dir, "run.json"))
        d = dict(spec="lizard", features="features", plan="192x100,32/6x80*18,192x120*2", tree="blind")
        kw = {k: getattr(a, k) if getattr(a, k) is not None else (v if new else None) for k, v in d.items()}
        run = Run(a.dir, **kw)
        with make_pool(a.workers) as pool:
            iterate(run, pool, a.start, a.step, log=lambda s: print(s, flush=True))


if __name__ == "__main__":
    main()
