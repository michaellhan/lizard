#!/usr/bin/env python3
"""Heads-up 100bb preflop solved on flop values from flop solves at its own ranges (W20, docs/ACCURACY.md section 47).

    heavy python scripts/pf/flop_sample.py build --out FEATURES --workers 4                          # once
    heavy python scripts/pf/hu_fixed_point.py run --dir RUN --spec lizard --features FEATURES \\
        --plan 96x150+12x200,32/8x100*9,32/8x100+12x200,32/8x100*9,128x200+24x200 --workers 3

One round, from a preflop strategy:
1. the ranges it brings to each of its flop pots (scripts/pf/hu_game.py; seven pots with limps, three without);
2. each pot solved on each flop of a subset with the solver's own flop game (gto.solver.solve on the flop library's
   tree), and each hand's share of the pot read off the solved root. Every class is in every solve, the ones the range
   doesn't hold at a trace weight: a hand's value against the opponent doesn't depend on its own weight, so the hands
   that don't play this line get their value there too, and nothing is extrapolated;
3. each class's value over all 1,755 flops from the subset's (scripts/pf/flop_sample.py), with its standard error; and,
   on fewer flops and not every round, the same pots on a finer tree, whose difference class by class from the quick one's
   is added to the values (pooled over the last few rounds that measured it);
4. what either player could win by changing their play against the other's: the strategy's exploitability in the real
   game (on this flop tree), not in a model of it. It is the convergence test. Taken on the same values it is picked on, it
   counts the flop subset's noise as winnings; picked on seven eighths of the flops and paid on the other (`held`), it
   doesn't;
5. a preflop solve on those values spread over class pairs (hu_game.fit_pairs), and a step from the old strategy toward
   its solution.
A fixed point of this is an equilibrium of the whole game, preflop and postflop together.

--plan is the rounds, comma separated: FLOPS[/PARTS]xITERATIONS[+FINExITERATIONS][*TIMES]. With /PARTS the rounds take turns
over PARTS disjoint subsets of FLOPS flops each, so the steps average their noise; +FINE measures the finer tree on that
many flops (its rounds take turns over FINE_PARTS disjoint subsets). Subsets are systematic samples
(gto.flop_library.representative_flops). Every solve is written to RUN/r<round>/ as it finishes and a finished round to
RUN/round<k>.npz, so a stopped run continues where it was (and a longer plan continues a finished one). At most --workers
processes (FINE_WORKERS on the finer tree), each about 130 MB on the quick tree (bk64s32) and up to 970 MB on the finer
one (fine_tree).
"""
from __future__ import annotations

import argparse
import contextlib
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
from gto.pf_classes import CLASS_OF, CLASSES  # noqa: E402

K = H.K
PRIOR_W = H.N_IN.astype(float)
MAX_MB = 1000                     # the most a process may take
TRACE = 1e-5                      # the least weight of a class in a flop solve, against the range's heaviest class
# iterations by pot, times --iters: the deeper the stacks against the pot, the slower a solve settles
ITER_SCALE = {0: 1.5, 1: 1.0, 2: 0.8, 3: 0.6}
FINE_PARTS, FINE_KEEP = 4, 3      # the finer tree's flops: disjoint subsets taken in turn, and how many of them are pooled
FINE_WORKERS = 3                  # at most this many of its solves at once (up to 1 GB each)
FINE_MENU = "one-size"            # both trees' bet sizes there, and the least weight of a class in their ranges (against the
FINE_LEAST = 0.02                 # heaviest; a lighter one's difference is fitted on the others'): for memory, as is
FINE_MOST = 1150                  # the most combos its two ranges may hold together (the lightest classes go first)


# ------------------------------------------------------------------------------------------------------- flop values
def _save(path, **kw):
    tmp = f"{path}.{os.getpid()}.tmp.npz"
    np.savez_compressed(tmp, **kw)
    os.replace(tmp, path)


# Flop menus: the library's (None), and the preflop project's (hu_other.py): half the pot with a 3x raise, then 66% and 75%
# with no raise but all-in
MENUS = {"one-size": dict(bet_sizes={"flop": [0.5], "turn": [0.66], "river": [0.75]},
                          raise_sizes={"flop": [0.5], "turn": [], "river": []},
                          later_sizes={"bet": {"turn": [0.66], "river": [0.75]}, "raise": {"turn": [], "river": []}},
                          allin_spr=1.5)}


def tree_config(kind: str, pot: float, stack: float, rake=None, menu=None):
    """The flop solve's tree: bk<k>s<n> (the turn played by k hand buckets, the river by n buckets of strength on its cards:
    the app's quick flop model; about 110 MB), bk<k> (the river by the turn's buckets, its card unseen: it pays position
    too little), blind (the library's older tree: every turn combo, the river bet before its card is known), dealt<k>
    (the library's: every river dealt, k strength buckets a card; over 1 GB with wide ranges)."""
    from gto import flop_library as fl
    if kind.startswith("dealt"):
        cfg = fl.library_config(pot, stack)
        cfg.river_dealt = int(kind[5:])
    elif kind == "blind":
        cfg = fl.library_config()
    elif kind.startswith("bk"):
        cfg = fl.library_config()
        turn, _, river = kind[2:].partition("s")
        cfg.river_buckets, cfg.turn_buckets = int(turn), True
        if river:
            cfg.river_strength, cfg.river_strength_spr = int(river), 0.0
    else:
        raise ValueError(kind)
    for k, v in MENUS[menu].items() if menu else ():
        setattr(cfg, k, v)
    if rake:
        cfg.rake_rate, cfg.rake_cap = rake
    return cfg


def fine_tree(reach) -> str:
    """The finer tree for these ranges: the river dealt, by as many buckets a card as keep a process under 1 GB. Peaks
    measured on two-tone flops, the worst kind: 0.69 GB in 3bet pots by 16 buckets; by 8, 0.91 with 1,092 combos in the two
    ranges; by 6, 1.03 with 1,272, so `trimmed` keeps 1,150 at most."""
    n = float(H.N_IN @ (np.asarray(reach) > 0).any(0))
    return "dealt16" if n <= 900 else "dealt8" if n <= 1100 else "dealt6"


def trimmed(r: np.ndarray) -> np.ndarray:
    """The ranges (2, K) the finer tree is measured at: without the classes under FINE_LEAST of their range's heaviest, nor the
    lightest of the rest while the two ranges hold more than FINE_MOST combos."""
    r = np.where(r < FINE_LEAST, 0.0, r)
    w = r.max(0)
    n = H.N_IN @ (w > 0)
    for j in np.argsort(w, kind="stable"):
        if n <= FINE_MOST:
            break
        n -= H.N_IN[j] * (w[j] > 0)
        r[:, j] = 0.0
    return r


def floor(r: np.ndarray, trace: float = TRACE) -> np.ndarray:
    """A range on the scale a flop solve takes it: its heaviest class at 1, every class at least `trace`."""
    return np.maximum(r / max(float(r.max()), 1e-300), trace)


def by_numpy(sol) -> list:
    """core.evaluate's answers where the core doesn't run the tree (it returns None: with as many combos as buckets, say, which
    a trimmed range comes to now and then), from the numpy code it stands for."""
    s, a, b = sol.solver, *(np.asarray(r, np.float32)[None, :] for r in (sol.r0, sol.r1))
    s.sampling, was = False, s.sampling                                    # (every card, as Solver.exploitability has it)
    try:
        return [f(p) for p in (0, 1) for f in (lambda p: s._cfr(sol.root, p, a, b, update=False, use_avg=True),
                                              lambda p: s._best_response(sol.root, p, a, b))]
    finally:
        s.sampling = was


def solve_flop(job: dict) -> dict:
    """One pot on one flop: each player's (2, 1326) share of the pot with every combo, by preflop player (0 the small
    blind), on the average strategies (`avg`) and best-responding to the other's (`br`); 0 for a combo the flop blocks."""
    from gto import core
    from gto.solver import solve
    t0, c0 = time.time(), _cpu()
    pot, stack = job["pot"], job["stack"]
    cfg = tree_config(job["tree"], pot, stack, job.get("rake"), job.get("menu"))
    full = [job["reach"][1][CLASS_OF], job["reach"][0][CLASS_OF]]          # out of position first: the big blind
    res = {k: np.zeros((2, 1326), np.float32) for k in ("avg", "br")}
    if not all((FS.live_mask(job["flop"]) & (x > 0)).any() for x in full):  # (a trimmed range the flop leaves no combo of: no pair of
        return dict(res, info=np.array([0.0, _cpu() - c0, time.time() - t0, _rss(), 0.0]))          # hands to weigh a value by)
    sol = solve(list(job["flop"]), full[0], full[1], pot, stack, cfg=cfg, time_budget=1e9, max_iters=job["iters"])
    u = core.evaluate(sol.solver, [(sol.root, p, sol.r0, sol.r1, m) for p in (0, 1) for m in (core.AVG, core.BR)]) or by_numpy(sol)
    for p in (0, 1):                                                       # the solver's player p is preflop's 1 - p
        r = np.asarray((sol.r1, sol.r0)[p], float)
        m = sol.solver.compat_sum(r[None, :])[0]
        met = m > 1e-9 * r.sum()                                           # (a combo that blocks all the other's hands has no value: a
        for k, x in (("avg", u[2 * p][0]), ("br", u[2 * p + 1][0])):       # rounding error over nothing, were it divided)
            res[k][1 - p][sol.ctx.active] = np.where(met, (x.astype(float) / np.where(met, m, 1.0) + pot / 2) / pot, 0.0)
    res["info"] = np.array([sol.exploitability(), _cpu() - c0, time.time() - t0, _rss(), sol.cells / 1e6])
    return res


def _cpu():
    r = resource.getrusage(resource.RUSAGE_SELF)
    return r.ru_utime + r.ru_stime


def _rss():
    """This process's most memory so far, in MB. On Linux not ru_maxrss, which a worker starts with its parent's."""
    if sys.platform == "darwin":
        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1 << 20)
    with open("/proc/self/status") as f:
        return next(int(x.split()[1]) for x in f if x.startswith("VmHWM")) / 1024


def _work(job):
    if not os.path.exists(job["out"]):
        res = solve_flop(job)
        _save(job["out"], **res)
        if res["info"][3] > MAX_MB:                                        # (stops the run at the first one)
            raise MemoryError(f"{job['out']} took {res['info'][3]:.0f} MB, over {MAX_MB}: use fewer buckets (fine_tree)")
    return job["out"]


def pots(game: H.Game):
    """Each flop spot: (key, pot, stack behind)."""
    return [(n.key, float(sum(n.inv)), game.spec.stack + game.spec.ante - float(max(n.inv))) for n in game.flops]


def plan(text: str):
    """"192x100,32/6x80+12x200*2" -> [(192, 1, 100, 0, 0), (32, 6, 80, 12, 200), (32, 6, 80, 12, 200)]: flops, parts and
    iterations, then the finer tree's flops and iterations."""
    out = []
    for x in text.split(","):
        x, _, n = x.partition("*")
        x, _, fine = x.partition("+")
        f, _, i = x.partition("x")
        f, _, parts = f.partition("/")
        g, _, j = fine.partition("x")
        out += [(int(f), int(parts or 1), int(i), int(g or 0), int(j or (i if g else 0)))] * int(n or 1)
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

    def solve_spots(self, tag: str, prof, pool, flops, iters, tree=None, menu=None, trim=False):
        """Every pot of a strategy on every flop given: {key: [per flop results]} and the ranges (solved `trimmed`, if
        `trim`)."""
        from gto import flop_library as fl
        tree = tree or self.kw["tree"]
        at = self.game.reaches(prof)
        d = os.path.join(self.dir, tag)
        os.makedirs(d, exist_ok=True)
        jobs, rng = [], {}
        raises = {n.key: n.raises for n in self.game.flops}
        for key, pot, stack in pots(self.game):
            rng[key] = np.stack([floor(at[key][p]) for p in (0, 1)])
            for f in flops:
                reach = trimmed(rng[key]) if trim else rng[key]
                jobs.append(dict(key=key, flop=f, pot=pot, stack=stack, reach=reach, rake=self.spec.rake,
                                 tree=fine_tree(reach) if tree == "fine" else tree, menu=menu or self.spec.flop_menu,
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


def tree_delta(sample, coarse, fine, rng):
    """What a finer tree pays each class more than the quick one on each flop, as sums to divide: {key: (num, den)}, each
    (2, flops, K), by the opponent's weight in hands that fit beside the class's on the flop. Both were solved on the
    `trimmed` ranges: 0 over 0 for the classes those leave out."""
    out = {}
    for key in fine:
        r = trimmed(rng[key])
        num, den = np.zeros((2, len(sample), K)), np.zeros((2, len(sample), K))
        for i, f in enumerate(sample):
            C = FS.meet(f)
            for p in (0, 1):
                m = (C @ r[1 - p].astype(np.float32)).astype(float) * (r[p] > 0)[CLASS_OF]
                d = fine[key][i]["avg"][p].astype(float) - coarse[key][i]["avg"][p]
                num[p, i] = np.bincount(CLASS_OF, weights=m * d, minlength=K)
                den[p, i] = np.bincount(CLASS_OF, weights=m, minlength=K)
        out[key] = (num, den)
    return out


def _features() -> np.ndarray:
    """What a class's difference between two trees is fitted on where it wasn't measured: pair, suited, how connected, how
    high, and those together."""
    r = [["23456789TJQKA".index(x) for x in c[:2]] for c in CLASSES]
    pair = np.array([a == b for a, b in r], float)
    suited = np.array([c.endswith("s") for c in CLASSES], float)
    near = np.array([max(0, 5 - abs(a - b)) / 4 for a, b in r]) * (1 - pair)
    high, low = (np.array([f(a, b) for a, b in r]) / 12 for f in (max, min))
    return np.stack([np.ones(K), high, low, high * low, pair, pair * high, suited, near, suited * near], 1)


def delta_of(num, den):
    """tree_delta's sums over some flops -> each class's difference, (2, K); a class they never held gets the value a line
    through the measured ones' features gives it."""
    num, den = num.sum(1), den.sum(1)
    d, X = np.zeros((2, K)), _features()
    for p in (0, 1):
        on = den[p] > 0
        if not on.any():
            continue
        d[p, on] = num[p, on] / den[p, on]
        w = np.sqrt(PRIOR_W[on])[:, None]
        A = X[on] * w
        c = np.linalg.solve(A.T @ A + 1e-3 * w.T @ w * np.eye(X.shape[1]) / K, A.T @ (d[p, on, None] * w))[:, 0]
        d[p, ~on] = np.clip(X[~on] @ c, d[p, on].min(), d[p, on].max())
    return d


def add_delta(vals, delta):
    """The finer tree's differences (tree_delta's sums, maybe pooled over rounds) added to the quick tree's values."""
    for key, (num, den) in delta.items():
        v, n = vals[key], num.shape[1]
        d = v["delta"] = delta_of(num, den)
        v["avg"], v["br"], v["fnum"], v["fden"] = v["avg"] + d, v["br"] + d, num, den
        r, on = num - den * d[:, None, :], den.sum(1) > 0
        se = np.sqrt((r ** 2).sum(1) * n / max(n - 1, 1)) / np.maximum(den.sum(1), 1e-300)
        v["se"] = np.hypot(v["se"], np.where(on, se, np.stack([np.std(x[o]) if o.any() else 0.0 for x, o in zip(d, on)])[:, None]))
    return vals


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
    """The values some of the flops alone give: `keep` picks them by their number (a function of an index array giving a
    mask), the quick tree's and the finer one's alike."""
    out = {}
    for k, v in vals.items():
        F = v["resid"].shape[1]
        on = keep(np.arange(F))
        out[k] = v["avg"] + v["resid"][:, on].sum(1) * F / on.sum()
        if "fnum" in v:
            f = keep(np.arange(v["fnum"].shape[1]))
            out[k] = out[k] + delta_of(v["fnum"][:, f], v["fden"][:, f]) - delta_of(v["fnum"], v["fden"])
    return out


def held_out_gains(game, prof, vals, folds: int = 8):
    """Each player's winnings from a reply picked on the other folds' flops and paid on one fold's, the folds' mean and
    its standard error, mbb a hand: (gain, se) per player."""
    folds = min([folds] + [v[x].shape[1] for v in vals.values() for x in ("resid", "fnum") if x in v])
    out = []
    for p in (0, 1):
        g = []
        for q in range(folds):
            reply = game.best_reply(prof, p, subset_values(vals, lambda i: i % folds != q))
            pay = subset_values(vals, lambda i: i % folds == q)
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
    if len(l) == 3:                                                        # (over a limp and a raise: all-in next)
        sizes += (("jam_frac", l[1] * o[2] / o[1] / spec.stack - 0.01),)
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


def lz4_pairs(game: H.Game, e) -> dict:
    """lz4's flop shares by class pair, {flop key: (S0, S1)}, read off the engine's game `e` (lz4_profile's): of the whole
    pot, so after the rake the engine takes off it."""
    by_inv = {tuple(np.round(n.inv, 6)): n.key for n in game.flops}
    m, out = e._model(round(game.spec.stack + game.spec.ante, 1)), {}
    for nd in e.nodes_all:
        if nd.kind == "show" and not nd.allin:
            a = 0 if nd.n_raises == 0 else nd.aggressor
            key = getattr(m, "limp_key", (1, True)) if nd.n_raises == 0 else (min(nd.n_raises, 3), a == 0)
            S = m.share(tuple(key) + (e.positions[a], e.positions[1 - a]))
            pot = float(sum(nd.inv))
            left = e._pe(pot, game.spec.stack + game.spec.ante - float(max(nd.inv))) / pot
            out[by_inv[tuple(np.round(nd.inv, 6))]] = tuple(left * x for x in ((S, 1 - S.T) if a == 0 else (1 - S.T, S)))
    return out


def evaluate(run: Run, prof, sample, solved, rng, delta=None):
    """The values at a strategy's own ranges (with the finer tree's differences, if any) and what they say of it."""
    vals = flop_values(run.feat, sample, solved, rng)
    quick = {k: v["avg"] for k, v in vals.items()}
    add_delta(vals, delta or {})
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
    if delta:
        st.update(fine_flops=next(iter(delta.values()))[0].shape[1], gain_quick=[1000 * x for x in g.gains(prof, quick)],
                  fine_shift={k: [float(_over(rng[k], p) @ v["delta"][p]) for p in (0, 1)] for k, v in vals.items()})
    return avg, vals, st


def _over(r, p):
    """How a pot's deals spread over player p's classes, ranges r (2, K)."""
    w = H.N_IN * r[p] * (H.DEAL * r[1 - p][None, :]).sum(1)
    return w / w.sum()


def step_size(k: int, first: float = 0.5) -> float:
    """Round k's step: `first` for a dozen rounds, which forgets the start, then 4 / (k - 4), which averages what the
    later rounds' solutions swing between (and their flops' noise). Full steps don't settle: a flop pot's values move
    against a range that grows, which the pair model doesn't know, so its solution overshoots."""
    return min(first, 4.0 / max(k - 4, 1))


def iterate(run: Run, pool, start: str, step: float, log=print):
    """The plan's rounds, continuing from what is on disk."""
    path = lambda k: os.path.join(run.dir, f"round{k}.npz")                # noqa: E731
    hist, deltas, k = [], [], 0                                          # deltas: the finer tree's, round by round
    while os.path.exists(path(k)):
        with np.load(path(k)) as z:
            hist.append(json.loads(str(z["stats"])))
            if hist[-1].get("fine"):
                deltas.append({n[6:]: (z[n].astype(float), z["fden0" + n[5:]].astype(float)) for n in z.files
                               if n.startswith("fnum0:")})
        k += 1
    if k:
        with np.load(path(k - 1)) as z:
            prof = {n[5:]: z[n] for n in z.files if n.startswith("next:")}
    else:
        prof = start_profile(run.spec, start)
    for k, (nf, parts, iters, fine, fine_iters) in list(enumerate(plan(run.kw["plan"])))[k:]:
        t0, c0 = time.time(), _cpu()
        sample = sample_of(nf, parts, k) if run.solver is None else run.feat.flops
        solved, rng = run.solve_spots(f"r{k}", prof, pool, sample, iters)
        here = None
        if fine:
            fs = sample_of(fine, FINE_PARTS, len(deltas)) if run.solver is None else run.feat.flops
            quick, _ = run.solve_spots(f"r{k}-quick", prof, pool, fs, fine_iters, None, FINE_MENU, True)
            with fresh_pool(min(run.kw["workers"], FINE_WORKERS)) if pool is not None else contextlib.nullcontext() as big:
                finer, _ = run.solve_spots(f"r{k}-fine", prof, big, fs, fine_iters, "fine", FINE_MENU, True)
            top = max(float(s["info"][3]) for x in finer.values() for s in x if "info" in s)
            log(f"  r{k}: {fine} flops on the finer tree, {sum(float(s['info'][1]) for x in finer.values() for s in x):.0f}"
                f" cpu s, at most {top:.0f} MB")
            here = tree_delta(fs, quick, finer, rng)
            deltas.append(here)
        pooled = {key: tuple(np.concatenate([d[key][i] for d in deltas[-FINE_KEEP:]], 1) for i in (0, 1))
                  for key in (deltas[-1] if deltas else ())}
        avg, vals, st = evaluate(run, prof, sample, solved, rng, pooled)
        st["fine"] = fine
        hist.append(st)
        a = step_size(k, step)
        target = run.game.solve({key: H.fit_pairs(avg[key], rng[key]) for key in avg}, 2000)
        nxt = run.game.mix(prof, target, a)
        st.update(step=a, round=k, tree=run.kw["tree"], iters=iters, wall=time.time() - t0, cpu_main=_cpu() - c0,
                  target=H.frequencies(run.game, target),
                  moved=H.distance(run.game, nxt, prof), to_target=H.distance(run.game, target, prof))
        _save(path(k), stats=np.array(json.dumps(st)), **{f"prof:{n}": x for n, x in prof.items()},
              **{f"next:{n}": x for n, x in nxt.items()}, **{f"range:{n}": x for n, x in rng.items()},
              **{f"{w}:{n}": v[w].astype(np.float32 if w in ("resid", "fnum", "fden") else float) for n, v in vals.items()
                 for w in ("avg", "br", "se", "resid", "fnum", "fden", "delta") if w in v},
              **{f"fnum0:{n}": v[0].astype(np.float32) for n, v in (here or {}).items()},
              **{f"fden0:{n}": v[1].astype(np.float32) for n, v in (here or {}).items()})
        log(f"round {k}: {len(sample)} flops{f' + {fine} fine' if fine else ''}; loses {st['gain'][0]:.1f} + {st['gain'][1]:.1f} mbb/hand, held out "
            f"{st['held'][0]:.1f} +- {st['held_se'][0]:.1f} + {st['held'][1]:.1f} +- {st['held_se'][1]:.1f} "
            f"(with postflop {st['gain_post'][0]:.1f} + {st['gain_post'][1]:.1f}); value {st['value'][0]:+.4f}; step {a:.3g}; "
            f"SB f/c/r {' '.join(f'{x:.1f}' for x in st['freq'][''])}; BB vs raise "
            f"{' '.join(f'{x:.1f}' for x in next(v for q, v in st['freq'].items() if q.startswith('r')))}; "
            f"cpu {st['cpu']:.0f} + {st['cpu_main']:.0f}s, {st['rss']:.0f} MB, {st['wall']:.0f}s")
        prof = nxt
    return hist


def history(d: str) -> list:
    """A run round by round: what each seat could win (in sample, and held out with its error), each decision's totals and
    how far the largest of them moved from the round before, in points."""
    out, k, last = [], 0, None
    while os.path.exists(os.path.join(d, f"round{k}.npz")):
        with np.load(os.path.join(d, f"round{k}.npz")) as z:
            st = json.loads(str(z["stats"]))
        out.append(dict({x: st.get(x) for x in ("flops", "fine", "gain", "held", "held_se", "value", "step", "cpu")}, round=k,
                        freq=st["freq"], moved={} if last is None else {
                            q: max(abs(a - b) for a, b in zip(v, last[q])) for q, v in st["freq"].items()}))
        last, k = st["freq"], k + 1
    return out


def load_round(d: str, k: int = -1):
    ks = sorted(int(f[5:-4]) for f in os.listdir(d) if f.startswith("round") and f.endswith(".npz"))
    k = ks[k] if k < 0 else k
    out = {"prof": {}, "avg": {}, "resid": {}, "range": {}, "round": k}
    with np.load(os.path.join(d, f"round{k}.npz")) as z:
        for n in z.files:
            if n == "stats":
                out["stats"] = json.loads(str(z[n]))
            else:
                a, b = n.split(":", 1)
                out.setdefault(a, {})[b] = z[n]
    return out


def compare_lz4(game: H.Game, fp: dict, start: dict) -> dict:
    """lz4 against a fixed point: `fp` the last round, `start` the round that solved the flops at lz4's own ranges.

    - `alone`: what lz4's strategy can be beaten for, mbb a hand per seat, on the flops solved at its own ranges (in
      sample, and picked and paid on different flops).
    - `pots`: in each flop pot at lz4's ranges, each seat's share of the pot as lz4 values it and as solved, and how far
      the two are class by class (RMS over the range).
    - `against`: what lz4's strategy gives up against the fixed point's, seat by seat. The opponent's play is fixed there,
      so each hand's flop values are the solved ones whatever range lz4 brings.
    - per decision: the two strategies' frequencies and distance, and for every hand and play either strategy makes a
      tenth of the time or more, how far lz4's EV loss is from the fixed point's (bb, and as % of the pot beside the
      app's noise allowance, 4 + 2.75 ln(pot) %)."""
    lz, e = lz4_profile(game.spec)
    pairs = lz4_pairs(game, e)
    prof, share = fp["prof"], fp["avg"]
    st = start["stats"]
    out = {"alone": {k: st[k] for k in ("gain", "held", "held_se", "gain_post", "flops")},
           "fixed": {k: fp["stats"][k] for k in ("gain", "held", "held_se", "gain_post", "flops", "value")},
           "value_lz4_model": [game.value(lz, p, pairs=pairs) for p in (0, 1)], "decisions": {}}
    out["pots"] = {}
    for key, r in start.get("range", {}).items():
        o = out["pots"][key] = {}
        for p in (0, 1):
            model, solved = H.at_ranges(pairs[key][p], r[1 - p]), start["avg"][key][p]
            w = _over(r, p)
            o[H.SEATS[p]] = dict(lz4=float(w @ model / w.sum()), solved=float(w @ solved / w.sum()),
                                 by_class=float(np.sqrt(w @ (model - solved) ** 2 / w.sum())))
    against = []
    for p in (0, 1):
        mine = {n.key: (lz if n.player == p else prof)[n.key] for n in game.decs}
        against.append(1000 * (game.value(prof, p, share) - game.value(mine, p, share)))
    out["against"] = against
    fa, fb, dist = H.frequencies(game, lz), H.frequencies(game, prof), H.distance(game, lz, prof)
    qa, qb = game.action_evs(lz, pairs=pairs), game.action_evs(prof, share)
    w = H.arrival(game, prof)
    for n in game.decs:
        la, lb = (np.nanmax(q[n.key], 0) - q[n.key] for q in (qa, qb))
        ok = np.isfinite(la) & np.isfinite(lb) & (np.maximum(lz[n.key], prof[n.key]) >= 0.1)
        ww = np.where(ok, w[n.key][None, :], 0.0)
        ww = ww / max(ww.sum(), 1e-300)
        d = np.where(ok, la - lb, 0.0)
        pot = sum(n.inv)
        noise = (4 + 2.75 * np.log(pot)) / 100 * pot
        order = np.argsort(np.abs(d).ravel())
        cum = np.cumsum(ww.ravel()[order])
        out["decisions"][n.key] = {
            "seat": H.SEATS[n.player], "actions": n.names, "pot": pot, "arrives": float(w[n.key].sum()),
            "lz4": fa[n.key], "fixed": fb[n.key], "distance": dist[n.key],
            "loses_bb": float((w[n.key] * np.nan_to_num((lz[n.key] * lb).sum(0))).sum() / max(w[n.key].sum(), 1e-300)),
            "ev_loss_error_bb": float((ww * np.abs(d)).sum()), "signed_bb": float((ww * d).sum()),
            "p90_bb": float(np.abs(d).ravel()[order][np.searchsorted(cum, 0.9)]), "noise_bb": float(noise),
            "over_noise": float((ww * (np.abs(d) > noise)).sum()),
            # plays the solved values make the best, called worse than the noise allows by lz4, and the reverse
            "wrongly_marked": float((ww * ((lb <= 0.02 * pot) & (la > noise))).sum()),
            "wrongly_passed": float((ww * ((lb > noise) & (la <= 0.02 * pot))).sum())}
    tot = {k: v["arrives"] for k, v in out["decisions"].items()}
    for x in ("distance", "ev_loss_error_bb", "over_noise", "wrongly_marked", "wrongly_passed"):
        out[x] = sum(tot[k] * v[x] for k, v in out["decisions"].items()) / sum(tot.values())
    return out


def leftover(game: H.Game, rnd: dict, z: float = 2.0) -> dict:
    """What a round's strategy still loses before the flop, split by whether the values can tell: each play's loss against
    the hand's best, beside the standard error of that difference (the flop values' errors carried to the decision, the
    pots' errors independent). Per seat, mbb a hand: `within` z errors, `beyond`; and `plays_beyond`, how much of the time a
    decision's play loses more than z errors (percent), with the mean loss of those in bb."""
    prof, share, se = rnd["prof"], rnd["avg"], rnd["se"]
    qs, w, out = game.action_evs(prof, share), H.arrival(game, prof), {}
    none = {k: np.zeros((2, K)) for k in share}
    reach = game.reaches(prof)
    for p in (0, 1):
        base = game.cfvs(prof, p, none, reach=reach)
        unit = {k: game.cfvs(prof, p, dict(none, **{k: np.ones((2, K))}), reach=reach) for k in share}
        tot = dict(within=0.0, beyond=0.0)
        plays, lost, seen = 0.0, 0.0, 0.0
        for n in game.decs:
            if n.player != p:
                continue
            mass = np.maximum((H.DEAL * reach[n.key][1 - p][None, :]).sum(1), 1e-300)
            q = np.nan_to_num(qs[n.key])
            best = q.argmax(0)
            coef = {k: np.array([unit[k][f"{n.key}|{a}"] - base[f"{n.key}|{a}"] for a in range(len(q))]) / mass for k in unit}
            var = sum(((c - c[best, np.arange(K)]) * se[k][p]) ** 2 for k, c in coef.items())
            loss, mix = q.max(0) - q, w[n.key] * prof[n.key]
            over = loss > z * np.sqrt(var) + 1e-9
            tot["beyond"] += 1000 * float((mix * loss * over).sum())
            tot["within"] += 1000 * float((mix * loss * ~over).sum())
            plays, lost, seen = plays + (mix * over).sum(), lost + (mix * loss * over).sum(), seen + mix.sum()
        out[H.SEATS[p]] = dict(tot, plays_beyond=float(100 * plays / seen), mean_bb=float(lost / max(plays, 1e-300)))
    return out


def transfer(game: H.Game, a: dict, b: dict) -> dict:
    """What moving flop values to other ranges costs: round a's values, spread over class pairs (what lz5 did with the
    library's), read at round b's ranges, beside the values solved there. Per pot and seat: how far off by class (RMS over
    b's range), and the whole range's share, predicted and solved. And what it costs before the flop: `reply`, what each
    seat's best reply picked on the predicted values gives up on the solved ones against b's strategy, mbb a hand."""
    out, guess = {"pots": {}}, {}
    for key, r in b["range"].items():
        S = H.fit_pairs(a["avg"][key], a["range"][key])
        guess[key] = np.stack([H.at_ranges(S[p], r[1 - p]) for p in (0, 1)])
        o = out["pots"][key] = {}
        for p in (0, 1):
            w = _over(r, p)
            x, y = guess[key][p], b["avg"][key][p]
            o[H.SEATS[p]] = dict(predicted=float(w @ x / w.sum()), solved=float(w @ y / w.sum()),
                                 by_class=float(np.sqrt(w @ (x - y) ** 2 / w.sum())))
    out["reply"] = [1000 * (game.value(b["prof"], p, b["avg"], br=True)
                            - game.value(game.best_reply(b["prof"], p, guess), p, b["avg"])) for p in (0, 1)]
    return out


def one_step(game: H.Game, start: dict, fp: dict, iters: int = 2000) -> dict:
    """lz5's recipe heads-up: flop values solved at ranges the preflop solve didn't make (`start`'s: lz4's, where lz5 had
    the charts'), spread over class pairs, and one preflop solve on them, not repeated. Its frequencies, how far it is from
    the fixed point `fp`, and what each seat gives up playing it against the fixed point's strategy, mbb a hand."""
    one = game.solve({k: H.fit_pairs(start["avg"][k], start["range"][k]) for k in start["avg"]}, iters)
    lost = []
    for p in (0, 1):
        mine = {n.key: (one if n.player == p else fp["prof"])[n.key] for n in game.decs}
        lost.append(1000 * (game.value(fp["prof"], p, fp["avg"]) - game.value(mine, p, fp["avg"])))
    return dict(frequencies=H.frequencies(game, one), distance=H.distance(game, one, fp["prof"]), against=lost)


def halves(game: H.Game, rnd: dict, iters: int = 2000) -> dict:
    """What a round's flop subset leaves open: its flops split in two disjoint halves, each half's values solved before
    the flop on their own.

    - `cross`: what the strategy solved on one half loses, per seat, on the other half's values at the same ranges less
      what it loses on its own (about nothing), mbb a hand: the price of the noise in the halves;
    - `distance`: how far the two halves' strategies are, points, by decision, and `frequencies` each half's;
    - `ev_bb`: by decision, how much the two halves differ on a hand's EV loss for a play (mean over the plays the round's
      strategy makes a tenth of the time or more, bb). The whole subset's own error is about half of it."""
    F = next(iter(rnd["resid"].values())).shape[1]
    vals = {k: {x: rnd[x][k].astype(float) for x in ("avg", "resid", "fnum", "fden") if k in rnd.get(x, {})}
            for k in rnd["avg"]}
    half = [subset_values(vals, lambda i: i % 2 == h) for h in (0, 1)]
    pairs = [{k: H.fit_pairs(v[k], rnd["range"][k]) for k in v} for v in half]
    sol = [game.solve(m, iters) for m in pairs]
    out = dict(flops=F // 2, frequencies=[H.frequencies(game, s) for s in sol], distance=H.distance(game, *sol))
    out["cross"] = [[1000 * x for x in game.gains(sol[h], pairs=pairs[1 - h])] for h in (0, 1)]
    q = [game.action_evs(rnd["prof"], v) for v in half]
    w = H.arrival(game, rnd["prof"])
    out["ev_bb"] = {}
    for n in game.decs:
        la, lb = (np.nanmax(x[n.key], 0) - x[n.key] for x in q)
        ok = np.isfinite(la) & np.isfinite(lb) & (rnd["prof"][n.key] >= 0.1)
        ww = np.where(ok, w[n.key][None, :], 0.0)
        out["ev_bb"][n.key] = float((ww * np.abs(np.where(ok, la - lb, 0.0))).sum() / max(ww.sum(), 1e-300))
    return out


def make_pool(workers: int, tasks: int = 12):
    import multiprocessing as mp
    return mp.get_context("spawn").Pool(workers, maxtasksperchild=tasks)


def fresh_pool(workers: int):
    """For solves near the memory a process may take: a process each."""
    return make_pool(workers, 1)


def _report(out: dict, path=None):
    text = json.dumps(out, indent=1)
    if path:
        with open(path, "w") as f:
            f.write(text)
    print(text, flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--dir", required=True)
    r.add_argument("--spec", choices=sorted(H.SPECS))
    r.add_argument("--features")
    r.add_argument("--plan", help="the rounds: see above")
    r.add_argument("--tree", help="the quick tree, on every flop (bk64s32)")
    r.add_argument("--start", default="lz4", help="lz4, equity, or a round's .npz")
    r.add_argument("--step", type=float, default=0.5)
    r.add_argument("--workers", type=int, default=3)
    r = sub.add_parser("compare", help="lz4 and the published solutions against a run's last round")
    r.add_argument("--dir", required=True)
    r.add_argument("--round", type=int, default=-1)
    r.add_argument("--out")
    r = sub.add_parser("history", help="a run round by round: gains, totals and how far they moved")
    r.add_argument("--dir", required=True)
    r = sub.add_parser("halves", help="a round's flops in two disjoint halves: what the subset leaves open")
    r.add_argument("--dir", required=True)
    r.add_argument("--round", type=int, default=-1)
    r.add_argument("--out")
    a = ap.parse_args()
    if a.cmd == "compare":
        import hu_refs as R
        fp = load_round(a.dir, a.round)
        with open(os.path.join(a.dir, "run.json")) as f:
            game = H.Game(H.SPECS[json.load(f)["spec"]])
        out = compare_lz4(game, fp, load_round(a.dir, 0))
        out["leftover"] = leftover(game, fp)
        out["transfer"] = transfer(game, load_round(a.dir, 0), fp)
        out["one_step"] = one_step(game, load_round(a.dir, 0), fp)
        out["refs"] = {k: {"fixed": R.compare(H.frequencies(game, fp["prof"]), r),
                           "one_step": R.compare(out["one_step"]["frequencies"], r),
                           "lz4": R.compare(H.frequencies(game, lz4_profile(game.spec)[0]), r)}
                       for k, r in R.REFS.items() if r["spec"] == game.spec.name}
        _report(out, a.out)
    if a.cmd == "history":
        for h in history(a.dir):
            print(f"{h['round']:3d} {h['flops']:4d} flops  held out {h['held'][0]:6.1f} +- {h['held_se'][0]:4.1f} "
                  f"{h['held'][1]:6.1f} +- {h['held_se'][1]:4.1f}  step {h['step']:.2f}  largest move "
                  f"{max(h['moved'].values(), default=0.0):5.1f}: "
                  + "  ".join(f"{q or 'first in'} {x:.1f}" for q, x in h["moved"].items()))
    if a.cmd == "halves":
        with open(os.path.join(a.dir, "run.json")) as f:
            game = H.Game(H.SPECS[json.load(f)["spec"]])
        _report(halves(game, load_round(a.dir, a.round)), a.out)
    if a.cmd == "run":
        new = not os.path.exists(os.path.join(a.dir, "run.json"))
        d = dict(spec="lizard", features="features", tree="bk64s32",
                 plan="96x150+12x200,32/8x100*9,32/8x100+12x200,32/8x100*9,128x200+24x200")
        kw = {k: getattr(a, k) if getattr(a, k) is not None else (v if new else None) for k, v in d.items()}
        kw["workers"] = a.workers
        run = Run(a.dir, **kw)
        with make_pool(a.workers) as pool:
            iterate(run, pool, a.start, a.step, log=lambda s: print(s, flush=True))


if __name__ == "__main__":
    main()
