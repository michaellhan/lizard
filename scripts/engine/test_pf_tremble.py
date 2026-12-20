"""The preflop games solved here try every action a little and learn the answers to a move at full speed however rarely it
is made (engine/pf_tremble.py); the stored ones are as they were solved (docs/ACCURACY.md section 51).

Run: .venv/bin/python -m unittest scripts/engine/test_pf_tremble.py   (about 25 seconds)
"""
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "solver"))
sys.path.insert(0, str(ROOT))

from engine import pf_icm_study as IS  # noqa: E402
from engine import pf_offpath as OP  # noqa: E402
from engine import pf_solve as S  # noqa: E402
from engine import pf_tremble as TR  # noqa: E402
from gto import pf_game as G  # noqa: E402
from gto import pf_study as PS  # noqa: E402
from gto.preflop import SEATS  # noqa: E402

OPEN = [{"pos": "HJ", "action": "raise", "to": 2.5}]


def spec(stacks, **at) -> S.Spec:
    out, why = S.spec_of({"players": len(stacks), "stack": stacks[0], "stacks": dict(zip(SEATS[len(stacks)], stacks)),
                          "pf_tree": {"sizing": "chart", **({"at": at} if at else {})}})
    assert out is not None, why
    return out


def done(sol):
    while not sol.done:
        sol.run(30.0)
    return sol


def cells(node, *classes) -> dict:
    """{class: {action: (its share, its EV)}}"""
    names = node["grid"]["actions"]
    return {c: {a: (x["f"][i], x["ev"][i]) for i, a in enumerate(names)} for c in classes for x in [node["grid"]["cells"][c]]}


class AtAHandsOwnStacks(unittest.TestCase):
    """Five seats with two short stacks: solved without trembling, the cutoff never 3bets the hijack's open."""

    @classmethod
    def setUpClass(cls):
        cls.spec = spec([100.5, 95.0, 23.0, 100.5, 14.5])
        cls.sol = done(S.Solve(cls.spec))

    def test_the_cutoff_3bets_its_best_hands(self):
        node = self.sol.node(OPEN)
        self.assertEqual((node["actor"], node["rough"]), ("CO", False))
        for c, x in cells(node, "AA", "KK", "QQ", "AKs").items():
            self.assertGreater(x["raise"][0], 0.9, c)
            self.assertGreater(x["raise"][1], x["call"][1], c)
        self.assertLessEqual(self.sol.mbb, PS.TARGET_MBB)

    def test_without_it_the_3bet_is_never_learned(self):
        sol = S.Solve(self.spec)
        sol.game.tremble, sol.game.taught = 0.0, False
        node = done(sol).node(OPEN)
        self.assertLessEqual(sol.mbb, PS.TARGET_MBB)      # (an equilibrium by best responses all the same)
        x = cells(node, "AA")["AA"]
        self.assertEqual(x["raise"][0], 0.0)
        self.assertLess(x["raise"][1], x["call"][1] - 2)

    def test_the_kept_solve_answers_as_the_finished_one(self):
        blob = TR.pack(self.sol.game, self.sol.mbb)
        back = S.Solve(self.spec, blob)
        self.assertEqual((blob[:4], back.game.tremble, back.game.taught), (b"PFT1", 0.0, True))
        for line in ([], OPEN, [*OPEN, {"pos": "CO", "action": "call"}], [*OPEN, {"pos": "CO", "action": "raise", "to": 7.5}]):
            a, b = self.sol.node(line), back.node(line)
            self.assertEqual((a["actor"], a["grid"]["actions"], a["rough"]), (b["actor"], b["grid"]["actions"], b["rough"]))
            for c, x in a["grid"]["cells"].items():
                if c in b["grid"]["cells"]:
                    np.testing.assert_allclose(x["ev"], b["grid"]["cells"][c]["ev"], atol=0.1, err_msg=f"{line} {c}")


class AtEvenShortStacks(unittest.TestCase):
    """Six seats at 19bb, opens to 2.22bb: with trembling alone the seat after the opener hasn't found its 3bet when the solve
    ends, since the answers to it are learned at a thousandth of the speed."""

    def test_the_answers_to_a_move_no_one_makes_are_learned_in_time(self):
        sp = spec([19.0] * 6, open=2.22, ip_3bet=3.11)
        line = [{"pos": "UTG", "action": "raise", "to": 2.22}]
        now, slow = S.Solve(sp), S.Solve(sp)
        slow.game._come = lambda reach: 1.0
        aces = [cells(done(x).node(line), "AA")["AA"] for x in (now, slow)]
        self.assertGreater(aces[0]["raise"][0], 0.99)
        self.assertGreater(aces[0]["raise"][1], aces[0]["call"][1] - 0.2)
        self.assertLess(aces[1]["raise"][1], aces[1]["call"][1] - 1)
        # (and it stays there: the aces' 3bet is worth what it is worth at twice the iterations)
        its = now.iters
        for t in range(its + 1, 2 * its + 1):
            now.game.iterate(t)
        now._vals = None
        self.assertAlmostEqual(cells(now.node(line), "AA")["AA"]["raise"][1], aces[0]["raise"][1], delta=0.15)


class WhatTrembles(unittest.TestCase):
    def test_a_stored_game_and_its_builder_do_not(self):
        s = next(x for x in S.stored_games() if x.key == f"{S.MODEL_TAG}_3max_20bb_ch")
        stored, here = S.Solve(s, S.read_stored(s.key)).game, S.Solve(s).game
        self.assertEqual((stored.tremble, stored.taught, here.tremble, here.taught), (0.0, False, TR.TREMBLE, True))
        a, b = s.game(), s.game()                         # (as scripts/pf/build_stored.py solves them)
        self.assertEqual(a.tremble, 0.0)
        for t in range(1, 30):
            a.iterate(t)
            G.Game.iterate(b, t)
        np.testing.assert_array_equal(a.regret, b.regret)
        np.testing.assert_array_equal(a.ssum, b.ssum)

    def test_a_tournaments_own_game_does(self):
        sp = IS.Spec(3, (20.0, 12.0, 30.0), (0.0, 0.0, 0.0), "")
        sol = IS.Solve(sp)
        self.assertEqual((sol.game.tremble, sol.game.taught), (TR.TREMBLE, True))
        sol.run(0.0)
        self.assertEqual(sol.iters, 1)

    def test_a_move_no_one_makes_still_reads_as_never_made(self):
        sol = S.Solve(spec([20.0, 35.0, 60.0]))
        for t in range(1, 200):
            sol.game.iterate(t)
        s = sol.game.average()[sol.game.dec_of[0]]        # (the button first in: 72o folds, and nothing is added to that)
        self.assertEqual(float(s[sol.game.nodes_all[0].names.index("fold"), S.PS.CLASSES.index("72o")].round(6)), 1.0)

    def test_a_game_solved_here_has_no_untrained_line(self):
        sol = S.Solve(spec([20.0, 35.0, 60.0]))
        sol.run(0.0)
        reach = sol.game._down(sol.game.average())
        self.assertTrue(OP.trained(sol.game, reach)[:-1].all())
        sol.game.taught = False
        self.assertEqual(OP.trained(sol.game, reach).shape, (sol.game.N + 1, sol.game.n))


if __name__ == "__main__":
    unittest.main()
