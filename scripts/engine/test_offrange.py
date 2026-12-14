"""engine/offrange.py: the preflop solve's EVs for a hand its range doesn't hold at a node (off_range), as the worker's
preflop-solve request answers them (worker-edits.mjs, scripts/qa/advserver.py route it here).

- a hand class the node's grid holds gets the answer pf_solve gives, unchanged (Study's requests, which name no hand, too);
- a class the solve folded earlier (6-max 100bb at the charts' sizes, UTG opens, the BB 3-bets: K9o, 72o) gets its own
  counterfactual EVs, one per move in the answer's order, its best response as its frequencies, and its weight (0);
- the EVs agree with the class's own values worked out from the solve's arrays another way (node_evs against
  pf_study.Solve.node's for a class the range does hold);
- a line the solve never plays (a seat never brought there) gets {"none": why}, not numbers;
- a game solved on demand (heads-up 33bb, nothing stored) answers the same way once solved, and a kept solve handed back
  (preflop_solve.load) too.

Quick (about 10 seconds). Run: .venv/bin/python -m unittest scripts/engine/test_offrange.py
"""
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "solver"))
sys.path.insert(0, str(ROOT))

import engine.pf_stored  # noqa: E402,F401  (the stored games, as the worker imports them)
from engine import offrange as O  # noqa: E402
from engine import pf_solve as S  # noqa: E402
from gto.pf_classes import CLASSES  # noqa: E402

UTG_3BET = [{"pos": "UTG", "action": "raise", "to": 2.5}, {"pos": "HJ", "action": "fold"}, {"pos": "CO", "action": "fold"},
            {"pos": "BTN", "action": "fold"}, {"pos": "SB", "action": "fold"}, {"pos": "BB", "action": "raise", "to": 10}]


def ask(hole, preflop, players=6, stack=100, **more):
    st = {"players": players, "stack": stack, "hole": hole, "board": "", "study": True, "preflop_solve": True,
          "pf_tree": {"sizing": "chart"}, "preflop": preflop, **more}
    return O.answer(None, st)


class ClassOf(unittest.TestCase):
    def test_classes(self):
        self.assertEqual(O.class_of("AhKd"), "AKo")
        self.assertEqual(O.class_of("Kd Ah"), "AKo")
        self.assertEqual(O.class_of("9s9c"), "99")
        self.assertEqual(O.class_of("5hAh"), "A5s")
        self.assertIsNone(O.class_of("Ah"))
        self.assertIsNone(O.class_of(""))
        self.assertIsNone(O.class_of("XhKd"))


class StoredGame(unittest.TestCase):
    """6-max 100bb at the charts' sizes, stored: the UTG open 3-bet by the BB, UTG to act."""

    def test_in_range_unchanged(self):
        r = ask("QhJh", UTG_3BET)
        self.assertEqual(r["study"], "node")
        self.assertIn("QJs", r["grid"]["cells"])
        self.assertNotIn("off_range", r)
        plain = S.answer(None, {k: v for k, v in
                                {"players": 6, "stack": 100, "board": "", "study": True, "preflop_solve": True,
                                 "pf_tree": {"sizing": "chart"}, "preflop": UTG_3BET}.items()})
        self.assertEqual(plain["grid"]["cells"]["QJs"], r["grid"]["cells"]["QJs"])

    def test_no_hand_no_off_range(self):
        r = ask(None, UTG_3BET)
        self.assertEqual(r["study"], "node")
        self.assertNotIn("off_range", r)

    def test_folded_class_gets_its_evs(self):
        r = ask("Kh9d", UTG_3BET)
        self.assertNotIn("K9o", r["grid"]["cells"])
        off = r["off_range"]
        self.assertEqual(off["cls"], "K9o")
        self.assertNotIn("none", off)
        n = len(r["grid"]["actions"])
        self.assertEqual(len(off["ev"]), n)
        self.assertEqual(len(off["f"]), n)
        self.assertEqual(sum(off["f"]), 1.0)
        self.assertEqual(off["w"], 0.0)
        fold = r["grid"]["actions"].index("fold")
        self.assertEqual(off["ev"][fold], 0.0)          # relative to folding now, as the grid's cells
        self.assertEqual(off["f"][fold], 1.0)           # K9o folds to a 3-bet at 100bb: every other move loses
        self.assertTrue(all(e < -1.0 for j, e in enumerate(off["ev"]) if j != fold))
        self.assertEqual(off["evm"], 0.0)
        # trash loses more by playing on than K9o does
        trash = ask("7h2d", UTG_3BET)["off_range"]
        call = r["grid"]["actions"].index("call")
        self.assertLess(trash["ev"][call], off["ev"][call])

    def test_matches_the_nodes_own_evs_for_a_class_it_holds(self):
        """node_evs (the off-range path) gives a class in the range the EVs the node's answer gives it."""
        r = ask("QhJh", UTG_3BET)
        spec, _ = S.spec_of({"players": 6, "stack": 100, "board": "", "pf_tree": {"sizing": "chart"}, "preflop": UTG_3BET})
        s = S.held(spec, load=False)
        from gto.advisor import _norm_actions
        node, _, bets = s.walk(_norm_actions(UTG_3BET, 1.0))
        evs, _reach, _norm, never = O.node_evs(s, node, bets)
        self.assertEqual(never, [])
        order = O.order_of(node)
        for cls, cell in r["grid"]["cells"].items():
            i = CLASSES.index(cls)
            mine = [float(evs[a, i]) for a in order]
            self.assertTrue(np.allclose(mine, cell["ev"], atol=0.002), f"{cls}: {mine} vs {cell['ev']}")

    def test_unplayed_line_says_why(self):
        """The SB min-raises after the UTG open: a line the charts' tree may not hold, or one the solve never brings
        anyone to; either it's off the tree (an answer with no grid) or a reason, never bare numbers for an untrained
        spot."""
        line = [{"pos": "UTG", "action": "raise", "to": 2.5}, {"pos": "HJ", "action": "raise", "to": 7.5},
                {"pos": "CO", "action": "raise", "to": 17}, {"pos": "BTN", "action": "fold"}, {"pos": "SB", "action": "fold"},
                {"pos": "BB", "action": "fold"}]
        r = ask("7h2d", line)
        if r.get("study") != "node":
            return
        off = r.get("off_range")
        if off is not None and "none" not in off:
            # numbers only where every seat still in reached here by moves the solve trained
            spec, _ = S.spec_of({"players": 6, "stack": 100, "board": "", "pf_tree": {"sizing": "chart"}, "preflop": line})
            s = S.held(spec, load=False)
            from gto.advisor import _norm_actions
            node, _, bets = s.walk(_norm_actions(line, 1.0))
            _e, reach, _n, never = O.node_evs(s, node, bets)
            self.assertIsNone(O.why_not(s, node, reach, never, bool(r.get("rough"))))
        if r.get("rough"):
            self.assertIn("none", off)

    def test_why_not_never(self):
        spec, _ = S.spec_of({"players": 6, "stack": 100, "board": "", "pf_tree": {"sizing": "chart"}, "preflop": UTG_3BET})
        s = S.held(spec, load=False)
        from gto.advisor import _norm_actions
        node, _, bets = s.walk(_norm_actions(UTG_3BET, 1.0))
        _e, reach, _n, _never = O.node_evs(s, node, bets)
        self.assertIn("never brings", O.why_not(s, node, reach, ["HJ"], False))
        self.assertIn("rough", O.why_not(s, node, reach, [], True))
        self.assertIsNone(O.why_not(s, node, reach, [], False))


class OnDemand(unittest.TestCase):
    """Heads-up 33bb at the charts' sizes: no stored game, solved here, then the same answer; a kept solve handed back."""

    LINE = [{"pos": "SB", "action": "raise", "to": 2.5}, {"pos": "BB", "action": "raise", "to": 8.5}]

    def state(self, hole, pfs=True):
        return {"players": 2, "stack": 33, "hole": hole, "board": "", "study": True, "preflop_solve": pfs,
                "pf_tree": {"sizing": "chart"}, "preflop": self.LINE}

    def test_solve_then_answer(self):
        spec, why = S.spec_of(self.state("Kh2d"))
        self.assertIsNotNone(spec, why)
        self.assertNotIn(spec.key, S.STORED_KEYS)
        S._HELD.pop(spec.key, None)
        first = O.answer(None, self.state("Kh2d"))
        self.assertEqual(first["study"], "pf_unsolved")
        for _ in range(40):
            p = O.answer(None, self.state("Kh2d", {"run": 5}))
            self.assertEqual(p["study"], "pf_progress")
            if p["pf_solve"]["done"]:
                break
        self.assertTrue(p["pf_solve"]["done"])
        self.assertFalse(p["pf_solve"]["stored"])
        r = O.answer(None, self.state("Kh2d"))
        self.assertEqual(r["study"], "node")
        self.assertTrue(r["pf_solve"]["done"] if "pf_solve" in r else True)
        if "K2o" in r["grid"]["cells"]:
            self.assertNotIn("off_range", r)
        else:
            self.assertEqual(r["off_range"]["cls"], "K2o")
        # a hand the SB never opens: 72o reaches here only by a raise the solve never makes with it
        r2 = O.answer(None, self.state("7h2d"))
        self.assertNotIn("72o", r2["grid"]["cells"])
        off = r2["off_range"]
        self.assertNotIn("none", off)
        self.assertEqual(sum(off["f"]), 1.0)
        # exported and handed back: the same off-range answer (to the kept file's rounding)
        blob = O.answer(None, self.state("7h2d", {"export": True}))
        self.assertEqual(blob["study"], "pf_export")
        self.assertTrue(blob["blob"])
        iters = p["pf_solve"]["iterations"]
        S._HELD.pop(spec.key, None)
        again = O.answer(None, self.state("7h2d", {"load": blob["blob"], "iterations": iters}))
        self.assertEqual(again["study"], "node")
        self.assertTrue(np.allclose(again["off_range"]["ev"], off["ev"], atol=0.01))   # the kept file is packed
        self.assertEqual(again["off_range"]["f"], off["f"])


if __name__ == "__main__":
    unittest.main()
