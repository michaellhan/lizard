"""After the flop with five players in or more, in a limped pot or a raised one with callers: the multiway solves' own play.

Upstream solves 3- and 4-way pots after the flop and rivers up to five-way. Past that its betting rules answer
(Advisor._multiway): a Monte Carlo of simple rules, one action at 100%. The solves behind engine/pf_limped.py were played
to the river with everyone who stayed in, so they hold a mix for these decisions too. Importing this module reads it on
flops and turns with five in or more and rivers with six or more: engine/limped/post.bin where somebody limped, raised or
not, and flops alone from post_raised.bin where a raise was called without a limp: on later streets the rules did better there
(section 53; both packed by scripts/limped/packpost.py). A straddled pot is read from the same files: past the flop a third
blind is one more player who called from out of position.

What it is. The solve's strategy, coarse: a hand is one of 100 kinds a street and board texture (64 strengths on the
river) by its chances against a typical range, and the pot is summarised: how many are in, before and behind you, the
stack against the pot, who bet, how big, who called. Its values are averages over the hands of a kind. So the board's
details (a blocker, which straight) are lost, and it is marked approximate, but the plan it reads was worked out against
opponents who play back, which the rules' never was. docs/ACCURACY.md sections 52 and 53 price both.

A decision is read from the lines nearest it (Rows.near), the closest and best-visited weighing most: a line's own samples
are few for a rare hand kind, and its neighbours' play is nearly the same. Past NEAR_MAX, with a player all-in, or with a
stack under SHORT of yours among them, the rules answer as before.

It wraps Advisor._postflop (to know the hand's line) and Advisor._multiway. solver/ is untouched."""
from __future__ import annotations

import contextvars
import os
import re
import struct
import sys
import time
import zlib
from itertools import combinations
from typing import List, Optional

import numpy as np

from gto import advisor as A
from gto.cards import ALL_COMBOS, COMBO_INDEX, cards_str, hand_class
from gto.evaluator import _RANK, _SUIT_I, eval_boards
from gto.ranges import N_COMBOS

from .limped_seats import BB, LIMPER, SB, SEAT, Seats

MAGIC = 0x4C4D5137
DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "limped")
FOLD, CALL, RAISE, BIG, JAM = range(5)
NONE = -32768
NEAR_MAX = 4.0
LINES = 16             # the most lines a decision is read from
NEARER = 0.5           # a line this much further off weighs 1/e as much ...
ENOUGH = 4000          # ... and one where the hand kind came this often weighs all it can
SHORT = 0.6            # an opponent with less than this share of your chips behind: the solve's equal stacks don't fit
RULES_NOTE = re.compile(r"ranges narrowed by simple betting rules")
LEAST = 0.6            # a move played under this share of the hand kind's main one is dropped: it is mostly other hands' of the
#                        kind, or noise. (All four were set on hands from runs the table read was packed without: section 52)
RIVER_FROM = 6         # (five-way rivers have a solve of their own: Advisor.mw_nway_max)
# the solve's sizes (limped.c post_acts): the two bets a street, and a raise, as shares of the pot (after the call)
BET1, BET2, RAISE_BY = {1: .33, 2: .5, 3: .5}, {1: .75, 2: 1.0, 3: 1.0}, 0.6
SPR = (0.7031, 1.4037, 2.6043, 4.5059, 8.0083, 14.0117, 26.0131)       # limped.c post_key's cuts
SIZE = (0.4237, 0.8139)
# the key's fields: (shift, bits), and how far apart two lines are, a step of each
F = dict(street=(2, 2), nl=(4, 4), before=(8, 2), after=(10, 2), spr=(12, 3), ptype=(15, 2), agg=(17, 2), who=(19, 2),
         h1=(21, 2), h2=(23, 2), level=(25, 2), size=(27, 2), callers=(29, 2), left=(31, 2), put=(33, 1), mask=(34, 5),
         early=(39, 1), solved=(40, 1))
COST = dict(nl=0.7, before=0.7, after=0.7, spr=1.0, ptype=1.5, size=0.7, callers=0.7, left=0.7, put=0.5, early=0.3, solved=0.3)
KIND = dict(agg=0.8, who=0.7, h1=0.8, h2=0.4)          # (names, not amounts: any difference is one step)


# ------------------------------------------------------------------------------------------------------- the file
def _read(name: str) -> Optional[bytes]:
    if sys.platform == "emscripten":
        import js
        b = js.siteFetch(f"limped/{name}")
        return None if b is None else bytes(b.to_py())
    try:
        with open(os.path.join(DIR, name), "rb") as f:
            return f.read()
    except OSError:
        return None


class Rows:
    """The solve's decisions after the flop: their keys, and each hand bucket's mix and values."""

    def __init__(self, raw: bytes):
        b = self.b = zlib.decompress(raw)
        magic, n, kpt, ntex = struct.unpack_from("<4I", b, 0)
        if magic != MAGIC:
            raise ValueError("not the limped solve's play after the flop")
        self.kpt, o = kpt, 16
        self.cent = []         # [flop, turn][texture] -> (mean, inverse spread, centres)
        for _ in range(2):
            self.cent.append([])
            for _ in range(ntex):
                x = np.frombuffer(b, "<f4", 5 * (2 + kpt), o).reshape(-1, 5); o += 20 * (2 + kpt)
                self.cent[-1].append((x[0], x[1], x[2:]))
        self.key = np.frombuffer(b, "<u8", n, o); o += 8 * n
        self.visits = np.frombuffer(b, "<u4", n, o); o += 4 * n
        self.f = {k: ((self.key >> np.uint64(s)) & np.uint64((1 << w) - 1)).astype(np.int16) for k, (s, w) in F.items()}
        self.na = sum((self.f["mask"] >> c) & 1 for c in range(5))
        self.nb = np.where(self.f["street"] == 3, 256, kpt * ntex)
        size = self.nb * (1 + (self.na - 1) + 2 * (self.na - (self.f["mask"] & 1)))
        self.at = o + np.concatenate([[0], np.cumsum(size, dtype=np.int64)])

    def row(self, i: int):
        """(action codes, how much each bucket came, mix [bucket, action], value over folding in pots, NaN where unseen)."""
        nb, na, o = int(self.nb[i]), int(self.na[i]), int(self.at[i])
        codes = [c for c in range(5) if self.f["mask"][i] >> c & 1]
        w = 2 ** (np.frombuffer(self.b, "u1", nb, o) / 2.0) - 1; o += nb
        m = np.frombuffer(self.b, "u1", nb * (na - 1), o).reshape(-1, nb).T / 200.0; o += nb * (na - 1)
        fold = codes[0] == FOLD
        e = np.frombuffer(self.b, "<i2", nb * (na - fold), o).reshape(-1, nb).T.astype(float)
        e = np.where(e == NONE, np.nan, e / 100.0)
        return codes, w, np.hstack([m, np.maximum(0, 1 - m.sum(1, keepdims=True))]), np.hstack([np.zeros((nb, 1)), e]) if fold else e

    def near(self, want: dict) -> List[tuple]:
        """The decisions nearest to `want`, of one set of actions (its own if any has it): [(index, how far)], the closest first."""
        f = self.f
        ok = (f["street"] == want["street"]) & (f["level"] == want["level"])
        d = np.zeros(len(self.key))
        for k, c in COST.items():
            d += c * np.abs(f[k] - want[k])
        for k, c in KIND.items():
            d += c * (f[k] != want[k])
        jam = lambda m: (m >> RAISE & 1) == 0          # (what's left is an all-in or a call)
        d += 1.0 * (jam(f["mask"]) != jam(want["mask"]))
        at = np.flatnonzero(ok & (d <= NEAR_MAX))
        if not len(at):
            return []
        at = at[np.lexsort((-self.visits[at].astype(np.int64), np.round(d[at], 3)))]
        own = f["mask"][at] == want["mask"]
        at = at[own if own.any() else f["mask"][at] == f["mask"][at[0]]][:LINES]
        return [(int(i), float(d[i])) for i in at]


_ROWS: dict = {}


def rows(raised: bool = False) -> Optional[Rows]:
    """The limped pots' decisions, or those of the pots raised and called without a limp."""
    if raised not in _ROWS:
        raw = _read("post_raised.bin" if raised else "post.bin")
        _ROWS[raised] = Rows(raw) if raw else None
    return _ROWS[raised]


# ---------------------------------------------------------------------------------------------------- the hand's kind
def _typical() -> np.ndarray:
    """limped.c init_oppw: the range a hand's strength is measured against."""
    w = np.empty(N_COMBOS)
    for i, (a, b) in enumerate(ALL_COMBOS):
        r1, r2 = sorted((int(_RANK[a]), int(_RANK[b])), reverse=True)
        s, g = _SUIT_I[a] == _SUIT_I[b], r1 - r2
        w[i] = (1.0 if g == 0 else (1.0 if s or r2 >= 6 else 0.6) if r1 == 12 else 1.0 if r2 >= 8 else
                (0.9 if s else 0.7 if r2 >= 7 else 0.2) if r1 == 11 else 0.9 if s and g <= 2 else
                0.5 if s and (g == 3 or r1 >= 9) else 0.6 if g == 1 and r2 >= 4 else 0.35 if g == 2 and r2 >= 5 else 0.12)
    return w


TYPICAL = _typical()
_CA, _CB = np.array([a for a, _ in ALL_COMBOS]), np.array([b for _, b in ALL_COMBOS])


def texture(board) -> int:
    """limped.c texture (before the river: dry, wet, monotone or paired) and rtexture (the river's)."""
    r, s = [int(_RANK[c]) for c in board], [int(_SUIT_I[c]) for c in board]
    ms, pr = max(s.count(x) for x in range(4)), len(set(r)) < len(r)
    if len(board) == 5:
        return 3 if ms >= 4 else 2 if ms == 3 else int(pr)
    if ms >= 3 or pr:
        return 2
    return int(ms == 2 or any(len(set(r) & set(range(i, i + 5))) >= 3 for i in range(9)))


def strengths(board, hole) -> np.ndarray:
    """The hand's chance against one typical hand on every full board to come."""
    out = set(board) | set(hole)
    rest = [c for c in range(52) if c not in out]
    B = np.array([list(board) + list(x) for x in combinations(rest, 5 - len(board))])
    st = eval_boards(B)
    me = st[:, COMBO_INDEX[(min(hole), max(hole))]][:, None]
    w = TYPICAL * ~(np.isin(_CA, hole) | np.isin(_CB, hole)) * (st >= 0)
    return ((w * (st < me)).sum(1) + 0.5 * (w * (st == me)).sum(1)) / w.sum(1)


def bucket(s: Rows, board, hole) -> int:
    x, tx = strengths(board, hole), texture(board)
    if len(board) == 5:
        x = min(float(x[0]), 1.0)
        y = x * 0.5 if x < 0.5 else 0.25 + (1 - (1 - (x - 0.5) * 2) ** 0.55) * 0.75
        return tx * 64 + min(63, int(y * 64))
    mean, inv, c = s.cent[len(board) - 3][tx]
    f = (np.array([(x ** p).mean() for p in (1, 2, 4, 8, 20)]) - mean) * inv
    return tx * s.kpt + int(((c - f) ** 2).sum(1).argmin())


# -------------------------------------------------------------------------------------------------------- the line
def _raises(st, positions, stack, streets, i: int):
    """[(who, share of the pot after the call it added)] of the street's bets and raises, in order."""
    out, name = [], A.STREETS[i]
    for j, a in enumerate(st.actions):
        if a["action"] not in ("bet", "raise", "all-in"):
            continue
        cut = dict(streets, **{name: st.actions[:j]})
        was = A.replay_hand(positions, stack, cut, i + 1)[-1]
        now = A.replay_hand(positions, stack, dict(streets, **{name: st.actions[:j + 1]}), i + 1)[-1]
        if now.cur_bet <= was.cur_bet + 1e-9 and not now.closed:
            continue           # (an all-in for less than the bet: a call)
        p = a["pos"]
        pot, call = was.pot_start + sum(was.bets.values()), was.cur_bet - was.bets.get(p, 0.0)
        out.append((p, (now.bets[p] - was.cur_bet) / max(pot + call, 1e-9)))
    return out


def spot(hero: str, rep, cur, positions, stack, streets) -> Optional[dict]:
    """The decision as limped.c's post_key has it, or None in a pot nobody limped into and nobody outside the blinds called."""
    seats = Seats(positions)
    if len(positions) < 5 or not seats.ok:
        return None
    joined, cold, _ = seats.joined(rep[0].actions)
    if not joined:
        return None
    k = {name: i for i, name in enumerate(cur.order)}                # after the flop: SB, BB, then the rest
    live = [p for p in cur.order if p in cur.active]
    before, after = sum(k[p] < k[hero] for p in live), sum(k[p] > k[hero] for p in live)
    raised = {i: _raises(st, positions, stack, streets, i) for i, st in enumerate(rep)}
    at = len(rep) - 1
    base = cur.inv_start[hero]
    pf, now = raised[0], raised[at]
    ptype = min(len(pf), 2)
    last = pf[-1][0] if pf else None
    agg = 0 if last not in live else 1 if last == hero else 2 if k[last] < k[hero] else 3
    role = lambda p: LIMPER if p in joined else SB if seats.blind(p) else SEAT
    own = role(hero) == LIMPER and (cold or hero != joined[0])     # (it came in as the solve does, not as the pool)
    if ptype == 0:
        who = 0 if seats.role(hero, joined) == BB else 1 if seats.role(hero, joined) == SB else 3 if own else 2
    else:
        who = {LIMPER: 1, SB: 2, SEAT: 0}[role(hero)]
    hist = lambda i: 0 if i < 1 or not raised[i] else 1 if raised[i][-1][0] == hero else 2
    deep = min(cur.inv_start[hero] + _behind(positions, stack, cur, hero), 1e9)
    spr = (deep - base) / max(cur.pot_start, 1e-9)
    level = len(now)
    top = now[-1][0] if now else None
    called = [p for p in live if level and p != top and p in cur.acted and cur.bets[p] >= cur.cur_bet - 1e-9]
    left = [p for p in live if p != hero and p not in cur.acted and p not in cur.allin]
    pot, left_in = cur.pot_start + sum(cur.bets.values()), deep - base - cur.cur_bet
    if not level:
        b1, b2 = BET1[at] * pot, BET2[at] * pot
        mask = 1 << CALL | (1 << JAM if b1 >= 0.6 * left_in else 1 << RAISE | 1 << (BIG if b2 < 0.6 * left_in else JAM))
    else:
        by = max(RAISE_BY * (pot + cur.cur_bet - cur.bets[hero]), cur.cur_bet)
        mask = 1 << FOLD | 1 << CALL | (0 if left_in <= 1e-6 else 1 << (JAM if level >= 3 or by >= 0.5 * left_in else RAISE))
    first = pf[0][0] if pf else None
    return dict(street=at, nl=min(len(live), 8), before=min(before, 2), after=min(after, 2), spr=int(np.searchsorted(SPR, spr, "right")),
                ptype=ptype, agg=agg, who=who, h1=hist(at - 1), h2=hist(at - 2), level=min(level, 3),
                size=0 if not level else 3 if left_in <= 1e-6 else int(np.searchsorted(SIZE, now[-1][1], "right")),
                callers=min(len(called), 2), left=min(len(left), 2), put=int(cur.bets[hero] > 1e-4), mask=mask,
                early=int(first is not None and seats.behind(first, joined) >= 2), solved=int(own),
                pot=pot, deep=left_in, players=len(live), cold=cold)


def _behind(positions, stack, cur, hero) -> float:
    """What hero can still play for this street and later: the least of its stack and the deepest opponent's."""
    stk = A._table_stacks(positions, stack)
    rest = lambda p: stk[p] - cur.inv_start[p]
    return min(rest(hero), max(rest(p) for p in cur.active if p != hero))


# ------------------------------------------------------------------------------------------------------ the answer
def read(s: Rows, want: dict, b: int):
    """({code: share}, {code: value over folding in pots, NaN where unseen}, how far the closest line is) for hand bucket b
    from the lines near `want`, or None."""
    m = v = vn = 0.0
    codes = near = None
    for i, d in s.near(want):
        codes, w, mix, ev = s.row(i)
        k = min(w[b], ENOUGH) * np.exp(-d / NEARER)
        if k <= 0:
            continue           # (the solve never holds this kind of hand there)
        near = d if near is None else near
        seen = np.isfinite(ev[b])
        m = m + k * mix[b]
        v, vn = v + k * np.where(seen, ev[b], 0), vn + k * seen
    if near is None:
        return None
    m = np.where(m < LEAST * m.max(), 0, m)
    with np.errstate(invalid="ignore", divide="ignore"):
        return dict(zip(codes, m / m.sum())), dict(zip(codes, np.where(vn > 0, v / vn, np.nan))), near


_LINE = contextvars.ContextVar("lizard_mw_limped_line", default=None)
_postflop = _multiway = None


def postflop(self, hero, hole, board, stack, streets, positions, *a, **kw):
    t = _LINE.set((stack, streets, positions))
    try:
        return _postflop(self, hero, hole, board, stack, streets, positions, *a, **kw)
    finally:
        _LINE.reset(t)


def multiway(self, hero, hole, board, ranges, remaining, cur, stack, t0, notes):
    out = None
    line = _LINE.get()
    if line is not None and len(remaining) >= (RIVER_FROM if len(board) == 5 else 5) and not cur.allin \
            and getattr(self, "_icm", None) is None and not getattr(self, "_jam", False):
        out = answer(self, hero, hole, board, ranges, remaining, cur, line, t0, notes)
    return out if out is not None else _multiway(self, hero, hole, board, ranges, remaining, cur, stack, t0, notes)


def answer(self, hero, hole, board, ranges, remaining, cur, line, t0, notes) -> Optional[dict]:
    stack, streets, positions = line
    stk = A._table_stacks(positions, stack)
    rest = {p: stk[p] - cur.inv_start[p] for p in remaining}
    if min(rest.values()) < SHORT * rest[hero]:
        return None
    rep = A.replay_hand(positions, stack, streets, len(board) - 1)
    w = spot(hero, rep, cur, positions, stack, streets)
    if w and w["cold"] and w["street"] > 1:
        return None            # (the rules' later streets give up less here: section 53)
    s = rows(w["cold"]) if w else None
    hit = s and read(s, w, bucket(s, board, hole))
    if not hit:
        return None
    mix, ev, near = hit
    pot, real = w["pot"], stk[hero] - cur.inv_start[hero] - cur.bets[hero]
    to_call = min(cur.cur_bet - cur.bets[hero], real)
    facing = to_call > 1e-9
    acts, at = [], len(board) - 2
    up = A.can_raise(cur, hero)
    for c, f in mix.items():
        v = ev.get(c)
        a = {"freq": float(f), "ev_bb": None if v is None or not np.isfinite(v) else round(float(v) * pot, 2)}
        if c == FOLD:
            if not facing:
                continue
            a.update(action="fold", ev_bb=0.0)
        elif c == CALL:
            a.update(action="call", amount_bb=round(to_call, 2)) if facing else a.update(action="check")
        elif not up:
            acts[-1]["freq"] += f         # (nobody left to raise, or not allowed to: it calls)
            continue
        else:
            allin = cur.bets[hero] + real
            share = {RAISE: BET1[at], BIG: BET2[at]}.get(c)
            to = allin if c == JAM else cur.cur_bet + RAISE_BY * (pot + to_call) if facing else share * pot
            to = allin if c == JAM else A._legal_to(cur, hero, to, real)
            jam = to >= allin - 1e-9
            a.update(action="all-in" if jam else f"raise to {to:g}" if facing else f"bet {round(100 * share)}%", amount_bb=round(to, 2))
            if acts and acts[-1]["action"] == a["action"]:
                acts[-1]["freq"] += f
                continue
        acts.append(a)
    if not acts:
        return None
    acts = [{k: x[k] for k in ("action", "freq", "ev_bb", "amount_bb") if k in x} for x in acts]
    for a in acts:
        a["freq"] = round(a["freq"], 3)
        if a["ev_bb"] is None:
            del a["ev_bb"]
    opps = [p for p in remaining if p != hero]
    out = {"street": cur.name, "hero": hero, "hand": hand_class(hole), "board": cards_str(board), "players": len(remaining),
           "multiway": True, "opponents": opps, "pot_bb": round(pot, 2), "to_call_bb": round(to_call, 2), "actions": acts,
           "recommended": max(acts, key=lambda a: a["freq"])["action"], "sampled": self._sample(acts),
           "mw_limped": {"players": len(remaining), "near": near > 0.01, **({"raised": True} if w["cold"] else {})}}
    eq = field_equity(hole, board, [ranges.get(p, np.ones(N_COMBOS)) for p in opps])
    # (the ranges the hand's earlier streets left only give the equity here: the mix and its values are the solve's)
    notes = [n for n in notes if not RULES_NOTE.search(n)]
    if eq is not None:
        out["equity_vs_field"] = round(eq, 3)
        if facing:
            notes.append(f"pot odds need {to_call / (pot + to_call) * 100:.0f}% equity, you have about {eq * 100:.0f}% against everyone's "
                         "whole range (their ranges estimated by simple rules)")
    notes.append(f"{len(remaining)} players in the pot: read from the multiway solve's own play here (hands grouped by "
                 f"strength and potential, the pot's shape rounded, every value an average over the group)"
                 + ("; it hardly plays this exact line, so this is the nearest one it does" if near > 0.01 else ""))
    out["notes"] = notes
    out["seconds"] = round(time.time() - t0, 2)
    return out


def field_equity(hole, board, rngs, n: int = 6000) -> Optional[float]:
    """The hand's share of the pot at showdown against everyone's range, by sampling."""
    rng = np.random.default_rng(1)
    out = np.zeros(52, bool); out[list(hole) + list(board)] = True
    free = ~(out[_CA] | out[_CB])
    held = [np.array(hole)[None].repeat(n, 0), np.array(board)[None].repeat(n, 0)]
    hands = []
    for r in rngs:
        c = np.cumsum(r * free)
        if c[-1] <= 0:
            c = np.cumsum(free.astype(float))
        h = np.searchsorted(c, rng.random(n) * c[-1], side="right").clip(0, N_COMBOS - 1)
        hands.append(h); held.append(np.stack([_CA[h], _CB[h]], 1))
    rest = np.flatnonzero(~out)
    runs = np.array([rng.permutation(rest)[:5 - len(board)] for _ in range(200)]) if len(board) < 5 else np.zeros((1, 0), int)
    at = rng.integers(len(runs), size=n)
    held.append(runs[at])
    cards = np.sort(np.concatenate(held, 1), 1)
    ok = (cards[:, 1:] != cards[:, :-1]).all(1)
    if ok.sum() < 100:
        return None
    st = eval_boards(np.hstack([np.array(board)[None].repeat(len(runs), 0), runs]))
    me = st[at, COMBO_INDEX[(min(hole), max(hole))]][ok]
    them = np.stack([st[at, h][ok] for h in hands], 1)
    best, ties = them.max(1), (them == me[:, None]).sum(1)
    return float(np.where(me > best, 1.0, np.where(me == best, 1.0 / (1 + ties), 0.0)).mean())


_INSTALLED = False


def install():
    global _INSTALLED, _postflop, _multiway
    if _INSTALLED:
        return
    _postflop, _multiway = A.Advisor._postflop, A.Advisor._multiway
    A.Advisor._postflop, A.Advisor._multiway = postflop, multiway
    _INSTALLED = True


def uninstall():
    global _INSTALLED
    if not _INSTALLED:
        return
    A.Advisor._postflop, A.Advisor._multiway = _postflop, _multiway
    _INSTALLED = False


install()
