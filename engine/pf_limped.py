"""Preflop in a multiway pot, from a solve: over limpers, and over a raise that has been called; 3- to 10-handed, straddled or not.

Upstream's multiway pots are hand-written charts: one iso-raise range over one limper and one over two or more, whatever
the table, the seats behind or the stacks, one range for a limper facing a raise; and over a raise and its callers, the
heads-up chart against the raiser with the price put right. Importing this module answers those decisions from
scripts/limped/limped.c's solves instead (engine/limped/*.bin): what to raise, over-limp, complete or check over any number
of limpers, or call and squeeze over a raise with any number of callers, with any number of players behind; what each
player does facing the next raise, and what the limpers, the opener and the callers do.

What was solved. A seat that folded before the decision changes nothing, so any table is k players in, j seats behind and
the blinds; every (k, j) with up to ten players was solved at once, preflop to river, by Monte Carlo CFR. Four families of
games (family()): limped pots, and pots raised to 3 and to 6 big blinds and called at least once; each of them with two
blinds and with a straddle, which counts everything in straddles. The seats in before anyone solved acts hold the pool's
hands and then play the equilibrium like everyone else: a limper gto.preflop.LIMP (a later one that less what the charts
raise there), an opener and its callers those of a loose live table (scripts/limped/raised_3x.txt and raised_6x.txt: about
13% raise first in, and 27 to 38% call). It is close to a solve and not one: after the flop a hand is one of 100 kinds a
street and texture and the pot's shape is rounded, sizes are the engine's (two bets and a raise after the flop), and it is
a sample. docs/ACCURACY.md has the checks (sections 52 and 53).

Where it answers. A line with a limp in it, or a raise from outside the blinds with a cold call of it from outside them (not
heads-up, whose limps the charts and a stored solve cover, and not a small blind who limps first in, with nobody else in),
in chips, without an ante or your locks, at the depths solved. In exploit mode only where nobody has acted since the pool's
part: over the limpers, or over the raise and its callers. Between two solved depths, and two solved raises, the answers
are blended; a raise past 6 is read as 6 with the blinds and stacks that much smaller. A line the solve hardly reaches is
read from the nearest one it does; past NEAR_MAX it stays the chart's. A later raise of another size than the solved one
has its calls re-priced.

It wraps Advisor._preflop_play, Advisor._study_preflop, advisor.preflop_strategy (so the ranges the flop starts from are the advice's) and
advisor._jam_range; engine/pf_charts.py's wraps are beneath it. solver/ is untouched."""
from __future__ import annotations

import os
import struct
import sys
import time
import zlib
from typing import Dict, List, Optional

import numpy as np

from gto import advisor as A
from gto import preflop as P
from gto.cards import COMBO_INDEX, hand_class
from gto.pf_classes import CLASS_INDEX, CLASS_OF
from gto.ranges import N_COMBOS

from .limped_seats import BB, LIMPER, SB, SEAT, Seats
from .pf_dominance import repair

MAGIC = 0x4C4D5033
DEPTHS = (20.0, 30.0, 50.0, 75.0, 100.0, 150.0, 200.0, 300.0, 500.0)
RAKED = "_r5c3"
OPENS = (3.0, 6.0)      # the raises solved, in big blinds (or straddles)
LEAST_RAISED = 40.0     # the least stack a raised or straddled pot is read at (its shallowest solve is 50)
DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "limped")
FOLD, CALL, RAISE, BIG, JAM = range(5)
EV_STEP, NONE = 0.02, -32768
NEAR_MAX = 6.0          # the furthest line (distance()) whose answer stands in for one the solve hardly reaches
SETTLED = 12000        # visits: a decision met less often than this counts as further off, 0.75 for each halving
SIZE_TOL = 0.15         # a raise within this share of the solved one is read as it
PRICE_BLEND = 0.6       # bb: a call worth this much more or less than folding is all in or all out once re-priced
R = "AKQJT98765432"
NAMES = [R[r] * 2 if r == c else R[r] + R[c] + "s" if r < c else R[c] + R[r] + "o" for r in range(13) for c in range(13)]
TO_FILE = np.array([NAMES.index(c) for c in sorted(CLASS_INDEX, key=CLASS_INDEX.get)])[CLASS_OF]   # combo -> file class

# the key's fields (limped.c pre_key): (shift, bits)
F = dict(level=(1, 3), role=(4, 2), acted=(6, 2), left=(8, 4), limpers=(12, 4), sbin=(16, 1), raiser=(17, 2), ip=(19, 1),
         callers=(20, 3), mask=(24, 5), rj=(31, 3), first=(34, 2), fj=(36, 3), solved=(39, 1), small=(40, 1))
# how far apart two lines are, a step of each field; the fields not here have to match
COST = dict(left=1.0, limpers=1.0, sbin=1.0, callers=1.5, rj=0.7, first=2.0, fj=0.5, solved=0.5, ip=2.5, small=1.0)


# ------------------------------------------------------------------------------------------------------- the files
def _read(key: str) -> Optional[bytes]:
    if sys.platform == "emscripten":
        import js
        b = js.siteFetch(f"limped/{key}.bin")
        return None if b is None else bytes(b.to_py())
    try:
        with open(os.path.join(DIR, key + ".bin"), "rb") as f:
            return f.read()
    except OSError:
        return None


class Solve:
    """One stored game: its decisions' keys, frequencies and values."""

    def __init__(self, raw: bytes):
        b = zlib.decompress(raw)
        magic, n, self.stack, self.rake, self.cap = struct.unpack_from("<IIfff", b, 0)
        if magic != MAGIC:
            raise ValueError("not a limped solve")
        o = 20
        self.key = np.frombuffer(b, "<u8", n, o); o += 8 * n
        self.visits = np.frombuffer(b, "<u4", n, o); o += 4 * n
        has = np.frombuffer(b, "u1", n, o); o += n
        self.shown, has = has > 1, has > 0
        self.f = {k: ((self.key >> np.uint64(s)) & np.uint64((1 << w) - 1)).astype(int) for k, (s, w) in F.items()}
        self.na = sum((self.f["mask"] >> c) & 1 for c in range(5))
        self.at = o + 169 * np.concatenate([[0], np.cumsum(self.na)])
        ev0 = int(self.at[-1])
        self.ev_at = np.where(has, ev0 + 2 * 169 * np.concatenate([[0], np.cumsum((self.na - 1) * has)[:-1]]), -1)
        self.b = b

    def codes(self, i: int) -> List[int]:
        return [c for c in range(5) if self.f["mask"][i] >> c & 1]

    def freq(self, i: int) -> Dict[int, np.ndarray]:
        a = np.frombuffer(self.b, "u1", 169 * self.na[i], self.at[i]).reshape(-1, 169) / 100.0
        return dict(zip(self.codes(i), a))

    def ev(self, i: int) -> Optional[Dict[int, np.ndarray]]:
        """Each action's value by class over the first one's (folding, or checking where folding isn't one); NaN for a class
        the solve never holds there."""
        if self.ev_at[i] < 0:
            return None
        a = np.frombuffer(self.b, "<i2", 169 * (self.na[i] - 1), self.ev_at[i]).reshape(-1, 169)
        a = np.where(a == NONE, np.nan, a * EV_STEP)
        return dict(zip(self.codes(i), [np.zeros(169), *a]))

    def find(self, want: dict, jam: bool, valued: bool = False):
        """(decision, how far its line is from `want`): the line itself, else the nearest one solved (None past NEAR_MAX);
        `valued`: of those with values to re-price another size by."""
        f = self.f
        ok = (f["level"] == want["level"]) & (f["role"] == want["role"]) & (f["acted"] == want["acted"])
        ok &= ((f["mask"] >> RAISE) == 0) == jam
        d = np.zeros(len(self.key))
        if want["level"]:
            ok &= f["raiser"] == want["raiser"]
        for k, c in COST.items():
            d += c * np.abs(f[k] - want.get(k, 0))
        # a line the solve met too seldom to learn gives way to a near one it knows
        far = d + 0.75 * np.maximum(0, np.log2(SETTLED / np.maximum(self.visits, 1)))
        ok &= far <= NEAR_MAX
        if valued:
            ok &= self.ev_at >= 0
        if not ok.any():
            return None
        i = min(np.flatnonzero(ok), key=lambda i: (round(far[i], 3), -int(self.visits[i])))
        return int(i), float(d[i])


_SOLVES: Dict[str, Optional[Solve]] = {}


def depths_of(open_: float, straddle: bool, raked: bool) -> tuple:
    """The depths stored of a family, in big blinds (or straddles); () where it has none with rake."""
    if straddle:
        return () if raked else (50.0, 100.0, 200.0)
    if open_:
        return (50.0, 100.0, 200.0, 300.0) if raked else (50.0, 100.0, 200.0, 300.0, 500.0)
    return tuple(d for d in DEPTHS if d <= 200) if raked else DEPTHS


def solve(depth: float, raked: bool, open_: float = 0, straddle: bool = False) -> Optional[Solve]:
    key = ("s_" if straddle else "") + (f"r{open_:g}_" if open_ else "") + f"{depth:g}bb" + (RAKED if raked else "")
    if key not in _SOLVES:
        raw = _read(key)
        _SOLVES[key] = Solve(raw) if raw else None
    return _SOLVES[key]


# -------------------------------------------------------------------------------------------------------- the line
def spot(hero: str, preflop: List[dict], positions, st, stack: float) -> Optional[dict]:
    """The decision as limped.c's key has it, or None for a line without a limp or a called raise (or one this doesn't answer)."""
    seats = Seats(positions)
    if not seats.ok:
        return None
    before, raised, sbin = seats.joined(preflop)
    if not before:
        return None
    called, folded, raisers = [], set(), []
    for a in preflop:
        p, act = a["pos"], a["action"]
        if act == "fold":
            folded.add(p)
            called = [q for q in called if q != p]
        elif act in ("raise", "all-in", "bet"):
            raisers.append(p)
            called = []
        elif act == "call" and raisers:
            called.append(p)
    role = lambda p: seats.role(p, before)
    # who still has to act: everyone in who hasn't since the last raise
    since = max((i for i, a in enumerate(preflop) if a["action"] in ("raise", "all-in", "bet")), default=-1)
    done = {a["pos"] for a in preflop[since + 1:]} | ({raisers[-1]} if raisers else set())
    left = [p for p in seats.names if p != hero and p not in folded and p not in done and p not in st.allin]
    level = len(raisers)
    if level > 7:
        return None
    small = seats.straddle and hero == "SB"
    acted = 0
    if raisers:
        base = 1.0 if role(hero) in (BB, LIMPER) or (role(hero) == SB and sbin) else 0.5 if role(hero) == SB else 0.25 if small else 0.0
        acted = 1 if raisers[0] == hero and level > 1 else 2 if st.bets[hero] / seats.unit > base + 0.01 else 0
    w = dict(level=level, role=role(hero), acted=acted, left=len(left), limpers=len(before), sbin=int(sbin), solved=0, small=int(small))
    if level:
        r = raisers[-1]
        w.update(raiser=role(r), ip=int(seats.order(hero) > seats.order(r)), callers=min(3, len(called)), rj=seats.behind(r, before))
    if level > 1:
        w.update(first=role(raisers[0]), fj=seats.behind(raisers[0], before))
    w.update(open=0.0, straddle=seats.straddle, unit=seats.unit)
    if raised:
        first = next(i for i, a in enumerate(preflop) if a["action"] in ("raise", "all-in", "bet"))
        w["open"] = A.replay_hand(positions, stack, {"preflop": preflop[:first + 1]}, 1)[0].cur_bet / seats.unit
    return w


def solved_to(st, hero: str, preflop: List[dict], stack: float) -> Optional[float]:
    """What the solved game's last raise was to: the engine's size where it was made (None: nobody has raised)."""
    i = max((i for i, a in enumerate(preflop) if a["action"] in ("raise", "all-in", "bet")), default=None)
    if i is None:
        return None
    prev = A.replay_hand(st["positions"], stack, {"preflop": preflop[:i]}, 1)[0]
    to = A._default_size(prev, preflop[i]["pos"], True)
    return stack if to > 0.4 * stack else to


# ------------------------------------------------------------------------------------------------------ the answer
def _depths(stack: float, depths=DEPTHS) -> List[tuple]:
    """[(solved depth, weight)]: the depths either side, by the log of the stack."""
    s = min(max(float(stack), depths[0]), depths[-1])
    for lo, hi in zip(depths, depths[1:]):
        if lo <= s <= hi:
            t = float(np.log(s / lo) / np.log(hi / lo))
            return [(d, w) for d, w in ((lo, 1 - t), (hi, t)) if w > 0.02]
    return [(s, 1.0)]


def _reprice(f: Dict[int, np.ndarray], ev: dict, pot: float, call: float, more: float) -> Dict[int, np.ndarray]:
    """A raise `more` bb bigger (or, under 0, smaller) than the solved one: each hand keeps the share of the pot its call
    was worth, and calls while that still pays for the call. Raises stay, less those of hands that would no longer
    continue; a hand that folded may start to call a smaller raise. A hand with no value keeps its play (and is put in line
    with the hands around it, as in every answer: strategy())."""
    if CALL not in ev or FOLD not in f:
        return f
    share = np.clip((ev[CALL] + call) / (pot + call), 0, 1.2)
    now = share * (pot + call + 2 * more) - (call + more)
    want = np.clip(0.5 + now / PRICE_BLEND, 0, 1)
    was = np.clip(0.5 + ev[CALL] / PRICE_BLEND, 0, 1)
    out = dict(f)
    cont = 1 - f[FOLD]
    new = cont * np.minimum(1, want / np.maximum(was, 1e-3)) if more > 0 else cont + (1 - cont) * np.clip(want - was, 0, 1)
    new = np.where(np.isfinite(ev[CALL]), new, cont)
    k = np.where(cont > 1e-6, new / np.maximum(cont, 1e-6), 1.0)
    if more > 0:
        for c in f:
            if c != FOLD:
                out[c] = f[c] * k
    else:
        out[CALL] = f[CALL] + new - cont
    out[FOLD] = 1 - sum(v for c, v in out.items() if c != FOLD)
    return out


def games(w: dict, stack: float, raked: bool) -> tuple:
    """([(solve, its share)], bb a chip of it is worth): the stored games either side of this one's raise and stack; ([], 1)
    where none is near. A raise outside those solved is read as the nearest with the blinds and stacks scaled to it."""
    scale, sizes = 1.0, [(0.0, 1.0)]
    if w["open"]:
        lo, hi = OPENS
        scale = max(w["open"] / hi, 1.0) if w["open"] > hi else min(w["open"] / lo, 1.0)
        t = float(np.clip(np.log(w["open"] / scale / lo) / np.log(hi / lo), 0, 1))
        sizes = [(x, v) for x, v in ((lo, 1 - t), (hi, t)) if v > 0.02]
    s = stack / w["unit"] / scale
    if s < (LEAST_RAISED if w["open"] or w["straddle"] else DEPTHS[0]) - 1e-9:
        return [], 1.0
    raked = raked and bool(depths_of(w["open"], w["straddle"], True))
    got = [(solve(d, raked, x, w["straddle"]), v * u) for x, v in sizes for d, u in _depths(s, depths_of(x, w["straddle"], raked))]
    return [(g, v) for g, v in got if g], w["unit"] * scale


def lookup(hero: str, preflop: List[dict], positions, stack: float, st=None) -> Optional[dict]:
    """The solve's answer at a multiway decision: {f: {code: [169]}, ev, spot, depths, visits, near, to}, or None."""
    if stack < DEPTHS[0] - 1e-9 or not any(a["action"] == "call" for a in preflop):
        return None
    st = st or A.replay_hand(positions, stack, {"preflop": preflop}, 1)[0]
    if st.closed or st.to_act != hero:
        return None
    w = spot(hero, preflop, positions, st, stack)
    if w is None:
        return None
    raked = getattr(positions, "rake", None) is not None
    jam = st.cur_bet >= st.bets[hero] + stack - st.inv_start[hero] - st.bets[hero] - 1e-6
    if jam and w["open"] and w["level"] == 1:
        return None      # (an all-in first in, called: no solve of it)
    std = st.cur_bet if w["open"] and w["level"] == 1 else solved_to({"positions": positions}, hero, preflop, stack)
    if jam and std is not None and std < 0.7 * st.cur_bet:
        return None      # a shove where the solve makes a normal raise: priced against the jam range, as the charts do
    f, ev, at, near, visits, tot = {}, {}, [], 0.0, [], 0.0
    stored, chip = games(w, stack, raked)
    for s, share in stored:
        hit = s.find(w, jam) or (s.find(w, not jam) if w["level"] else None)
        if not hit:
            continue
        other = not jam and std is not None and abs(st.cur_bet / std - 1) > SIZE_TOL
        if other and s.ev_at[hit[0]] < 0:
            hit = s.find(w, jam, valued=True)
            if not hit:
                continue
        i, dist = hit
        g, e = s.freq(i), s.ev(i)
        if e and chip != 1:
            e = {c: v * chip for c, v in e.items()}
        if other:
            pot = st.pot_start + sum(st.bets.values()) - (st.cur_bet - std)
            g, e = _reprice(g, e, pot, std - st.bets[hero], st.cur_bet - std), None      # (its values are the solved size's)
        for c, v in g.items():
            f[c] = f.get(c, 0) + share * v
        for c, v in (e if e and s.shown[i] else {}).items():
            ev.setdefault(c, []).append((share, v))
        at.append(s); visits.append(int(s.visits[i])); near = max(near, dist); tot += share
    if not at:
        return None
    f = {c: v / tot for c, v in f.items()}
    full = len(ev) and all(len(v) == len(at) for v in ev.values())
    return dict(f=f, ev={c: sum(a * v for a, v in x) / tot for c, x in ev.items()} if full else None, spot=w,
                depths=sorted({round(float(s.stack) * chip, 1) for s in at}),
                visits=min(visits), near=near, std=std, cur=st.cur_bet, raked=at[0].rake > 0, table_raked=raked, stack=stack)


def strategy(hit: dict, st, hero: str, arriving=None) -> Dict[str, np.ndarray]:
    """The answer by combo, as the Advisor's charts have it (fold, call or check, raise, all-in), in hand order
    (pf_dominance: Monte Carlo noise can put a hand above one that dominates it)."""
    f = {c: v[TO_FILE] for c, v in hit["f"].items()}
    facing = st.cur_bet > st.bets[hero] + 1e-9
    up = f.get(RAISE, 0) + f.get(JAM, 0) + np.zeros(N_COMBOS)
    out = {"raise": up, ("call" if facing else "check"): f.get(CALL, np.zeros(N_COMBOS))}
    if facing:
        out["fold"] = f.get(FOLD, np.zeros(N_COMBOS))
    out = repair(out, arriving) if arriving is not None else repair(out)
    if JAM in f and RAISE in f:       # the raises split as the solve splits them
        j = np.where(up > 1e-9, f[JAM] / np.maximum(up, 1e-9), 0)
        out["all-in"] = out["raise"] * j
        out["raise"] = out["raise"] * (1 - j)
    elif JAM in f:
        out["all-in"] = out.pop("raise")
    return {k: v for k, v in out.items() if k in ("fold", "call", "check") or float(np.max(v)) > 0}


WORDS = ("one", "two", "three", "four", "five", "six", "seven", "eight")


def note(hit: dict) -> str:
    w = hit["spot"]
    n = w["limpers"] + w["sbin"]
    at = " and ".join(f"{d:g}bb" for d in hit["depths"])
    if w["open"]:
        pot = f"a raise to {w['open'] * w['unit']:g}bb and {WORDS[min(n, 8) - 1]} caller{'s' * (n > 1)}"
        whose = "the raiser and the callers hold a loose live table's hands"
    else:
        pot = f"{WORDS[min(n, 8) - 1]} limper{'s' * (n > 1)}"
        whose = "the limpers hold the pool's limping range"
    s = (f"preflop: a multiway solve over {pot}{', straddled' if w['straddle'] else ''} ({at}, "
         f"{'5% rake capped at 3bb' if hit['raked'] else 'no rake'}; hands grouped after the flop, sampled; {whose})")
    if hit["near"] > 0:
        s += "; the solve hardly plays this exact line, so this is the nearest one it does"
    if hit["std"] and abs(hit["cur"] / hit["std"] - 1) > SIZE_TOL:
        s += f"; it raises to {hit['std']:g}bb here, so the calls are re-priced for {hit['cur']:g}bb"
    return s


def kept(hit: dict) -> dict:
    """What the page says of it."""
    w = hit["spot"]
    return {"limpers": w["limpers"] + w["sbin"], "depths": hit["depths"], "visits": hit["visits"], "near": hit["near"] > 0,
            "raked": hit["raked"], **({"open": round(w["open"] * w["unit"], 2)} if w["open"] else {}),
            **({"straddle": True} if w["straddle"] else {})}


_preflop_play = _study_preflop = _preflop_strategy = _jam_range = None    # what these wrap (install)


def preflop_play(self, hero, hole, preflop, positions, stack, t0, pool=False, locks=()):
    st = A.replay_hand(positions, stack, {"preflop": preflop}, 1)[0]
    hit = None if locks or st.closed or st.to_act != hero else \
        lookup(hero, preflop, positions, A._eff_stack(positions, hero, preflop, stack), st)
    if hit is None or (pool and st.n_raises > (1 if hit["spot"]["open"] else 0)):
        return _preflop_play(self, hero, hole, preflop, positions, stack, t0, pool, locks)
    arriving = A.preflop_ranges(preflop, positions, stack).get(hero, np.ones(N_COMBOS))
    full = strategy(hit, st, hero, arriving)
    remaining = A._table_stacks(positions, stack)[hero] - st.inv_start[hero] - st.bets[hero]
    to_call = min(st.cur_bet - st.bets[hero], remaining)
    notes = [note(hit)]
    if not A.can_raise(st, hero):
        up = sum((full.pop(k) for k in ("raise", "all-in") if k in full), np.zeros(N_COMBOS))
        k = "call" if "call" in full else "check"
        if float(up.max()) > 0:
            notes.append("you can't raise here (an all-in for less than a full raise doesn't reopen the betting, or nobody "
                         "left has chips to call one): the solve's raises call")
        full[k] = np.minimum(full.get(k, 0) + up, 1.0)
    size = A._legal_to(st, hero, A._default_size(st, hero, True), remaining)
    if "raise" in full and size >= st.bets[hero] + remaining - 1e-9:
        full["all-in"] = full.pop("raise") + full.get("all-in", 0)
    idx, cls = COMBO_INDEX[(min(hole), max(hole))], NAMES.index(hand_class(hole))
    code = {"fold": FOLD, "call": CALL, "check": CALL, "raise": RAISE, "all-in": JAM}
    ev, acts = hit["ev"], []
    for k, v in full.items():
        a = {"action": k, "freq": round(float(v[idx]), 3)}
        if k == "all-in":
            a["amount_bb"] = round(st.bets[hero] + remaining, 2)
        elif k == "raise":
            a["amount_bb"] = round(size, 2)
        elif k == "call":
            a["amount_bb"] = round(to_call, 2)
        if ev and code[k] in ev and all(np.isfinite(v[cls]) for v in ev.values()):
            a["ev_bb"] = round(float(ev[code[k]][cls]), 2)
        acts.append(a)
    return {
        "street": "preflop", "hero": hero, "hand": hand_class(hole), "players": len(positions), "actions": acts,
        "recommended": max(acts, key=lambda a: a["freq"])["action"], "sampled": self._sample(acts),
        "pot_bb": round(st.pot_start + sum(st.bets.values()), 2), "to_call_bb": round(to_call, 2),
        "grid": A.strategy_grid(list(full.values()), [a["action"] for a in acts], arriving),
        "pf_limped": kept(hit),
        "notes": notes, "seconds": round(time.time() - t0, 3),
    }


def preflop_strategy(p, before, positions, stack, pool=False):
    """advisor.preflop_strategy: a multiway line's decisions as the advice plays them, so the flop starts from its ranges."""
    if not any(a["action"] == "call" for a in before):
        return _preflop_strategy(p, before, positions, stack, pool)
    pos = P.at_depth(positions, stack)

    def work():
        st = A.replay_hand(pos, stack, {"preflop": before}, 1)[0]
        hit = None if st.closed or st.to_act != p or (pool and st.n_raises) else lookup(p, before, pos, stack, st)
        if hit is None:
            return None
        s = strategy(hit, st, p)
        if "all-in" in s and "raise" not in s:
            s["raise"] = s["all-in"]
        s.pop("all-in", None)
        return {k: np.asarray(v, float) for k, v in s.items()}

    out = A._pf_cached(A._pf_key("lp" if pool else "l", p, before, pos, stack), work)
    return dict(out) if out is not None else _preflop_strategy(p, before, positions, stack, pool)


def jam_range(actions, ji, positions, stack, pool_except=None, locks=None):
    """A jam over limpers, or over the raise of them: the hands the solve jams, where it jams."""
    jammer, before = actions[ji]["pos"], actions[:ji]
    if pool_except is None and not locks and any(a["action"] == "call" for a in before):
        depth = A._eff_stack(positions, jammer, before, stack)
        hit = lookup(jammer, before, positions, depth)
        if hit and float(hit["f"].get(JAM, np.zeros(1)).max()) > 0.05:
            rng = A.preflop_ranges(before, positions, stack).get(jammer, np.ones(N_COMBOS))
            jams = rng * hit["f"][JAM][TO_FILE]
            if jams.sum() >= P.MIN_LINE_COMBOS:
                return jams, [f"{jammer}'s jam range: the hands the multiway solve jams ({jams.sum() / max(rng.sum(), 1e-12):.0%} of theirs)"]
    return _jam_range(actions, ji, positions, stack, pool_except, locks)


def study_preflop(self, hero, preflop, positions, stack, t0, res=None):
    """Study's node for the whole range, saying what answered as the advice does."""
    res = res or self._preflop(hero, (0, 1), preflop, positions, stack, t0)
    out = _study_preflop(self, hero, preflop, positions, stack, t0, res)
    if "pf_limped" in res and out is not res:
        out["pf_limped"] = res["pf_limped"]
    return out


_INSTALLED = False


def install():
    """The wraps in place, over whatever is there now (engine/pf_charts.py's in the worker)."""
    global _INSTALLED, _preflop_play, _study_preflop, _preflop_strategy, _jam_range
    if _INSTALLED:
        return
    _preflop_play, _study_preflop = A.Advisor._preflop_play, A.Advisor._study_preflop
    _preflop_strategy, _jam_range = A.preflop_strategy, A._jam_range
    A.Advisor._preflop_play, A.Advisor._study_preflop = preflop_play, study_preflop
    A.preflop_strategy, A._jam_range = preflop_strategy, jam_range
    A._PF_CACHE.clear()
    _INSTALLED = True


def uninstall():
    global _INSTALLED
    if not _INSTALLED:
        return
    A.Advisor._preflop_play, A.Advisor._study_preflop = _preflop_play, _study_preflop
    A.preflop_strategy, A._jam_range = _preflop_strategy, _jam_range
    A._PF_CACHE.clear()
    _INSTALLED = False


install()
