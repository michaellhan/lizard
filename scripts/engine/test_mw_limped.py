"""After the flop with five or more in a pot limped into, or raised and called, from the multiway solves' own play
(engine/mw_limped.py, engine/limped/post.bin and post_raised.bin, scripts/limped/packpost.py):

- the stored play reads back: every decision's mixes add up, and the usual ones are there for 5 to 9 players;
- flops and turns five-way or more and rivers six-way or more are answered by it, and say so (after a raise and its callers, flops);
- the answers are sane: legal, the nuts never fold and get money in, air doesn't call a big bet;
- what it doesn't cover is left to the betting rules or the solves, unchanged.

About 20 seconds. Run: .venv/bin/python -m unittest scripts/engine/test_mw_limped.py
"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
for p in (ROOT, ROOT / "solver", ROOT / "scripts" / "engine"):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from gto import preflop as P  # noqa: E402
from test_mw_narrowing import worker_fast  # noqa: E402

M = ADV = None


def setUpModule():
    """In place for this module's tests alone: the others test the rules."""
    global M, ADV
    from engine import mw_limped
    M = mw_limped
    M.install()
    ADV = worker_fast()


def tearDownModule():
    M.uninstall()


def hand(n: int, k: int, board: str, hero: str, hole: str, stack=100, flop="", turn="", river="", **kw):
    """k seats limp from first in, the rest fold to the blinds, who complete and check. A street's line: "SB:x BB:b3"."""
    seats, act = P.SEATS[n], {"x": "check", "c": "call", "f": "fold", "b": "bet", "r": "raise", "a": "all-in"}
    pre = [dict(pos=p, action="call" if i < k else "fold") for i, p in enumerate(seats[:-2])]
    pre += [dict(pos="SB", action="call"), dict(pos="BB", action="check")]
    st = lambda s: [dict(pos=t.split(":")[0], action=act[t.split(":")[1][0]], **({"to": float(t.split(":")[1][1:])} if t.split(":")[1][1:] else {}))
                    for t in s.split()]
    return ADV.advise(dict(players=n, hero=hero, hole=hole, board=board, stack=stack, preflop=pre, flop=st(flop), turn=st(turn), river=st(river), **kw))


def raised(n: int, k: int, board: str, hero: str, hole: str, to=5.0, flop="", turn="", stack=200, straddle=False, **kw):
    """The first seat raises, the next k - 1 call, the rest fold to the blinds, who call too."""
    seats, act = P.Table(P.SEATS[n], 0.0, straddle).preflop_order(), {"x": "check", "c": "call", "f": "fold", "b": "bet", "r": "raise"}
    b = n - 2 - straddle
    pre = [dict(pos=p, action="call" if i < k or i >= b else "fold") for i, p in enumerate(seats)]
    pre[0] = dict(pos=seats[0], action="raise", to=to)
    st = lambda s: [dict(pos=p, action=act[a[0]], **({"to": float(a[1:])} if a[1:] else {})) for p, a in (t.split(":") for t in s.split())]
    return ADV.advise(dict(players=n, hero=hero, hole=hole, board=board, stack=stack, preflop=pre, flop=st(flop), turn=st(turn), straddle=straddle, **kw))


def checks(n: int, k: int, but: str = "") -> str:
    return " ".join(f"{p}:x" for p in ["SB", "BB"] + P.SEATS[n][:k] if p != but)


def of(r, *names) -> float:
    return sum(a["freq"] for a in r["actions"] if a["action"].split()[0] in names)


class File(unittest.TestCase):
    def test_reads_back(self):
        for raised in (False, True):
            self.reads_back(M.rows(raised))

    def reads_back(self, s):
        self.assertIsNotNone(s)
        self.assertEqual(len(set(s.key.tolist())), len(s.key))
        self.assertEqual(int(s.at[-1]), len(s.b))
        for i in range(0, len(s.key), max(1, len(s.key) // 60)):
            codes, w, mix, ev = s.row(i)
            seen = w > 0
            self.assertTrue(seen.any())
            self.assertLess(float(np.abs(mix[seen].sum(1) - 1).max()), 0.03)
            self.assertEqual(mix.shape[1], len(codes))
            self.assertEqual(ev.shape[1], len(codes))

    def test_the_usual_decisions_are_there(self):
        for n in range(5, 10):
            for board in ("Kh8c3d", "Kh8c3dTs"):
                r = hand(n, n - 2, board, "SB", "8h8d", **({"flop": checks(n, n - 2)} if len(board) > 6 else {}))
                self.assertIn("mw_limped", r, f"{n}-way {board}")
                self.assertFalse(r["mw_limped"]["near"], f"{n}-way {board}")


class Answers(unittest.TestCase):
    def ok(self, r, players):
        self.assertIn("mw_limped", r, r.get("notes") or r)
        self.assertEqual(r["mw_limped"]["players"], players)
        self.assertAlmostEqual(sum(a["freq"] for a in r["actions"]), 1.0, places=2)
        self.assertIn(r["recommended"], [a["action"] for a in r["actions"]])
        self.assertTrue(any("multiway solve" in x for x in r["notes"]))
        self.assertFalse(any("simple betting rules" in x for x in r["notes"]))

    def test_every_field_size(self):
        for n in range(5, 10):
            r = hand(n, n - 2, "Kh8c3d", "BB", "8h8d", flop="SB:x")
            self.ok(r, n)
            self.assertNotIn("fold", [a["action"] for a in r["actions"]])
            r = hand(n, n - 2, "Kh8c3d", "BB", "8h8d", flop=f"SB:b{n / 2:g}")
            self.ok(r, n)
            self.assertLess(of(r, "fold"), 0.02)
            r = hand(n, n - 2, "Kh8c3d", "BB", "7s2s", flop=f"SB:b{n * .75:g}")
            self.assertGreater(of(r, "fold"), 0.95, f"{n}-way air")

    def test_a_raise_and_its_callers(self):
        for n in range(5, 10):
            for strad in (False, True):
                where = f"{n}-max{' straddled' if strad else ''}"
                r = raised(n, n - 2 - strad, "Kh8c3d", "BB", "8h8d", flop="SB:x", straddle=strad, to=5 * (1 + strad))
                self.ok(r, n)
                self.assertTrue(r["mw_limped"]["raised"], where)
                pot = r["pot_bb"]
                r = raised(n, n - 2 - strad, "Kh8c3d", "BB", "8h8d", flop=f"SB:b{pot / 2:g}", straddle=strad, to=5 * (1 + strad))
                self.ok(r, n)
                self.assertLess(of(r, "fold"), 0.02, where)
                r = raised(n, n - 2 - strad, "Kh8c3d", "BB", "7s2s", flop=f"SB:b{pot * .75:g}", straddle=strad, to=5 * (1 + strad))
                self.assertGreater(of(r, "fold"), 0.95, f"{where} air")
        r = raised(7, 5, "Kh8c3dTs", "BB", "8h8d", flop=checks(7, 5), turn="SB:x", to=5)
        self.assertIn("actions", r)
        self.assertNotIn("mw_limped", r)               # (the rules' turns did better there: section 53)

    def test_rivers(self):
        line = dict(flop=checks(7, 5), turn=checks(7, 5))
        r = hand(7, 5, "Kh8c3dTs2c", "UTG", "8h8d", river="SB:x BB:x", **line)
        self.ok(r, 7)
        self.assertGreater(of(r, "bet", "all-in"), 0.5)
        line = dict(flop=checks(5, 3), turn=checks(5, 3))
        self.assertNotIn("mw_limped", hand(5, 3, "Kh8c3dTs2c", "UTG", "8h8d", river="SB:x BB:x", **line))      # five-way rivers have a solve

    def test_amounts_are_legal(self):
        r = hand(6, 4, "Kh8c3d", "UTG", "8h8d", flop="SB:x BB:b4")
        self.ok(r, 6)
        for a in r["actions"]:
            if a["action"].startswith("raise"):
                self.assertGreaterEqual(a["amount_bb"], 8)
            if a["action"] == "call":
                self.assertEqual(a["amount_bb"], 4)
            self.assertLessEqual(a.get("amount_bb", 0), 99)


class LeftAlone(unittest.TestCase):
    def test_not_these(self):
        self.assertNotIn("mw_limped", hand(6, 2, "Kh8c3d", "BB", "8h8d", flop="SB:x"))                          # four-way: solved
        six = P.SEATS[6]
        blind = [dict(pos=p, action="fold") for p in six[:1]] + [dict(pos=p, action="call") for p in six[1:4]]
        blind += [dict(pos="SB", action="call"), dict(pos="BB", action="check")]
        r = ADV.advise(dict(players=6, hero="SB", hole="8h8d", board="Kh8c3d", stack=100, preflop=blind, ante=0.5))   # antes
        self.assertNotIn("mw_limped", r)
        self.assertNotIn("mw_limped", hand(6, 4, "Kh8c3d", "UTG", "8h8d", flop="SB:a BB:c"))                    # a player all-in
        self.assertNotIn("mw_limped", hand(6, 4, "Kh8c3d", "BB", "8h8d", flop="SB:x", payouts=[50, 30, 20]))

    def test_the_rules_come_back(self):
        M.uninstall()
        try:
            r = hand(6, 4, "Kh8c3d", "BB", "8h8d", flop="SB:x")
        finally:
            M.install()
        self.assertNotIn("mw_limped", r)
        self.assertEqual(sorted(a["freq"] for a in r["actions"])[-1], 1.0)


if __name__ == "__main__":
    unittest.main()
