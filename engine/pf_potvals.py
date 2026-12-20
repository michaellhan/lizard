"""A preflop game whose heads-up flop pots are each paid by values of their own (W20, docs/ACCURACY.md section 47, docs/GAP_PLAN.md): what
a solve iterated on flop solves at its own ranges needs (scripts/pf/pot_fixed_point.py), and how such a solve is stored and
answered.

lz4 values a heads-up flop by pot type, position and seats, from a fitted model. Here each such pot in the tree has its own:

- `PotGame.set_pots(a, c, total)`, to solve on and to read EVs from: pair shares of the pot as it lies, before rake,
  S[i, j] = equity[i, j] + a[i] - c[j] for the player in position (class i, against class j), and total - S for the other,
  `total` being what the rake leaves of the pot;
- `PotGame.set_shares(v)`, to measure a strategy with: each class's share against the opponent's range as it arrives, which
  is what a flop solve at those ranges gives. It holds for the ranges it was solved at, whatever the player's own range is.

Folds, all-ins and three-way flops are pf_engine's, with lz4's three-way values; folded seats weigh in as they do there. Equal
stacks and chip EV only.

The stored file, engine/pf/<MODEL_TAG>_<game>.bin: b"PFV1", the length of a JSON note and of the strategy (uint32 each), the note
({"rounds", "iterations", ...}), the strategy as pf_study.pack writes one (b"PFS1...", a byte an action), then zlib of every pot's total (float32),
a and c (int16, STEP of the pot), pots in the tree's breadth-first order. The EVs need the pots' values, so they're stored
with the strategy.

`pf_solve.POTS` lists the games answered this way. A game in it is read from its own file under its own model tag, in place
of lz4's, which stays where it is and answers if the new one can't be read; every other game never comes here.
"""
from __future__ import annotations

import json
import zlib
from typing import List, Optional, Tuple

import numpy as np

from gto import pf_game as G
from gto import pf_study as PS
from gto.pf_classes import PAIR_COMPAT, equity_matrix

from . import pf_engine as E
from . import pf_solve as S

K = E.K
MODEL_TAG = "lz6"
MODEL = "class-level solve on solved flop values"
MAGIC = b"PFV1"
STEP = 1e-4
THREE_WAY = 0.001               # a decision with this share or more of its flops three-way says so


class PotGame(E.Game):
    """pf_engine.Game, its heads-up flop pots (`pots`, the tree's nodes in breadth-first order; `pot_ip` and `pot_oop`, the
    seats) paid by set_pots' or set_shares' values, or lz4's until one is called. Index 0 of a pot is the player in position."""

    def __init__(self, *a, **kw):
        self._given: Optional[tuple] = None
        self._m = None
        super().__init__(*a, **kw)

    def _prep_terminals(self):
        super()._prep_terminals()
        if len(set(self.stacks.tolist())) > 1 or not self.payoff.linear or self.cross:
            raise ValueError("equal stacks and chip EV, without removal across seats")
        row = {int(k): r for r, k in enumerate(self.terms)}
        self.pots: List[G.Node] = [nd for nd in self.nodes_all if nd.kind == "show" and not nd.allin and len(nd.active) == 2]
        ends = np.array([sorted(nd.active, key=lambda q: self.post_rank[q]) for nd in self.pots], int).reshape(-1, 2)
        self.pot_oop, self.pot_ip = ends[:, 0], ends[:, 1]
        self.pot_rows = np.array([row[nd.index] for nd in self.pots], int)
        self.pot_chips = self.inv[self.pot_rows].sum(1)
        self._hu_all = self.hu
        self._hu_allin = [h for h in self.hu if h[0] == ("allin",)]
        self._use(self._given)

    def _use(self, given):
        self._given = given
        self.hu = self._hu_all if given is None else self._hu_allin

    def set_pots(self, a: np.ndarray, c: np.ndarray, total: np.ndarray):
        self._use(("pairs", np.asarray(a, float), np.asarray(c, float), np.asarray(total, float)[:, None]))

    def set_shares(self, v: np.ndarray):
        """`v` (pots, 2, K)."""
        self._use(("shares", np.asarray(v, float)))

    def set_lz4(self):
        self._use(None)

    def _masses(self, reach):
        self._m = super()._masses(reach)
        return self._m

    def folded_mass(self, m: np.ndarray) -> np.ndarray:
        """(pots, K): the folded seats' weight at each pot, from `m`, the masses at the pots' rows (pots, n, K)."""
        return np.prod(m, axis=1, where=~self.t_active[self.pot_rows][:, :, None])

    def _term_values(self, reach: np.ndarray, V: np.ndarray):
        super()._term_values(reach, V)
        m, self._m = self._m, None
        if self._given is None or not len(self.pots):
            return
        T, P = self.terms[self.pot_rows], np.arange(len(self.pots))
        m = m[T]
        ff = self.folded_mass(m)
        mi, mo = m[P, self.pot_ip], m[P, self.pot_oop]                     # each player's weight against the other's classes
        pot = self.pot_chips[:, None]
        if self._given[0] == "shares":
            v = self._given[1]
            vi, vo = v[:, 0] * mo, v[:, 1] * mi
        else:
            _, a, c, total = self._given
            ri, ro = reach[T, self.pot_ip], reach[T, self.pot_oop]
            E_ = PAIR_COMPAT * equity_matrix()
            vi = G._live_mm(ro, lambda x: G._mm(x, E_.T)) + a * mo - G._live_mm(c * ro, G._compat)
            vo = G._live_mm(ri, lambda x: G._mm(x, E_.T)) + (total - 1.0 + c) * mi - G._live_mm(a * ri, G._compat)
        inv = self.inv[self.pot_rows]
        V[T, self.pot_ip] = (pot * vi - inv[P, self.pot_ip][:, None] * mo) * ff
        V[T, self.pot_oop] = (pot * vo - inv[P, self.pot_oop][:, None] * mi) * ff


def game(spec: S.Spec) -> PotGame:
    """The spec's game (lz4's model for whatever isn't a heads-up flop) with room for each pot's own values."""
    from . import pf_model as M
    root, pos = spec.build()
    p = S.params()
    g = PotGame(root, pos, lambda d: M.flop_model(d, p), spec.seat_stacks(), rake=spec.rake, ante=spec.ante)
    g.avg_power = PS.AVG_POWER
    return g


# ----------------------------------------------------------------------------- the file
def key_of(key: str) -> str:
    """A game's key under this model's tag."""
    return MODEL_TAG + key[len(S.MODEL_TAG):]


def pack(g: PotGame, mbb: float, note: dict) -> bytes:
    """The game's average strategy, its pots' pair values (set_pots') and a note."""
    if not g._given or g._given[0] != "pairs":
        raise ValueError("set_pots first: the EVs are read from the pairs")
    _, a, c, total = g._given
    q = [np.round(x / STEP) for x in (a, c)]
    if max(np.abs(x).max() for x in q) > 32767:
        raise ValueError("a value past three pots")
    head, play = json.dumps(note, sort_keys=True).encode(), PS.pack(g, mbb)
    vals = total.astype("<f4").tobytes() + b"".join(x.astype("<i2").tobytes() for x in q)
    return MAGIC + np.array([len(head), len(play)], "<u4").tobytes() + head + play + zlib.compress(vals, 9)


def unpack(blob: bytes) -> Tuple[dict, bytes, np.ndarray, np.ndarray, np.ndarray]:
    """(the note, the packed strategy, a, c, total)."""
    if blob[:4] != MAGIC:
        raise ValueError("not a solve with its pots' values")
    h, p = (int(x) for x in np.frombuffer(blob[4:12], "<u4"))
    raw = zlib.decompress(blob[12 + h + p:])
    n = len(raw) // (4 + 4 * K)
    if len(raw) != n * (4 + 4 * K):
        raise ValueError("the pots' values are cut short")
    x = np.frombuffer(raw[4 * n:], "<i2").reshape(2, n, K) * STEP
    return json.loads(blob[12:12 + h]), blob[12 + h:12 + h + p], x[0], x[1], np.frombuffer(raw[:4 * n], "<f4").astype(float)


# ----------------------------------------------------------------------------- the answers
class PotSpec(S.Spec):
    """A spec whose game has its pots' own values, under this model's tag."""

    @classmethod
    def of(cls, spec: S.Spec) -> "PotSpec":
        return cls(**{f: getattr(spec, f) for f in S.Spec.__dataclass_fields__})

    @property
    def key(self) -> str:
        return key_of(super().key)

    def game(self, payoff=None, model_params=None) -> PotGame:
        return game(self)


class PotSolve(S.Solve):
    """A stored solve of this kind: pf_solve.Solve, its words this model's."""

    def __init__(self, spec: S.Spec, blob: bytes):
        self.note, play, a, c, total = unpack(blob)
        super().__init__(PotSpec.of(spec), play)
        if len(total) != len(self.game.pots):
            raise ValueError("the stored pots aren't this tree's")
        self.game.set_pots(a, c, total)
        self.iters = int(self.note.get("iterations") or self.iters)
        self._flops = None

    def status(self) -> dict:
        return dict(super().status(), model=MODEL)

    def three_way(self, k: int) -> float:
        """The share of the flops seen after node k that three players see."""
        if self._flops is None:
            g, reach = self.game, self._values()[1]
            see = np.zeros((g.N, 2))
            for nd in g.nodes_all:
                if nd.kind == "show" and not nd.allin:
                    see[nd.index, int(len(nd.active) > 2)] = np.prod(reach[nd.index].sum(-1))
            for x in range(g.N - 1, 0, -1):                                # (breadth first: a node's children come after it)
                see[g.parent[x]] += see[x]
            self._flops = see
        one, three = self._flops[k]
        return float(three / (one + three)) if one + three > 0 else 0.0

    def node(self, preflop: List[dict]) -> dict:
        res = super().node(preflop)
        if res.get("study") == "node":
            res["pf_model"] = MODEL
            res.pop("pf_3bet", None)                                       # (measured on lz4's 3bet pots)
            words = "heads-up flops valued by flop solves at this solve's own ranges"
            w = self.three_way(self.walk(preflop)[0].index)
            if w >= THREE_WAY:
                words += f"; {100 * w:.1f}% of the flops after this decision are three-way, valued by a fitted model"
            res["pf_values"] = words
        return res


def stored(spec: S.Spec) -> Optional[PotSolve]:
    """The game's solve from its own file, or None where it can't be read."""
    blob = S.read_file(key_of(spec.key))
    if blob is None or blob[:4] != MAGIC:
        return None
    try:
        return PotSolve(spec, blob)
    except (ValueError, zlib.error):
        return None
