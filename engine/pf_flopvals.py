"""Heads-up flop values for the preflop game from the flop library's solves (model lz5; docs/ACCURACY.md section 40).

lz4 (engine/pf_model.py CalibratedModel) values a heads-up flop by upstream's 13 library spots' class values (gto/
pf_libvals.py), borrowed between seats, 4bet pots by a measured realization model, plus ten corrections and a river
term fitted to published preflop solves. This module takes every heads-up spot Lizard's flop library has solved (53:
6-max 100bb single-raised, 3bet and 4bet pots at most seat pairs, 40 and 200bb for the four most played, heads-up
single-raised and limped pots, 8-max single-raised pots), each class's pot share at the flop root as its stored solve
plays it (scripts/pf/library_values.py, upstream's reader), and nothing fitted to preflop references.

Per spot the shares become pairs S[i, j] = eq[i, j] + a[i] - c[j] (all-in equity plus the aggressor's and the caller's
excess; a constant-sum pair), a and c solved so each class in the spot's range meets the other player's library range
with exactly its solved share (pf_game.LibraryModel's fit). That is how a value moves to other ranges: a class keeps its
excess over equity and its equity follows the ranges it meets (the error that adds, measured between spots whose ranges
differ: scripts/pf/flopvals_transfer.py). A class outside the spot's range has no solved value: its excess is the lower
of two extrapolations (pf_model.LowerEdgeLibraryModel's, lz4's `ext` 2), and the answer says which share of a
terminal's hands that is.

A flop the library has no spot for borrows the nearest: the same pot type and position, the same seats at another table
size, else the same caller, else the same aggressor (by seat, a 7-9 handed table's extra early seats as UTG, heads-up's
small blind as the button). Another depth interpolates the spot's own depths (40, 100, 200bb where solved) and past them
scales the excess by a depth factor measured on the spots solved at several depths (FACTORS; 20bb from upstream's
pf_study.DEPTH_SCALE, measured with its solver). Three-way flops, and anything else without a spot, keep lz4's model
(pf_engine's MW_REALIZE for three-way pots; `fallback` here).

The fitted a and c per spot are generated into engine/pf_flopvals_data.py (scripts/pf/build_flopvals.py), so a game
builds its model without refitting: a spot is two 169-vectors (int16, 1e-4 of the pot).
"""
from __future__ import annotations

import base64
from functools import lru_cache
from typing import Dict, List, Optional, Tuple

import numpy as np

from gto import pf_game as G
from gto.pf_classes import CLASSES, N_IN, PAIR_COMPAT, equity_matrix

K = len(CLASSES)
LIMP_KEY = (0, True)            # a limped heads-up pot's key: the player in position as the "aggressor"
STEP = 1e-4                     # a and c's step (of the pot)

# The excess over equity at another depth, by pot type (0 limped, 1 single-raised, 2 3bet, 3 4bet), against 100bb's:
# measured on the library's spots solved at 40, 100 and 200bb (scripts/pf/build_flopvals.py `factors`, written into
# engine/pf_flopvals_data.py), 20bb as upstream measured it (pf_study.DEPTH_SCALE's 20bb over its 40bb, times ours).
DEPTHS = (20.0, 40.0, 100.0, 200.0)


# ----------------------------------------------------------------------------- the fit
def spot_key(line: str, seats: List[str]) -> Tuple[int, bool, str, str]:
    """(pot type, aggressor in position, aggressor's seat, caller's seat) of a heads-up spot: pf_game.spot_key_of, with a
    limped pot (no raise) as pot type 0 and the player in position as its aggressor."""
    acts = [a.split(":") for a in (line or "").split(",") if a]
    if not any(a.startswith("r") for _, a in acts):
        return (0, True, seats[1], seats[0])
    return G.spot_key_of(line, seats)


def pot_gap(v: dict) -> float:
    """How far a spot's two ranges' shares, over the pairs they meet in, fall short of the pot (the solves' leftover,
    up to 0.0013 of it): fit_ac gives half to each side, so the constant-sum pair meets both."""
    ro, ri = np.asarray(v["oop"]["range"], float), np.asarray(v["ip"]["range"], float)
    so, si = np.asarray(v["oop"]["share"], float), np.asarray(v["ip"]["share"], float)
    with np.errstate(all="ignore"):     # (macOS Accelerate's spurious matmul warnings, as pf_classes.class_sums says)
        wo = ro * (np.asarray(v["oop"]["w"]) > 0) * (PAIR_COMPAT @ ri)
        wi = ri * (np.asarray(v["ip"]["w"]) > 0) * (PAIR_COMPAT @ ro)
    return 1.0 - float(wo @ so) / max(wo.sum(), 1e-12) - float(wi @ si) / max(wi.sum(), 1e-12)


def fit_ac(v: dict, aggr_ip: bool, fallback: Optional[G.EQRModel] = None, ext: float = 2.0,
           key: tuple = (1, True)):
    """(a, c, ina, inc) of one spot's class values `v` ({"oop"/"ip": {"share", "w", "range"}}): S = eq + a[i] - c[j]
    meets each in-range class's solved share against the other side's library range exactly (pf_game.LibraryModel's
    Gauss-Seidel); outside the ranges upstream's join of the measured model (ext 0), the smooth fit on hand shape
    (ext 1), or the lower of the two (ext 2: pf_model.LowerEdgeLibraryModel's rows and columns, which inside the ranges
    are the same a and c, so the pair stays additive)."""
    from . import pf_model as M
    eq = equity_matrix()
    aggr, call = ("ip", "oop") if aggr_ip else ("oop", "ip")
    ma, mc = np.asarray(v[aggr]["share"], float), np.asarray(v[call]["share"], float)
    ra, rc = np.asarray(v[aggr]["range"], float), np.asarray(v[call]["range"], float)
    ina, inc = np.asarray(v[aggr]["w"]) > 0, np.asarray(v[call]["w"]) > 0
    P, Q = PAIR_COMPAT * rc[None, :], PAIR_COMPAT * ra[:, None]
    gap = pot_gap(v)
    ma, mc = ma + gap / 2, mc + gap / 2
    Pn = P / np.maximum(P.sum(1, keepdims=True), 1e-12)
    Qn = Q / np.maximum(Q.sum(0, keepdims=True), 1e-12)
    ea, ec = (Pn * eq).sum(1), (Qn * (1 - eq)).sum(0)
    out = {}
    with np.errstate(all="ignore"):
        if ext < 0.5 or ext >= 1.5:
            fb = fallback or G.measured_model() or G.flat_model()
            Sm = fb.share(key[:2])
            xa_m, xc_m = (Pn * (Sm - eq)).sum(1), (Qn * (eq - Sm)).sum(0)
            a0 = np.where(ina, ma - ea, xa_m)
            out["u"] = G.LibraryModel._solve_ac(a0, np.zeros(K), ma, mc, ea, ec, xa_m, xc_m, Pn, Qn, ra, rc, ina,
                                                inc)[:2]
        if ext >= 0.5:
            xa_f = M.feature_excess(ma - ea, ea, ra * ina * N_IN)
            xc_f = M.feature_excess(mc - ec, ec, rc * inc * N_IN)
            a0 = np.where(ina, ma - ea, xa_f)
            out["f"] = G.LibraryModel._solve_ac(a0, np.zeros(K), ma, mc, ea, ec, xa_f, xc_f, Pn, Qn, ra, rc, ina,
                                                inc)[:2]
    if ext < 0.5:
        a, c = out["u"]
    elif ext < 1.5:
        a, c = out["f"]
    else:
        (au, cu), (af, cf) = out["u"], out["f"]
        a = np.where(~ina & (af < au), af, au)
        c = np.where(~inc & (cf < cu), cf, cu)
    return a, c, ina, inc


def pack(x: np.ndarray) -> str:
    q = np.clip(np.round(np.asarray(x, float) / STEP), -32767, 32767).astype("<i2")
    return base64.b64encode(q.tobytes()).decode("ascii")


def unpack(s: str) -> np.ndarray:
    return np.frombuffer(base64.b64decode(s), "<i2").astype(float) * STEP


def pack_mask(m: np.ndarray) -> str:
    return base64.b64encode(np.packbits(np.asarray(m, bool)).tobytes()).decode("ascii")


def unpack_mask(s: str) -> np.ndarray:
    return np.unpackbits(np.frombuffer(base64.b64decode(s), np.uint8))[:K].astype(bool)


# ----------------------------------------------------------------------------- the spots
class Spot:
    __slots__ = ("id", "t", "ip", "aggr", "caller", "players", "depth", "flops", "old", "a", "c", "ina", "inc", "base")

    def __init__(self, sid: str, d: dict):
        self.id = sid
        self.t, self.ip, self.aggr, self.caller = int(d["t"]), bool(d["ip"]), d["aggr"], d["caller"]
        self.players, self.depth = int(d["players"]), float(d["depth"])
        self.flops, self.old = int(d["flops"]), int(d.get("old", 0))
        self.a, self.c = unpack(d["a"]), unpack(d["c"])
        self.ina, self.inc = unpack_mask(d["ina"]), unpack_mask(d["inc"])
        self.base = d.get("base", sid)


@lru_cache(maxsize=1)
def spots() -> Dict[str, Spot]:
    from .pf_flopvals_data import SPOTS
    return {sid: Spot(sid, d) for sid, d in SPOTS.items()}


@lru_cache(maxsize=1)
def factors() -> Dict[int, Dict[float, float]]:
    from .pf_flopvals_data import FACTORS
    return {int(t): {float(d): float(x) for d, x in v.items()} for t, v in FACTORS.items()}


def factor(t: int, depth: float) -> float:
    """The depth factor of pot type t at `depth` (piecewise linear in depth between DEPTHS, held past their ends)."""
    f = factors().get(t) or factors()[1]
    ds = sorted(f)
    x = min(max(depth, ds[0]), ds[-1])
    lo = max(d for d in ds if d <= x)
    hi = min(d for d in ds if d >= x)
    u = 0.0 if hi == lo else (x - lo) / (hi - lo)
    return (1 - u) * f[lo] + u * f[hi]


def behind(seat: str, players: int) -> int:
    """How many players act after `seat` before the flop at a table of `players` (the big blind 0, the small blind 1):
    what an opening or calling range follows from table to table (8-max's LJ opens like 6-max's UTG)."""
    from gto.preflop import SEATS
    order = list(SEATS[players])
    return len(order) - 1 - order.index(seat) if seat in order else -1


def choose(t: int, aip: bool, aggr: str, caller: str, players: int, exclude: Tuple[str, ...] = ()
           ) -> Tuple[Optional[str], str]:
    """The 100bb spot a heads-up flop between these seats is read from, and how: "exact" (these seats at this table
    size), "seats" (seats as many places from the big blind at another table size: 8-max's LJ is 6-max's UTG), "near"
    (the nearest seats of the same pot type and position: the fewest places off, aggressor and caller together);
    (None, "none") where no spot has its pot type and position. Heads-up spots serve heads-up games alone (their small
    blind is the button), which take the others' where they have none of their own. Ties go to the spot at this table
    size, then the river dealt, then the most flops."""
    cand = [s for s in spots().values() if s.id == s.base and s.t == t and s.ip == aip and s.id not in exclude]
    hu = [s for s in cand if s.players == 2]
    cand = hu if players == 2 and hu else [s for s in cand if s.players != 2]
    if not cand:
        return None, "none"
    bA, bC = behind(aggr, players), behind(caller, players)

    def rank(s: Spot):
        dist = abs(behind(s.aggr, s.players) - bA) + abs(behind(s.caller, s.players) - bC)
        exact = s.players == players and s.aggr == aggr and s.caller == caller
        return (0 if exact else 1, dist, s.players != players, s.old > 0, -s.flops, s.id)

    best = min(cand, key=rank)
    r = rank(best)
    return best.id, "exact" if r[0] == 0 else "seats" if r[1] == 0 else "near"


def at_depth(base_id: str, depth: float) -> Tuple[np.ndarray, np.ndarray, str]:
    """(a, c, how) of a spot type at a depth: its own solved depths interpolated (linear in depth), past them the
    nearest's excess times the pot type's depth factor ratio."""
    allx = spots()
    own = sorted((s for s in allx.values() if s.base == base_id), key=lambda s: s.depth)
    ds = [s.depth for s in own]
    t = own[0].t
    if depth <= ds[0] + 1e-9 or depth >= ds[-1] - 1e-9:
        s = own[0] if depth <= ds[0] + 1e-9 else own[-1]
        if abs(depth - s.depth) < 1e-9:
            return s.a, s.c, f"{s.depth:g}bb"
        k = factor(t, depth) / factor(t, s.depth)
        return s.a * k, s.c * k, f"{s.depth:g}bb x {k:.3f}"
    hi = next(i for i, d in enumerate(ds) if d >= depth)
    lo = hi - 1
    if abs(ds[hi] - depth) < 1e-9:
        return own[hi].a, own[hi].c, f"{ds[hi]:g}bb"
    u = (depth - ds[lo]) / (ds[hi] - ds[lo])
    return ((1 - u) * own[lo].a + u * own[hi].a, (1 - u) * own[lo].c + u * own[hi].c,
            f"{ds[lo]:g}-{ds[hi]:g}bb")


# ----------------------------------------------------------------------------- the model
class SolvedModel(G.EQRModel):
    """Heads-up flop shares from the library's solves (the module's doc) at one stack depth, for a table of `players`;
    pot shares by (pot type, aggressor in position, aggressor's seat, caller's seat) as pf_engine asks them, a limped pot
    as LIMP_KEY. `fallback` (lz4's model at this depth) values anything no spot covers; `smooth` (pot type: lam) moves
    each class's a and c toward its family's trend (pf_model.family_smooth), as lz4's s2/s3 did."""
    by_spot = True
    limp_key = LIMP_KEY

    def __init__(self, depth: float, players: int = 6, fallback: Optional[G.EQRModel] = None,
                 smooth: Optional[Dict[int, float]] = None, pots: Optional[Tuple[int, ...]] = None,
                 shift: Optional[Dict[tuple, float]] = None):
        super().__init__(share_fn=self._pick)
        self.depth, self.players = float(depth), int(players)
        self.fallback = fallback
        self.smooth = smooth or {}
        self.pots = pots            # the pot types valued from solves (None: every one); the rest the fallback's
        self.shift = shift or {}    # (pot type, aggressor in position): share of the pot moved to the aggressor
                                    # (measurement only: section 40's fitted level; lz5 has none)
        self.used: Dict[tuple, dict] = {}

    def source(self, key: tuple) -> dict:
        """Where a key's shares come from: {"spot", "how", "depth"} (how: choose's "exact", "seats" or "near", "limp" for a
        limped pot read as a single-raised one, "model" for the fallback)."""
        if key not in self.used:
            self.share(key)
        return self.used[key]

    def _pick(self, key):
        if len(key) < 4:
            key = tuple(key[:2]) + ("", "")
        t, aip, A, C = int(key[0]), bool(key[1]), key[2], key[3]
        sid, how = choose(t, aip, A, C, self.players) if self.pots is None or t in self.pots else (None, "none")
        if sid is None and t == 0:
            # a limped pot away from heads-up (the small blind's limp, the big blind's check): no spot of its own, so a
            # single-raised one with the player in position as the raiser, as lz4 plays it
            sid, how = choose(1, aip, A, C, self.players)
            how = "limp" if sid is not None else how
        if sid is None:
            fb = self.fallback
            self.used[key] = {"spot": None, "how": "model", "depth": None}
            if fb is None:
                return equity_matrix().copy()
            return fb.share((max(t, 1),) + tuple(key[1:]))
        a, c, dhow = at_depth(sid, self.depth)
        lam = self.smooth.get(t, 0.0)
        if lam > 0:
            from .pf_model import family_smooth
            a, c = family_smooth(a, lam), family_smooth(c, lam)
        self.used[key] = {"spot": sid, "how": how, "depth": dhow}
        d = self.shift.get((t, aip), self.shift.get((t,), 0.0))
        return np.clip(equity_matrix() + a[:, None] - c[None, :] + d, -3.0, 4.0)


SMOOTH: Dict[int, float] = {}     # lz5: none (the 3bet spots read 1,755 flops, lz4's 184-552)


def flop_model(depth: float, players: int = 6) -> SolvedModel:
    """lz5's flop values at a stack depth for a table of `players` (pf_engine's model_at), lz4's calibrated model the
    fallback."""
    from . import pf_model as M
    return SolvedModel(depth, players, fallback=M.flop_model(depth), smooth=SMOOTH)
