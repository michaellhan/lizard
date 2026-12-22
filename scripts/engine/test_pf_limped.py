"""Preflop over limpers, from the multiway solves (engine/pf_limped.py, engine/limped/*.bin, scripts/limped/limped.c):

- the stored files read back whole: every depth, raked and not, each class's frequencies adding up;
- every table from 3 to 9 seats and every number of limpers it can hold is answered by the solve, and says so;
- the answers are sane: premiums never fold and raise from late position, trash doesn't play, a free check is taken;
- what the solve doesn't cover is left to the charts, unchanged;
- a bigger raise is called less, and a depth between two solved ones is answered between them;
- Study's node and the ranges the flop starts from are the advice's.

About 20 seconds. Run: .venv/bin/python -m unittest scripts/engine/test_pf_limped.py
"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
for p in (ROOT, ROOT / "solver"):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from gto import advisor as A  # noqa: E402
from gto import preflop as P  # noqa: E402

ADV = A.Advisor()
COMBOS = lambda c: 6 if len(c) == 2 else 4 if c.endswith("s") else 12  # noqa: E731
CODE = {"f": "fold", "c": "call", "x": "check", "r": "raise", "a": "all-in"}
L = None


def setUpModule():
    """In place for this module's tests alone: the others test the charts."""
    global L
    from engine import pf_limped
    L = pf_limped
    L.install()


def tearDownModule():
    L.uninstall()


def line(s: str) -> list:
    out = []
    for t in s.split():
        p, c = t.split(":")
        out.append(dict(pos=p, action=CODE[c[0]], **({"to": float(c[1:])} if c[1:] else {})))
    return out


def ask(n, pre, hero, hole="2c7d", stack=100, **kw):
    return ADV.advise(dict(players=n, hero=hero, hole=hole, board="", stack=stack, preflop=line(pre), **kw))


def limps(n: int, k: int, hero: str) -> str:
    """The first k seats limp and every other seat before hero folds."""
    seats = P.SEATS[n]
    return " ".join(f"{p}:{'c' if i < k else 'f'}" for i, p in enumerate(seats[:seats.index(hero)]))


def of(res, *acts) -> float:
    g = res["grid"]
    tot = sum(c["w"] * COMBOS(k) for k, c in g["cells"].items())
    return sum(c["w"] * COMBOS(k) * sum(f for a, f in zip(g["actions"], c["f"]) if a in acts) for k, c in g["cells"].items()) / tot


def cell(res, hand, *acts) -> float:
    g = res["grid"]
    return sum(f for a, f in zip(g["actions"], g["cells"][hand]["f"]) if a in acts)


class Files(unittest.TestCase):
    def test_every_game_is_stored_and_reads_back(self):
        for d in L.DEPTHS:
            for raked in (False, True):
                s = L.solve(d, raked)
                self.assertIsNotNone(s, f"{d:g}bb{' raked' if raked else ''}")
                self.assertEqual((s.stack, s.rake > 0), (d, raked))
                self.assertEqual(len(set(s.key.tolist())), len(s.key))
                for i in range(0, len(s.key), 97):
                    tot = sum(s.freq(i).values())
                    self.assertLess(float(np.abs(tot - 1).max()), 0.03, f"{d:g}bb decision {i}")

    def test_the_first_decision_over_every_number_of_limpers_is_solved(self):
        for d in L.DEPTHS:
            s = L.solve(d, False)
            for k in range(1, 9):
                for left in range(2, 10 - k):    # (ten seats: the limpers, hero, and who is behind, the blinds among them)
                    hit = s.find(dict(level=0, role=L.SEAT, acted=0, left=left, limpers=k, sbin=0, solved=0), False)
                    self.assertIsNotNone(hit, f"{d:g}bb {k} limpers {left} behind")
                    self.assertEqual(hit[1], 0.0, f"{d:g}bb {k} limpers {left} behind")


class Answers(unittest.TestCase):
    def test_every_table_and_number_of_limpers(self):
        for n in range(3, 10):
            for hero in ("BTN", "SB", "BB"):
                before = P.SEATS[n].index(hero) - (hero == "BB")
                for k in range(1, before + 1):
                    r = ask(n, limps(n, k, hero), hero)
                    where = f"{n}-max {k} limpers {hero}"
                    self.assertEqual(r["pf_limped"]["limpers"], k, where)
                    self.assertTrue(any(x.startswith("preflop: a multiway solve over") for x in r["notes"]), where)
                    self.assertAlmostEqual(sum(a["freq"] for a in r["actions"]), 1.0, places=2, msg=where)
                    self.assertEqual("fold" in {a["action"] for a in r["actions"]}, hero != "BB", where)
                    self.assertGreater(cell(r, "AA", "raise", "all-in"), 0.8, where)
                    if hero == "BTN":
                        self.assertLess(cell(r, "72o", "call", "raise", "all-in"), 0.02, where)
                        self.assertTrue(0.12 < of(r, "raise", "all-in") < 0.45, f"{where}: {of(r, 'raise', 'all-in'):.3f}")

    def test_more_seats_behind_raise_less(self):
        early = of(ask(9, "UTG:c", "UTG1"), "raise")
        late = of(ask(9, "UTG:c UTG1:f UTG2:f LJ:f HJ:f CO:f", "BTN"), "raise")
        self.assertLess(early + 0.08, late)

    def test_values_where_they_settled(self):
        r = ask(6, "UTG:c HJ:c CO:f", "BTN", "AhKh")
        ev = {a["action"]: a.get("ev_bb") for a in r["actions"]}
        self.assertEqual(ev["fold"], 0.0)
        self.assertGreater(ev["raise"], 1.0)

    def test_facing_the_raise(self):
        pre = "UTG:c UTG1:c UTG2:f LJ:c HJ:f CO:f"
        small, big = (ask(9, f"{pre} BTN:r{to} SB:f BB:f", "UTG") for to in (7, 11))
        for r in (small, big):       # (the solve's raise is to 6: both are re-priced, so there are no values)
            self.assertTrue("pf_limped" in r, r["notes"])
            self.assertTrue(any("re-priced" in x for x in r["notes"]))
            self.assertFalse(any("ev_bb" in a for a in r["actions"]))
            self.assertLess(cell(r, "AA", "fold"), 0.01)
            self.assertLess(cell(r, "77", "fold"), 0.3)
        self.assertLess(of(big, "call"), of(small, "call"))
        r = ask(9, f"{pre} BTN:r6 SB:f BB:f", "UTG", "7h7d")
        self.assertEqual([a["ev_bb"] for a in r["actions"] if a["action"] == "fold"], [0.0])

    def test_a_hand_the_pool_would_not_have_limped(self):
        """A limper's answer facing the raise with a hand nobody in the solve limps there: read from a line that does."""
        pre = "UTG:c UTG1:c UTG2:f LJ:c HJ:f CO:f BTN:r6 SB:f BB:f"
        for hole, act in (("7h2d", "fold"), ("Th8c", "fold"), ("AhAd", "raise")):
            r = ask(9, pre, "UTG", hole)
            self.assertGreater(sum(a["freq"] for a in r["actions"] if a["action"] == act), 0.9, hole)
        for tail in ("UTG:f UTG1:f", "UTG:c UTG1:f"):                       # (behind limpers the pool raises 77)
            r = ask(9, f"{pre} {tail}", "LJ", "7h7d")
            self.assertGreater(sum(a["freq"] for a in r["actions"] if a["action"] == "call"), 0.8, tail)

    def test_between_two_depths(self):
        a, b, c = (of(ask(6, "UTG:c HJ:c CO:f", "BTN", stack=s), "raise", "all-in") for s in (75, 87, 100))
        self.assertTrue(min(a, c) - 0.01 <= b <= max(a, c) + 0.01, (a, b, c))

    def test_study_and_the_flop_start_from_the_advice(self):
        pre = "UTG:c HJ:c CO:f"
        adv = ask(6, pre, "BTN")
        node = ADV.advise(dict(players=6, hero="BTN", hole="", board="", stack=100, preflop=line(pre), study={"path": []}))
        self.assertEqual(node.get("study"), "node")
        self.assertEqual(node["pf_limped"], adv["pf_limped"])
        self.assertAlmostEqual(of(node, "raise"), of(adv, "raise"), places=2)
        pos = P.Table(P.SEATS[6], depth=100)
        r = A.preflop_ranges(line(pre + " BTN:r5"), pos, 100)["BTN"]
        self.assertAlmostEqual(float(r.sum()) / 1326, of(adv, "raise"), delta=0.02)


class LeftToTheCharts(unittest.TestCase):
    def same(self, *a, **kw):
        on = ask(*a, **kw)
        L.uninstall()
        try:
            off = ask(*a, **kw)
        finally:
            L.install()
        self.assertFalse("pf_limped" in on, on["notes"])
        self.assertEqual((on["actions"], on["notes"], on["grid"]), (off["actions"], off["notes"], off["grid"]))

    def test_unchanged(self):
        self.same(6, "UTG:f HJ:f CO:f", "BTN")                                   # nobody limped
        self.same(6, "UTG:r2.5 HJ:c CO:f", "BTN")                                # a call of a raise is no limp
        self.same(2, "SB:c", "BB")                                               # heads-up
        self.same(6, "UTG:f HJ:f CO:f BTN:f SB:c", "BB")                         # the small blind alone
        self.same(6, "UTG:c HJ:f CO:f", "BTN", stack=12)                         # under the shallowest solve
        self.same(6, "UTG:c HJ:f CO:f", "BTN", ante=1.0)                         # an ante
        self.same(6, "UTG:c HJ:f CO:f", "BTN", stack=30, payouts=[50, 30, 20])      # prizes


if __name__ == "__main__":
    unittest.main()
