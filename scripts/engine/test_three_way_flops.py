"""Three-way flops solved at a preflop solve's own ranges (scripts/pf/three_way_flops.py), docs/ACCURACY.md 47.10. The 3-max game with
one three-way flop, and one real three-player solve, small.

- The game: with nothing added it pays what PotGame does; given solved shares it pays those at that pot and nothing else moves.
- A solve: equities add to the pot, shares to what the rake leaves of it, and every class has a value.
- A flop solved at new ranges counts as the change from the same flop at the old ones.
- The rounds go on from a run's last, and a stop between two changes nothing.

Under a minute. Run: .venv/bin/python -m unittest scripts/engine/test_three_way_flops.py
"""
import os
import shutil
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
import pot_fixed_point as P  # noqa: E402
import test_pot_fixed_point as T  # noqa: E402
import three_way_flops as W  # noqa: E402
from engine import pf_potvals as V  # noqa: E402

K = W.K
LINE = "BTN raise 2.5, SB call, BB call"


def fake(job):
    """A stand-in for a three-way solve: shares that go by the class, the flop and how wide the third seat's range is."""
    if not os.path.exists(job["out"]):
        den = np.ones((3, K)) * (1 + job["flop"][0] % 5)
        num = den * (0.3 + 0.1 * np.sin(np.arange(3 * K).reshape(3, K) + job["flop"][1]) + 0.05 * job["reach"][2].mean())
        P.F._save(job["out"], num=num, den=den, eq=den / 3)
    return job["out"]


@mock.patch.object(W, "POTS", [LINE])
class Three(unittest.TestCase):
    def setUp(self):
        self.g = W.three_game(V.game(T.small()))
        self.s = T.played(self.g)
        self.d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.d, True)

    def terms(self, g):
        x = np.zeros((g.N + 1, g.n, K))
        with np.errstate(all="ignore"):
            g._term_values(g._down(self.s), x)
        return x

    def test_only_that_pot_changes(self):
        g, plain = self.g, V.game(T.small())
        k, seats = W.pot_of(g, LINE)
        self.assertEqual([g.positions[q] for q in seats], ["SB", "BB", "BTN"])
        was = self.terms(plain)
        np.testing.assert_array_equal(self.terms(g), was)
        want = np.random.default_rng(1).uniform(0.1, 0.5, (3, K))
        g.set_three([(k, seats, want - W.formula(g, self.s, k, seats)[0])])
        now = self.terms(g)
        m, inv = g._masses(g._down(self.s))[k], np.asarray(g.nodes_all[k].inv, float)
        for i, q in enumerate(seats):
            np.testing.assert_allclose(now[k, q] / np.delete(m, q, 0).prod(0), want[i] * inv.sum() - inv[q], atol=1e-9)
        now[k], was[k] = 0, 0
        np.testing.assert_array_equal(now, was)

    def test_a_real_solve(self):
        g = self.g
        job = W.jobs_at(g, self.s, W.flops_of(192), [40], self.d, buckets=4, river_step=6, bets=[0.5], iters=100, target=1.0)[0]
        W.solve(job)
        with np.load(job["out"]) as z:
            z = {n: z[n] for n in z.files}
        w = np.maximum(job["reach"], W.EVERY)
        self.assertTrue((z["den"] > 0).all())
        self.assertAlmostEqual(float((w * z["eq"]).sum() / (w * z["den"]).sum() * 3), 1.0, delta=1e-3)
        got = float((w * z["num"]).sum() / (w * z["den"]).sum() * 3)
        self.assertLess(got, 0.951)                                        # (5% at least, up to 3bb of the 7.5 in the pot)
        self.assertGreater(got, 0.6)

    def test_the_change_from_the_same_flops(self):
        g, flops = self.g, W.flops_of(16)
        for j in W.jobs_at(g, self.s, flops, list(range(16)), self.d + "/base"):
            fake(j)
        add = W.over_formula(g, self.s, self.d + "/base", 16)
        for j in W.jobs_at(g, self.s, flops, [1, 5, 9, 13], self.d + "/new"):
            fake(j)
        same = W.over_formula(g, self.s, self.d + "/base", 16, self.d + "/new", [1, 5, 9, 13])
        np.testing.assert_allclose(same[0][2], add[0][2], atol=1e-12)      # (the same ranges: no change, whatever the flops)

    def test_goes_on_and_picks_up(self):
        flops = W.flops_of(16)
        plan = "4-4-4/8x20*2"
        with mock.patch.object(W, "solve", fake):
            def go(d, more, until=None):
                feat = T.Loop.feat
                run = P.Run(d, on=V.game(T.small()), start=self.s, solver=T.bumpy, feat=feat, plan=plan + more, iters=30)
                return run, P.iterate(run, log=T.quiet) if not more else W.go_on(run, 2, self.d + "/base", 16, None, log=T.quiet)
            T.Loop.setUpClass()
            go(self.d + "/a", "")
            for j in W.jobs_at(self.g, self.s, flops, list(range(16)), self.d + "/base"):
                fake(j)
            shutil.copytree(self.d + "/a", self.d + "/b")
            whole, _ = go(self.d + "/a", ",4-4-4/8x20*3")
            go(self.d + "/b", ",4-4-4/8x20*2")
            again, _ = go(self.d + "/b", ",4-4-4/8x20*3")
        self.assertEqual(P.rounds_of(whole), 5)
        np.testing.assert_array_equal(whole.load(4)["next"], again.load(4)["next"])
        self.assertGreater(np.abs(whole.load(4)["prof"] - whole.load(2)["prof"]).max(), 1e-3)


if __name__ == "__main__":
    unittest.main()
