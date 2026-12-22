#!/usr/bin/env python3
"""A preflop game of up to six players solved on flop values from flop solves at its own ranges: the heads-up pilot's loop
(hu_fixed_point.py, docs/ACCURACY.md section 47) around the engine's own game, each heads-up flop pot with values of its own
(engine/pf_potvals.py). What its result has to show to replace lz4 is in docs/GAP_PLAN.md, set before any was solved.

    python scripts/pf/pot_fixed_point.py run --dir RUN --features FEATURES --workers 16 --cores 16 --dollars 25 --until 0
    python scripts/pf/pot_fixed_point.py time --dir RUN --features FEATURES --workers 16,30 --cores 16     # the timing test
    python scripts/pf/pot_fixed_point.py history|report|pack --dir RUN ...

A round is the pilot's: the ranges a strategy brings to each flop pot, each pot solved on a sample of flops, each class's value
over all 1,755 flops from those, what any seat could win against the others' play (picked on some flops, paid on others), then a
preflop solve on the values spread over class pairs and a damped step toward it (hu_fixed_point.step_size). What six players
change:

- 274 heads-up flop pots instead of seven, most of them rare. Flops go by how often a pot is reached (TIERS): the most in the
  pots that hold 99% of the reach, fewer to 99.9%, few in the rest. Fewer flops leave more noise, not a bias: each pot's mean is
  over a systematic sample of the same flops, and the regression that steadies it only has to be fitted without the flop it is
  read on (flop_sample.estimate). As few flops fit a regression badly, each pot's borrows from the others of its kind (pot type
  and the aggressor's side), at the weight of PRIOR_FLOPS flops, without the flops of the fold it is read on.
- Outside the sample: three-way flops keep lz4's values; a flop solve is at the two players' own ranges, so what the folded
  hands take out of the deck is counted in how often the pot is reached, hand by hand, and not in the flop solve.
- Every pot's sums are written as soon as its flops are solved (RUN/r<k>/<pot>.npz, deleted once the round is in
  RUN/round<k>.npz), so a stop loses the pots in hand. A stopped run goes on to the same numbers.
- --dollars stops the run (exit code 3) once the run folder has cost that much in all, at --cores cores and Modal's prices.

Values are in bb a hand dealt, as hu_game.py's (pf_game's times DEALT).
"""
from __future__ import annotations

import argparse
import heapq
import json
import os
import shutil
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path[:0] = [p for p in (os.path.join(ROOT, "solver"), os.path.join(ROOT, "solver", "scripts"), ROOT, HERE) if p not in sys.path]

import gto.native  # noqa: E402,F401
import numpy as np  # noqa: E402

import flop_sample as FS  # noqa: E402
import hu_fixed_point as F  # noqa: E402
import hu_game as H  # noqa: E402
from engine import pf_potvals as V  # noqa: E402
from engine import pf_solve as S  # noqa: E402
from gto import pf_study as PS  # noqa: E402
from gto.pf_classes import CLASS_OF  # noqa: E402

K = H.K
TIERS = (0.99, 0.999)             # the pots that hold this much of the reach, most first: tier 0, tier 1, and the rest
FOLDS = 4                         # the regression's
PRIOR_FLOPS = 16                  # what a pot's regression takes from the others of its kind, in flops' weight
HELD = 8                          # the held-out test's folds
STALL = 5400                      # seconds without a job finishing that stop the run
SPOTS_OUT, FACTS_OFF, ORDER_OFF = 10, 11, 3     # lz4's on the charts' 6-max 100bb game, as docs/GAP_PLAN.md's bar has them
COMMON = 1e-3                     # a spot: a decision this share of hands reaches
CORE_H, GIB_H, GIB_CORE = 0.0473, 0.0080, 2.0     # Modal's prices a core and a GiB an hour, and GiB a core (scripts/cloud/app.py)
# The pilot's 39 rounds, by tier
PLAN = ("32-12-8/384x150+12-4-2x250,32-12-8/384x100*7,32-12-8/384x100+12-4-2x250,32-12-8/384x100*7,"
        "32-12-8/384x100+12-4-2x250,32-12-8/384x100*6,96-24-8/384x100*7,96-24-8/384x100+12-4-2x250,96-24-8/384x100*7,"
        "96-24-8/newx200+24-8-4x250")


class OverBudget(Exception):
    pass


class Meter:
    """What the run folder has cost: the seconds its submissions ran (cost.json), at a container's price an hour."""

    def __init__(self, d: str, cores: float, limit=None):
        self.path, self.rate, self.limit = os.path.join(d, "cost.json"), cores * (CORE_H + GIB_CORE * GIB_H), limit
        self.seconds = 0.0
        if os.path.exists(self.path):
            with open(self.path) as f:
                self.seconds = float(json.load(f)["seconds"])
        self.t = time.time()

    @property
    def dollars(self) -> float:
        return self.seconds / 3600 * self.rate

    def tick(self):
        now = time.time()
        self.seconds, self.t = self.seconds + now - self.t, now
        with open(self.path + ".tmp", "w") as f:
            json.dump({"seconds": round(self.seconds, 2), "dollars": round(self.dollars, 4)}, f)
        os.replace(self.path + ".tmp", self.path)
        if self.limit is not None and self.dollars >= self.limit:
            raise OverBudget(f"${self.dollars:.2f} spent, at the limit of ${self.limit:.2f}")


# ---------------------------------------------------------------------------------------------------- the flops
def plan(text: str) -> list:
    """"32-12-8/384x100+12-4-2x250*2" -> a round each: `flops` by tier, taken in turn from the `base` systematic sample (or "new":
    from flops outside the 384), `iters`, and the finer tree's `fine` flops by tier and `fine_iters` (or None). One figure stands
    for every tier."""
    def three(x):
        n = [int(v) for v in x.split("-")]
        return tuple(n * 3 if len(n) == 1 else n)
    out = []
    for x in text.split(","):
        x, _, n = x.partition("*")
        x, _, fine = x.partition("+")
        f, _, i = x.partition("x")
        f, _, base = f.partition("/")
        g, _, j = fine.partition("x")
        r = dict(flops=three(f), base=base if base == "new" else int(base or three(f)[0]), iters=int(i),
                 fine=three(g) if g else None, fine_iters=int(j or 0))
        out += [r] * int(n or 1)
    return out


def new_flops(n: int, base: int = 384) -> list:
    """n flops outside representative_flops(base), systematic in the same order. A flop's chance is its weight over the chance the
    base left it out, so over both draws it's again by weight, and the sample's plain mean is right."""
    from gto import flop_library as fl
    fs, w = FS.flops()
    used = set(fl.representative_flops(base))
    p = np.array([0.0 if f in used else x / (1 - base * x / w.sum()) for f, x in zip(fs, w)])
    at = np.searchsorted(np.cumsum(p), (np.arange(n) + 0.5) * p.sum() / n)
    return [fs[i] for i in at]


_BASE: dict = {}


def base_flops(feat, base):
    """The flops a sample is taken from, in texture order: a test's few are all there are."""
    if isinstance(feat, FS.FewFeatures):
        return feat.flops
    if base not in _BASE:
        from gto import flop_library as fl
        _BASE[base] = new_flops(96) if base == "new" else fl.representative_flops(base)
    return _BASE[base]


def sample_of(flops: list, n: int, turn: int):
    """(n of the flops, systematic, the `turn`th of the len // n disjoint ones; their folds). Folds go by the flop, not its place
    in the sample, so two pots' samples agree on them."""
    parts = max(1, len(flops) // n)
    at = np.arange(turn % parts, len(flops), parts)[:n]
    r = at * 384 // len(flops)
    return [flops[i] for i in at], (r // 4 + r // 48) % FOLDS


def turn_of(k: int, tier: int, pot: int) -> int:
    """Which of a tier's samples a pot takes in the kth round. The common pots share theirs, as the pilot's did; the others' are
    spread, so their errors don't add up."""
    return k if tier == 0 else k + 7 * pot


# ------------------------------------------------------------------------------------------------- a pot's flops
def pot_sums(job: dict, feat, solver) -> dict:
    """A pot solved on its flops: what its values are worked out from."""
    r, flops = job["reach"], job["flops"]
    ask = dict(key=job["key"], pot=job["pot"], stack=job["stack"], rake=job["rake"])
    got = [solver(dict(ask, flop=f, reach=r, tree=job["tree"], menu=None, iters=job["iters"])) for f in flops]
    XtX, Xty, plain, den = FS.moments(feat, flops, [np.stack([s["avg"][p] for s in got]) for p in (0, 1)], r[::-1], r,
                                      job["fold"], FOLDS)
    more = np.zeros((2, K))                                                # what best-responding after the flop adds
    for f, s in zip(flops, got):
        C = FS.meet(f)
        for p in (0, 1):
            m = (C @ r[1 - p].astype(np.float32)).astype(float)
            more[p] += np.bincount(CLASS_OF, weights=m * (s["br"][p].astype(float) - s["avg"][p]), minlength=K)
    out = dict(XtX=XtX, Xty=Xty, plain=plain, den=den, more=more)
    info = [s["info"] for s in got if "info" in s]
    if job["fine"]:
        t = F.trimmed(r)
        ask.update(reach=t, menu=F.FINE_MENU, iters=job["fine_iters"])
        q, x = ([solver(dict(ask, flop=f, tree=tree)) for f in job["fine"]] for tree in (job["tree"], F.fine_tree(t)))
        out["fnum"], out["fden"] = F.tree_delta(job["fine"], {0: q}, {0: x}, {0: r})[0]
        info += [s["info"] for s in q + x if "info" in s]
    out["info"] = np.array(info).reshape(-1, 5)
    return out


_FEAT: dict = {}


def _feat(path):
    if path not in _FEAT:
        _FEAT[path] = FS.Features(path)
    return _FEAT[path]


def pot_work(job: dict, feat=None, solver=None) -> str:
    if not os.path.exists(job["out"]):
        res = pot_sums(job, feat or _feat(job["features"]), solver or F.solve_flop)
        top = res["info"][:, 3].max() if len(res["info"]) else 0.0
        if top > job["max_mb"]:
            raise MemoryError(f"{job['key']} took {top:.0f} MB, over {job['max_mb']}")
        for k, x in res.items():
            if not np.isfinite(x).all():
                raise FloatingPointError(f"{job['key']}: {k} isn't finite")
        F._save(job["out"], **res)
    return job["out"]


def value_work(job: dict, feat=None) -> dict:
    """A pot's class values over every flop, from its sums and its kind's: avg, br, se, plain (2, K), sd (2, 2), the residuals
    summed by held-out fold, (2, folds, K), and the flops in each."""
    feat = feat or _feat(job["features"])
    with np.load(job["out"]) as z:
        d = {k: z[k] for k in ("XtX", "Xty", "plain", "den", "more")}
    r, flops, n = job["reach"], job["flops"], len(job["flops"])
    few = n <= FOLDS or n == len(feat.flops)                               # (every flop solved: nothing to hold out)
    coef = FS.coefficients(d["XtX"], d["Xty"], not few, prior=None if few else job["prior"])
    e = FS.finish(feat, flops, coef, d["plain"], d["den"], r[::-1], r, job["fold"])
    at = np.arange(n) % job["held"]
    return dict(avg=e["value"], br=e["value"] + d["more"] / np.maximum(d["den"].sum(1), 1e-300), se=e["se"], plain=e["plain"],
                sd=e["sd"], resid=np.stack([e["resid"][:, at == q].sum(1) for q in range(job["held"])], 1),
                count=np.bincount(at, minlength=job["held"]))


def priors(moments: list, kinds: list, flops: list) -> list:
    """Each pot's (XtX, Xty) from the other pots of its kind, (2, FOLDS, B, B) and (2, FOLDS, B): the fold's own flops left out,
    scaled to PRIOR_FLOPS flops. `flops`: how many each pot was solved on."""
    tot: dict = {}
    for (X, y), kind, n in zip(moments, kinds, flops):
        t = tot.setdefault(kind, [0.0, 0.0, 0])
        t[0], t[1], t[2] = t[0] + X, t[1] + y, t[2] + n
    out = []
    for (X, y), kind, n in zip(moments, kinds, flops):
        A, b, left = tot[kind][0] - X, tot[kind][1] - y, (tot[kind][2] - n) * (FOLDS - 1) / FOLDS
        w = PRIOR_FLOPS / left if left else 0.0
        out.append(((A.sum(1, keepdims=True) - A) * w, (b.sum(1, keepdims=True) - b) * w))
    return out


def fit_work(x):
    old = np.seterr(all="ignore")
    out = H.fit_ac(*x)
    np.seterr(**old)
    return out


# --------------------------------------------------------------------------------------------------- the strategy
def line_of(nd) -> str:
    """"CO raise 2.5, BB raise 11"; "" at the root."""
    return ", ".join(p + " " + a + (f" {to:g}" if a in ("raise", "all-in") else "") for p, a, to in nd.line if a != "fold")


class Seat:
    """One seat against the others' play `s` (D, A, K): its values by class at every node, with the flop pots' shares given."""

    def __init__(self, g: V.PotGame, s: np.ndarray, p: int):
        self.g, self.s, self.p = g, s, p
        reach = g._down(s, skip=p)
        T, P = g.terms[g.pot_rows], len(g.pots)
        with np.errstate(all="ignore"):
            g.set_shares(np.zeros((P, 2, K)))
            x = np.zeros((g.N + 1, g.n, K))
            g._term_values(reach, x)
            m = g._masses(reach)
        self.base = x[:, p].copy()
        self.mine = np.nonzero((g.pot_ip == p) | (g.pot_oop == p))[0]
        self.side = (g.pot_oop[self.mine] == p).astype(int)
        self.nodes = T[self.mine]
        other = np.where(self.side == 0, g.pot_oop[self.mine], g.pot_ip[self.mine])
        self.coef = g.pot_chips[self.mine, None] * m[self.nodes, other] * g.folded_mass(m[T])[self.mine]
        self.at = np.nonzero(g.player == p)[0]                              # its decisions
        self.mass = np.delete(m[g.dec[self.at]], p, axis=1).prod(1)         # the others' weight there
        self.dealt = dealt(g)

    def terminal(self, v: np.ndarray) -> np.ndarray:
        x = self.base.copy()
        x[self.nodes] += self.coef * v[self.mine, self.side]
        return x

    def up(self, x: np.ndarray, play=None, best: bool = False, square: bool = False) -> np.ndarray:
        """Values from the terminals up (in place): the seat playing `play` (its own strategy by default), or its `best` reply.
        `square`: its own frequencies squared, for variances."""
        g, play = self.g, self.s if play is None else play
        for d in range(g.maxd, -1, -1):
            ds = g.dec_by_depth[d]
            if not len(ds):
                continue
            q = x[g.ch[ds]]
            out, me = q.sum(1), g.player[ds] == self.p
            if me.any():
                f = play[ds[me]]
                out[me] = np.where(g.valid[ds[me]][:, :, None], q[me], -np.inf).max(1) if best else \
                    ((f * f if square else f) * q[me]).sum(1)
            x[g.dec[ds]] = out
        return x

    def value(self, v, play=None, best=False) -> float:
        return float(H.PRIOR @ self.up(self.terminal(v), play, best)[0]) * self.dealt

    def actions(self, x: np.ndarray) -> np.ndarray:
        """(its decisions, A, K): each action's value from a pass's `x`, -inf where there is none."""
        g = self.g
        return np.where(g.valid[self.at][:, :, None], x[g.ch[self.at]], -np.inf)

    def reply(self, v: np.ndarray) -> np.ndarray:
        """The strategy in which it best-responds, hand by hand."""
        q = self.actions(self.up(self.terminal(v), best=True))
        out = self.s.copy()
        out[self.at] = np.arange(q.shape[1])[None, :, None] == q.argmax(1)[:, None, :]
        return out

    def leftover(self, v: np.ndarray, se: np.ndarray, own: np.ndarray, z: float = 2.0) -> dict:
        """hu_fixed_point.leftover for this seat: what its play loses against each hand's best, mbb a hand, `within` z standard
        errors of the values and `beyond`, and the share of its play (percent) that loses more than that. `own`: its reach with
        the deal's (nodes, K)."""
        q = self.actions(self.up(self.terminal(v), best=True))
        x = np.zeros_like(self.base)
        x[self.nodes] = (self.coef * se[self.mine, self.side]) ** 2
        var = self.actions(self.up(x, square=True))
        pick = q.argmax(1)
        var = np.where(var > -np.inf, var, 0.0) + np.take_along_axis(var, pick[:, None, :], 1)
        np.put_along_axis(var, pick[:, None, :], 0.0, 1)
        loss = np.where(q > -np.inf, q.max(1, keepdims=True) - q, 0.0)
        over = loss > z * np.sqrt(var) + 1e-9 * self.mass[:, None, :]
        w = own[self.g.dec[self.at]][:, None, :] * self.s[self.at]
        mix = w * self.mass[:, None, :]
        tot = 1000 * self.dealt * w * loss
        return dict(within=float(tot[~over].sum()), beyond=float(tot[over].sum()), plays_beyond=float(100 * mix[over].sum() / mix.sum()))


def dealt(g) -> float:
    """pf_game counts hands that share a card as dealt and worth nothing: what its values are short by."""
    return (1326.0 / 1225.0) ** (g.n - 1)


def mix(g, a: np.ndarray, b: np.ndarray, step: float) -> np.ndarray:
    """hu_game.Game.mix: `b` with probability `step`, the coin flipped once before the deal."""
    at = np.arange(len(g.dec))
    wa, wb = ((x * g._down(s)[g.dec, g.player][at] / H.PRIOR)[:, None, :] for x, s in ((1 - step, a), (step, b)))
    tot = wa + wb
    return np.where(tot > 1e-12, (wa * a + wb * b) / np.maximum(tot, 1e-12), 0.5 * (a + b))


def spots(g, s: np.ndarray):
    """(freq (D, A) percent, arrive (D,)): each decision's totals over the hands that get there, and how many of the hands
    dealt do; pot (P,): how many see each heads-up flop, and the share of flops seen three-way."""
    reach = g._down(s)
    with np.errstate(all="ignore"):
        m = g._masses(reach)
    g._m = None
    D = np.arange(len(g.dec))
    md = m[g.dec]
    md[D, g.player] = 1.0
    w = reach[g.dec, g.player] * md.prod(1) * dealt(g)
    arrive = w.sum(1)
    T = g.terms[g.pot_rows]
    pot = (reach[T, g.pot_ip] * m[T, g.pot_oop] * g.folded_mass(m[T])).sum(1) * dealt(g)
    three = 0.0
    if g.three is not None:
        for r, act in zip(g.three[0], g.three[1]):
            if not g.nodes_all[g.terms[r]].allin:
                q = int(act[0])
                three += float((reach[g.terms[r], q] * np.delete(m[g.terms[r]], q, 0).prod(0)).sum()) * dealt(g)
    return (100 * (w[:, None, :] * s).sum(-1) / np.maximum(arrive, 1e-300)[:, None], arrive, pot, three / max(three + pot.sum(), 1e-300))


def tiers(pot: np.ndarray) -> np.ndarray:
    """Each pot's tier: 0 for the most reached that hold TIERS[0] of the reach between them, 1 for the next to TIERS[1], 2."""
    o = np.argsort(-pot, kind="stable")
    before = np.concatenate([[0.0], np.cumsum(pot[o])[:-1]]) / max(pot.sum(), 1e-300)
    t = np.zeros(len(pot), int)
    t[o] = sum((before >= x - 1e-12).astype(int) for x in TIERS)
    return t


def solve_pairs(g, a, c, total, iters: int, tick=lambda: None) -> np.ndarray:
    """The preflop solve on the pots' pair values, from nothing: its average strategy."""
    g.set_pots(a, c, total)
    g.regret[:], g.ssum[:] = 0.0, 0.0
    with np.errstate(all="ignore"):
        for t in range(1, iters + 1):
            g.iterate(t)
            if t % 25 == 0:
                tick()
    return g.average()


# ------------------------------------------------------------------------------------------------------- the run
class Run:
    """A run's folder, its settings (run.json; a later command's go over them) and its game. `game`: a stored game's name. A
    test's: `on` (a PotGame instead), `start` (a strategy), `solver` (stands in for the flop solves, in this process) and `feat`."""

    KEEP = ("game", "start", "plan", "tree", "features", "iters", "max_mb", "workers")

    def __init__(self, d: str, on=None, start=None, solver=None, feat=None, spec=None, **kw):
        self.dir = d
        os.makedirs(d, exist_ok=True)
        p, old = os.path.join(d, "run.json"), {}
        if os.path.exists(p):
            with open(p) as f:
                old = json.load(f)
            if kw.get("game") and kw["game"] != old["game"]:
                raise SystemExit(f"{d} is a run of {old['game']}, not {kw['game']}")
        self.kw = dict(dict(game="6max_100bb_r5c3_ch", plan=PLAN, tree="bk64s32", features="", iters=700, max_mb=F.MAX_MB, workers=1),
                       **dict(old, **{k: v for k, v in kw.items() if v is not None}))
        with open(p + ".tmp", "w") as f:
            json.dump(self.kw, f, indent=1)
        os.replace(p + ".tmp", p)
        self.spec = spec
        if spec is None and on is None:
            self.spec = next((s for s in S.stored_games() if s.key == f"{S.MODEL_TAG}_{self.kw['game']}"), None)
            if self.spec is None:
                raise SystemExit(f"{self.kw['game']} isn't a stored game")
        self.g = on or V.game(self.spec)
        self._start, self.solver, self._feat = start, solver, feat
        g = self.g
        self.rake = g.rake
        self.behind = float(g.stacks[0]) - np.array([nd.inv.max() for nd in g.pots])
        self.raises = np.array([min(nd.n_raises, 3) for nd in g.pots])
        self.kinds = [int(x) for x in self.raises]
        # what a pot's regression borrows from: pots of its type with the aggressor on the same side (a limped pot's player in
        # position as its aggressor, as pf_flopvals.spot_key_of has it)
        self.pools = [(int(r), bool(r == 0 or getattr(nd, "aggressor", None) == int(ip)))
                      for r, nd, ip in zip(self.raises, g.pots, g.pot_ip)]

    @property
    def feat(self):
        if self._feat is None:
            self._feat = FS.Features(self.kw["features"])
        return self._feat

    def path(self, k: int) -> str:
        return os.path.join(self.dir, f"round{k}.npz")

    def start(self) -> np.ndarray:
        """lz4's stored strategy, unless one is given."""
        if self._start is not None:
            return np.asarray(self._start, np.float32).astype(float)
        blob = S.read_file(self.spec.key)
        if blob is None:
            raise SystemExit(f"engine/pf/{self.spec.key}.bin isn't here: the run starts from it")
        return PS.unpack(self.g, blob).astype(np.float32).astype(float)

    def load(self, k: int) -> dict:
        with np.load(self.path(k)) as z:
            r = {n: z[n].astype(float) if z[n].dtype == np.float32 else z[n] for n in z.files if n != "stats"}
            r["stats"] = json.loads(str(z["stats"]))
        return r

    def jobs(self, k: int, rnd: dict, s: np.ndarray, tier: np.ndarray, fine_turn: int) -> list:
        """Round k's, a pot each, the longest first."""
        g, d, out = self.g, os.path.join(self.dir, f"r{k}"), []
        reach = g._down(s) / H.PRIOR
        base = base_flops(self.feat, rnd["base"])
        fbase = base_flops(self.feat, rnd["fine"][0] * F.FINE_PARTS) if rnd["fine"] else None
        for i, nd in enumerate(g.pots):
            t, scale = int(tier[i]), F.ITER_SCALE[int(self.raises[i])]
            flops, fold = sample_of(base, rnd["flops"][t], turn_of(k, t, i))
            fine = sample_of(fbase, rnd["fine"][t], turn_of(fine_turn, t, i))[0] if fbase else None
            x = reach[nd.index]
            its = [max(20, int(round(n * scale))) for n in (rnd["iters"], rnd["fine_iters"])]
            out.append(dict(i=i, key=line_of(nd), pot=float(g.pot_chips[i]), stack=float(self.behind[i]), rake=self.rake,
                            reach=np.stack([F.floor(x[g.pot_ip[i]]), F.floor(x[g.pot_oop[i]])]), tree=self.kw["tree"], iters=its[0],
                            flops=flops, fold=fold, fine=fine, fine_iters=its[1], features=self.kw["features"],
                            max_mb=self.kw["max_mb"], held=min(HELD, len(sample_of(base, rnd["flops"][0], 0)[0])),
                            out=os.path.join(d, f"{i}.npz"), work=len(flops) * its[0] + 8 * len(fine or ()) * its[1]))
        return sorted(out, key=lambda j: -j["work"])


def _each(pool, f, jobs, tick, **kw):
    """f over the jobs (in this process without a pool), as they finish; the meter runs meanwhile."""
    if pool is None:
        for j in jobs:
            yield f(j, **kw)
            tick()
        return
    import multiprocessing as mp
    it, t = pool.imap_unordered(f, jobs) if f is pot_work else pool.imap(f, jobs), time.time()
    while True:
        try:
            x = it.next(timeout=20)
        except mp.TimeoutError:
            tick()
            if time.time() - t > STALL:                                    # (a killed worker takes its job with it, unsaid)
                raise RuntimeError(f"no {f.__name__} finished in {STALL / 60:.0f} minutes: a worker was killed?")
            continue
        except StopIteration:
            return
        t = time.time()
        yield x
        tick()


def subset(vals: list, on, delta_all: list) -> np.ndarray:
    """(P, 2, K): the values some of the held-out folds alone give (`on`, a mask), the quick tree's and the finer one's alike. A
    pot without flops in them keeps what it has."""
    out = np.empty((len(vals), 2, K))
    for i, v in enumerate(vals):
        n = v["count"][on].sum()
        out[i] = v["avg"] + (v["resid"][:, on].sum(1) * v["count"].sum() / n if n else 0.0)
        if "fnum" in v:
            f = on[np.arange(v["fnum"].shape[1]) % len(on)]
            if f.any():
                out[i] += F.delta_of(v["fnum"][:, f], v["fden"][:, f]) - delta_all[i]
    return out


def evaluate(g, s: np.ndarray, vals: list, last=None):
    """What a strategy's own values say of it: (avg, br, se (P, 2, K), freq, arrive, stats). `last`: the round before's freq and
    arrive."""
    avg, br, se = (np.stack([v[x] for v in vals]) for x in ("avg", "br", "se"))
    quick = [v["avg"] - v["delta"] if "delta" in v else v["avg"] for v in vals]
    folds = len(vals[0]["count"])
    alone = [(subset(vals, np.arange(folds) != q, [v.get("delta") for v in vals]),
              subset(vals, np.arange(folds) == q, [v.get("delta") for v in vals])) for q in range(folds)]
    freq, arrive, pot, three = spots(g, s)
    own = g._down(s)
    st: dict = {x: [] for x in ("value", "gain", "gain_post", "gain_quick", "held", "held_se", "leftover")}
    for p in range(g.n):
        seat = Seat(g, s, p)
        v0 = seat.value(avg)
        st["value"].append(v0)
        st["gain"].append(1000 * (seat.value(avg, best=True) - v0))
        st["gain_post"].append(1000 * (seat.value(br, best=True) - v0))
        st["gain_quick"].append(1000 * (seat.value(np.stack(quick), best=True) - seat.value(np.stack(quick))))
        x = []
        for pick, pay in alone:
            x.append(1000 * (seat.value(pay, seat.reply(pick)) - seat.value(pay)))
        st["held"].append(float(np.mean(x)))
        st["held_se"].append(float(np.std(x, ddof=1) / np.sqrt(len(x))) if len(x) > 1 else 0.0)
        st["leftover"].append(seat.leftover(avg, se, own[:, p]))
    g.set_lz4()
    st.update(three_way=three, spots=int((arrive >= COMMON).sum()), se=float((pot @ np.median(se, -1).mean(1)) / pot.sum()))
    if last is not None:
        there = np.maximum(arrive, last[1]) >= COMMON
        d = np.where(there, np.abs(freq - last[0]).max(1), 0.0)
        st["moved"] = [[line_of(g.nodes_all[g.dec[i]]) or "first", g.positions[g.player[i]], round(float(d[i]), 3)]
                       for i in np.argsort(-d)[:5] if d[i] > 0]
    return avg, br, se, freq, arrive, st


def iterate(run: Run, pool=None, meter=None, until=None, log=print) -> list:
    """The plan's rounds, going on from what is on disk, to round `until`."""
    g, tick = run.g, (meter.tick if meter else lambda: None)
    kw = dict(feat=run.feat, solver=run.solver) if pool is None else {}
    rounds, hist, fine, last, k = plan(run.kw["plan"]), [], [], None, 0     # fine: the finer tree's sums, round by round
    s = None

    def take(r):
        nonlocal s, last
        hist.append(r["stats"])
        s, last = r["next"], (r["freq"], r["arrive"])
        if "fine_pot" in r:
            fine.append((r["fine_pot"], r["fine_num"], r["fine_den"]))

    while os.path.exists(run.path(k)):
        take(run.load(k))
        shutil.rmtree(os.path.join(run.dir, f"r{k}"), ignore_errors=True)
        k += 1
    s = run.start() if s is None else s
    for k in range(k, len(rounds)):
        if until is not None and k > until:
            break
        t0, rnd = time.time(), rounds[k]
        tier = tiers(spots(g, s)[2])
        jobs = run.jobs(k, rnd, s, tier, len(fine))
        os.makedirs(os.path.join(run.dir, f"r{k}"), exist_ok=True)
        for n, _ in enumerate(_each(pool, pot_work, jobs, tick, **kw), 1):
            if n % 25 == 0:
                log(f"  r{k}: {n}/{len(jobs)} pots, {time.time() - t0:.0f}s")
        t1 = time.time()
        jobs.sort(key=lambda j: j["i"])
        raw = []
        for j in jobs:
            with np.load(j["out"]) as z:
                raw.append({n: z[n] for n in ("XtX", "Xty", "info", "fnum", "fden") if n in z.files})
        for j, p in zip(jobs, priors([(r["XtX"], r["Xty"]) for r in raw], run.pools, [len(j["flops"]) for j in jobs])):
            j["prior"] = p
        vals = list(_each(pool, value_work, jobs, tick, **({"feat": run.feat} if pool is None else {})))
        if rnd["fine"]:
            fine.append((np.concatenate([[i] * r["fnum"].shape[1] for i, r in enumerate(raw)]),
                         *(np.concatenate([r[n].swapaxes(0, 1) for r in raw]).astype(np.float32).astype(float) for n in ("fnum", "fden"))))
        if fine:
            for i, v in enumerate(vals):
                d = tuple(np.concatenate([x[w][x[0] == i] for x in fine[-F.FINE_KEEP:]]).swapaxes(0, 1) for w in (1, 2))
                F.add_delta({0: v}, {0: d})
        tick()
        for j, v in zip(jobs, vals):
            if not all(np.isfinite(v[x]).all() for x in ("avg", "br", "se", "resid")):
                raise FloatingPointError(f"round {k}, {j['key']}: a value isn't finite")
        avg, br, se, freq, arrive, st = evaluate(g, s, vals, last)
        rng = np.stack([j["reach"] for j in jobs])
        a, c, total = (np.array(x) for x in zip(*_each(pool, fit_work, [(avg[i], rng[i]) for i in range(len(avg))], tick)))
        t2, a0 = time.time(), F.step_size(k)
        target = solve_pairs(g, a, c, total, run.kw["iters"], tick)
        nxt = mix(g, s, target, a0)
        g.set_lz4()
        info = np.concatenate([r["info"] for r in raw])
        there = arrive >= COMMON
        st.update(round=k, step=a0, flops=rnd["flops"], fine=rnd["fine"], pots=np.bincount(tier, minlength=3).tolist(),
                  solves=sum(len(j["flops"]) + 2 * len(j["fine"] or ()) for j in jobs),
                  cpu=float(info[:, 1].sum()) if len(info) else 0.0, rss=float(info[:, 3].max()) if len(info) else 0.0,
                  wall=[round(x, 1) for x in (t1 - t0, t2 - t1, time.time() - t2)],
                  to_target=float(np.abs(spots(g, target)[0] - freq).max(1)[there].max()))
        if meter:
            st["dollars"] = round(meter.dollars, 3)
        x = dict(prof=s.astype(np.float32), next=nxt.astype(np.float32), freq=freq, arrive=arrive, avg=avg, br=br, se=se, a=a, c=c, total=total, range=rng, tier=tier,
                 resid=np.stack([v["resid"] for v in vals]).astype(np.float32), count=np.stack([v["count"] for v in vals]))
        if rnd["fine"]:
            at, num, den = fine.pop()
            x.update(fine_pot=at, fine_num=num.astype(np.float32), fine_den=den.astype(np.float32))
        F._save(run.path(k), stats=np.array(json.dumps(st)), **x)
        shutil.rmtree(os.path.join(run.dir, f"r{k}"), ignore_errors=True)
        take(run.load(k))                                                  # (from the file, as a run that goes on does)
        log(told(st))
    return hist


def told(st: dict) -> str:
    far = "; ".join(f"{p} {x:.1f} ({w})" for w, p, x in st.get("moved", [])[:2])
    return (f"round {st['round']}: {'-'.join(map(str, st['flops']))} flops{' + finer' if st['fine'] else ''}, {st['solves']} solves; loses "
            f"{sum(st['gain']):.1f} mbb/hand, held out {sum(st['held']):.1f} +- {np.sqrt(np.square(st['held_se']).sum()):.1f}; past two errors "
            f"{max(x['plays_beyond'] for x in st['leftover']):.1f}% at most; moved {far or '-'}; step {st['step']:.3g}; flops, values, preflop "
            f"{'/'.join(f'{x:.0f}' for x in st['wall'])}s, {st['rss']:.0f} MB" + (f"; ${st['dollars']:.2f} so far" if "dollars" in st else ""))


# ------------------------------------------------------------------------------------------------- what came of it
def rounds_of(run: Run) -> int:
    k = 0
    while os.path.exists(run.path(k)):
        k += 1
    return k


def settled(run: Run, last: int = 3) -> dict:
    """The bar's first item on the last rounds."""
    n = rounds_of(run)
    st = [run.load(k)["stats"] for k in range(max(0, n - last), n)]
    moved = [x["moved"][0][2] if x.get("moved") else None for x in st]
    past = [max(y["plays_beyond"] for y in x["leftover"]) for x in st]
    return dict(moved=moved, plays_beyond=past, ok=len(st) == last and all(m is not None and m < 2 for m in moved) and past[-1] <= 5,
                rounds=n, planned=len(plan(run.kw["plan"])))


def solve_of(spec, g, s: np.ndarray, iters: int = 0):
    """A pf_solve.Solve that plays `s` on g's values."""
    import vs3bet
    g.ssum[:] = s
    return vs3bet.wrap(spec, g, iters)


WHERE = ("first in", "facing an open", "facing a 3bet", "later")


def grade_changes(old, new) -> dict:
    """Two solves of the same tree, their grades of the same play at every spot (a decision one hand in 1,000 reaches in either):
    percent of plays graded differently (`changed`), and between right and an error (`flipped`); over plays made half as each does,
    and over every action evenly (`any`). `unread`: hands one of them doesn't hold there."""
    import size_tolerance as T
    from gto.pf_classes import CLASSES
    ga, gb = old.game, new.game
    A, B = (spots(g, sol._values()[0]) for g, sol in ((ga, old), (gb, new)))
    acc = {w: np.zeros(8) for w in WHERE}
    good = ("Best", "Correct")
    reach = []
    for g, sol in ((ga, old), (gb, new)):
        s, r = sol._values()[:2]
        m = g._masses(r)[g.dec]
        m[np.arange(len(g.dec)), g.player] = 1.0
        reach.append(r[g.dec, g.player] * m.prod(1) * dealt(g))
    for d in np.nonzero(np.maximum(A[1], B[1]) >= COMMON)[0]:
        nd = ga.nodes_all[ga.dec[d]]
        up = sum(a in ("raise", "all-in") for _, a, _ in nd.line)
        into = any(a == "call" for _, a, _ in nd.line) and up == 0
        t = acc[WHERE[1 if into else min(up, 3)]]
        line = [dict(pos=p, action=a, to=to) for p, a, to in nd.line]
        r = [sol.node([dict(x) for x in line]) for sol in (old, new)]
        if any(x.get("study") != "node" for x in r):
            raise ValueError(f"{line_of(nd)}: {r}")
        pot = float(r[0]["pot_bb"])
        cells = [x["grid"]["cells"] for x in r]
        order = [[x["grid"]["actions"].index(a["action"]) for a in x["actions"]] for x in r]
        t[6] += 1
        for i, h in enumerate(CLASSES):
            w = 0.5 * (reach[0][d, i] + reach[1][d, i])
            if w <= 0:
                continue
            t[5] += w
            if h not in cells[0] or h not in cells[1]:
                t[4] += w
                continue
            ev, fr = ([[c[h][x][k] for k in o] for c, o in zip(cells, order)] for x in ("ev", "f"))
            n = len(ev[0])
            for a in range(n):
                v = [T.verdict(ev[j], fr[j], a, pot) for j in (0, 1)]
                diff, flip = v[0] != v[1], (v[0] in good) != (v[1] in good)
                for at, u in ((0, 0.5 * (fr[0][a] + fr[1][a])), (2, 1.0 / n)):
                    t[at] += w * u * diff
                    t[at + 1] += w * u * flip
    out = {}
    acc["all"] = sum(acc.values())
    for k, t in acc.items():
        read = max(t[5] - t[4], 1e-300)
        if t[6]:
            out[k] = dict(spots=int(t[6]), changed=100 * t[0] / read, flipped=100 * t[1] / read, any_changed=100 * t[2] / read,
                          any_flipped=100 * t[3] / read, unread=100 * t[4] / max(t[5], 1e-300))
    return out


def report(run: Run, marks: dict) -> dict:
    """The last round against the bar in docs/GAP_PLAN.md. `marks`: lz4_held_out.py's table."""
    import calibrate as C
    k = rounds_of(run) - 1
    rnd, first = run.load(k), run.load(0)
    lz = V.game(run.spec)                                                  # (lz4's values until others are set)
    old = solve_of(run.spec, lz, PS.unpack(lz, S.read_file(run.spec.key)))
    run.g.set_pots(rnd["a"], rnd["c"], rnd["total"])
    new = solve_of(run.spec, run.g, rnd["prof"])
    got = {n: C.measure(x.game, run.spec) for n, x in (("lz4", old), ("new", new))}
    sc = {n: dict(C.score(x), facts_off=x["facts_off"], out_of_order=x["vs3bet"]["out_of_order"]) for n, x in got.items()}
    beat = [sum(x["stats"]["held"]) for x in (first, rnd)]
    se = [float(np.sqrt(np.square(x["stats"]["held_se"]).sum())) for x in (first, rnd)]
    ok = settled(run)
    off = {n: x["out_of_order"] if np.isscalar(x["out_of_order"]) else len(x["out_of_order"]) for n, x in sc.items()}
    bar = {"1 settles": dict(ok, ok=ok["ok"] and plan(run.kw["plan"])[k]["base"] == "new"),
           "2 published spots": dict(new=sc["new"]["mae"], mark=marks["held_out_points"], ok=sc["new"]["mae"] <= marks["held_out_points"]),
           "3 spots out, facts off": dict(new=[sc["new"]["miss"], sc["new"]["facts_off"]], mark=[SPOTS_OUT, FACTS_OFF],
                                          ok=sc["new"]["miss"] <= SPOTS_OUT and sc["new"]["facts_off"] <= FACTS_OFF),
           "4 hands out of order facing a 3bet": dict(new=off["new"], mark=ORDER_OFF, lz4_stored=off["lz4"], ok=off["new"] <= ORDER_OFF),
           "5 beaten for, mbb/hand": dict(new=beat[1], se=se[1], lz4=beat[0], lz4_se=se[0], mark=beat[0] / 10, ok=beat[1] <= beat[0] / 10)}
    return dict(round=k, passes=all(x["ok"] for x in bar.values()), bar=bar, scores=sc, lz4_held_out=marks,
                grades_changed=grade_changes(old, new), three_way=rnd["stats"]["three_way"], dollars=rnd["stats"].get("dollars"))


def pack(run: Run, out: str) -> dict:
    """The last round as a stored file (engine/pf_potvals.py), read back before it is kept."""
    k = rounds_of(run) - 1
    r = run.load(k)
    g = run.g
    g.set_pots(r["a"], r["c"], r["total"])
    g.ssum[:] = r["prof"]
    held = sum(r["stats"]["held"]) / g.n / dealt(g)                         # (as a stored solve has it: the page adds the deal back)
    note = dict(rounds=k + 1, iterations=run.kw["iters"], game=run.kw["game"], held_mbb=round(held, 3))
    blob = V.pack(g, held, note)
    V.PotSolve(run.spec, blob)
    with open(out + ".tmp", "wb") as f:
        f.write(blob)
    os.replace(out + ".tmp", out)
    return dict(note, file=out, bytes=len(blob))


# -------------------------------------------------------------------------------------------------- the timing test
def _solve(job):
    return job["tag"], F.solve_flop(job)["info"]


def picks(run: Run, pot: np.ndarray, tier: np.ndarray, each: int = 2) -> dict:
    """{raises: pots}: of each kind, the most reached and the middle one of the common pots, then the rare ones'."""
    out = {}
    for n in sorted(set(run.kinds)):
        mine = np.nonzero(run.raises == n)[0]
        mine = mine[np.argsort(-pot[mine], kind="stable")]
        a, b = mine[tier[mine] == 0], mine[tier[mine] > 0]
        out[n] = list(dict.fromkeys([int(x) for q in (a, b) if len(q) for x in (q[0], q[len(q) // 2])][:2 * each]))
    return out


def timing(run: Run, workers: list, meter: Meter, log=print, solve=_solve, pools=True) -> dict:
    """What the plan costs: flop solves of each kind at lz4's ranges with every worker busy, the values' regression, and the
    preflop solve, each timed, times how many the plan has at lz4's reaches. No strategy is stepped."""
    from gto import flop_library as fl
    g, s = run.g, run.start()
    pot = spots(g, s)[2]
    tier = tiers(pot)
    rounds = plan(run.kw["plan"])
    r0 = next(r for r in rounds if r["fine"])
    jobs = {j["i"]: j for j in run.jobs(0, r0, s, tier, 0)}
    chosen = picks(run, pot, tier)
    flops = fl.representative_flops(64)
    out: dict = dict(tiers=np.bincount(tier, minlength=3).tolist(), picked={str(k): [jobs[i]["key"] for i in v] for k, v in chosen.items()},
                     workers={})
    t0 = time.time()
    a, c, total = np.zeros((len(g.pots), K)), np.zeros((len(g.pots), K)), np.ones(len(g.pots))
    solve_pairs(g, a, c, total, 25)
    g.set_lz4()
    pre = (time.time() - t0) / 25
    some = FS.Some(run.feat, 60)                          # the regression of one pot over the flops
    J = jobs[chosen[max(chosen)][0]]["reach"]
    B = FS.moments(run.feat, some.flops[:1], np.zeros((2, 1, 1326)), J, J, [0], 1)[1].shape[2]
    t0 = time.time()
    FS.finish(some, some.flops[:8], np.zeros((2, FOLDS, B)), np.zeros((2, 8, K)), np.ones((2, 8, K)), J, J, np.arange(8) % FOLDS)
    value = (time.time() - t0) / len(some.flops) * len(run.feat.flops)
    out.update(preflop_iteration_s=round(pre, 4), regression_s_a_pot=round(value, 2))
    for w in workers:
        todo = []
        for kind in ("quick", "finer"):
            part = []
            for n, pots in chosen.items():
                for i in pots:
                    j = jobs[i]
                    t = F.trimmed(j["reach"])
                    base = dict(key=j["key"], pot=j["pot"], stack=j["stack"], rake=j["rake"])
                    part += [dict(base, tag=(kind, n), reach=j["reach"], tree=j["tree"], menu=None, iters=j["iters"])] if kind == "quick" else \
                        [dict(base, tag=("finer", n), reach=t, tree=F.fine_tree(t), menu=F.FINE_MENU, iters=j["fine_iters"])]
            reps = max(1, -(-(3 if kind == "quick" else 1) * w // len(part)))
            todo.append([dict(x, flop=flops[(m * 11 + q) % len(flops)]) for m in range(reps) for q, x in enumerate(part)])
        seen: dict = {}
        pool = F.make_pool(w, 8) if pools else None
        try:
            for part in todo:
                for tag, info in _each(pool, solve, part, meter.tick):
                    seen.setdefault(tag, []).append(info)
        finally:
            if pool is not None:
                pool.terminate()
        x = {k: np.array(v) for k, v in seen.items()}
        at = {(k, n): float(v[:, 2].mean()) / (r0["iters"] if k == "quick" else r0["fine_iters"]) for (k, n), v in x.items()}
        res = out["workers"][str(w)] = dict(
            solves={f"{k} {n} raises": dict(n=len(v), wall_s=round(float(v[:, 2].mean()), 2), cpu_s=round(float(v[:, 1].mean()), 2),
                                            mb=round(float(v[:, 3].max()))) for (k, n), v in x.items()})
        cost = []
        for r in rounds:
            each = []
            for i, n in enumerate(run.kinds):
                t = int(tier[i])
                each.append(r["flops"][t] * at["quick", n] * r["iters"])
                if r["fine"]:
                    each[-1] += r["fine"][t] * (at["quick", n] + at["finer", n]) * r["fine_iters"]
            free = [0.0] * w                                               # (a pot a worker, the longest first)
            for x in sorted(each, reverse=True):
                heapq.heapreplace(free, free[0] + x)
            cost.append((max(free) + len(g.pots) * value / w + pre * run.kw["iters"]) / 3600 * meter.rate)
        ends = [0] + [k for k in (1, 23) if k < len(rounds)] + [len(rounds)]
        res["dollars"] = {f"rounds {i}-{j - 1}": round(sum(cost[i:j]), 2) for i, j in zip(ends, ends[1:]) if j > i}
        res["dollars"]["all"] = round(sum(cost), 2)
        log(json.dumps({w: res}))
    meter.tick()
    out["spent"] = round(meter.dollars, 3)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for c in ("run", "time", "history", "report", "pack"):
        p = sub.add_parser(c)
        p.add_argument("--dir", required=True)
        p.add_argument("--game")
        p.add_argument("--features")
        p.add_argument("--out")
        if c in ("run", "time"):
            p.add_argument("--plan")
            p.add_argument("--iters", type=int, help="the preflop solve's iterations")
            p.add_argument("--max-mb", type=int, help="the most a process may take")
            p.add_argument("--workers", default="1")
            p.add_argument("--cores", type=float, required=True, help="the container's, for the cost")
            p.add_argument("--dollars", type=float, required=True, help="stop once the run folder has cost this much in all")
        if c == "run":
            p.add_argument("--until", type=int, help="the last round to do")
        if c == "report":
            p.add_argument("--marks", required=True, help="lz4_held_out.py table's output")
    a = ap.parse_args()
    kw = {k: getattr(a, k, None) for k in ("game", "features", "plan", "iters", "max_mb")}
    run = Run(a.dir, **kw)
    if a.cmd in ("run", "time"):
        w = [int(x) for x in a.workers.split(",")]
        meter, pool = Meter(a.dir, a.cores, a.dollars), None
        try:
            if a.cmd == "time":
                F._report(timing(run, w, meter), a.out)
            else:
                pool = F.make_pool(w[0], 8)
                iterate(run, pool, meter, a.until)
        except OverBudget as e:
            print(f"stopped: {e}; the pots solved so far are kept", flush=True)
            sys.exit(3)
        finally:
            if pool is not None:
                pool.terminate()
    elif a.cmd == "history":
        for k in range(rounds_of(run)):
            print(told(run.load(k)["stats"]), flush=True)
    elif a.cmd == "report":
        with open(a.marks) as f:
            F._report(report(run, json.load(f)), a.out)
    else:
        print(json.dumps(pack(run, a.out), indent=1))


if __name__ == "__main__":
    main()
