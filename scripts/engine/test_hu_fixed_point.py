"""Heads-up preflop on solved flop values at its own ranges (scripts/pf/hu_game.py, hu_fixed_point.py, hu_other.py, flop_sample.py;
W20, docs/ACCURACY.md section 47).

- The independent preflop game: class sums equal combo sums (card removal, folds, equities); the engine's heads-up game
  is the same game (its strategy is an equilibrium here too, its value the same per hand dealt, its tree the same).
- Jam or fold agrees with upstream's push_fold, which is another method (fictitious play).
- The pair model gives back the values it was fitted to; mixing two strategies mixes their ranges.
- The whole loop on a game whose flop is a small betting round that can also be solved jointly with the preflop: the
  fixed point has the joint equilibrium's value and close to no exploitability, and a stopped run continues to the
  same numbers.
- The flop estimator: exact when every flop is sampled, unbiased with an honest error on a subset, far less noisy than
  the plain mean.
- The reader of the preflop project's heads-up solve, on files in its format.
- One real flop solve: the shares add up to the pot over the two ranges, and a class's share doesn't depend on its own
  weight.

About 60 s. Run: .venv/bin/python -m unittest scripts/engine/test_hu_fixed_point.py
"""
import os
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "solver"), str(ROOT), str(ROOT / "scripts" / "pf")]

import gto.native  # noqa: E402,F401
import flop_sample as FS  # noqa: E402
import hu_fixed_point as F  # noqa: E402
import hu_game as H  # noqa: E402
import hu_other as O  # noqa: E402
from gto import flop_library as fl  # noqa: E402
from gto.pf_classes import CLASS_INDEX, CLASS_OF, COMPAT, push_fold  # noqa: E402

K = H.K


def ranges(seed):
    """Two random class ranges (a smooth one's enough)."""
    rng = np.random.default_rng(seed)
    return np.stack([np.clip(rng.uniform(-0.5, 1.2, K), 0, 1), np.clip(rng.uniform(-0.5, 1.2, K), 0, 1)])


class PreflopGame(unittest.TestCase):
    def test_class_sums_are_combo_sums(self):
        r = ranges(1)[1]
        combo = r[CLASS_OF]
        mass = COMPAT @ combo / 1225.0                                    # a combo at a time, over the 1,326
        eq = H.equity_matrix()
        pay = (COMPAT * eq[np.ix_(CLASS_OF, CLASS_OF)]) @ combo / 1225.0
        for c in ("AA", "AKs", "AKo", "72o", "55", "T9s"):
            i = CLASS_INDEX[c]
            mine = CLASS_OF == i
            self.assertAlmostEqual((H.DEAL[i] * r).sum(), mass[mine].mean(), places=9)
            self.assertAlmostEqual((H.DEAL[i] * r * eq[i]).sum(), pay[mine].mean(), places=6)
        np.testing.assert_allclose(H.DEAL.sum(1), 1.0, atol=1e-9)         # a dealt hand always meets a hand
        np.testing.assert_allclose(H.PRIOR[:, None] * H.DEAL, (H.PRIOR[:, None] * H.DEAL).T, atol=1e-12)

    def test_engine_is_the_same_game(self):
        spec = H.SPECS["lizard"]
        prof, e = F.lz4_profile(spec, 800)                                # (asserts the trees agree, chips and names)
        g = H.Game(spec)
        pairs = F.lz4_pairs(g, e)
        self.assertEqual(len(pairs), 7)
        self.assertLess(sum(g.gains(prof, pairs=pairs)), 0.003)           # the engine's solution is this game's too
        mine = g.solve(pairs, 1000)
        self.assertLess(sum(g.gains(mine, pairs=pairs)), 0.0005)
        self.assertAlmostEqual(g.value(mine, 0, pairs=pairs), g.value(prof, 0, pairs=pairs), delta=0.001)
        # pf_game counts hand pairs that share a card as dealt and worth nothing: its values are 1225/1326 of a hand's
        self.assertAlmostEqual(e.values()[0] * 1326 / 1225, g.value(prof, 0, pairs=pairs), delta=0.0005)
        self.assertLess(H.distance(g, mine, prof)["r3"], 4.0)
        raked = H.SPECS["preflop"]                                        # with rake, and a limped pot's fourth raise all-in
        prof, e = F.lz4_profile(raked, 800)
        g = H.Game(raked)
        pairs = F.lz4_pairs(g, e)
        self.assertLess(sum(g.gains(prof, pairs=pairs)), 0.004)
        for p in (0, 1):
            self.assertAlmostEqual(e.values()[p] * 1326 / 1225, g.value(prof, p, pairs=pairs), delta=0.0005)

    def test_jam_or_fold(self):
        spec = H.Spec("jam", open=(10.0,), limp=None, stack=10.0)
        g = H.Game(spec)
        prof = g.solve({}, 3000)
        self.assertLess(sum(g.gains(prof, {})), 1e-4)
        push = push_fold(np.ones(1326), np.ones(1326), 10.0, 0.5, 1.0, 1.5, iters=4000)
        mine = H.PRIOR @ prof[""][1]
        self.assertAlmostEqual(mine, push.mean(), delta=0.01)
        loss = g.value(prof, 0, {}) - g.value({"": np.stack([1 - F_to_class(push), F_to_class(push)]),
                                               "r10": prof["r10"]}, 0, {})
        self.assertLess(abs(loss), 0.002)

    def test_pairs_give_back_the_values(self):
        r = ranges(2)
        eq = H.equity_matrix()
        rng = np.random.default_rng(3)
        a, c = rng.normal(0, 0.2, K), rng.normal(0, 0.2, K)
        S = eq + a[:, None] - c[None, :]
        v = np.stack([H.at_ranges(S, r[1]), H.at_ranges(0.96 - S.T, r[0])])    # 4% raked
        S0, S1 = H.fit_pairs(v, r)
        np.testing.assert_allclose(H.at_ranges(S0, r[1]), v[0], atol=1e-8)
        np.testing.assert_allclose(H.at_ranges(S1, r[0]), v[1], atol=1e-8)
        np.testing.assert_allclose(S0, S, atol=1e-6)

    def test_mix_is_a_mixture_of_ranges(self):
        g = H.Game(H.SPECS["lizard"])
        rng = np.random.default_rng(4)
        profs = []
        for _ in range(2):
            p = {n.key: rng.uniform(0.01, 1, (len(n.names), K)) for n in g.decs}
            profs.append({k: x / x.sum(0) for k, x in p.items()})
        m = g.mix(profs[0], profs[1], 0.3)
        ra, rb, rm = (g.reaches(x) for x in (*profs, m))
        for k in ra:
            np.testing.assert_allclose(rm[k], 0.7 * ra[k] + 0.3 * rb[k], atol=1e-12)


def F_to_class(r):
    return np.bincount(CLASS_OF, weights=r, minlength=K) / H.N_IN


# ------------------------------------------------------------- a flop that is one small betting round
def street(key, pot_each, stack):
    """After the flop call: the big blind checks or jams; behind a check the small blind checks it down or jams."""
    def N(k, kind, player=-1, inv=(pot_each, pot_each), folder=-1):
        return H.Node(key + k, kind, player, inv=inv, folder=folder)
    allin = (stack, stack)

    def jam(k, o):
        nd = N(k, "dec", o)
        p = 1 - o
        bets = tuple(stack if q == p else pot_each for q in (0, 1))
        nd.names, nd.kids = ["fold", "call"], [N(k + "f", "fold", inv=bets, folder=o), N(k + "c", "allin", inv=allin)]
        return nd
    root = N("", "dec", 1)
    ip = N("/x", "dec", 0)
    ip.names, ip.kids = ["check", "jam"], [N("/xx", "allin"), jam("/xj", 1)]
    root.names, root.kids = ["check", "jam"], [ip, jam("/j", 0)]
    return root


def joint(nd, stack):
    if nd.kind == "flop":
        return street(nd.key, nd.inv[0], stack)
    out = H.Node(nd.key, nd.kind, nd.player, list(nd.names), [joint(k, stack) for k in nd.kids], nd.inv, nd.folder,
                 nd.raises, nd.aggr)
    return out


TOY = H.Spec("toy", open=(2.5, 7.0), limp=(3.0,), stack=20.0)


def street_solver(job):
    """The flop solve's stand-in: that betting round solved at the ranges it is asked for."""
    half = job["pot"] / 2
    g = H.Game(TOY, street("", half, half + job["stack"]))
    r = job["reach"]
    out = {}
    prof = _solve_at(g, r, job["iters"])
    for k, br in (("avg", False), ("br", True)):
        x = np.zeros((2, 1326), np.float32)
        for p in (0, 1):
            reach = {key: v * r for key, v in g.reaches(prof).items()}
            cf = g.cfvs(prof, p, br=br, reach=reach)[""]
            mass = (H.DEAL * r[1 - p][None, :]).sum(1)
            x[p] = ((cf / mass + half) / job["pot"])[CLASS_OF]
        out[k] = x
    return out


def _solve_at(g, r, iters):
    """DCFR on the betting round with the two ranges entering it (a fold before it, at no cost, would do the same)."""
    ssum = {n.key: np.zeros((len(n.names), K)) for n in g.decs}
    reg = {k: np.zeros_like(v) for k, v in ssum.items()}

    def strat():
        out = {}
        for k, x in reg.items():
            pos = np.maximum(x, 0)
            t = pos.sum(0)
            out[k] = np.where(t > 1e-15, pos / np.maximum(t, 1e-15), 1 / len(x))
        return out
    for t in range(1, iters + 1):
        for p in (0, 1):
            s = strat()
            reach = {key: v * r for key, v in g.reaches(s).items()}
            v = g.cfvs(s, p, reach=reach)
            for n in g.decs:
                if n.player == p:
                    q = np.array([v[f"{n.key}|{a}"] for a in range(len(n.names))])
                    reg[n.key] += q - v[n.key]
                    ssum[n.key] += t * t * reach[n.key][p] * s[n.key]
        f = t ** 1.5 / (t ** 1.5 + 1)
        for k in reg:
            reg[k] *= np.where(reg[k] > 0, f, 0.5)
    last = strat()
    return {k: np.where(x.sum(0) > 1e-15, x / np.maximum(x.sum(0), 1e-15), last[k]) for k, x in ssum.items()}


class Loop(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        H.SPECS["toy"] = TOY
        cls.feat = FS.FewFeatures(fl.representative_flops(3))

    @classmethod
    def tearDownClass(cls):
        del H.SPECS["toy"]

    def run_(self, d, plan):
        r = F.Run(d, solver=street_solver, feat=self.feat, spec="toy", plan=plan, tree="toy", features="")
        return r, F.iterate(r, None, "equity", 0.5, log=lambda s: None)

    def test_fixed_point_is_the_joint_equilibrium(self):
        whole = H.Game(TOY, joint(H.tree(TOY), TOY.stack))
        prof = whole.solve({}, 3000)
        self.assertLess(sum(whole.gains(prof, {})), 2e-4)
        v = whole.value(prof, 0, {})
        with tempfile.TemporaryDirectory() as d:
            r, hist = self.run_(os.path.join(d, "a"), "3x60*18")
            self.assertGreater(sum(hist[0]["gain"]), 20)                  # (the start is far off)
            self.assertLess(sum(hist[-1]["gain_post"]), 15.0)              # mbb a hand, both players, postflop included
            self.assertAlmostEqual(hist[-1]["value"][0], v, delta=0.003)
            # a run stopped after fifteen rounds and continued is the same run
            self.run_(os.path.join(d, "b"), "3x60*15")
            _, again = self.run_(os.path.join(d, "b"), "3x60*18")
            self.assertEqual(len(again), 18)
            self.assertAlmostEqual(again[-1]["value"][0], hist[-1]["value"][0], places=9)
            self.assertEqual(again[-1]["freq"], hist[-1]["freq"])

    def test_finer_tree_and_halves(self):
        def solver(job):                                                  # a finer tree that pays the small blind 1% more
            x = street_solver(dict(job, iters=30))
            if job["tree"].startswith("dealt"):
                x = {k: v + np.array([[0.01], [-0.01]], np.float32) for k, v in x.items()}
            return dict(x, info=np.zeros(5))

        def go(d, plan):
            r = F.Run(d, solver=solver, feat=self.feat, spec="toy", plan=plan, tree="toy", features="")
            return r, F.iterate(r, None, "equity", 0.5, log=lambda s: None)
        with tempfile.TemporaryDirectory() as d:
            r, hist = go(os.path.join(d, "a"), "3x30,3x30+3x30,3x30*2")
            self.assertEqual([h.get("fine_flops") for h in hist], [None, 3, 3, 3])     # (measured once, used from then on)
            rnd, g = F.load_round(os.path.join(d, "a")), r.game
            for x in rnd["delta"].values():
                np.testing.assert_allclose(x, [[0.01] * K, [-0.01] * K], atol=1e-6)
            reach = g.reaches(rnd["prof"])
            flop = sum(0.01 * sum(n.inv) * float((H.PRIOR * reach[n.key][0]) @ H.DEAL @ reach[n.key][1]) for n in g.flops)
            quick = {k: x - rnd["delta"][k] for k, x in rnd["avg"].items()}
            for p, sign in ((0, 1), (1, -1)):
                self.assertAlmostEqual(g.value(rnd["prof"], p, rnd["avg"]) - g.value(rnd["prof"], p, quick), sign * flop,
                                       places=6)
            for x in hist[-1]["fine_shift"].values():
                np.testing.assert_allclose(x, [0.01, -0.01], atol=1e-6)
            go(os.path.join(d, "b"), "3x30,3x30+3x30")                     # stopped and continued: the same run
            _, again = go(os.path.join(d, "b"), "3x30,3x30+3x30,3x30*2")
            self.assertAlmostEqual(again[-1]["value"][0], hist[-1]["value"][0], places=6)
            t = F.transfer(g, rnd, rnd)                                    # (to the ranges it was solved at: nothing)
            self.assertLess(max(x["by_class"] for o in t["pots"].values() for x in o.values()), 1e-6)
            self.assertLess(max(t["reply"]), 1e-3)
            for p, x in enumerate(F.leftover(g, rnd).values()):            # (no best reply after a best reply: the same loss)
                self.assertAlmostEqual(x["within"] + x["beyond"], hist[-1]["gain"][p], delta=0.2 * hist[-1]["gain"][p] + 0.1)
            sure = F.leftover(g, dict(rnd, se={k: 0 * x for k, x in rnd["se"].items()}))
            self.assertLess(max(x["within"] for x in sure.values()), 1e-3)
            past = F.history(os.path.join(d, "a"))
            self.assertEqual([x["round"] for x in past], [0, 1, 2, 3])
            self.assertEqual(past[0]["moved"], {})
            self.assertAlmostEqual(past[3]["moved"][""], max(abs(a - b) for a, b in zip(hist[3]["freq"][""],
                                                                                       hist[2]["freq"][""])))
            one = F.one_step(g, rnd, rnd)                                  # (a round's own target, from what it stored)
            for k, x in one["frequencies"].items():
                np.testing.assert_allclose(x, hist[-1]["target"][k], atol=0.02)
            self.assertEqual(len(one["against"]), 2)
            h = F.halves(g, rnd, 300)
            self.assertEqual(set(h["distance"]), {n.key for n in g.decs})
            self.assertTrue(all(x >= -0.01 for c in h["cross"] for x in c))

    def test_subset_values(self):
        rs = np.random.default_rng(3)
        share, w, x = rs.random((2, 8, K)), rs.random((2, 8, K)) + 0.1, rs.random((2, 4, K)) / 10
        mean = (share * w).sum(1) / w.sum(1)
        v = {"a": dict(avg=mean, br=mean, se=np.zeros((2, K)), resid=w * (share - mean[:, None]) / w.sum(1)[:, None])}
        F.add_delta(v, {"a": (x * 2, np.full((2, 4, K), 2.0))})
        np.testing.assert_allclose(v["a"]["avg"], mean + x.mean(1))
        np.testing.assert_allclose(v["a"]["se"], x.std(1, ddof=1) / 2)
        part = F.subset_values(v, lambda i: i % 4 == 1)["a"]
        np.testing.assert_allclose(part, mean + v["a"]["resid"][:, [1, 5]].sum(1) * 4 + x[:, 1])
        np.testing.assert_allclose(F.subset_values(v, lambda i: i >= 0)["a"], v["a"]["avg"])

    def test_classes_the_finer_tree_left_out(self):
        X = F._features()
        self.assertEqual(X.shape, (K, 9))
        true = np.stack([X @ np.linspace(-0.02, 0.03, 9), X @ np.linspace(0.04, -0.01, 9)])
        den = np.ones((2, 3, K))
        den[:, :, ::4] = 0.0                                              # (a quarter of the classes, not measured)
        got = F.delta_of(den * true[:, None, :], den)
        np.testing.assert_allclose(got[:, np.arange(K) % 4 > 0], true[:, np.arange(K) % 4 > 0])
        self.assertLess(np.abs(got - true).max(), 0.01)            # (held to the measured ones' span)
        self.assertTrue((F.delta_of(0 * den, 0 * den) == 0).all())

    def test_compare_of_lz4_with_itself(self):
        g = H.Game(H.SPECS["lizard"])
        lz, e = F.lz4_profile(g.spec)
        pairs, reach = F.lz4_pairs(g, e), g.reaches(lz)
        avg = {k: np.stack([H.at_ranges(pairs[k][p], reach[k][1 - p]) for p in (0, 1)]) for k in pairs}
        st = dict(gain=[0, 0], held=[0, 0], held_se=[0, 0], gain_post=[0, 0], flops=1, value=[0, 0])
        rng = {k: reach[k] for k in pairs}
        c = F.compare_lz4(g, dict(prof=lz, avg=avg, stats=st), dict(stats=st, avg=avg, range=rng))
        for o in c["pots"].values():
            self.assertAlmostEqual(o["SB"]["lz4"] + o["BB"]["lz4"], 1.0, places=6)
            self.assertAlmostEqual(o["SB"]["by_class"], 0.0, places=9)
        for x in (*c["against"], c["distance"], c["ev_loss_error_bb"], c["over_noise"]):
            self.assertAlmostEqual(x, 0.0, places=6)

    def test_plan(self):
        self.assertEqual(F.plan("192x100,32/6x80*2,32/6x80+12x200"),
                         [(192, 1, 100, 0, 0), (32, 6, 80, 0, 0), (32, 6, 80, 0, 0), (32, 6, 80, 12, 200)])
        parts = [F.sample_of(32, 6, k) for k in range(6)]
        self.assertEqual(sorted(f for p in parts for f in p), sorted(fl.representative_flops(192)))
        self.assertEqual(F.sample_of(32, 6, 7), parts[1])
        self.assertEqual([F.step_size(k) for k in (0, 12, 20)], [0.5, 0.5, 0.25])


class FlopSample(unittest.TestCase):
    def setUp(self):
        self.all = fl.representative_flops(60)
        self.feat = FS.FewFeatures(self.all)
        self.r = ranges(5)

    def shares(self, flop, noise=0.0, rng=None):
        """A made-up solve: a share that depends on the hand's equity on the flop, its suits and the flop's texture."""
        E, st = self.feat.at(self.feat.index[tuple(flop)])
        C = FS.meet(flop)
        x = (E * C) @ self.r[1] / np.maximum(C @ self.r[1], 1e-12)
        y = 1.6 * x ** 2 + 0.3 * x * st[:, 3] + 0.05 * FS.texture(flop)[0]
        if noise:
            y = y + noise * np.sin(37 * x + flop[0])                      # (what the regression can't see)
        return y

    def value(self, sample, **kw):
        ys = np.stack([self.shares(f, **kw) for f in sample])
        return FS.estimate(self.feat, sample, [ys], [self.r[1]], [self.r[0]])

    def test_exact_over_every_flop(self):
        e = self.value(self.all, noise=0.1)
        num, den = np.zeros(K), np.zeros(K)
        for f in self.all:
            m = FS.meet(f) @ self.r[1]
            num += np.bincount(CLASS_OF, weights=m * self.shares(f, noise=0.1), minlength=K)
            den += np.bincount(CLASS_OF, weights=m, minlength=K)
        np.testing.assert_allclose(e["plain"][0], num / den, atol=1e-6)
        np.testing.assert_allclose(e["value"][0], num / den, atol=0.004)  # (folds: each residual's fit leaves it out)

    def test_a_subset(self):
        truth = self.value(self.all, noise=0.1)["plain"][0]
        e = self.value(self.all[::3], noise=0.1)
        err, plain = e["value"][0] - truth, e["plain"][0] - truth
        self.assertLess(np.sqrt(np.mean(err ** 2)), 0.45 * np.sqrt(np.mean(plain ** 2)))
        z = err / np.maximum(e["se"][0], 1e-9)
        self.assertLess(np.sqrt(np.mean(z ** 2)), 1.8)                    # (the stated error is about the real one)
        self.assertLess(abs(np.mean(err)), 0.02)


class OtherSolve(unittest.TestCase):
    """The reader of the preflop project's solve (hu_other.py), on files made here in its format."""

    def test_round_trip(self):
        g = H.Game(H.SPECS["preflop"])
        rng = np.random.default_rng(7)
        prof = {n.key: rng.uniform(0.05, 1, (len(n.names), K)) for n in g.decs}
        prof = {k: x / x.sum(0) for k, x in prof.items()}
        word = {"call": {"sb_open": "limp", "bb_vs_limp": "check"}}
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "s.txt")
            with open(p, "w") as f:
                for node, key in O.NODES.items():
                    n = g.nodes[key]
                    for a, act in enumerate(n.names):
                        for c, x in zip(H.CLASSES, prof[key][a]):
                            f.write(f"{node} {word.get(act, {}).get(node, act)} {c} {x:.9f}\n")
            back = O.strategy(p, g)
            for k in prof:
                np.testing.assert_allclose(back[k], prof[k], atol=1e-7)
            m, v = rng.uniform(1, 2, (2, K)), rng.normal(0, 3, (2, K))
            rows = [x[O.ORDER] for q in (0, 1) for x in (m[q], m[q] * v[q])]
            p = os.path.join(d, "f.txt")
            with open(p, "w") as f:
                f.write("0.45 12.5\n" + " ".join(f"{x:.12e}" for r in rows for x in r) + "\n")
            m2, v2, e = O.read_flop(p)
            np.testing.assert_allclose(m2, m)
            np.testing.assert_allclose(v2, v, atol=1e-9)
            self.assertEqual(e, 0.45)
        self.assertEqual(sorted(O.ORDER), list(range(K)))

    def test_flops(self):
        a, b = O.flops_of(0), O.flops_of(12)
        every = set(map(tuple, fl.all_flops()))
        self.assertEqual((len(a), len(b)), (50, 50))
        self.assertTrue(set(a) | set(b) <= every)
        self.assertNotEqual(a, b)

    def test_loses_is_the_gain_of_the_best_reply(self):
        g = H.Game(H.SPECS["lizard"])
        lz, e = F.lz4_profile(g.spec, 300)
        pairs, reach = F.lz4_pairs(g, e), g.reaches(lz)
        avg = {k: np.stack([H.at_ranges(pairs[k][p], reach[k][1 - p]) for p in (0, 1)]) for k in pairs}
        np.testing.assert_allclose(O.loses(g, lz, lz, avg), [1000 * x for x in g.gains(lz, avg)], atol=1e-9)
        reply = g.best_reply(lz, 0, avg)
        self.assertAlmostEqual(O.loses(g, reply, lz, avg)[0], 0.0, places=6)


class RealFlop(unittest.TestCase):
    def job(self, reach, menu=None):
        return dict(flop=fl.representative_flops(9)[4], pot=46.0, stack=77.0, reach=reach, tree="bk64s32", iters=60,
                    menu=menu)

    def test_shares(self):
        r = np.stack([F.floor(x) for x in ranges(6) ** 3])
        for menu in (None, "one-size"):
            with self.subTest(menu=menu):
                self.check_shares(r, F.solve_flop(self.job(r, menu)))

    def test_one_size_menu(self):
        cfg = F.tree_config("bk64s32", 5.0, 97.5, (0.05, 0.5), "one-size")
        self.assertEqual((cfg.bet_sizes["flop"], cfg.later_sizes["raise"]["turn"], cfg.river_buckets, cfg.river_strength),
                         ([0.5], [], 64, 32))
        self.assertEqual(cfg.rake(5.0), 0.25)
        self.assertEqual(cfg.rake(200.0), 0.5)
        self.assertIsNone(F.tree_config("dealt64", 20.0, 90.0).river_buckets)
        r = np.zeros((2, K))
        self.assertEqual(F.fine_tree(r), "dealt16")
        r[0] = 1.0
        self.assertEqual(F.fine_tree(r), "dealt6")
        r[0] = np.linspace(1.0, 0.0, K)                                    # 2% of the heaviest, then the lightest go
        t, n = F.trimmed(r), H.N_IN @ (F.trimmed(r) > 0).any(0)
        self.assertTrue(F.FINE_MOST - 12 < n <= F.FINE_MOST)
        self.assertEqual((t[0] > 0).tolist(), [True] * int((t[0] > 0).sum()) + [False] * int((t[0] == 0).sum()))
        np.testing.assert_array_equal(F.trimmed(np.minimum(r, 0.5) * (np.arange(K) < 60))[:, 60:], 0.0)
        np.testing.assert_array_equal(F.trimmed(r * (np.arange(K) < 60)), r * (np.arange(K) < 60))

    def check_shares(self, r, a):
        C = FS.meet(self.job(r)["flop"])
        tot = 0.0
        w = None
        for p in (0, 1):
            m = r[p][CLASS_OF] * (C @ r[1 - p])
            w = m.sum()
            tot += float(m @ a["avg"][p]) / w
            self.assertGreaterEqual(float(m @ (a["br"][p] - a["avg"][p])) / w, -1e-6)
        self.assertAlmostEqual(tot, 1.0, delta=1e-4)
        self.assertEqual(a["avg"].shape, (2, 1326))
        live = FS.live_mask(self.job(r)["flop"])
        self.assertTrue((a["avg"][:, ~live] == 0).all())


if __name__ == "__main__":
    unittest.main()
