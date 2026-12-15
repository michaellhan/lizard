"""engine/pf_icm_stored.py: the stored tournament presets, answered by the worker's own path (Advisor.advise with study and
preflop_solve, as Practice asks, never with "run") from their files: a node with pf_solve stored and done. Each file is
its game's tree, the manifest, KEYS and ALL (the presets, the final-table set, the bounty, satellite and chip EV sets, the
real final tables) agree, and the request each was stored for still reads as its key. Only the entries whose key is their
game's key now (pf_icm.FLOP_MODEL_TAG in it: the flop model, class equity table and calibration) are answered from their
files; one built on another is refused (its key isn't the game's), so a stale file never loads.

Building games and answering from the files runs in child processes (scripts/pf_icm/check_stored.py), a sample of the
spots by default (every stage preset, every sixth spot of each set, each set's biggest game at every table size; about
650 of 3,600) and every one with PF_ICM_STORED_ALL=1 (after a build). In one process the checks grew to 1.07 GB.

Run: .venv/bin/python -m unittest scripts/engine/test_pf_icm_stored.py   (a few minutes: through heavy)
"""
import collections
import json
import os
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "solver"))
sys.path.insert(0, str(ROOT))

sys.path.insert(0, str(ROOT / "scripts" / "pf_icm"))
import build_stored as B  # noqa: E402
import check_stored as CS  # noqa: E402
from engine import pf_icm_stored as ST  # noqa: E402
from engine import pf_icm_study as IS  # noqa: E402
from gto import pf_study as PS  # noqa: E402
from gto.advisor import Advisor  # noqa: E402
from gto.preflop import SEATS  # noqa: E402

MANIFEST = json.loads(Path(ST.MANIFEST).read_text())
CURRENT = [e for e in MANIFEST if B.current(e)]
STALE = [e for e in MANIFEST if e not in CURRENT]


def current(name):
    e = next((x for x in CURRENT if x["name"] == name), None)
    if e is None:
        raise unittest.SkipTest(f"{name} isn't built under its game's key now yet")
    return e


def ask(req, hero, preflop=()):
    return Advisor().advise({**req, "bb": 1.0, "street": "preflop", "board": "", "hole": "AhKd", "hero": hero,
                             "preflop": list(preflop), "study": True, "preflop_solve": True})


class Stored(unittest.TestCase):
    def test_manifest_keys_and_stages_agree(self):
        names = [s[0] for s in ST.ALL]
        self.assertEqual([e["name"] for e in MANIFEST], sorted((e["name"] for e in MANIFEST), key=names.index))
        self.assertEqual(ST.KEYS, {e["key"] for e in MANIFEST})
        self.assertEqual(len(ST.KEYS), len(MANIFEST))
        for e in MANIFEST[:3]:
            self.assertEqual(ST.name_of(e["key"]), e["name"])
        for e in MANIFEST:
            s = ST.ALL[names.index(e["name"])]
            self.assertEqual(e["request"], ST.request(s), e["name"])
            self.assertEqual(e["set"], ST.set_of(e["name"]), e["name"])

    def test_solved_on_the_flop_model_now(self):
        """The presets were solved on the equities and calibration whose digest is pf_icm.MODEL_DIGEST: other ones key
        every game apart ("cal2-<digest>"), and the presets need solving again under those keys."""
        from engine import pf_icm as I
        self.assertEqual(I.model_digest(), I.MODEL_DIGEST,
                         "the equities or the calibration changed: solve the presets again "
                         "(scripts/pf_icm/build_stored.py all --missing) and rewrite the manifest and KEYS")
        self.assertEqual(I.FLOP_MODEL_TAG, "cal2")

    def test_the_sets(self):
        self.assertEqual(len(set(s[0] for s in ST.ALL)), len(ST.ALL))
        count = collections.Counter(ST.set_of(s[0]) for s in ST.ALL)
        self.assertEqual(count, {"stage": 10, "final table": 490 + 2534, "bounty": 36 + 186 + 19 + 26,
                                 "satellite": 117, "chips": 114 + 63, "real table": 17})
        for s in ST.BOUNTY_ORIGINAL + ST.BOUNTY_WIDE:
            r = ST.request(s)
            self.assertEqual(set(r["bounties"]["seats"].values()), {s[6]["each"]}, s[0])
            self.assertEqual(r["bounties"]["field"], s[6]["each"])
        for s in ST.BOUNTY_HEADS:
            b = ST.request(s)["bounties"]
            self.assertEqual(b["format"], "pko")
            self.assertGreater(len(set(b["seats"].values())), 1, s[0])          # (heads differ)
            heads = sorted(b["seats"].values())
            if s[6]["pattern"] == "stack":           # (b on average, more chips a bigger head)
                self.assertAlmostEqual(sum(heads) / len(heads), s[6]["each"], delta=0.02 * s[6]["each"])
                order = sorted(zip(s[2], b["seats"].values()))
                self.assertEqual([h for _, h in order], sorted(h for _, h in order), s[0])
            else:                                     # (one head 3b, the rest b)
                self.assertEqual(heads, [s[6]["each"]] * (s[1] - 1) + [3 * s[6]["each"]], s[0])
        for s in ST.MYSTERY_SET:
            b = ST.request(s)["bounties"]
            left = s[1] + (s[4][0] if s[4] else 0) - 1
            self.assertEqual(b, {"format": "mystery", "pool": round(s[6]["each"] * left, 2), "left": left}, s[0])
        for s in ST.ALL:
            if ST.set_of(s[0]) == "chips":
                self.assertEqual(ST.request(s)["payouts"], [1], s[0])
                self.assertNotIn("field", ST.request(s))
            if ST.set_of(s[0]) == "satellite":
                pay = ST.request(s)["payouts"]
                self.assertEqual(set(pay), {1})
                self.assertIn(len(pay), (s[1] - 1, s[1] - 2))

    def test_the_real_tables_are_the_record(self):
        """Each real final table's spot is its record's chips and money (realTables.json, whose figures and sources
        realTables.test.ts checks): the button third from the end, stacks over the big blind to 0.01bb, the prizes as
        they are, and a label that writes them as money."""
        rec = json.loads(Path(ST.REAL_TABLES).read_text())
        self.assertEqual(len(rec), len(ST.REAL_SET))
        for t, s in zip(rec, ST.REAL_SET):
            with self.subTest(t["id"]):
                r, n, (sb, bb) = ST.request(s), len(t["seats"]), t["blinds"]
                self.assertEqual((r["players"], r["payouts"]), (n, t["prizes"]))
                stacks = {p: r.get("stacks", {}).get(p, r["stack"]) for p in SEATS[n]}
                chips = dict(t["seats"])
                seats = [x for x, _ in t["seats"]]
                k = seats.index(t["button"])
                for p, off in (("BTN", 0), ("SB", 1), ("BB", 2), (SEATS[n][0], 3)):
                    self.assertAlmostEqual(stacks[p], chips[seats[(k + off) % n]] / bb, delta=0.005 + 1e-9)
                self.assertAlmostEqual(sum(stacks.values()), sum(chips.values()) / bb, delta=0.005 * n + 1e-9)
                a = t["ante"]
                self.assertEqual(r["ante"], ST.stage_ante(n) if a["kind"] == "bb" else ST._cent(a["chips"] / bb))
                spec, why = IS.spec_of(Advisor(), {**r, "bb": 1.0})
                self.assertIsNone(why)
                self.assertNotIn("e+", spec.label())
                self.assertIn("/".join(f"{x:,.12g}" for x in t["prizes"][:3]), spec.label())

    def test_the_final_table_set_is_every_count_depth_shape_and_structure(self):
        ft = [s for s in ST.ALL if ST.set_of(s[0]).startswith("final")]
        self.assertEqual(len(ST.FINAL_TABLE_ORIGINAL), len(ST.FT_PLAYERS) * len(ST.FT_DEPTHS)
                         * (len(ST.FT_SHAPES) * len(ST.FT_PAYS) + len(ST.FT_MORE_SHAPES)))
        # the wide set: every structure, table size, depth and shape, the original's spots once
        self.assertEqual(len(ft), len(ST.FT_PAYS) * len(ST.FT_WIDE_DEPTHS)
                         * sum(len(ST.ft_shapes(n)) for n in ST.FT_WIDE_PLAYERS))
        self.assertEqual(ST.ft_stacks(6, 20, "leader"), (16, 16, 16, 40, 16, 16))
        self.assertEqual(ST.ft_stacks(6, 20, "leader_bb"), (16, 16, 16, 16, 16, 40))
        self.assertEqual(ST.ft_stacks(6, 20, "short_btn"), (22.4, 22.4, 22.4, 8, 22.4, 22.4))
        self.assertEqual(ST.ft_stacks(3, 15, "short"), (19.5, 19.5, 6))
        self.assertEqual(ST.ft_stacks(6, 20, "leader@HJ"), (16, 40, 16, 16, 16, 16))
        self.assertEqual(ST.ft_stacks(6, 20, "ladder_down"), (32, 27.2, 22.4, 17.6, 12.8, 8))
        self.assertEqual(ST.ft_stacks(2, 20, "short_btn"), (8, 32))           # (heads-up the small blind is the button)
        self.assertEqual(len(ST.ft_shapes(9)), 2 * 9 + 3)
        for pk, (pay, _) in ST.FT_PAYS.items():       # (nine places, first first: the posted tables' first nine)
            self.assertEqual(len(pay), 9, pk)
            self.assertEqual(sorted(pay, reverse=True), list(pay), pk)
        for s in ft:
            n, stacks = s[1], s[2]
            with self.subTest(s[0]):
                self.assertEqual(len(stacks), n)
                avg = next(d for d in ST.FT_WIDE_DEPTHS if f", {d:g}bb average" in s[0])
                self.assertLessEqual(abs(sum(stacks) - n * avg), 0.1 * n)    # chips kept, to the tenth a seat
                self.assertGreaterEqual(min(stacks), 0.4 * avg - 0.1)

    def test_the_key_names_the_game_and_the_equity_table(self):
        """A file built on another game or class equity table is never loaded: its key isn't the game's."""
        spec, why = IS.spec_of(Advisor(), {**ST.request(ST.ALL[0]), "bb": 1.0})
        self.assertIsNone(why)
        k = spec.key
        from engine import pf_icm as I
        old = I.FLOP_MODEL_TAG
        try:
            I.FLOP_MODEL_TAG = "cal2-anothertable"       # (what another equity table or calibration's digest gives)
            self.assertNotEqual(spec.key, k)
        finally:
            I.FLOP_MODEL_TAG = old
        self.assertEqual(spec.key, k)
        for e in STALE:
            with self.subTest(e["name"]):
                spec, _ = IS.spec_of(Advisor(), {**e["request"], "bb": 1.0})
                self.assertNotEqual(spec.key, e["key"])

    def test_seven_or_more_players_say_their_limits(self):
        for e in MANIFEST:
            with self.subTest(e["name"]):
                self.assertEqual("nobody cold 4bets" in e["label"], e["players"] >= 7)

    def test_each_file_is_its_games_tree_and_answered_as_practice_asks(self):
        """In child processes (check_stored.py): each spot's game built from its request is its file's tree, its
        distance from equilibrium the manifest's, and Practice's ask is answered from the file. A sample, or with
        PF_ICM_STORED_ALL=1 every spot."""
        for e in CURRENT:
            # the 3-way pot's floor (ACCURACY 20.3): in prize equity under 4 (3.47 at most); in chips, and with
            # bounties paid like chips, a short big blind's side pots raise it to 14.5 at most (ACCURACY 20.7)
            floor = 15.0 if e["set"] in ("chips", "bounty") else 4.0
            self.assertLess(e["mbb"], floor, f"{e['name']}: further from equilibrium than any measured floor")
        names = [e["name"] for e in CURRENT]
        if not os.environ.get("PF_ICM_STORED_ALL"):
            keep = set(CS.sample(CURRENT))
            names = [n for n in names if n in keep]
        bad = CS.run(names)
        self.assertEqual(bad, {}, f"{len(bad)} of {len(names)} spots checked")

    def test_the_opponents_play_the_stored_mix_where_asked(self):
        """Practice's `pf_play`: an opponent's preflop move is drawn from the node's mix for its class, at the tree's sizes
        (so the line stays on the tree); without it, or off the tree, the chart's, as upstream."""
        e = current("Sit & go bubble")
        first = SEATS[e["players"]][0]
        req = {**e["request"], "bb": 1.0, "street": "preflop", "board": "", "preflop": [], "hero": "BB", "hole": "2c2d"}
        IS._HELD.clear()
        node = ask(e["request"], first)
        seen = collections.Counter()
        for seed in range(400):
            m = Advisor().play({**req, "pf_play": True}, first, "AsKs", seed)
            self.assertTrue(m.get("pf_icm"), m)
            seen[m["action"]] += 1
            if m["action"] == "raise":
                self.assertEqual(m["to"], next(a["amount_bb"] for a in node["actions"] if a["action"] == "raise"))
        f = dict(zip(node["grid"]["actions"], node["grid"]["cells"]["AKs"]["f"]))
        for name, n in seen.items():
            self.assertAlmostEqual(n / 400, f[name], delta=0.08, msg=(name, f))
        self.assertFalse(Advisor().play(req, first, "AsKs", 1).get("pf_icm"))
        off = {**req, "pf_play": True, "preflop": [{"pos": first, "action": "raise", "to": 4.0}]}
        self.assertFalse(Advisor().play(off, SEATS[e["players"]][1], "AsKs", 1).get("pf_icm"))

    def test_the_opponents_play_a_solve_run_here_once_it_is_finished(self):
        """A spot no preset holds (W18 item 6): the chart's move while its solve hasn't run or is still running; drawn from
        the solve once the worker has run it to its end."""
        e = current("Sit & go bubble")
        req = {**e["request"], "stacks": {**e["request"]["stacks"], "BTN": e["request"]["stacks"]["BTN"] - 0.5}}
        spec, _ = IS.spec_of(Advisor(), {**req, "bb": 1.0, "street": "preflop", "board": ""})
        self.assertNotIn(spec.key, ST.KEYS)
        first = SEATS[e["players"]][0]
        st = {**req, "bb": 1.0, "street": "preflop", "board": "", "preflop": [], "hero": "BB", "hole": "2c2d", "pf_play": True}
        IS._HELD.clear()
        self.assertFalse(Advisor().play(st, first, "AsKs", 1).get("pf_icm"))
        s = IS.solve(spec, 0.05)
        if not s.done:
            self.assertFalse(Advisor().play(st, first, "AsKs", 1).get("pf_icm"))
        while not s.done:
            s.run(5.0)
        m = Advisor().play(st, first, "AsKs", 1)
        self.assertTrue(m.get("pf_icm"), m)
        IS._HELD.clear()

    def test_a_jam_no_one_can_call_is_counted_apart(self):
        """CO's 23.75bb jam at the sit & go bubble (BB 17.75 behind the deepest left): the tree plays it to 17.75, and
        says the 6bb the table counts besides (`uncalled_bb`), so Practice's pot is the tree's with it."""
        e = current("Sit & go bubble")
        IS._HELD.clear()
        a = ask(e["request"], "BB", [{"pos": "CO", "action": "all-in"}, {"pos": "BTN", "action": "fold"},
                                     {"pos": "SB", "action": "fold"}])
        self.assertEqual(a.get("study"), "node", a)
        table_pot = 23.75 + 0.5 + 1.0 + 4 * 0.25
        self.assertAlmostEqual(a["pot_bb"] + a["uncalled_bb"], table_pot, places=2)
        self.assertAlmostEqual(a["uncalled_bb"], 6.0, places=2)
        self.assertAlmostEqual(a["to_call_bb"], 16.75, places=2)

    def test_a_preset_changed_is_not_stored(self):
        e = MANIFEST[0]
        req = {**e["request"], "stacks": {**e["request"].get("stacks", {}), "BB": 15}}
        IS._HELD.clear()
        self.assertEqual(ask(req, SEATS[e["players"]][0]).get("study"), "pf_unsolved")


if __name__ == "__main__":
    unittest.main()
