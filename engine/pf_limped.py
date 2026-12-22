"""Preflop over limpers, from a solve: 3- to 10-handed, one limper to eight.

Upstream's limped pots are hand-written charts: one iso-raise range over one limper and one over two or more, whatever
the table, the seats behind or the stacks, and one range for a limper facing a raise. Importing this module answers
those decisions from scripts/limped/limped.c's solves instead (engine/limped/*.bin): what to raise, over-limp, complete
or check over any number of limpers, with any number of players behind; what each player does facing the raise, a call
of it or a 3-bet, and what the limpers do.

What was solved. A seat that folded before the decision changes nothing, so any table is k limpers, j seats behind and
the blinds; all 36 (k, j) with up to ten players were solved at once, preflop to river, by Monte Carlo CFR, at each
depth in DEPTHS without rake and with 5% capped at 3bb. The seats that limped before anyone solved acts hold the pool's
limping range (gto.preflop.LIMP; a later limper's less what the charts raise there) and then play the equilibrium like
everyone else. It is close to a solve and not one: after the flop a hand is one of 100 kinds a street and texture and
the pot's shape is rounded, sizes are the engine's (two bets and a raise after the flop), and it is a sample.
docs/ACCURACY.md has the checks.

Where it answers. A line with a limp in it (not heads-up, whose limps the charts and a stored solve cover, and not a
small blind who limps first in, with nobody else in), in chips, without an ante, a straddle or your locks, at 20bb or
more. In exploit mode only before anyone raises: the limpers here are the pool's already, the rest of the pool's play
isn't. Between two solved depths the two answers are blended. A line the solve hardly reaches is read from the nearest
one it does; past NEAR_MAX it stays the chart's. A raise of another size than the solved one has its calls re-priced.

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

from .pf_dominance import repair

MAGIC = 0x4C4D5033
DEPTHS = (20.0, 30.0, 50.0, 75.0, 100.0, 150.0, 200.0)
RAKED = "_r5c3"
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
         callers=(20, 3), mask=(24, 5), rj=(31, 3), first=(34, 2), fj=(36, 3), solved=(39, 1))
SEAT, LIMPER, SB, BB = range(4)
# how far apart two lines are, a step of each field; the fields not here have to match
COST = dict(left=1.0, limpers=1.0, sbin=1.0, callers=1.5, rj=0.7, first=2.0, fj=0.5, solved=0.5, ip=2.5)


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

    def find(self, want: dict, jam: bool):
        """(decision, how far its line is from `want`): the line itself, else the nearest one solved (None past NEAR_MAX)."""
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
        if not ok.any():
            return None
        i = min(np.flatnonzero(ok), key=lambda i: (round(far[i], 3), -int(self.visits[i])))
        return int(i), float(d[i])


_SOLVES: Dict[str, Optional[Solve]] = {}


def solve(depth: float, raked: bool) -> Optional[Solve]:
    key = f"{depth:g}bb" + (RAKED if raked else "")
    if key not in _SOLVES:
        raw = _read(key)
        _SOLVES[key] = Solve(raw) if raw else None
    return _SOLVES[key]


# -------------------------------------------------------------------------------------------------------- the line
def spot(hero: str, preflop: List[dict], positions, st) -> Optional[dict]:
    """The decision as limped.c's key has it, or None for a line without a limp (or one this doesn't answer)."""
    seats = list(positions)
    if len(seats) < 3 or getattr(positions, "straddle", False) or getattr(positions, "ante", 0.0) \
            or getattr(positions, "icm", None) is not None or seats[-1] != "BB" or seats[-2] != "SB":
        return None
    limped, called, folded, raisers = [], [], set(), []
    for a in preflop:
        p, act = a["pos"], a["action"]
        if act == "fold":
            folded.add(p)
            called = [q for q in called if q != p]
        elif act in ("raise", "all-in", "bet"):
            raisers.append(p)
            called = []
        elif act == "call" and not raisers:
            limped.append(p)
        elif act == "call":
            called.append(p)
    before = [p for p in limped if p != "SB"]
    if not before:
        return None
    n = len(seats)
    role = lambda p: BB if p == "BB" else SB if p == "SB" else LIMPER if p in before else SEAT
    behind = lambda p: 0 if role(p) != SEAT else min(7, n - 3 - seats.index(p))
    order = lambda p: {"SB": 0, "BB": 1}.get(p, seats.index(p) + 2)
    # who still has to act: everyone in who hasn't since the last raise
    since = max((i for i, a in enumerate(preflop) if a["action"] in ("raise", "all-in", "bet")), default=-1)
    done = {a["pos"] for a in preflop[since + 1:]} | ({raisers[-1]} if raisers else set())
    left = [p for p in seats if p != hero and p not in folded and p not in done and p not in st.allin]
    level = len(raisers)
    if level > 7:
        return None
    acted = 0
    if raisers:
        base = 1.0 if role(hero) in (BB, LIMPER) or hero in limped else 0.5 if role(hero) == SB else 0.0
        acted = 1 if raisers[0] == hero and level > 1 else 2 if st.bets[hero] > base + 0.01 else 0
    w = dict(level=level, role=role(hero), acted=acted, left=len(left), limpers=len(before), sbin=int("SB" in limped), solved=0)
    if level:
        r = raisers[-1]
        w.update(raiser=role(r), ip=int(order(hero) > order(r)), callers=min(3, len(called)), rj=behind(r))
    if level > 1:
        w.update(first=role(raisers[0]), fj=behind(raisers[0]))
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
def _depths(stack: float) -> List[tuple]:
    """[(solved depth, weight)]: the depths either side, by the log of the stack."""
    s = min(max(float(stack), DEPTHS[0]), DEPTHS[-1])
    for lo, hi in zip(DEPTHS, DEPTHS[1:]):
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


def lookup(hero: str, preflop: List[dict], positions, stack: float, st=None) -> Optional[dict]:
    """The solve's answer at a limped decision: {f: {code: [169]}, ev, spot, depths, visits, near, to}, or None."""
    if stack < DEPTHS[0] - 1e-9 or not any(a["action"] == "call" for a in preflop):
        return None
    st = st or A.replay_hand(positions, stack, {"preflop": preflop}, 1)[0]
    if st.closed or st.to_act != hero:
        return None
    w = spot(hero, preflop, positions, st)
    if w is None:
        return None
    raked = getattr(positions, "rake", None) is not None
    jam = st.cur_bet >= st.bets[hero] + stack - st.inv_start[hero] - st.bets[hero] - 1e-6
    std = solved_to({"positions": positions}, hero, preflop, stack)
    if jam and std is not None and std < 0.7 * st.cur_bet:
        return None      # a shove where the solve makes a normal raise: priced against the jam range, as the charts do
    f, ev, at, near, visits, tot = {}, {}, [], 0.0, [], 0.0
    for d, share in _depths(stack):
        s = solve(d, raked)
        hit = s and (s.find(w, jam) or (s.find(w, not jam) if w["level"] else None))
        if not hit:
            continue
        i, dist = hit
        g, e = s.freq(i), s.ev(i)
        if not jam and std is not None and abs(st.cur_bet / std - 1) > SIZE_TOL:
            if e is None:
                continue
            pot = st.pot_start + sum(st.bets.values()) - (st.cur_bet - std)
            g, e = _reprice(g, e, pot, std - st.bets[hero], st.cur_bet - std), None      # (its values are the solved size's)
        for c, v in g.items():
            f[c] = f.get(c, 0) + share * v
        for c, v in (e if e and s.shown[i] else {}).items():
            ev.setdefault(c, []).append((share, v))
        at.append(d); visits.append(int(s.visits[i])); near = max(near, dist); tot += share
    if not at:
        return None
    f = {c: v / tot for c, v in f.items()}
    full = len(ev) and all(len(v) == len(at) for v in ev.values())
    return dict(f=f, ev={c: sum(a * v for a, v in x) / tot for c, x in ev.items()} if full else None, spot=w, depths=at,
                visits=min(visits), near=near, std=std, cur=st.cur_bet, raked=raked, stack=stack)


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
    n = hit["spot"]["limpers"] + hit["spot"]["sbin"]
    at = " and ".join(f"{d:g}bb" for d in hit["depths"])
    s = (f"preflop: a multiway solve over {WORDS[min(n, 8) - 1]} limper{'s' * (n > 1)} ({at}, "
         f"{'5% rake capped at 3bb' if hit['raked'] else 'no rake'}; hands grouped after the flop, sampled; the limpers "
         f"hold the pool's limping range)")
    if hit["near"] > 0:
        s += "; the solve hardly plays this exact line, so this is the nearest one it does"
    if hit["std"] and abs(hit["cur"] / hit["std"] - 1) > SIZE_TOL:
        s += f"; it raises to {hit['std']:g}bb here, so the calls are re-priced for {hit['cur']:g}bb"
    return s


_preflop_play = _study_preflop = _preflop_strategy = _jam_range = None    # what these wrap (install)


def preflop_play(self, hero, hole, preflop, positions, stack, t0, pool=False, locks=()):
    st = A.replay_hand(positions, stack, {"preflop": preflop}, 1)[0]
    hit = None if locks or st.closed or st.to_act != hero or (pool and st.n_raises) else \
        lookup(hero, preflop, positions, A._eff_stack(positions, hero, preflop, stack), st)
    if hit is None:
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
        "pf_limped": {"limpers": hit["spot"]["limpers"] + hit["spot"]["sbin"], "depths": hit["depths"], "visits": hit["visits"],
                      "near": hit["near"] > 0, "raked": hit["raked"]},
        "notes": notes, "seconds": round(time.time() - t0, 3),
    }


def preflop_strategy(p, before, positions, stack, pool=False):
    """advisor.preflop_strategy: a limped line's decisions as the advice plays them, so the flop starts from its ranges."""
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
                return jams, [f"{jammer}'s jam range: the hands the solve over limpers jams ({jams.sum() / max(rng.sum(), 1e-12):.0%} of theirs)"]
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
