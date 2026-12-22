"""Three-way flops solved at a preflop solve's own ranges, in place of the formula lz4 and lz6 pay them by (docs/ACCURACY.md 47.10).

The formula (gto/pf_game.py: a hand's equity against each opponent multiplied, times a fixed factor for the seat) knows nothing of how
strong the caller's range is. Here the commonest three-way pots are solved with the 3-player solver (gto/multiway_solver.py: 16 hand
buckets on the later streets, 33% and 75% on the flop, one size after, the game's rake) and each hand's share of the pot is what its
class wins over the flops.

  python scripts/pf/three_way_flops.py measure --dir RUN --round 38 --flops 192 --out DIR --workers 32
      the pots at that round's ranges: each seat's equity, solved share and the formula's (resumable)
  python scripts/pf/three_way_flops.py run --dir NEW --from RUN --base DIR --features FEATURES --workers 32 --cores 32 --dollars 9
      pot_fixed_point.py's rounds gone on with after RUN's last, these pots solved at each round's ranges too: on a quarter of the
      flops in turn, as the change from the same flops of `measure`'s, half of the way from the last round's

Memory: about 0.45 GB a process. Long: on Modal (scripts/cloud/lizard-cloud), not on a Mac."""
from __future__ import annotations

import argparse
import os
import shutil
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..", "..")
for _p in (HERE, os.path.join(ROOT, "solver", "scripts"), os.path.join(ROOT, "solver"), ROOT):
    if _p not in sys.path:
        sys.path.insert(0, _p)
import gto.native  # noqa: E402,F401
import numpy as np  # noqa: E402

import pot_fixed_point as P  # noqa: E402
from gto.pf_classes import CLASS_OF  # noqa: E402

K = P.K
EVERY = 5e-4                    # every hand is in every range with at least this weight, so each class has a value
# the pots solved: the opener, the caller, and the big blind behind them (87% of the three-way flops of lz6's 38th round)
POTS = [f"{o} raise 2.5, {c} call, BB call" for o, c in (("UTG", "BTN"), ("UTG", "SB"), ("UTG", "CO"), ("UTG", "HJ"), ("HJ", "BTN"),
                                                        ("CO", "BTN"), ("BTN", "SB"), ("HJ", "SB"), ("CO", "SB"), ("HJ", "CO"))]
PARTS = 4                       # a round solves one flop in this many of `measure`'s
MORE = (",32-12-8/384x100+12-4-2x250,32-12-8/384x100*5"         # AT_HALF rounds, then the averaging ones
        ",96-24-8/384x100*7,96-24-8/384x100+12-4-2x250,96-24-8/384x100*6,96-24-8/newx200+24-8-4x250")
AT_HALF = 6


# ---------------------------------------------------------------------------------------------------- one flop
def solve(job: dict) -> str:
    """A pot on one flop: per seat (postflop order) and class, the pot shares won (`num`) and equity (`eq`), both weighted by the
    opponents' hands that fit (`den`). `job`: reach (3, K) as weights a hand, pot, stack, flop, rake, out, and test sizes."""
    if os.path.exists(job["out"]):
        return job["out"]
    from gto.multiway_solver import MultiwaySolver, MWConfig, showdown_equities
    t0, pot = time.time(), float(job["pot"])
    rate, cap = job["rake"] or (0.0, None)
    rs = [np.maximum(w[CLASS_OF], EVERY) for w in job["reach"]]
    s = MultiwaySolver(tuple(job["flop"]), rs, pot, float(job["stack"]), cfg=MWConfig(
        later="buckets", buckets=job.get("buckets", 16), bucket_river_step=job.get("river_step", 1),
        bet={"flop": job.get("bets", [0.33, 0.75]), "turn": 0.66, "river": 0.75}, rake_rate=rate, rake_cap=cap))
    while s.iters < job.get("iters", 300):
        s.run(iters=50)
        gap = 100 * float(np.mean(s.br_gains())) / pot
        if gap < job.get("target", 0.3):
            break
    won = hand_values(s)
    act = s.hands.active
    cls, eq = np.asarray(CLASS_OF)[act], showdown_equities(tuple(job["flop"]), rs)
    out = {n: np.zeros((3, K)) for n in ("num", "den", "eq")}
    for p in range(3):
        q, r = [x for x in range(3) if x != p]
        m = np.asarray(s._mass_exact(s.root.bd, s.reach0, q, r), float).reshape(-1)
        e = np.asarray(eq[p], float)
        for n, x in (("num", won[p] / pot), ("den", m), ("eq", m * (e[act] if len(e) != len(act) else e))):
            out[n][p] = np.bincount(cls, weights=x, minlength=K)
    P.F._save(job["out"], info=np.array([s.iters, gap, time.time() - t0]), **out)
    return job["out"]


def hand_values(s) -> np.ndarray:
    """(3, hands): each hand's chips won from the flop on, weighted by the opponents' hands that fit, on the average strategies."""
    if s._core() is not None:
        from gto.mwcore import EV
        v = [s._core_eval(s.root, EV, p, s.reach0[:, 0, :]) for p in range(3)]
        if all(x is not None for x in v):
            return np.array([np.asarray(x, float).reshape(-1) for x in v])
    return np.array([np.asarray(x[0], float) for x in s._pass(s.reach0, "avg")])


def shares(paths: list, what: str = "num") -> np.ndarray:
    """(3, K): each class's share of the pot over these flops (`what`="eq": its equity)."""
    num = den = 0.0
    for f in paths:
        with np.load(f) as z:
            num, den = num + z[what], den + z["den"]
    return num / np.maximum(den, 1e-300)


# --------------------------------------------------------------------------------------------- the preflop game
class ThreeGame(P.V.PotGame):
    """PotGame with some three-way flops paid by the formula's shares plus what the solves found on top of them."""

    _add: tuple = ()
    _mass3 = None

    def set_three(self, add):
        """`add`: [(node, seats, (3, K) of the pot)], or nothing for the formula alone."""
        self._add = tuple(add or ())

    def _masses(self, reach):
        self._mass3 = super()._masses(reach)
        return self._mass3

    def _term_values(self, reach, V):
        super()._term_values(reach, V)
        for k, seats, d in self._add:
            pot = float(np.sum(self.nodes_all[k].inv))
            for i, q in enumerate(seats):
                V[k, q] += pot * d[i] * np.delete(self._mass3[k], q, 0).prod(0)


def three_game(g) -> ThreeGame:
    g.__class__ = ThreeGame
    return g


def pot_of(g, line: str):
    """(its node, the seats in postflop order)."""
    for k in g.terms:
        nd = g.nodes_all[k]
        if len(nd.active) == 3 and not nd.allin and P.line_of(nd) == line:
            return int(k), sorted(nd.active, key=lambda q: g.post_rank[q])
    raise KeyError(line)


def formula(g, s: np.ndarray, k: int, seats: list):
    """What the formula gives each class of the pot at the play `s`, and the ranges there as weights a hand (1 the heaviest)."""
    g.set_three(None)
    reach = g._down(s)
    m, x = g._masses(reach), np.zeros((g.N + 1, g.n, K))
    with np.errstate(all="ignore"):
        g._term_values(reach, x)
        inv = np.asarray(g.nodes_all[k].inv, float)
        got = np.stack([(x[k, q] / np.delete(m[k], q, 0).prod(0) + inv[q]) / inv.sum() for q in seats])
    w = reach[k, seats] / P.H.PRIOR
    return got, w / np.maximum(w.max(1, keepdims=True), 1e-300)


def jobs_at(g, s, flops: list, at: list, d: str, **kw) -> list:
    os.makedirs(d, exist_ok=True)
    out = []
    for i, line in enumerate(POTS):
        k, seats = pot_of(g, line)
        inv = np.asarray(g.nodes_all[k].inv, float)
        reach = formula(g, s, k, seats)[1]
        out += [dict(kw, reach=reach, pot=inv.sum(), stack=float(g.stacks[0]) - inv.max(), rake=g.rake, flop=flops[j],
                     out=os.path.join(d, f"{i}_{j}.npz")) for j in at]
    return out


def flops_of(n: int) -> list:
    from gto import flop_library as fl
    return fl.representative_flops(n)


def over_formula(g, s, base: str, n: int, new=None, at=()) -> list:
    """set_three's list: the solved shares less the formula's at `s`. `base`: `measure`'s solves on n flops; `new`: a folder of this
    play's on the flops `at`, taken as the change from the same flops of `base`'s."""
    out = []
    for i, line in enumerate(POTS):
        k, seats = pot_of(g, line)
        f = lambda d, js: shares([os.path.join(d, f"{i}_{j}.npz") for j in js])     # noqa: E731
        got = f(base, range(n))
        if new is not None:
            got = got + f(new, at) - f(base, at)
        out.append((k, seats, got - formula(g, s, k, seats)[0]))
    return out


# -------------------------------------------------------------------------------------------------- the commands
def measure(g, s, d: str, n: int, pool=None, log=print) -> list:
    """Solve the pots at the play `s` and tell each seat's equity, share and the formula's, each over the seat's range."""
    todo = jobs_at(g, s, flops_of(n), list(range(n)), d)
    for i, _ in enumerate(pool.imap_unordered(solve, todo) if pool else map(solve, todo), 1):
        if i % 100 == 0:
            log(f"  {i}/{len(todo)}")
    out = []
    for i, line in enumerate(POTS):
        k, seats = pot_of(g, line)
        model, w = formula(g, s, k, seats)
        files = [os.path.join(d, f"{i}_{j}.npz") for j in range(n)]
        den = sum(np.load(f)["den"] for f in files) * w
        over = lambda x: ((den * x).sum(1) / den.sum(1))                            # noqa: E731
        got, eq, half = over(shares(files)), over(shares(files, "eq")), [over(shares(files[q::2])) for q in (0, 1)]
        out.append(dict(line=line, seats=[g.positions[q] for q in seats], equity=eq.tolist(), solved=got.tolist(),
                        formula=over(model).tolist(), se=(np.abs(half[0] - half[1]) / 2).tolist()))
        log(f"{line}: " + ", ".join(f"{g.positions[q]} equity {eq[j]:.3f} solved {got[j]:.3f} formula {out[-1]['formula'][j]:.3f}"
                                    for j, q in enumerate(seats)))
    return out


def go_on(run, first: int, base: str, n: int, pool, meter=None, log=print):
    """P.iterate from round `first`, these pots solved at each round's ranges as well. The step starts again at a half, for AT_HALF
    rounds, and then falls as 4 / (rounds + 6): at a half the rounds' own noise isn't averaged and what the play loses grows."""
    g, step, evaluate = three_game(run.g), P.F.step_size, P.evaluate
    path = lambda k: os.path.join(run.dir, f"three{k}.npz")                        # noqa: E731

    def with_three(g_, s, vals, last=None):
        k = P.rounds_of(run)
        d, at, t0 = os.path.join(run.dir, f"three{k}"), list(range(k % PARTS, n, PARTS)), time.time()
        todo = jobs_at(g_, s, flops_of(n), at, d)
        for _ in pool.imap_unordered(solve, todo) if pool else map(solve, todo):
            if meter:
                meter.tick()
        add = over_formula(g_, s, base, n, d, at)
        if k > first:
            with np.load(path(k - 1)) as z:
                add = [(a, q, 0.5 * x + 0.5 * y) for (a, q, x), y in zip(add, z["used"])]
        P.F._save(path(k), used=np.stack([x for *_, x in add]))
        shutil.rmtree(d, ignore_errors=True)
        log(f"  r{k}: three-way flops in {time.time() - t0:.0f}s")
        g_.set_three(add)
        return evaluate(g_, s, vals, last)

    P.F.step_size = lambda k: step(k) if k < first else 0.5 if k - first < AT_HALF else 4.0 / (k - first + 6)
    P.evaluate = with_three
    try:
        return P.iterate(run, pool, meter, log=log)
    finally:
        P.F.step_size, P.evaluate = step, evaluate


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for c in ("measure", "run"):
        p = sub.add_parser(c)
        p.add_argument("--dir", required=True)
        p.add_argument("--flops", type=int, default=192)
        p.add_argument("--workers", type=int, default=1)
        if c == "measure":
            p.add_argument("--round", type=int, required=True)
            p.add_argument("--out", required=True)
        else:
            p.add_argument("--from", dest="src", required=True)
            p.add_argument("--base", required=True)
            p.add_argument("--features", required=True)
            p.add_argument("--more", default=MORE, help="the rounds to add to the plan")
            p.add_argument("--cores", type=float, required=True)
            p.add_argument("--dollars", type=float, required=True)
    a = ap.parse_args()
    pool = P.F.make_pool(a.workers, 8) if a.workers > 1 else None
    try:
        if a.cmd == "measure":
            run = P.Run(a.dir)
            P.F._report(measure(three_game(run.g), run.load(a.round)["prof"], a.out, a.flops, pool), os.path.join(a.out, "shares.json"))
            return
        old = P.Run(a.src)
        first = P.rounds_of(old)
        os.makedirs(a.dir, exist_ok=True)
        for k in range(first):
            if not os.path.exists(os.path.join(a.dir, f"round{k}.npz")):
                shutil.copy(old.path(k), a.dir)
        run = P.Run(a.dir, plan=old.kw["plan"] + a.more, features=a.features, iters=old.kw["iters"], max_mb=old.kw["max_mb"])
        go_on(run, first, a.base, a.flops, pool, P.Meter(a.dir, a.cores, a.dollars))
    finally:
        if pool is not None:
            pool.terminate()


if __name__ == "__main__":
    main()
