"""Preflop on solved flop values with more than two players (scripts/pf/pot_fixed_point.py) and how such a solve is stored
(engine/pf_potvals.py); W20, docs/GAP_PLAN.md. Every flop solve here is a stand-in: no 6-max game is solved on new values.

- The game: on lz4's own values written as each pot's pairs it pays what lz4's pays at every terminal, and whatever the heads-up
  flops are given, folds, all-ins and three-way flops keep lz4's values.
- The heads-up game run through this code is the heads-up code's run (scripts/pf/hu_fixed_point.py): the same values, winnings
  and leftover at the same strategy, and the same place after several rounds.
- The loop finds the equilibrium of a game whose flop values are known; stopped between rounds or inside one it goes on to the same
  numbers; it stops at its dollar limit.
- The tiers: on fewer flops a pot's values are noisier, not biased, and their standard errors say how noisy.
- The stored file: there and back, read behind its own tag, and no other stored game's bytes or answers change.

About 2 minutes. Run: .venv/bin/python -m unittest scripts/engine/test_pot_fixed_point.py
"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "solver"), str(ROOT / "solver" / "scripts"), str(ROOT), str(ROOT / "scripts" / "pf"),
                str(ROOT / "scripts" / "engine")]

import gto.native  # noqa: E402,F401
import flop_sample as FS  # noqa: E402
import hu_fixed_point as F  # noqa: E402
import hu_game as H  # noqa: E402
import pot_fixed_point as P  # noqa: E402
import test_hu_fixed_point as HU  # noqa: E402
from engine import pf_potvals as V  # noqa: E402
from engine import pf_solve as S  # noqa: E402
from gto import flop_library as fl  # noqa: E402
from gto import pf_study as PS  # noqa: E402
from gto.pf_classes import CLASS_OF, equity_matrix  # noqa: E402

K = H.K
EQ = equity_matrix()


def quiet(_):
    pass


def small():
    return S.Spec(3, (100.0,), rake=(0.05, 3.0))


def played(g, seed=0):
    """A strategy that plays every action with every class."""
    s = np.random.default_rng(seed).uniform(0.05, 1, (len(g.dec), g.A, K)) * g.valid[:, :, None]
    return s / s.sum(1, keepdims=True)


def pairs_of(job):
    """The stand-in's true pair values for a pot, smooth in the hand and different for each pot: (a, c), 0.97 left by the rake."""
    u = H.PRIOR @ EQ.T
    k = round(10 * job["pot"]) % 7 / 100
    return 0.05 + k * (u - 0.5), 0.3 * (u - 0.5) * (0.1 + k)


def known(job):
    """A flop solve's stand-in that pays those values whatever the flop, by the opponent's range."""
    a, c = pairs_of(job)
    S0 = EQ + a[:, None] - c[None, :]
    x = np.stack([H.at_ranges(S0, job["reach"][1]), H.at_ranges(0.97 - S0.T, job["reach"][0])])[:, CLASS_OF].astype(np.float32)
    return dict(avg=x, br=x + np.float32(0.001), info=np.array([0.0, 1.0, 1.0, 100.0, 1.0]))


def bumpy(job):
    """The same with a swing from flop to flop that no feature knows."""
    out = known(job)
    n = np.random.default_rng([sum(x * 53 ** i for i, x in enumerate(job["flop"])), len(job["key"])])
    d = n.normal(0, 0.05) + 0.1 * n.normal(size=K)[CLASS_OF]
    live = FS.live_mask(job["flop"])
    return dict(out, **{k: np.where(live, out[k] + np.stack([d, -d]), 0).astype(np.float32) for k in ("avg", "br")})


class Narrow(unittest.TestCase):
    """Trimmed ranges with few combos left on a flop: a pot's finer flops come to these now and then (round 0's did)."""
    FLOP = (48, 25, 18)

    def job(self, reach, **kw):
        return dict(dict(key="x", pot=40.0, stack=80.0, rake=(0.05, 3.0), reach=reach, menu=F.FINE_MENU, iters=30, flop=self.FLOP,
                         tree="bk64s32"), **kw)

    def ranges(self, want):
        """`want` combos live on the flop, all of them one seat's, the other without two of the classes."""
        n = np.bincount(CLASS_OF[FS.live_mask(self.FLOP)], minlength=K)
        r, left = np.zeros(K), want
        for i in np.argsort(-n, kind="stable"):
            if n[i] in (12, 4) and n[i] <= left:                           # (classes the flop takes nothing from)
                r[i], left = 1.0, left - n[i]
        self.assertEqual(left, 0)
        return np.stack([r, np.where(np.isin(np.arange(K), np.nonzero(r)[0][:2]), 0.0, r)])

    def test_as_many_combos_as_buckets(self):
        from gto import core
        got, seen = {}, []
        real = core.evaluate

        def spy(*a):
            seen.append(real(*a))
            return seen[-1]
        for n in (60, 64, 68):
            with mock.patch.object(core, "evaluate", spy):
                got[n] = F.solve_flop(self.job(self.ranges(n)))
            self.assertTrue(np.isfinite(got[n]["avg"]).all() and np.abs(got[n]["avg"]).max() > 0.1)
            self.assertEqual(any(x is None for x in seen), n == 64)        # (only there does the core turn the tree down)
            self.assertGreaterEqual(float((got[n]["br"] - got[n]["avg"]).min()), -1e-3)
            seen.clear()

    def test_numpy_is_the_core(self):
        from gto import core
        from gto.solver import solve
        r = self.ranges(120)
        for tree in ("bk64s32", "dealt16"):
            sol = solve(list(self.FLOP), r[1][CLASS_OF], r[0][CLASS_OF], 40.0, 80.0, max_iters=30, time_budget=1e9,
                        cfg=F.tree_config(tree, 40.0, 80.0, (0.05, 3.0), F.FINE_MENU))
            u = core.evaluate(sol.solver, [(sol.root, p, sol.r0, sol.r1, m) for p in (0, 1) for m in (core.AVG, core.BR)])
            self.assertIsNotNone(u)
            for x, y, w in zip(u, F.by_numpy(sol), (sol.r0, sol.r0, sol.r1, sol.r1)):
                np.testing.assert_allclose(y[0][w > 0], x[0][w > 0], atol=1e-5 * np.abs(x).max())

    def test_a_range_the_flop_takes_whole(self):
        """Aces alone on three aces: no pair of hands to weigh a value by, so the solver isn't asked and nothing is measured."""
        flop, r = (48, 49, 50), np.zeros((2, K))
        r[0, CLASS_OF[np.nonzero(~FS.live_mask((48,)) & ~FS.live_mask((49,)))[0][0]]] = 1.0
        r[1] = self.ranges(60)[0]
        got = [F.solve_flop(self.job(r, flop=flop, tree=tree)) for tree in ("bk64s32", "dealt16")]
        self.assertEqual([float(np.abs(x["avg"]).max()) for x in got], [0.0, 0.0])
        num, den = F.tree_delta([flop], {0: got[:1]}, {0: got[1:]}, {0: r})[0]
        self.assertEqual(float(den[0].sum()), 0.0)
        np.testing.assert_array_equal(F.delta_of(num, den), np.zeros((2, K)))


    def test_a_hand_that_blocks_all_the_others(self):
        """Queens on two queens against queens alone: no hand to meet, so no value, and the sums stay finite."""
        flop, r = (40, 13, 6), np.zeros((2, K))                            # (one queen there: three combos of queens left)
        r[1, CLASS_OF[np.nonzero(~FS.live_mask((40,)) & ~FS.live_mask((41,)))[0][0]]] = 1.0
        r[0] = np.maximum(self.ranges(120)[0], r[1])
        got = [F.solve_flop(self.job(r, flop=flop, tree=tree, iters=60)) for tree in ("bk64s32", "dealt16")]
        for x in got:
            self.assertTrue(np.isfinite(x["avg"]).all() and np.isfinite(x["br"]).all())
            self.assertLess(float(np.abs(x["avg"]).max()), 10)
        num, den = F.tree_delta([flop], {0: got[:1]}, {0: got[1:]}, {0: r})[0]
        self.assertTrue(np.isfinite(num).all() and den[0].sum() > 0)
        job = dict(key="x", out=os.path.join(tempfile.mkdtemp(), "0.npz"), max_mb=1e9, i=0)
        with mock.patch.object(P, "pot_sums", lambda *a: dict(info=np.zeros((1, 5)), fnum=np.array([np.nan]))):
            self.assertRaises(FloatingPointError, P.pot_work, job, feat=1, solver=1)
        self.assertFalse(os.path.exists(job["out"]))


class Game(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = small()
        cls.lz, cls.g = cls.spec.game(), V.game(cls.spec)
        cls.reach = cls.g._down(played(cls.g))

    def terms(self, g):
        x = np.zeros((g.N + 1, g.n, K))
        with np.errstate(all="ignore"):
            g._term_values(self.reach, x)
        return x

    def test_only_heads_up_flops_change(self):
        g, want = self.g, self.terms(self.lz)
        g.set_lz4()
        np.testing.assert_array_equal(self.terms(g), want)                # (nothing given: lz4's game)
        n = np.random.default_rng(1)
        P_ = len(g.pots)
        self.assertGreater(P_, 10)
        self.assertGreater(len(g.three[0]), 0)
        rest = np.setdiff1d(g.terms, g.terms[g.pot_rows])
        self.assertTrue(all(g.nodes_all[k].kind == "fold" or g.nodes_all[k].allin or len(g.nodes_all[k].active) == 3 for k in rest))
        for give in (lambda: g.set_pots(n.normal(0, 0.1, (P_, K)), n.normal(0, 0.1, (P_, K)), np.full(P_, 0.9)),
                     lambda: g.set_shares(n.uniform(0, 1, (P_, 2, K)))):
            give()
            got = self.terms(g)
            np.testing.assert_array_equal(got[rest], want[rest])
            T = g.terms[g.pot_rows]
            self.assertGreater(np.abs(got[T] - want[T]).max(), 1e-6)
            others = [(t, q) for t, i, o in zip(T, g.pot_ip, g.pot_oop) for q in range(g.n) if q not in (i, o)]
            for t, q in others:                                            # (nor does the folded seat's value)
                np.testing.assert_array_equal(got[t, q], want[t, q])

    def test_pairs_and_shares_pay_alike(self):
        """Pair values pay each class what their shares at the ranges that arrive do, and lz4's values given as shares pay lz4's."""
        g, want = self.g, self.terms(self.lz)
        n = np.random.default_rng(2)
        P_, T = len(g.pots), g.terms[g.pot_rows]
        a, c, total = n.normal(0, 0.1, (P_, K)), n.normal(0, 0.1, (P_, K)), n.uniform(0.9, 1, P_)
        r = self.reach[T] / H.PRIOR
        v = np.stack([np.stack([H.at_ranges(EQ + a[i][:, None] - c[i], r[i, g.pot_oop[i]]),
                                H.at_ranges(total[i] - (EQ + a[i][:, None] - c[i]).T, r[i, g.pot_ip[i]])]) for i in range(P_)])
        g.set_pots(a, c, total)
        x = self.terms(g)
        g.set_shares(v)
        np.testing.assert_allclose(self.terms(g), x, atol=2e-6)
        g.set_shares(np.zeros((P_, 2, K)))
        zero = self.terms(g)
        g.set_shares(np.ones((P_, 2, K)))
        one = self.terms(g)
        ends = np.stack([g.pot_ip, g.pot_oop], 1)
        at = (T[:, None], ends)
        share = (want[at] - zero[at]) / (one[at] - zero[at])               # lz4's
        g.set_shares(share)
        np.testing.assert_allclose(self.terms(g), want, atol=2e-6)


class HeadsUp(unittest.TestCase):
    """The pilot's game, by the pilot's code and by this."""

    def test_same_run(self):
        memo = {}

        def finer(job, x):                                                 # (a finer tree that pays position 1% more)
            return {n: v + np.array([[0.01], [-0.01]], np.float32) for n, v in x.items()} if job["tree"].startswith("dealt") else x

        def street(job):                                                   # (a betting round: the same on every flop)
            k = (job["pot"], job["iters"], job["reach"].tobytes())
            if k not in memo:
                memo[k] = HU.street_solver(dict(job, iters=40))
            x = finer(job, memo[k])
            live = FS.live_mask(job["flop"])
            return {n: np.where(live, v, 0) for n, v in x.items()} | {"info": np.zeros(5)}

        def smooth(job):
            x = finer(job, {n: v for n, v in known(job).items() if n != "info"})
            return x | {"info": np.zeros(5)}

        feat = FS.FewFeatures(fl.representative_flops(3))
        spec = H.SPECS["lizard"]
        g = V.game(S.Spec(2, (100.0,)))
        prof, e = F.lz4_profile(spec, 400)
        tree = H.Game(spec)
        keys = {}                                                          # this game's decision and pot of each of theirs

        def rec(a, b):
            keys[b.key] = a.index
            for x, y in zip(a.children, b.kids):
                rec(x, y)
        rec(g.root, tree.root)
        dec = {k: g.dec_of[i] for k, i in keys.items() if g.dec_of[i] >= 0}
        pot = {n.key: next(i for i, nd in enumerate(g.pots) if nd.index == keys[n.key]) for n in tree.flops}
        self.assertEqual(sorted(pot.values()), list(range(7)))
        s0 = np.zeros((len(g.dec), g.A, K))
        for k, d in dec.items():
            s0[d, :len(prof[k])] = prof[k]
        with tempfile.TemporaryDirectory() as d:
            p0 = os.path.join(d, "start.npz")
            np.savez(p0, **{f"prof:{k}": x.astype(np.float32).astype(float) for k, x in prof.items()})
            def both(name, solver, text):
                a = F.Run(os.path.join(d, name), solver=solver, feat=feat, spec="lizard", plan=text, tree="toy", features="")
                b = P.Run(os.path.join(d, name + "-pots"), on=g, start=s0, solver=solver, feat=feat, plan=text, tree="toy", iters=1500)
                return a, F.iterate(a, None, p0, 0.5, log=quiet), b, P.iterate(b, log=quiet)

            a, theirs, b, mine = both("street", street, "3x40+3x40")        # the same strategy: the same numbers
            x, y = F.load_round(a.dir, 0), b.load(0)
            for k, i in pot.items():
                for w in ("avg", "br", "se"):
                    np.testing.assert_allclose(y[w][i], x[w][k], atol=2e-5, err_msg=f"{w} {k}")
            left = list(F.leftover(tree, x).values())
            for p in (0, 1):
                for w in ("value", "gain", "gain_post", "held", "held_se"):
                    self.assertAlmostEqual(mine[0][w][p], theirs[0][w][p], delta=2e-3, msg=w)
                for w in ("within", "beyond", "plays_beyond"):
                    self.assertAlmostEqual(mine[0]["leftover"][p][w], left[p][w], delta=2e-2, msg=w)
            for k, i in dec.items():
                np.testing.assert_allclose(y["freq"][i, :len(prof[k])], theirs[0]["freq"][k], atol=1e-3)
            self.assertGreater(sum(mine[0]["held"]), 100)

            a, theirs, b, mine = both("smooth", smooth, "3x40+3x40,3x40*15")   # and from there to the same place
            for m, t in zip(mine, theirs):
                self.assertEqual(m["step"], t["step"])
                self.assertAlmostEqual(m["value"][0], t["value"][0], delta=0.002)
                self.assertAlmostEqual(sum(m["gain"]), sum(t["gain"]), delta=1.0 + 0.02 * sum(t["gain"]))
            end = b.load(15)
            for k, i in dec.items():
                if end["arrive"][i] >= P.COMMON:
                    np.testing.assert_allclose(end["freq"][i, :len(prof[k])], theirs[15]["freq"][k], atol=1.5, err_msg=k)
            self.assertLess(sum(mine[-1]["gain"]), 0.1 * sum(mine[0]["gain"]))


class Loop(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.feat = FS.FewFeatures(fl.representative_flops(16))
        cls.g = V.game(small())
        cls.s0 = np.where(cls.g.valid[:, :, None], 1.0, 0) / cls.g.valid.sum(1)[:, None, None] * np.ones(K)

    def go(self, d, plan, solver=bumpy, **kw):
        r = P.Run(d, on=self.g, start=self.s0, solver=solver, feat=self.feat, plan=plan, tree="toy", iters=150)
        return r, P.iterate(r, log=quiet, **kw)

    def test_finds_the_equilibrium_of_known_values(self):
        with tempfile.TemporaryDirectory() as d:
            r, hist = self.go(os.path.join(d, "a"), "16x50*26", known)       # (every flop: exact)
            self.assertGreater(sum(hist[0]["gain"]), 300)
            self.assertLess(sum(hist[-1]["gain"]), 0.02 * sum(hist[0]["gain"]))
            end = r.load(25)
            for i, nd in enumerate(self.g.pots):                           # the pairs it found are the true ones' values
                a, c = pairs_of(dict(key=P.line_of(nd), pot=self.g.pot_chips[i]))
                S0 = EQ + a[:, None] - c[None, :]
                np.testing.assert_allclose(end["avg"][i, 0], H.at_ranges(S0, end["range"][i, 1]), atol=1e-4)
                self.assertAlmostEqual(end["total"][i], 0.97, delta=1e-4)
            self.assertTrue(all(x["plays_beyond"] >= 0 for x in hist[-1]["leftover"]))
            s = P.settled(r)
            self.assertEqual((s["rounds"], s["planned"], len(s["moved"])), (26, 26, 3))

    def test_a_stop_changes_nothing(self):
        plan = "8-4-2x50+4-2-2x50,8-4-2x50,8-4-2x50+4-2-2x50"
        same = lambda x, y: [np.testing.assert_array_equal(x[n], y[n], err_msg=n) for n in x if n != "stats"]   # noqa: E731
        with tempfile.TemporaryDirectory() as d:
            a, _ = self.go(os.path.join(d, "a"), plan)
            self.go(os.path.join(d, "b"), plan, until=0)                   # stopped after a round
            b = os.path.join(d, "b")
            self.assertEqual(sorted(os.listdir(b)), ["round0.npz", "run.json"])
            calls = []

            def dies(job):                                                 # and inside the next
                calls.append(job["key"])
                if len(calls) > 40:
                    raise KeyboardInterrupt
                return bumpy(job)
            with self.assertRaises(KeyboardInterrupt):
                self.go(b, plan, dies)
            done = len(os.listdir(os.path.join(b, "r1")))
            self.assertGreater(done, 2)
            kept = []
            r, hist = self.go(b, plan, lambda job: kept.append(job["key"]) or bumpy(job), until=1)
            self.assertEqual(len(set(kept)), len(self.g.pots) - done)      # (the pots it had aren't solved again)
            r, hist = self.go(b, plan)
            self.assertEqual(len(hist), 3)
            for k in range(3):
                same(a.load(k), r.load(k))
                x, y = (dict(z.load(k)["stats"], wall=0) for z in (a, r))
                self.assertEqual(x, y)
            self.assertEqual(sorted(os.listdir(b)), ["round0.npz", "round1.npz", "round2.npz", "run.json"])

    def test_stops_at_its_limit(self):
        with tempfile.TemporaryDirectory() as d:
            m = P.Meter(d, 16, 2.0)
            self.assertAlmostEqual(m.rate, 16 * (0.0473 + 0.016))
            m.t -= 3600
            m.tick()
            self.assertAlmostEqual(m.dollars, m.rate, places=3)
            m = P.Meter(d, 16, 2.0)                                        # (the folder's whole cost, not this submission's)
            m.t -= 3600
            with self.assertRaises(P.OverBudget):
                m.tick()
            with self.assertRaises(P.OverBudget):
                self.go(d, "8-4-2x50", meter=P.Meter(d, 16, 2.0))
            self.assertEqual(len(os.listdir(os.path.join(d, "r0"))), 1)    # (what was solved is kept)

    def test_by_name(self):
        """A stored game by its name, started from its stored strategy; the folder stays that game's."""
        with tempfile.TemporaryDirectory() as d:
            r = P.Run(d, game="2max_100bb", feat=self.feat, plan="32/384x100")
            self.assertEqual((r.spec.key, len(r.g.pots)), ("lz4_2max_100bb", 7))
            s = r.start()
            np.testing.assert_allclose(s.sum(1), 1, atol=1e-6)
            jobs = r.jobs(0, P.plan(r.kw["plan"])[0], s, P.tiers(P.spots(r.g, s)[2]), 0)
            self.assertEqual(sorted((j["pot"], j["stack"]) for j in jobs)[0], (2.0, 99.0))
            self.assertEqual(P.Run(d).kw["game"], "2max_100bb")
            for other in ("6max_100bb_r5c3_ch", "no such game"):
                with self.assertRaises(SystemExit):
                    P.Run(d, game=other)
            with self.assertRaises(SystemExit):
                P.Run(os.path.join(d, "x"), game="no such game")

    def test_timing(self):
        """The timing test's arithmetic, on made-up solves."""
        with tempfile.TemporaryDirectory() as d:
            r = P.Run(d, on=self.g, start=self.s0, solver=known, feat=self.feat, plan="8-4-2x50+4-2-2x50,8-4-2x100*2", tree="toy", iters=100)
            t = P.timing(r, [2, 4], P.Meter(d, 2, 5.0), quiet, pools=False,
                         solve=lambda j: (j["tag"], np.array([0, 2.0, 4.0 if j["tag"][0] == "finer" else 2.0, 300, 1])))
            two, four = (t["workers"][x]["dollars"] for x in ("2", "4"))
            self.assertEqual(set(two), {"rounds 0-0", "rounds 1-2", "all"})
            self.assertLessEqual(four["all"], two["all"])
            self.assertEqual(sum(t["tiers"]), len(self.g.pots))


class Tiers(unittest.TestCase):
    def test_plan_and_samples(self):
        p = P.plan(P.PLAN)
        self.assertEqual(len(p), 39)
        self.assertEqual([k for k, r in enumerate(p) if r["fine"]], [0, 8, 16, 30, 38])
        self.assertEqual((p[0]["flops"], p[22]["flops"], p[23]["flops"], p[38]["base"]), ((32, 12, 8), (32, 12, 8), (96, 24, 8), "new"))
        self.assertEqual(P.plan("32/384x100")[0]["flops"], (32, 32, 32))
        full = fl.representative_flops(384)
        new = P.new_flops(96)
        self.assertEqual(len(set(new)), 96)
        self.assertFalse(set(new) & set(full))
        for n in (96, 32, 12, 8):                                          # a tier's samples are disjoint and make up the 384
            parts = [P.sample_of(full, n, k) for k in range(384 // n)]
            self.assertEqual(sorted(f for q, _ in parts for f in q), sorted(full))
            for q, fold in parts:
                self.assertEqual(len(q), n)
                self.assertLessEqual(np.bincount(fold, minlength=4).max(), -(-n // 4) + 1)
        where = {}                                                         # a flop is in one fold whatever the sample
        for n in (96, 32, 12, 8):
            for k in range(384 // n):
                for f, q in zip(*P.sample_of(full, n, k)):
                    self.assertEqual(where.setdefault(f, q), q)
        w = dict(zip(*FS.flops()))                                         # the new flops are by weight, as the 384 are
        pairs = [np.mean([len({c // 4 for c in f}) < 3 for f in q]) for q in (new, full)]
        self.assertAlmostEqual(pairs[0], pairs[1], delta=0.03)
        self.assertEqual(len(w), 1755)

    def test_by_reach(self):
        pot = np.array([0.5, 0.0005, 0.3, 0.19, 0.0085, 0.001])
        self.assertEqual(P.tiers(pot).tolist(), [0, 2, 0, 0, 1, 1])

    def test_fewer_flops_no_bias(self):
        """Every disjoint sample of a size, on flops whose values are known: their mean is the mean over all the flops, and they
        scatter as their standard errors say."""
        feat = FS.FewFeatures(fl.representative_flops(48))
        n = np.random.default_rng(5)
        r = np.stack([np.clip(n.uniform(-0.5, 1.2, K), 1e-5, 1) for _ in range(2)])
        jobs = [dict(key=k, pot=10.0, stack=50.0, rake=None, reach=r, tree="toy", iters=1, fine=None, max_mb=1e9, held=8, features="")
                for k in ("a", "bb", "ccc")]

        def values(size, turn):
            with tempfile.TemporaryDirectory() as d:
                todo = []
                for i, j in enumerate(jobs):
                    flops, fold = P.sample_of(feat.flops, size, turn)
                    todo.append(dict(j, flops=flops, fold=fold, out=os.path.join(d, f"{i}.npz")))
                    P.pot_work(todo[-1], feat, bumpy)
                m = []
                for j in todo:
                    with np.load(j["out"]) as z:
                        m.append((z["XtX"], z["Xty"]))
                for j, p in zip(todo, P.priors(m, [1, 1, 1], [size] * 3)):
                    j["prior"] = p
                return [P.value_work(j, feat) for j in todo]
        true = [v["avg"] for v in values(48, 0)]
        w = H.PRIOR * r / (r @ H.PRIOR)[:, None]
        for size in (24, 12, 8):
            got = [values(size, t) for t in range(48 // size)]
            for i in range(3):
                x = np.stack([v[i]["avg"] for v in got])
                se = np.stack([v[i]["se"] for v in got])
                off = x.mean(0) - true[i]
                self.assertLess(np.sqrt((w * off ** 2).sum()), 0.012, msg=f"{size} flops")      # (a class swings 0.1 a flop)
                rms, said = np.sqrt((w * (x - true[i]) ** 2).sum(-1).mean()), np.sqrt((w * se ** 2).sum(-1).mean())
                self.assertGreater(rms, 0.3 * said)
                self.assertLess(rms, 1.5 * said)


class Stored(unittest.TestCase):
    KEY = "lz4_6max_100bb_r5c3_ch"

    @classmethod
    def setUpClass(cls):
        cls.spec = next(s for s in S.stored_games() if s.key == cls.KEY)
        g = cls.g = V.game(cls.spec)
        n = np.random.default_rng(7)
        cls.a, cls.c = n.normal(0, 0.1, (2, len(g.pots), K))
        cls.total = n.uniform(0.9, 1, len(g.pots))
        g.ssum[:] = played(g, 3)                                           # (made up: no solve)
        g.set_pots(cls.a, cls.c, cls.total)
        cls.blob = V.pack(g, 1.25, dict(iterations=700, rounds=39))

    def test_there_and_back(self):
        note, play, a, c, total = V.unpack(self.blob)
        self.assertEqual(note, dict(iterations=700, rounds=39))
        np.testing.assert_allclose(a, self.a, atol=V.STEP)
        np.testing.assert_allclose(c, self.c, atol=V.STEP)
        np.testing.assert_allclose(total, self.total, atol=1e-6)
        s = V.PotSolve(self.spec, self.blob)
        np.testing.assert_allclose(s.game.average(), self.g.average(), atol=0.006)
        for bad in (b"PFS1" + self.blob[4:], self.blob[:-40], b"<!doctype html>"):
            with self.assertRaises(Exception):
                V.PotSolve(self.spec, bad)

    def test_behind_its_own_tag(self):
        """One game answered from a file of the new kind: its answers say so, and every other stored game's are what they were."""
        others = [next(s for s in S.stored_games() if s.key == f"lz4_{k}") for k in ("6max_100bb_r5c3", "6max_100bb")]
        opens = [dict(pos="UTG", action="fold")]
        ask = lambda s: json.dumps(S.held(s).node(opens), sort_keys=True)  # noqa: E731
        S._HELD.clear()
        before, lz = [ask(s) for s in others], ask(self.spec)
        raw = {s.key: S.read_stored(s.key) for s in (*others, self.spec)}
        name = V.key_of(self.KEY)
        self.assertEqual(name, "lz6_6max_100bb_r5c3_ch")
        files = {name: self.blob}
        real = S.read_file
        with mock.patch.object(S, "read_file", lambda n: files.get(n) if n.startswith("lz6") else real(n)), \
                mock.patch.object(S, "POTS", frozenset([self.KEY])):
            S._HELD.clear()
            s = S.held(self.spec)
            self.assertIsInstance(s, V.PotSolve)
            self.assertIs(S.held(self.spec), s)                            # (kept)
            r = s.node(opens)
            self.assertEqual((s.spec.key, r["pf_model"]), (name, V.MODEL))
            self.assertIn("three-way", r["pf_values"])
            self.assertNotIn("pf_3bet", r)
            self.assertNotEqual(json.dumps(r, sort_keys=True), lz)
            self.assertEqual([ask(x) for x in others], before)
            self.assertEqual({k: S.read_stored(k) for k in raw}, raw)
            for blob in (None, b"<!doctype html>", self.blob[:200]):       # its file missing or cut: lz4's answer
                files[name] = blob
                S._HELD.clear()
                self.assertEqual(ask(self.spec), lz)
        S._HELD.clear()
        self.assertEqual([ask(s) for s in (*others, self.spec)], [*before, lz])
        self.assertEqual(S.POTS, frozenset())                              # nothing is served this way yet

    def test_report_and_pack(self):
        """The bar read off a run's files, here lz4's own stored strategy on made-up values: it scores what lz4 does."""
        g = V.game(self.spec)
        s = PS.unpack(g, S.read_file(self.KEY)).astype(np.float32)
        with tempfile.TemporaryDirectory() as d:
            r = P.Run(d, on=g, spec=self.spec, plan="32-12-8/384x100*3,96-24-8/newx200")
            for k in range(4):
                st = dict(held=[20.0] * 6 if k == 0 else [1.9] * 6, held_se=[0.1] * 6, moved=[["first", "UTG", 0.5]], three_way=0.03,
                          leftover=[dict(plays_beyond=2.0)] * 6)
                F._save(r.path(k), stats=np.array(json.dumps(st)), prof=s, a=self.a, c=self.c, total=self.total)
            out = P.report(r, {"held_out_points": 3.0})
            lz, new = out["scores"]["lz4"], out["scores"]["new"]
            self.assertEqual((lz["mae"], lz["miss"], lz["facts_off"]), (new["mae"], new["miss"], new["facts_off"]))
            self.assertEqual((lz["miss"], lz["facts_off"], round(lz["mae"], 2)), (11, 11, 2.92))        # (the stored file's)
            self.assertEqual({k[0]: x["ok"] for k, x in out["bar"].items()}, {"1": True, "2": True, "3": False, "4": False, "5": True})
            self.assertFalse(out["passes"])
            self.assertEqual((out["bar"]["4 hands out of order facing a 3bet"]["mark"], lz["out_of_order"]), (3, 4))
            with mock.patch.object(P, "SPOTS_OUT", 11), mock.patch.object(P, "ORDER_OFF", 4):
                self.assertTrue(P.report(r, {"held_out_points": 3.0})["passes"])
                self.assertFalse(P.report(r, {"held_out_points": 2.9})["passes"])
            self.assertGreater(out["grades_changed"]["all"]["spots"], 80)
            f = os.path.join(d, "x.bin")
            P.pack(r, f)
            x = V.PotSolve(self.spec, Path(f).read_bytes())
            self.assertEqual((x.note["rounds"], x.iters), (4, 700))
            self.assertAlmostEqual(x.mbb * P.dealt(self.g), 1.9, places=4)        # (the page adds the deal back)

    def test_grades_between_a_solve_and_itself(self):
        s0 = played(self.g, 3)
        x = P.solve_of(self.spec, self.g, s0)
        with mock.patch.object(P, "COMMON", 0.02):
            got = P.grade_changes(x, x)
            self.assertEqual((got["all"]["changed"], got["all"]["any_changed"], got["all"]["unread"]), (0, 0, 0))
            self.assertGreater(got["first in"]["spots"], 3)
            self.assertIn("facing an open", got)
            other = V.game(self.spec)
            other.set_pots(self.a + 0.2, self.c, self.total)
            self.assertGreater(P.grade_changes(x, P.solve_of(self.spec, other, played(other, 4)))["all"]["any_changed"], 1)


if __name__ == "__main__":
    unittest.main()
