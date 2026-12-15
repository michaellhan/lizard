"""Stored tournament preflop solves: the stage and format presets the page offers (web/src/features/tournaments/
tournament.ts STAGE_PRESETS and FORMAT_PRESETS) and a small final-table set (FINAL_TABLE_SET, the page's
finalTableSet), solved once in prize equity by engine/pf_icm.py, so the worker answers them from a file at once and
Practice and Analyze can grade a tournament's preflop by them.

Each is the request Practice sends for a session set to that spot (`request`: the table's stack is the biggest, the
other seats' own stacks, the preset's ante, the prizes left and the other tables as `tournamentRequest` sends them), its
game as engine/pf_icm_study.spec_of reads it, PS.STORED_ITERS iterations of the same DCFR, packed by pf_study.pack. They
are stored as the cash grid is (engine/pf_stored.py, scripts/pf/build_stored.py): one file a game, engine/pf_icm/<key>.bin,
built one game a process by scripts/pf_icm/build_stored.py, which logs each to engine/pf_icm/built.jsonl and, with
--missing, builds only those with no file yet (so a stopped build resumes where it was). The manifest,
engine/pf_icm/stages.json (each one's name, set, key, request and distance from equilibrium), is what
web/src/features/practice/pfIcmStored.test.ts holds the page's lists to. The worker reads them from the site's pf/ folder
(scripts/build-solver-assets.mjs copies them there), natively from engine/pf_icm/. The key is the ICM game's own
(pf_icm_study.Spec.key: icm<players>_<hash of the stacks, antes, prizes, sizes, tree and flop model>), as the cash
grid's carries its model's tag, so a file of another game, tree or model never loads. Since 2026-11-18 they are solved on
the cash grid's calibrated flop model (engine/pf_model.py, pf_icm.FLOP_MODEL_TAG "cal2"), not upstream's, whose join at a
library range's edge had the Early preset's hijack open QTo and fold QJo (scripts/engine/test_pf_icm_order.py).

In Practice a session set to one of them, graded by the solve, is played on its tree (practice.ts `pfOptions`): your
options at a spot it reads are its own, and the opponents' preflop moves are drawn from it (pf_icm_study.play, asked by
the request's `pf_play`), as the charts' 2.5bb-and-fold buttons and moves left the tree at most spots
(scripts/pf_icm/coverage.py; docs/ACCURACY.md 20.5).

The 8- and 9-player presets (Early, Bubble, Final table, the 9-player sit & go's start) are stored since 2026-11-13 on
the 7-9 handed tree (pf_icm_study.Spec.cold4: nobody cold 4bets or cold-calls a 3bet, at most two see a flop), 1,300 to
3,300 nodes, where the full tree took 12,000 to 109,000 nodes and 2 to 5 GB. The spin is one prize (chip EV): Practice
sends it as a cash game, which the stored grid answers (engine/pf_stored.py).

The final-table set: the last 3 to 9 players of a 9-paid final table (FINAL_TABLE's last places paid), at an average stack
of FT_DEPTHS bb, in three shapes (FT_SHAPES: equal stacks, the chip leader on the button with twice the average, a short
big blind with 0.4 of it), a 1bb big-blind ante as each seat's share, no other tables. Lizard's own shapes, not any
site's.

The real tables (REAL_SET, 2026-12-15): the first hand of real tournaments' final tables, from the page's sourced record.
"""
from __future__ import annotations

import os
import sys
from typing import Dict, List, Optional, Tuple

from gto.preflop import SEATS

HERE = os.path.dirname(os.path.abspath(__file__))
DIR = os.path.join(HERE, "pf_icm")
MANIFEST = os.path.join(DIR, "stages.json")

FINAL_TABLE = [30, 20, 14, 10.5, 8, 6.5, 5, 3.5, 2.5]

# (name, players, each seat's chips in seat order, payouts, field (players, average stack) or None, ante a seat or None
# for a 1bb big-blind ante as each seat's share): tournament.ts's presets, as they are there
STAGES = (
    ("Final-table bubble", 5, (20, 40, 8, 28, 14), FINAL_TABLE, (5, 22), None),
    ("Three left", 3, (30, 55, 15), FINAL_TABLE[:3], None, None),
    ("Heads-up", 2, (40, 60), FINAL_TABLE[:2], None, None),
    ("Sit & go bubble", 4, (24, 16, 9, 18), [50, 30, 20], None, None),
    ("Sit & go, 6 players", 6, (75,) * 6, [65, 35], None, 0.0),
    ("Double or nothing", 6, (50,) * 6, [1, 1, 1], None, 0.0),
    ("Early", 8, (60,) * 8, None, (992, 60), None),
    ("Bubble", 8, (22, 48, 10, 35, 6, 28, 14, 18), None, (108, 25), None),
    ("Final table", 9, (27, 9, 62, 16, 34, 6, 45, 12, 21), FINAL_TABLE, None, None),
    ("Sit & go, 9 players", 9, (75,) * 9, [50, 30, 20], None, 0.0),
)

# the final-table set: players left of a 9-paid final table, average stack (bb), stack shapes and payout structures
FT_PLAYERS = (3, 4, 5, 6, 7, 8, 9)
FT_DEPTHS = (10, 15, 20, 30, 40)
FT_SHAPES = ("equal", "leader", "short")              # with every payout structure
FT_MORE_SHAPES = ("leader_bb", "short_btn")           # with Lizard's own structure only (2026-11-17)
FT_SHAPE_WORDS = {"equal": "equal stacks", "leader": "chip leader on the button", "short": "short stack in the big blind",
                  "leader_bb": "chip leader in the big blind", "short_btn": "short stack on the button"}
# the payout structures (2026-11-17): Lizard's own 9-paid final table, and the first nine places of three of WSOP Online's
# posted MTT tables (https://wsoponline.com/nj/how-to-play-poker/mtt-tournament-payouts/, read 2026-11-17; the page's
# tables are copied in web/src/features/tournaments/roomPayouts.ts), first place over ninth 8.4, 15.9 and 17.7 times
FT_PAYS: Dict[str, Tuple[List[float], str]] = {
    "": (FINAL_TABLE, "Lizard's 9-paid final table"),
    "flat": ([31, 19, 9.8, 8.8, 7.8, 6.8, 5.5, 4.4, 3.7],
             "flat: WSOP Online's top 20% paid at 41-50 entrants, its first nine places, as posted on 2026-11-17"),
    "standard": ([27, 15.75, 9, 7, 6, 5, 3.8, 2.4, 1.7],
                 "standard: WSOP Online's top 15% paid at 151-200 entrants, its first nine places, as posted on 2026-11-17"),
    "top-heavy": ([23, 13.5, 8.5, 6.5, 5.5, 3.9, 2.9, 1.9, 1.3],
                  "top-heavy: WSOP Online's top 10% paid at 801-1,000 entrants, its first nine places, as posted on 2026-11-17"),
}
FT_PAY_KEYS = tuple(FT_PAYS)


def _tenth(x: float) -> float:
    """Down to 0.1bb, as the page's finalTableStacks does (floor, so the two agree to the bit)."""
    import math
    return math.floor(x * 10 + 1e-9) / 10


def _seat_at(players: int, seat: str) -> int:
    """A seat's index in seat order (heads-up the small blind is the button)."""
    return SEATS[players].index("SB" if players == 2 and seat == "BTN" else seat)


def ft_shapes(players: int) -> Tuple[str, ...]:
    """The wide set's shapes at a table of `players` (2026-12-14): equal stacks; the chip leader (twice the average) in
    each seat; a short stack (0.4 of it) in each seat; and two ladders, from 1.6 times the average in the first seat to 0.4
    in the big blind and back. Heads-up, the short stack in either seat (a leader with twice the average leaves the other
    seat nothing, and the ladders are those). The first five's names are the original set's: leader (the button),
    leader_bb, short (the big blind), short_btn."""
    if players == 2:
        return ("equal", "short", "short_btn")
    old = {"BTN": ("leader", "short_btn"), "BB": ("leader_bb", "short")}
    out = ["equal"]
    for seat in SEATS[players]:
        out.append(old[seat][0] if seat in old else f"leader@{seat}")
    for seat in SEATS[players]:
        out.append(old[seat][1] if seat in old else f"short@{seat}")
    return tuple(out) + ("ladder_down", "ladder_up")


def ft_shape_words(shape: str) -> str:
    if shape in FT_SHAPE_WORDS:
        return FT_SHAPE_WORDS[shape]
    if shape.startswith(("leader@", "short@")):
        kind, seat = shape.split("@")
        return f"{'chip leader' if kind == 'leader' else 'short stack'} at {seat}"
    return {"ladder_down": "stacks falling from the first seat to the big blind",
            "ladder_up": "stacks rising from the first seat to the big blind"}[shape]


def ft_stacks(players: int, avg: float, shape: str) -> Tuple[float, ...]:
    """Each seat's chips in seat order (SEATS[players]: the button third from the end, the big blind last): equal, or one
    seat with twice the average (leader: the button; leader_bb: the big blind; leader@SEAT) or 0.4 of it (short: the big
    blind; short_btn: the button; short@SEAT), the rest sharing what's left; or a ladder from 1.6 times the average to 0.4
    (ladder_down: the first seat the most; ladder_up: the big blind), each seat down to the tenth."""
    if shape == "equal":
        return (float(avg),) * players
    if shape.startswith("ladder"):
        hi, lo = 1.6 * avg, 0.4 * avg
        xs = [_tenth(hi + (lo - hi) * i / (players - 1)) for i in range(players)]
        return tuple(xs if shape == "ladder_down" else xs[::-1])
    special = 2.0 * avg if shape.startswith("leader") else _tenth(0.4 * avg)
    rest = _tenth((players * avg - special) / (players - 1))
    seat = shape.split("@")[1] if "@" in shape else ("BTN" if shape in ("leader", "short_btn") else "BB")
    at = _seat_at(players, seat)
    return tuple(special if i == at else rest for i in range(players))


def ft_name(players: int, avg: float, shape: str, pay: str = "") -> str:
    return f"Final table, {players} left, {avg:g}bb average, {ft_shape_words(shape)}" + (f", {pay} payouts" if pay else "")


# an entry: (name, players, each seat's chips, payouts (None: tournament.ts's curve; CHIPS: chip EV), field, ante, bounty)
CHIPS = "chips"
FINAL_TABLE_ORIGINAL = tuple(
    [(ft_name(n, d, sh), n, ft_stacks(n, d, sh), FINAL_TABLE[:n], None, None) for n in FT_PLAYERS for d in FT_DEPTHS
     for sh in FT_SHAPES]
    + [(ft_name(n, d, sh, pk), n, ft_stacks(n, d, sh), FT_PAYS[pk][0][:n], None, None) for pk in FT_PAY_KEYS[1:]
       for n in FT_PLAYERS for d in FT_DEPTHS for sh in FT_SHAPES]
    + [(ft_name(n, d, sh), n, ft_stacks(n, d, sh), FINAL_TABLE[:n], None, None) for n in FT_PLAYERS for d in FT_DEPTHS
       for sh in FT_MORE_SHAPES])

# the wide final-table set (2026-12-14): every payout structure, 2 to 9 players left, averages of FT_WIDE_DEPTHS bb, and
# every shape ft_shapes has at that table (the chip leader or a short stack in each seat, the two ladders), less the
# spots the original set has. Lizard's own grid of shapes, not any site's: chosen so each seat is, in turn, the one who
# covers everyone and the one everyone covers, at the depths a final table is played (25bb: the open-jam's edge; 50bb: the
# deep end, where 3bets and 4bets are played)
FT_WIDE_PLAYERS = (2, 3, 4, 5, 6, 7, 8, 9)
FT_WIDE_DEPTHS = (10, 15, 20, 25, 30, 40, 50)
_FT_ORIGINAL = {s[0] for s in FINAL_TABLE_ORIGINAL}
FT_WIDE_SET = tuple((ft_name(n, d, sh, pk), n, ft_stacks(n, d, sh), FT_PAYS[pk][0][:n], None, None)
                    for pk in FT_PAY_KEYS for n in FT_WIDE_PLAYERS for d in FT_WIDE_DEPTHS for sh in ft_shapes(n)
                    if ft_name(n, d, sh, pk) not in _FT_ORIGINAL)
FINAL_TABLE_SET = FINAL_TABLE_ORIGINAL + FT_WIDE_SET

# the bounty set (2026-11-17): KO and PKO bounties on stage presets and on final-table spots, every head the same bounty
# (as Practice's session sets it: each seat's, the other tables' average the same), in the prizes' units, which are % of
# the prize pool. Early: 0.05 or 0.1 a head over 1,000 players is half the prizes or as much as them in bounties; Bubble:
# 0.4 or 0.8 over 116, about half or nine tenths; the final tables: 2.5 or 5 a head
BOUNTY_FORMAT_WORDS = {"ko": "KO", "pko": "PKO"}
BOUNTY_STAGES = (("Early", (("pko", 0.05), ("pko", 0.1), ("ko", 0.05))),
                 ("Bubble", (("pko", 0.4), ("pko", 0.8), ("ko", 0.4))),
                 ("Final-table bubble", (("pko", 2.5), ("pko", 5.0), ("ko", 2.5))),
                 ("Final table", (("pko", 2.5), ("pko", 5.0), ("ko", 2.5))))
BOUNTY_FT = {"players": (6, 9), "depths": (15, 30), "levels": (("pko", 2.5), ("pko", 5.0))}


def bounty_name(base: str, fmt: str, each: float) -> str:
    return f"{base}, {BOUNTY_FORMAT_WORDS[fmt]} {each:g} a head"


BOUNTY_ORIGINAL = tuple(
    [(bounty_name(nm, f, e),) + next(s for s in STAGES if s[0] == nm)[1:] + ({"format": f, "each": e},)
     for nm, levels in BOUNTY_STAGES for f, e in levels]
    + [(bounty_name(ft_name(n, d, sh), f, e), n, ft_stacks(n, d, sh), FINAL_TABLE[:n], None, None, {"format": f, "each": e})
       for n in BOUNTY_FT["players"] for d in BOUNTY_FT["depths"] for sh in FT_SHAPES for f, e in BOUNTY_FT["levels"]])

# PKO on the rest of the final-table grid (2026-12-14): 3 to 9 left, every original depth and shape, 2.5 or 5 a head
BOUNTY_FT_WIDE = {"players": FT_PLAYERS, "depths": FT_DEPTHS, "levels": BOUNTY_FT["levels"]}
_B_ORIGINAL = {s[0] for s in BOUNTY_ORIGINAL}
BOUNTY_WIDE = tuple(
    (bounty_name(ft_name(n, d, sh), f, e), n, ft_stacks(n, d, sh), FINAL_TABLE[:n], None, None, {"format": f, "each": e})
    for n in BOUNTY_FT_WIDE["players"] for d in BOUNTY_FT_WIDE["depths"] for sh in FT_SHAPES
    for f, e in BOUNTY_FT_WIDE["levels"] if bounty_name(ft_name(n, d, sh), f, e) not in _B_ORIGINAL)


# unequal PKO bounties (2026-12-14), as a PKO is mid-tournament: a head grows by half of every bounty its player takes, so
# heads differ. Three of Lizard's own patterns, each head in the prizes' units: "stack" (each head b x (1 + chips / the
# table's average) / 2: heads grown with the chips won, b on average), "short" (the short stack's head 3b, the rest b:
# a big head cut down to a short stack) and "button" (equal stacks, the button's head 3b)
def _cent(x: float) -> float:
    """To 0.01, half up (JavaScript's Math.round, as tournament.ts rounds the same heads)."""
    import math
    return math.floor(x * 100 + 0.5) / 100


def heads_of(stacks, each: float, pattern: str, players: int) -> Tuple[float, ...]:
    avg = sum(stacks) / len(stacks)
    if pattern == "stack":
        return tuple(_cent(each * (1 + x / avg) / 2) for x in stacks)
    at = stacks.index(min(stacks)) if pattern == "short" else _seat_at(players, "BTN")
    return tuple(_cent(3 * each) if i == at else each for i in range(players))


HEAD_WORDS = {"stack": "heads by stack", "short": "the short stack's head three times the rest",
              "button": "the button's head three times the rest"}


def heads_name(base: str, each: float, pattern: str) -> str:
    return f"{base}, PKO {each:g} a head, {HEAD_WORDS[pattern]}"


BOUNTY_HEADS_FT = {"players": (6, 9), "depths": (15, 30), "each": 2.5,
                   "patterns": (("leader", "stack"), ("short", "stack"), ("short", "short"), ("equal", "button"))}
BOUNTY_HEADS_STAGES = (("Bubble", 0.4), ("Final-table bubble", 2.5), ("Final table", 2.5))
BOUNTY_HEADS = tuple(
    [(heads_name(nm, e, "stack"),) + st[1:6] + ({"format": "pko", "each": e, "heads": heads_of(st[2], e, "stack", st[1]),
                                                 "pattern": "stack"},)
     for nm, e in BOUNTY_HEADS_STAGES for st in [next(x for x in STAGES if x[0] == nm)]]
    + [(heads_name(ft_name(n, d, sh), BOUNTY_HEADS_FT["each"], pt), n, ft_stacks(n, d, sh), FINAL_TABLE[:n], None, None,
        {"format": "pko", "each": BOUNTY_HEADS_FT["each"], "pattern": pt,
         "heads": heads_of(ft_stacks(n, d, sh), BOUNTY_HEADS_FT["each"], pt, n)})
       for n in BOUNTY_HEADS_FT["players"] for d in BOUNTY_HEADS_FT["depths"] for sh, pt in BOUNTY_HEADS_FT["patterns"]])


# mystery bounties (2026-12-14): from the money on, each knockout draws an envelope; the engine values one at the average
# envelope left (the pool over the envelopes left), one envelope a knockout still to come (players left - 1), as
# Practice sends a session whose envelopes are all that average. On the final-table spots of the PKO set and two stage
# presets, at 2.5 or 5 an envelope in the prizes' units
def mystery_name(base: str, each: float) -> str:
    return f"{base}, mystery {each:g} an envelope"


MYSTERY_FT = {"players": (6, 9), "depths": (15, 30), "levels": (2.5, 5.0)}
MYSTERY_STAGES = (("Final-table bubble", 2.5), ("Final table", 2.5))
MYSTERY_SET = tuple(
    [(mystery_name(nm, e),) + next(x for x in STAGES if x[0] == nm)[1:] + ({"format": "mystery", "each": e},)
     for nm, e in MYSTERY_STAGES]
    + [(mystery_name(ft_name(n, d, sh), e), n, ft_stacks(n, d, sh), FINAL_TABLE[:n], None, None,
        {"format": "mystery", "each": e})
       for n in MYSTERY_FT["players"] for d in MYSTERY_FT["depths"] for sh in FT_SHAPES for e in MYSTERY_FT["levels"]])

BOUNTY_SET = BOUNTY_ORIGINAL + BOUNTY_WIDE + BOUNTY_HEADS + MYSTERY_SET

# the satellite set (2026-11-17): the last players of a satellite at one table, N seats (equal prizes) for N+1 or N+2
# players left, at an average of SAT_DEPTHS bb, in the final-table set's three shapes, a 1bb big-blind ante
SAT_PLAYERS = (3, 4, 5, 6, 7, 8, 9)
SAT_DEPTHS = (10, 15, 25)


def sat_name(players: int, seats: int, avg: float, shape: str) -> str:
    return f"Satellite, {seats} seats for {players} left, {avg:g}bb average, {FT_SHAPE_WORDS[shape]}"


SATELLITE_SET = tuple((sat_name(n, k, d, sh), n, ft_stacks(n, d, sh), [1] * k, None, None)
                      for n in SAT_PLAYERS for k in (n - 1, n - 2) if k >= 2 for d in SAT_DEPTHS for sh in FT_SHAPES)

# the chip EV set (2026-11-17): the stage and format presets, and the final-table set's stacks with its three shapes,
# played for chips (no prizes): what Practice's chip EV session grades its preflop by. Not the double or nothing (equal
# 50bb stacks, 6 players, no ante): the cash grid holds that game (web/src/solver/pfStored.ts), and Practice asks it there
CHIP_NAME = "{}, chip EV"
CHIP_ORIGINAL = tuple((CHIP_NAME.format(s[0]), s[1], s[2], CHIPS, None, s[5]) for s in STAGES if s[0] != "Double or nothing") + tuple(
    (CHIP_NAME.format(ft_name(n, d, sh)), n, ft_stacks(n, d, sh), CHIPS, None, None)
    for n in FT_PLAYERS for d in FT_DEPTHS for sh in FT_SHAPES)
# (2026-12-14: the wide set's depths and heads-up, with the original three shapes, heads-up its own three)
_C_ORIGINAL = {s[0] for s in CHIP_ORIGINAL}
CHIP_WIDE = tuple((CHIP_NAME.format(ft_name(n, d, sh)), n, ft_stacks(n, d, sh), CHIPS, None, None)
                  for n in FT_WIDE_PLAYERS for d in FT_WIDE_DEPTHS for sh in (ft_shapes(2) if n == 2 else FT_SHAPES)
                  if CHIP_NAME.format(ft_name(n, d, sh)) not in _C_ORIGINAL)
CHIP_SET = CHIP_ORIGINAL + CHIP_WIDE

# real final tables (2026-12-15): the first hand of tournaments' last tables as PokerNews's live reports published them, read
# from the page's own record (web/src/features/tournaments/realTables.json: chips, blinds, ante, prizes, each with its
# source; realTables.ts says what got in and what each field is), so a figure is written down once. Not there in the
# browser, where nothing asks for ALL: the worker answers by KEYS.
REAL_TABLES = os.path.join(os.path.dirname(HERE), "web", "src", "features", "tournaments", "realTables.json")


def real_stage(t: dict) -> tuple:
    """A real table as a spot (realTables.ts realTableSpot): the seats from the one after the big blind round to the big
    blind, the button third from the end; stacks in big blinds at that level; a big-blind ante as each seat's share of
    1bb (None, as the stages'), an ante each as it is; the prizes in the event's money."""
    sb, bb = t["blinds"]
    seats = t["seats"]
    n = len(seats)
    k = [s for s, _ in seats].index(t["button"])
    order = [seats[(k + 3 + i) % n] for i in range(n)]
    if n < 3 or (t["ante"]["kind"] == "bb" and t["ante"]["chips"] != bb):
        raise ValueError(f"{t['id']}: not a table this takes (3 to 9 seats, a big-blind ante of one big blind)")
    ante = None if t["ante"]["kind"] == "bb" else _cent(t["ante"]["chips"] / bb)
    return (f"{t['event']} {t['year']}, {n} left", n, tuple(_cent(c / bb) for _, c in order), list(t["prizes"]), None, ante)


def _real_tables() -> Tuple[tuple, ...]:
    import json
    try:
        with open(REAL_TABLES, encoding="utf-8") as f:
            return tuple(real_stage(t) for t in json.load(f))
    except OSError:
        return ()


REAL_SET = _real_tables()

ALL = STAGES + FINAL_TABLE_SET + BOUNTY_SET + SATELLITE_SET + CHIP_SET + REAL_SET
_SET_OF = {**{s[0]: "stage" for s in STAGES}, **{s[0]: "final table" for s in FINAL_TABLE_SET},
           **{s[0]: "bounty" for s in BOUNTY_SET}, **{s[0]: "satellite" for s in SATELLITE_SET},
           **{s[0]: "chips" for s in CHIP_SET}, **{s[0]: "real table" for s in REAL_SET}}


def curve_of(places: int) -> List[float]:
    """tournament.ts curveOf: place k in proportion to k^-0.8, in % rounded to 0.1 (JavaScript's Math.round: half up)."""
    import math
    w = [(k + 1) ** -0.8 for k in range(places)]
    tot = sum(w)
    return [math.floor(x / tot * 1000 + 0.5) / 10 for x in w]


def set_of(name: str) -> str:
    """'stage' (a stage or format preset), 'final table' (the final-table set), 'bounty', 'satellite', 'chips' or
    'real table' (a real tournament's final table)."""
    return _SET_OF.get(name, "final table")


def stage_ante(players: int) -> float:
    """tournament.ts stageAnte: a 1bb big-blind ante as each seat's share, rounded to 0.01bb."""
    import math
    return math.floor(100 / players + 0.5) / 100        # (Math.round, half up: 8 players 0.13, as the page)


def request(stage) -> dict:
    """The preflop-solve request Practice sends at a hand of a session set to this preset (practice.ts stateFor and
    pfState: the hand's stack the biggest, ownStacks the seats with other chips, the ante, tournamentRequest's prizes and
    bounties; a chip EV session's preflop solve one prize, winner takes all, which is chips)."""
    name, n, stacks, pay, field, ante = stage[:6]
    bounty = stage[6] if len(stage) > 6 else None
    base = name.split(",")[0] if bounty else name
    if pay is None:     # (Early and Bubble: tournament.ts's curveOf over the places paid)
        pay = curve_of(150 if base == "Early" else 115)
    top = max(stacks)
    a = stage_ante(n) if ante is None else ante
    st = {"players": n, "stack": top, "payouts": [1] if pay == CHIPS else list(pay)}
    own = {p: s for p, s in zip(SEATS[n], stacks) if s != top}
    if own:
        st["stacks"] = own
    if a:
        st["ante"] = a
    if field and pay != CHIPS:
        st["field"] = {"players": field[0], "chips": round(field[0] * field[1] * 100) / 100}
    if bounty and bounty["format"] == "mystery":
        # (practice.ts prizesOf: the money in the envelopes left and how many, one a knockout still to come)
        left = n + (field[0] if field else 0) - 1
        st["bounties"] = {"format": "mystery", "pool": _cent(bounty["each"] * left), "left": left}
    elif bounty:
        heads = bounty.get("heads") or (bounty["each"],) * n
        st["bounties"] = {"format": bounty["format"], "seats": dict(zip(SEATS[n], heads)), "field": bounty["each"]}
    return st


# the stored games' keys (engine/pf_icm_keys.py, written by scripts/pf_icm/build_stored.py `index` with the manifest;
# scripts/engine/test_pf_icm_stored.py holds the two equal and to the files). A set, not each name with it: 3,600 names
# would be 280 kB more in the worker's bundle, and the manifest has them
from engine.pf_icm_keys import KEYS  # noqa: E402


def read(key: str) -> Optional[bytes]:
    """A stored solve's file, or None where the key isn't one of them."""
    if key not in KEYS:
        return None
    if sys.platform == "emscripten":
        try:
            import js   # noqa: F401
            r = js.siteFetch(f"pf/{key}.bin")
            return None if r is None else r.to_bytes()
        except Exception:   # noqa: BLE001
            return None
    try:
        with open(os.path.join(DIR, key + ".bin"), "rb") as f:
            return f.read()
    except OSError:
        return None


def name_of(key: str) -> Optional[str]:
    """A stored game's name, from the manifest (not in the browser, which has the keys only)."""
    if key not in KEYS:
        return None
    try:
        import json
        with open(MANIFEST) as f:
            return next((e["name"] for e in json.load(f) if e["key"] == key), None)
    except (OSError, ValueError):
        return None
