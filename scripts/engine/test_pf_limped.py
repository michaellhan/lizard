"""Preflop over limpers, and over a raise and its callers, from the multiway solves (engine/pf_limped.py, engine/limped/*.bin, scripts/limped/limped.c):

- the stored files read back whole: every depth, raked and not, each class's frequencies adding up;
- every table from 3 to 9 seats and every number of limpers it can hold is answered by the solve, and says so, straddled or
  not; so is every number of callers of a raise;
- the answers are sane: premiums never fold and raise from late position, trash doesn't play, a free check is taken;
- what the solve doesn't cover is left to the charts, unchanged;
- a bigger raise is called less, and a depth between two solved ones is answered between them;
- Study's node and the ranges the flop starts from are the advice's.

About 40 seconds. Run: .venv/bin/python -m unittest scripts/engine/test_pf_limped.py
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


def calls(n: int, k: int, hero: str, to: float, straddle=False) -> str:
    """The first seat raises, the next k call, and every other seat before hero folds."""
    seats = P.Table(P.SEATS[n], 0.0, straddle).preflop_order()
    return " ".join(f"{p}:{f'r{to:g}' if i == 0 else 'c' if i <= k else 'f'}" for i, p in enumerate(seats[:seats.index(hero)]))


def of(res, *acts) -> float:
    g = res["grid"]
    tot = sum(c["w"] * COMBOS(k) for k, c in g["cells"].items())
    return sum(c["w"] * COMBOS(k) * sum(f for a, f in zip(g["actions"], c["f"]) if a in acts) for k, c in g["cells"].items()) / tot


def cell(res, hand, *acts) -> float:
    g = res["grid"]
    return sum(f for a, f in zip(g["actions"], g["cells"][hand]["f"]) if a in acts)


class Files(unittest.TestCase):
    def test_every_game_is_stored_and_reads_back(self):
        games = [(d, raked, x, strad) for x in (0, *L.OPENS) for strad in (False, True) for raked in (False, True)
                 for d in L.depths_of(x, strad, raked)]
        self.assertEqual(len(games), 9 + 7 + 2 * (5 + 4) + 3 * 3)
        for g in games:
            s = L.solve(*g)
            self.assertIsNotNone(s, g)
            self.assertEqual((s.stack, s.rake > 0), g[:2])
            self.assertEqual(len(set(s.key.tolist())), len(s.key))
            for i in range(0, len(s.key), 97):
                tot = sum(s.freq(i).values())
                self.assertLess(float(np.abs(tot - 1).max()), 0.03, f"{g} decision {i}")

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


class RaisedAndCalled(unittest.TestCase):
    def test_every_table_and_number_of_callers(self):
        for n in range(4, 10):
            for hero in ("BTN", "SB", "BB"):
                before = P.SEATS[n].index(hero) - (hero == "BB")
                for k in range(1, before):
                    r = ask(n, calls(n, k, hero, 3), hero)
                    where = f"{n}-max {k} callers {hero}"
                    self.assertEqual((r["pf_limped"]["limpers"], r["pf_limped"]["open"]), (k, 3), where)
                    self.assertTrue(any(x.startswith("preflop: a multiway solve over a raise to 3bb") for x in r["notes"]), where)
                    self.assertAlmostEqual(sum(a["freq"] for a in r["actions"]), 1.0, places=2, msg=where)
                    self.assertGreater(cell(r, "AA", "raise", "all-in"), 0.8, where)
                    self.assertGreater(cell(r, "JTs", "call", "raise", "all-in"), 0.8, where)
                    self.assertLess(cell(r, "72o", "call", "raise", "all-in"), 0.02, where)

    def test_a_bigger_raise_is_called_less(self):
        for hero in ("BTN", "BB"):
            x = [of(ask(9, calls(9, 3, hero, to), hero, stack=200), "call", "raise", "all-in") for to in (3, 4.5, 6, 9)]
            self.assertEqual(x, sorted(x, reverse=True), hero)
            self.assertLess(x[-1] + 0.05, x[0], hero)

    def test_more_callers_let_more_hands_in(self):
        a, b = (cell(ask(9, calls(9, k, "BTN", 5), "BTN", stack=200), "55", "call", "raise") for k in (1, 5))
        self.assertGreaterEqual(b, a - 0.02)
        self.assertGreater(b, 0.9)

    def test_deep_and_short(self):
        for stack in (40, 60, 150, 310, 500):
            r = ask(9, calls(9, 3, "BTN", 5), "BTN", "9h8h", stack=stack)
            self.assertIn("pf_limped", r, stack)
        self.assertNotIn("pf_limped", ask(9, calls(9, 3, "BTN", 5), "BTN", stack=35))         # (under the shallowest)
        big = ask(9, calls(9, 3, "BTN", 12), "BTN", stack=200)                              # (read as 6 at 100bb, twice over)
        self.assertEqual(big["pf_limped"]["depths"], [200.0])

    def test_the_squeeze_and_its_answer(self):
        pre = calls(9, 3, "SB", 3).replace("BTN:f", "BTN:r15") + " SB:f BB:f"
        r = ask(9, pre, "UTG")
        self.assertIn("pf_limped", r)
        self.assertLess(cell(r, "AA", "fold"), 0.01)
        self.assertGreater(of(r, "fold"), 0.4)

    def test_raked(self):
        r, free = (ask(9, calls(9, 3, "BTN", 3), "BTN", **kw) for kw in (dict(rake=0.05, rake_cap=3), {}))
        self.assertTrue(r["pf_limped"]["raked"])
        self.assertLess(of(r, "call", "raise"), of(free, "call", "raise") + 0.01)


class Straddled(unittest.TestCase):
    def test_every_table_limped_and_raised(self):
        for n in range(4, 10):
            order = P.Table(P.SEATS[n], 0.0, True).preflop_order()
            for hero in ("BTN", "SB", "BB", order[-1]):
                outside = min(order.index(hero), n - 3)
                for k in range(1, outside + 1):
                    r = ask(n, " ".join(f"{p}:{'c' if i < k else 'f'}" for i, p in enumerate(order[:order.index(hero)])), hero, stack=200, straddle=True)
                    where = f"{n}-max straddled {k} limpers {hero}"
                    self.assertEqual((r["pf_limped"]["limpers"], r["pf_limped"]["straddle"]), (k, True), where)
                    self.assertEqual(r["pf_limped"]["depths"], [200.0], where)                 # (100 straddles)
                    self.assertGreater(cell(r, "AA", "raise", "all-in"), 0.8, where)
                    self.assertEqual("fold" in {a["action"] for a in r["actions"]}, hero != order[-1], where)
                    if k < outside:
                        r = ask(n, calls(n, k, hero, 6, True), hero, stack=200, straddle=True)
                        self.assertEqual((r["pf_limped"]["limpers"], r["pf_limped"]["open"]), (k, 6), where)
                        self.assertGreater(cell(r, "AA", "raise", "all-in"), 0.8, where)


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
        self.same(6, "UTG:r2.5 HJ:f CO:f", "BTN")                                # a raise nobody called
        self.same(6, "UTG:f HJ:f CO:f BTN:r2.5 SB:c", "BB")                      # ...or only the small blind
        self.same(2, "SB:c", "BB")                                               # heads-up
        self.same(6, "UTG:f HJ:f CO:f BTN:f SB:c", "BB")                         # the small blind alone
        self.same(6, "UTG:c HJ:f CO:f", "BTN", stack=12)                         # under the shallowest solve
        self.same(6, "UTG:c HJ:f CO:f", "BTN", ante=1.0)                         # an ante
        self.same(6, "UTG:c HJ:f CO:f", "BTN", stack=30, payouts=[50, 30, 20])      # prizes


if __name__ == "__main__":
    unittest.main()
