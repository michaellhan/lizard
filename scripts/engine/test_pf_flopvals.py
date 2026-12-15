"""engine/pf_flopvals.py (lz5: heads-up flop values from the flop library's solves) and pf_engine's `cross` option (W16;
docs/ACCURACY.md section 40).

- The generated data: every heads-up spot of the library stage, its a and c decoded to 169 values, ranges non-empty, the
  depth factors 1 at 100bb.
- Spot choice: a 6-max library spot's own seats read it ("exact"); 7 to 9-handed seats go by how many act after them
  (9-max's UTG2 reads 8-max's UTG1, "seats"); heads-up's 3bet pot, with no heads-up spot, the nearest 6-max one.
- Depth: a spot's own depths are read as they are and interpolated between; past them the excess is scaled by the
  measured factor.
- The model: shares are pairs (eq + a[i] - c[j]), the fallback values what no spot covers, a limped pot away from
  heads-up reads a single-raised spot, and the game's sources say which.
- pf_engine's `cross` (removal across seats) is pf_full.py's class-level `cross` exactly, leaves heads-up games
  untouched, and is off by default (lz4's games: scripts/engine/test_pf_engine.py).
- scripts/pf/eval_flopvals.py's `--rake-growth` (W16c, section 45; an experiment): a constant 2.5 is the engine's charge,
  knots interpolate in log SPR.

About 5 s. Run: .venv/bin/python -m unittest scripts/engine/test_pf_flopvals.py
"""
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "solver"))
sys.path.insert(0, str(ROOT))

import gto.native  # noqa: E402,F401
from gto.pf_classes import equity_matrix  # noqa: E402
from engine import pf_engine as E, pf_flopvals as F, pf_full as FF, pf_model as M, pf_solve as P  # noqa: E402

RAKE = (0.05, 4.0)


def lz5_game(spec, cross=False):
    root, pos = spec.build()
    return E.Game(root, pos, lambda d: F.flop_model(d, spec.players), spec.seat_stacks(), rake=spec.rake,
                  ante=spec.ante, cross=cross)


class Data(unittest.TestCase):
    def test_every_spot_decodes(self):
        sp = F.spots()
        self.assertEqual(len(sp), 53)
        for s in sp.values():
            self.assertEqual(s.a.shape, (169,))
            self.assertEqual(s.c.shape, (169,))
            self.assertTrue(s.ina.any() and s.inc.any(), s.id)
            self.assertTrue(np.isfinite(s.a).all() and np.isfinite(s.c).all(), s.id)
            self.assertLess(float(np.abs(s.a).max()), 1.5, s.id)
        self.assertEqual({s.t for s in sp.values()}, {0, 1, 2, 3})

    def test_depth_factors(self):
        for t in (0, 1, 2, 3):
            self.assertAlmostEqual(F.factor(t, 100.0), 1.0)
            self.assertLess(F.factor(t, 20.0), F.factor(t, 40.0) + 1e-9)
        self.assertAlmostEqual(F.factor(1, 250.0), F.factor(1, 200.0))
        self.assertAlmostEqual(F.factor(2, 70.0), (F.factor(2, 40.0) + 1.0) / 2)


class Choice(unittest.TestCase):
    def test_library_seats_read_their_own_spot(self):
        for s in F.spots().values():
            if s.id != s.base or s.players != 6:
                continue
            self.assertEqual(F.choose(s.t, s.ip, s.aggr, s.caller, 6), (s.id, "exact"))

    def test_other_tables(self):
        self.assertEqual(F.choose(1, True, "UTG2", "BB", 9), ("srp_utg1_bb_8max", "seats"))
        self.assertEqual(F.choose(1, True, "UTG", "BB", 8), ("srp_utg_bb_8max", "exact"))
        # 7-max LJ has five behind, as 6-max UTG and 8-max LJ do: the bigger set of flops wins the tie
        self.assertEqual(F.choose(1, True, "LJ", "BB", 7), ("srp_utg_bb", "seats"))
        self.assertEqual(F.choose(1, True, "SB", "BB", 2), ("srp_sb_bb_2max", "exact"))
        self.assertEqual(F.choose(0, True, "SB", "BB", 2), ("lp_sb_bb_2max", "exact"))
        # heads-up 3bet pot: no heads-up spot, the 6-max big blind against the button
        self.assertEqual(F.choose(2, False, "BB", "SB", 2), ("3bp_bb_btn", "near"))
        # a 6-max game never reads a heads-up spot (its small blind is out of position)
        self.assertEqual(F.choose(1, True, "BB", "SB", 6)[0][-5:] != "_2max", True)
        self.assertEqual(F.choose(0, True, "BB", "SB", 6), (None, "none"))
        self.assertEqual(F.behind("UTG", 6), 5)
        self.assertEqual(F.behind("LJ", 8), 5)


class Depth(unittest.TestCase):
    def test_own_depths_interpolated(self):
        a40, c40, how = F.at_depth("srp_btn_bb", 40.0)
        s40 = F.spots()["srp_btn_bb_40bb"]
        self.assertTrue(np.array_equal(a40, s40.a) and np.array_equal(c40, s40.c))
        self.assertEqual(how, "40bb")
        a70, _, how = F.at_depth("srp_btn_bb", 70.0)
        self.assertEqual(how, "40-100bb")
        self.assertLess(float(np.abs(a70 - (s40.a + F.spots()["srp_btn_bb"].a) / 2).max()), 1e-12)
        a20, _, how = F.at_depth("srp_btn_bb", 20.0)
        k = F.factor(1, 20.0) / F.factor(1, 40.0)
        self.assertLess(float(np.abs(a20 - k * s40.a).max()), 1e-12)
        # a spot solved at 100bb alone: its excess times the factor
        a, _, how = F.at_depth("srp_hj_bb", 40.0)
        self.assertLess(float(np.abs(a - F.factor(1, 40.0) * F.spots()["srp_hj_bb"].a).max()), 1e-12)


class Model(unittest.TestCase):
    def test_pairs_and_sources(self):
        m = F.flop_model(100.0, 6)
        S = m.share((1, True, "BTN", "BB"))
        sp = F.spots()["srp_btn_bb"]
        self.assertLess(float(np.abs(S - (equity_matrix() + sp.a[:, None] - sp.c[None, :])).max()), 1e-12)
        self.assertEqual(m.source((1, True, "BTN", "BB")), {"spot": "srp_btn_bb", "how": "exact", "depth": "100bb"})
        # a limped pot away from heads-up: a single-raised spot, the player in position as the raiser
        self.assertEqual(m.source((0, True, "BB", "SB"))["how"], "limp")
        # nothing covers a pot type: the fallback (lz4's model at this depth)
        m2 = F.SolvedModel(100.0, 6, fallback=M.flop_model(100.0), pots=(1,))
        S3 = m2.share((3, False, "CO", "BTN"))
        self.assertEqual(m2.source((3, False, "CO", "BTN"))["how"], "model")
        self.assertLess(float(np.abs(S3 - M.flop_model(100.0).share((3, False, "CO", "BTN"))).max()), 1e-12)

    def test_games_build_and_iterate(self):
        for n in (2, 6, 9):
            g = lz5_game(P.Spec(n, (100.0,), rake=RAKE))
            for t in (1, 2):
                g.iterate(t)
            self.assertTrue(np.isfinite(g.values()).all())
        g = lz5_game(P.Spec(2, (100.0,)))
        self.assertLess(abs(float(g.values().sum())), 1e-9)        # heads-up without rake: zero-sum


class Cross(unittest.TestCase):
    def test_is_pf_full_class_cross(self):
        spec = P.Spec(3, (40.0,), rake=RAKE)
        fg = FF.game(spec, level="class", cross=True, dtype=np.float64)
        root, pos = spec.build()
        p = M.load_params()
        cg = E.Game(root, pos, lambda d: M.flop_model(d, p), spec.seat_stacks(), rake=spec.rake, cross=True)
        rng = np.random.default_rng(1)
        s = rng.random((len(cg.dec), 3, 169)) * cg.valid[:, :, None]
        s /= s.sum(1, keepdims=True)
        self.assertLess(float(np.abs(fg.up(fg.down(s), s) - cg._up(cg._down(s), s)[0]).max()), 1e-10)
        off = E.Game(root, pos, lambda d: M.flop_model(d, p), spec.seat_stacks(), rake=spec.rake)
        self.assertGreater(float(np.abs(off._up(off._down(s), s)[0] - cg._up(cg._down(s), s)[0]).max()), 1e-4)

    def test_heads_up_untouched(self):
        spec = P.Spec(2, (40.0,))
        root, pos = spec.build()
        a = E.Game(root, pos, lambda d: M.flop_model(d), spec.seat_stacks(), cross=True)
        b = E.Game(root, pos, lambda d: M.flop_model(d), spec.seat_stacks())
        rng = np.random.default_rng(2)
        s = rng.random((len(a.dec), 3, 169)) * a.valid[:, :, None]
        s /= s.sum(1, keepdims=True)
        self.assertLess(float(np.abs(a._up(a._down(s), s) - b._up(b._down(s), s)).max()), 1e-12)


class RakeGrowth(unittest.TestCase):
    """scripts/pf/eval_flopvals.py's --rake-growth (W16c, an experiment): the engine's charge with the growth read by
    SPR. A constant 2.5 is the engine's own game; knots interpolate in log SPR; less growth leaves more of the pot."""

    def setUp(self):
        sys.path.insert(0, str(ROOT / "scripts" / "pf"))
        import eval_flopvals as EV
        self.EV = EV

    def test_constant_is_the_engines_charge(self):
        from gto.advisor import RAKE_GROWTH
        spec = P.Spec(3, (100.0,), rake=RAKE)
        root, pos = spec.build()
        p = M.load_params()
        a = E.Game(root, pos, lambda d: M.flop_model(d, p), spec.seat_stacks(), rake=spec.rake)
        b = self.EV.game_class(self.EV.parse_growth(str(RAKE_GROWTH)))(root, pos, lambda d: M.flop_model(d, p),
                                                                       spec.seat_stacks(), rake=spec.rake)
        for pot, behind in ((6.5, 97.5), (21.0, 90.0), (45.0, 77.5), (200.0, 0.0)):
            self.assertAlmostEqual(a._pe(pot, behind), b._pe(pot, behind), places=12)
        for t in (1, 2, 3):
            a.iterate(t)
            b.iterate(t)
        self.assertLess(float(np.abs(a.values() - b.values()).max()), 1e-12)

    def test_knots(self):
        knots = self.EV.parse_growth("15=3.0,4.29=1.93")
        self.assertEqual(knots, [(4.29, 1.93), (15.0, 3.0)])
        g = self.EV.game_class(knots)(*self._args())
        self.assertAlmostEqual(g._pe(21.0, 90.0), 21.0 - 0.05 * 1.93 * 21.0, places=9)         # 3bet pot: SPR 4.29
        self.assertAlmostEqual(g._pe(6.5, 97.5), 6.5 - 0.05 * 3.0 * 6.5, places=9)             # SRP: SPR 15
        self.assertAlmostEqual(g._pe(2.0, 98.0), 2.0 - 0.05 * 3.0 * 2.0, places=9)             # past the last knot: flat
        mid = g._pe(10.0, 80.0)                                                              # SPR 8: between, log-linear
        w = (np.log(8.0) - np.log(4.29)) / (np.log(15.0) - np.log(4.29))
        self.assertAlmostEqual(mid, 10.0 - 0.05 * (1.93 + w * (3.0 - 1.93)) * 10.0, places=9)
        self.assertEqual(g._pe(45.0, 77.5), 41.0)                                            # 4bet pot: the 4bb cap
        self.assertGreater(g._pe(21.0, 90.0), E.Game(*self._args())._pe(21.0, 90.0))         # less than 2.5: more left

    def _args(self):
        spec = P.Spec(2, (100.0,), rake=RAKE)
        root, pos = spec.build()
        return root, pos, lambda d: M.flop_model(d), spec.seat_stacks(), RAKE


if __name__ == "__main__":
    unittest.main()
