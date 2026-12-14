"""A flop root with every turn and every river card dealt, per combo, laid out by street (W16b, docs/ACCURACY.md 41).

hu.py lays a game over its boards: a node holds one row per board that reaches it, the river's 2,352 boards at once,
and its showdowns are (boards, n0, n1) tables. That is exact, but past a few dozen combos a side a flop doesn't fit:
the flop library's spots hold 80-750 combos a side. This module plays the same game -- the tree from rules.hu_tree,
hu.py's payoffs (chips, and its rake if given), its DCFR and its exact best response -- laid out by street:

- the flop's nodes have one row; the turn's one row per turn card; the river's 48 rows per turn card (its rivers);
- a showdown is evaluated per turn card for every showdown under it at once: one matrix product of the 48 boards'
  win/lose tables (int8, from refsolver.cards.score) with the opponent's reach at each of them;
- turn cards are dealt up to the flop's suit symmetries: a turn card stands for its orbit under the suit
  permutations that fix the flop, its values mapped back combo by combo (exact when the ranges are suit-symmetric:
  every combo of a hand class weighted alike, which is checked);
- the turn cards can be split over worker processes (`workers`), each holding its cards' turn and river nodes; the
  flop's nodes stay in the calling process, and only the flop's reaches and the values at the flop's leaves cross;
- arrays are float32 by default (`dtype`), as the engine's are; the tests run it in float64 against hu.HUGame.

Values are counterfactual, per dealt pair of hands, as hu.py's: a combo's value is the sum over the opponent's combos
it can meet of their reach times the chips won, and a next card has probability 1/(52 - board - 4), each hand pair
meeting exactly that many live cards.

Nothing here imports the engine.
"""
from __future__ import annotations

import itertools
import os
import resource
import sys
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np

from .cards import combo_cards, combo_text, hands_with_board, score
from .rules import Act, Deal, Fold, HUSpec, Menu, Show, hu_tree

# numpy 2.0's matmul through Accelerate raises divide/overflow/invalid warnings on finite inputs (a random product
# does it too); the drivers check that the values that come out are finite instead
def QUIET():
    return np.errstate(divide="ignore", over="ignore", invalid="ignore")

TURN_DIV = 45.0     # live turn cards for any two hands that don't collide on a flop: 52 - 3 - 4
RIVER_DIV = 44.0    # live river cards: 52 - 4 - 4


# ---------------------------------------------------------------------------------------------------- the tree's layout
class Node:
    """A decision in a street's template (the same on every card of the street)."""
    __slots__ = ("id", "street", "player", "names", "kids", "path")


class Leaf:
    """Where a street's betting stops: `kind` fold, show (river), next (the next street's betting: `sub`, its root),
    run1 (all-in on the turn: the river to come) or run2 (all-in on the flop: turn and river to come)."""
    __slots__ = ("id", "street", "kind", "inv", "folder", "path", "sub", "rake")


class Layout:
    """rules.hu_tree's tree from a flop split into its three streets' templates."""

    def __init__(self, tree, rake: Optional[Tuple[float, Optional[float]]] = None):
        self.nodes: Dict[int, List[Node]] = {3: [], 4: [], 5: []}
        self.leaves: Dict[int, List[Leaf]] = {3: [], 4: [], 5: []}
        self.root = self._build(tree, 3, "")
        # rake (rate, cap) as hu.Chips takes it: the rate of the contested pot (an uncalled bet back first), at most
        # cap, paid by the winner; a tie splits it
        for lv in self.leaves.values():
            for lf in lv:
                lf.rake = 0.0
                if rake and rake[0] and lf.inv is not None:
                    r = rake[0] * 2 * min(lf.inv)
                    lf.rake = r if rake[1] is None else min(r, rake[1])

    def _build(self, n, street: int, path: str):
        if isinstance(n, Act):
            x = Node()
            x.id, x.street, x.player, x.names, x.path = len(self.nodes[street]), street, n.player, list(n.names), path
            self.nodes[street].append(x)
            x.kids = [self._build(k, street, f"{path}/{nm}") for k, nm in zip(n.kids, n.names)]
            return x
        lf = Leaf()
        lf.id, lf.street, lf.path, lf.sub, lf.folder, lf.inv = len(self.leaves[street]), street, path, None, None, None
        self.leaves[street].append(lf)
        if isinstance(n, Fold):
            lf.kind, lf.inv, lf.folder = "fold", tuple(n.inv), n.folder
        elif isinstance(n, Show):
            if street != 5:
                raise ValueError("a showdown before the river")
            lf.kind, lf.inv = "show", tuple(n.inv)
            if abs(lf.inv[0] - lf.inv[1]) > 1e-9:
                raise ValueError("a showdown with unequal stakes")
        elif isinstance(n, Deal):
            if isinstance(n.kid, Act):
                lf.kind = "next"
                lf.sub = self._build(n.kid, street + 1, path + "|")
            else:
                k, deals = n, 0
                while isinstance(k, Deal):
                    k, deals = k.kid, deals + 1
                if not isinstance(k, Show) or deals != 5 - street:
                    raise ValueError("a run-out that doesn't end in a river showdown")
                lf.kind, lf.inv = ("run1" if street == 4 else "run2"), tuple(k.inv)
        else:
            raise TypeError(type(n))
        return lf


# --------------------------------------------------------------------------------------------------------- the deal
def suit_symmetries(board: Sequence[int]) -> List[Tuple[int, ...]]:
    """The suit permutations (perm[s] = image of suit s) that map the board onto itself as a set."""
    b = set(board)
    out = []
    for perm in itertools.permutations(range(4)):
        if {perm[c // 13] * 13 + c % 13 for c in b} == b:
            out.append(perm)
    return out


def _image(c: int, perm) -> int:
    return perm[c // 13] * 13 + c % 13


class Deal3:
    """The two ranges on a flop: combos with weight (sorted names, as hu.Holdem), cards, which pairs can be dealt,
    the turn cards up to symmetry, and each card's rivers."""

    def __init__(self, board: Sequence[int], ranges: Sequence[Dict[str, float]], iso: bool = True):
        self.board = tuple(board)
        if len(self.board) != 3:
            raise ValueError("a flop has three cards")
        dead = set(self.board)
        self.names, self.weights, self.cards = [], [], []
        for r in ranges:
            r = {combo_text(*combo_cards(n)): w for n, w in r.items()}         # one name per combo, whatever the order
            names = sorted(n for n, w in r.items() if w > 0 and not (set(combo_cards(n)) & dead))
            self.names.append(names)
            self.weights.append(np.array([r[n] for n in names], dtype=np.float64))
            self.cards.append(np.array([combo_cards(n) for n in names], dtype=np.int64).reshape(-1, 2))
        self.n = [len(x) for x in self.names]
        held = [np.zeros((n, 52), dtype=bool) for n in self.n]
        for p in (0, 1):
            held[p][np.arange(self.n[p]), self.cards[p][:, 0]] = True
            held[p][np.arange(self.n[p]), self.cards[p][:, 1]] = True
        self.held = held
        self.compat = ~(held[0].astype(np.int32) @ held[1].T.astype(np.int32)).astype(bool)     # (n0, n1)
        with QUIET():
            self.pairs = float(self.weights[0] @ self.compat.astype(np.float64) @ self.weights[1])
        # the flop's suit symmetries, and each combo's image under each
        self.sym = suit_symmetries(self.board) if iso else [(0, 1, 2, 3)]
        self.perm = []                                   # perm[p][g]: index of the image of each combo under g
        for p in (0, 1):
            index = {n: i for i, n in enumerate(self.names[p])}
            per = []
            for g in self.sym:
                img = []
                for a, b in self.cards[p]:
                    name = combo_text(_image(int(a), g), _image(int(b), g))
                    if name not in index:
                        raise ValueError("the ranges aren't symmetric under the flop's suit symmetries")
                    img.append(index[name])
                per.append(np.array(img, dtype=np.int64))
            self.perm.append(per)
            for g, pi in zip(self.sym, per):
                if not np.allclose(self.weights[p][pi], self.weights[p]):
                    raise ValueError("the ranges aren't symmetric under the flop's suit symmetries")
        # turn cards: one per orbit, with the size of its stabilizer
        live = [c for c in range(52) if c not in dead]
        self.turns, self.stab = [], []
        seen = set()
        for c in live:
            if c in seen:
                continue
            orbit = {_image(c, g) for g in self.sym}
            seen |= orbit
            self.turns.append(c)
            self.stab.append(len(self.sym) // len(orbit))
        self.rivers = {t: [c for c in live if c != t] for t in self.turns}

    def alive(self, p: int, cards: Sequence[int]) -> np.ndarray:
        """(n_p,): the combo holds none of the cards."""
        return ~self.held[p][:, list(cards)].any(axis=1)


# ------------------------------------------------------------------------------------------------------- a shard
class Shard:
    """The turn and river nodes of some turn cards (`turns`, a subset of Deal3.turns), their regrets and strategy
    sums, and the per-card tables. `run` plays one pass below the flop's leaves."""

    def __init__(self, deal: Deal3, layout: Layout, turns: Sequence[int], dtype=np.float32, chunk: int = 4,
                 river_avg: bool = True):
        self.deal, self.lay, self.turns = deal, layout, list(turns)
        self.dt = np.dtype(dtype)
        self.T = len(self.turns)
        self.chunk = max(1, int(chunk))
        n = deal.n
        stab = {t: s for t, s in zip(deal.turns, deal.stab)}
        self.weight = np.array([1.0 / stab[t] for t in self.turns])
        self.alive_t = [np.stack([deal.alive(p, [t]) for t in self.turns]).astype(self.dt) if self.T else
                        np.zeros((0, n[p]), self.dt) for p in (0, 1)]
        self.alive_tr = [np.zeros((self.T, 48, n[p]), dtype=self.dt) for p in (0, 1)]
        self.win = []                                    # per turn card: (48, n0, n1) int8, +1 0 wins, -1 1 wins
        c01 = deal.compat
        for ti, t in enumerate(self.turns):
            rv = deal.rivers[t]
            s = []
            for p in (0, 1):
                al = np.stack([deal.alive(p, [t, r]) for r in rv])
                self.alive_tr[p][ti] = al
                boards = [list(deal.board) + [t, r] for r in rv]
                h = np.concatenate([hands_with_board(deal.cards[p], b) for b in boards]) if n[p] else \
                    np.zeros((0, 7), np.int64)
                s.append(score(h).reshape(48, n[p]) if n[p] else np.zeros((48, 0), np.int64))
            w = np.sign(s[0][:, :, None] - s[1][:, None, :]).astype(np.int8)
            w *= (c01[None, :, :] & (self.alive_tr[0][ti] > 0)[:, :, None] & (self.alive_tr[1][ti] > 0)[:, None, :])
            self.win.append(w)
        # cf[p] (n_o, n_p): the opponent's reach -> the mass each of p's combos can meet
        self.cf = [c01.T.astype(self.dt).copy(), c01.astype(self.dt)]
        self.river_avg = river_avg
        self.regret, self.ssum = {}, {}
        for street, rows in ((4, self.T), (5, self.T * 48)):
            for x in layout.nodes[street]:
                shape = (rows, len(x.names), n[x.player])
                self.regret[(street, x.id)] = np.zeros(shape, self.dt)
                if street == 4 or river_avg:
                    self.ssum[(street, x.id)] = np.zeros(shape, self.dt)

    # ------------------------------------------------------------------------------------------- strategies
    @staticmethod
    def match(regret: np.ndarray) -> np.ndarray:
        """Regret matching (uniform where no regret is positive); times the totals' reciprocal, which is 40% faster
        than a masked divide."""
        s = np.maximum(regret, 0)
        return Shard._normalize(s)

    @staticmethod
    def _normalize(s: np.ndarray) -> np.ndarray:
        tot = s.sum(axis=1, keepdims=True)
        zero = tot <= 0
        tot[zero] = 1
        s /= tot
        if zero.any():
            s += zero * s.dtype.type(1.0 / s.shape[1])
        return s

    def strategy(self, street: int, node: Node, mode: str, rows=slice(None)) -> np.ndarray:
        key = (street, node.id)
        if mode == "cfr" or key not in self.ssum:
            return self.match(self.regret[key][rows])
        return self.average_of(self.ssum[key][rows])

    @staticmethod
    def average_of(ssum: np.ndarray) -> np.ndarray:
        return Shard._normalize(ssum.copy())

    # ------------------------------------------------------------------------------------------- one pass
    def run(self, p: int, mode: str, reach: Dict[int, Tuple[np.ndarray, np.ndarray]]) -> Dict[int, np.ndarray]:
        """One pass for player p below the flop. reach: {flop leaf id: (r0 (n0,), r1 (n1,))} for the flop's `next`
        and `run2` leaves. mode: cfr (the current strategies; p's regrets and strategy sums updated), avg (the average
        strategies, on policy) or br (p best-responds to the opponent's average). Returns {flop leaf id: (n_p,)}: the
        sum over this shard's turn cards of each card's value, mapped back over its orbit (times 1/stabilizer), not
        yet divided by the 45 turn cards."""
        o = 1 - p
        T, dt = self.T, self.dt
        lay = self.lay
        out: Dict[int, np.ndarray] = {}
        if T == 0:
            return {k: np.zeros(self.deal.n[p]) for k in reach}
        # flop leaf reaches on each turn card
        tr = {}                       # turn-level leaf id -> (ro (T, n_o), rp (T, n_p) or None)
        turn_rec = {}                 # turn node id -> rp (T, n_p) at p's nodes (cfr), for the strategy sums
        entries = []                  # (flop leaf, turn root) for `next`
        run2 = []
        for lf in lay.leaves[3]:
            if lf.id not in reach:
                continue
            r = reach[lf.id]
            ro = (r[o].astype(dt)[None, :] * self.alive_t[o])
            rp = (r[p].astype(dt)[None, :] * self.alive_t[p]) if mode == "cfr" else None
            if lf.kind == "next":
                entries.append(lf)
                self._fwd(lf.sub, ro, rp, p, mode, 4, slice(None), tr, turn_rec)
            elif lf.kind == "run2":
                run2.append((lf, ro))
        # the river, by chunks of turn cards: forward, showdowns, backward -> values at the turn's leaves
        tval: Dict[int, np.ndarray] = {}            # turn-level leaf id -> (T, n_p)
        r2val: Dict[int, np.ndarray] = {}            # flop run2 leaf id -> (T, n_p)
        for lf in lay.leaves[4]:
            if lf.id in tr:
                tval[lf.id] = np.zeros((T, self.deal.n[p]), dt)
        for lf, _ in run2:
            r2val[lf.id] = np.zeros((T, self.deal.n[p]), dt)
        for c0 in range(0, T, self.chunk):
            c1 = min(T, c0 + self.chunk)
            self._river_chunk(p, o, mode, c0, c1, tr, run2, tval, r2val)
        # turn leaves that end on the turn: folds
        for lf in lay.leaves[4]:
            if lf.kind == "fold" and lf.id in tr:
                ro = tr[lf.id][0]
                tval[lf.id] = self._fold(lf, p, ro, self.alive_t[p])
        # backward on the turn
        for lf in entries:
            v = self._bwd(lf.sub, p, mode, 4, slice(None), tval, turn_rec)
            out[lf.id] = self._fold_orbits(p, v)
        for lf, _ in run2:
            out[lf.id] = self._fold_orbits(p, r2val[lf.id])
        return out

    def _fold_orbits(self, p: int, v: np.ndarray) -> np.ndarray:
        """(T, n_p) per turn card -> (n_p,): each card's values summed over its orbit, mapped combo by combo."""
        v = v.astype(np.float64) * self.weight[:, None]
        tot = v.sum(axis=0)
        if len(self.deal.sym) == 1:
            return tot
        acc = np.zeros_like(tot)
        for pi in self.deal.perm[p]:
            acc += tot[pi]
        return acc

    def _fold(self, lf: Leaf, p: int, ro: np.ndarray, alive_p: np.ndarray) -> np.ndarray:
        """A fold's counterfactual value to p: chips times the opponent's reach p's combo can meet."""
        with QUIET():
            mass = ro @ self.cf[p]
        chips = -lf.inv[p] if lf.folder == p else lf.inv[1 - p] - lf.rake
        mass *= alive_p
        mass *= chips
        return mass

    def _fwd(self, node, ro, rp, p, mode, street, rows, rec, own):
        """Reaches down a street's template. rec: leaf id -> (ro, rp); own: p's node id -> (rp, its current strategy),
        which the backward pass reuses (its regrets don't change in between)."""
        if isinstance(node, Leaf):
            rec[node.id] = (ro, rp)
            return
        if node.player == p:
            if mode == "cfr":
                s = self.strategy(street, node, mode, rows)
                own[node.id] = (rp, s)
                for a, kid in enumerate(node.kids):
                    self._fwd(kid, ro, rp * s[:, a, :], p, mode, street, rows, rec, own)
            else:
                for kid in node.kids:
                    self._fwd(kid, ro, None, p, mode, street, rows, rec, own)
        else:
            s = self.strategy(street, node, mode, rows)
            for a, kid in enumerate(node.kids):
                self._fwd(kid, ro * s[:, a, :], rp, p, mode, street, rows, rec, own)

    def _bwd(self, node, p, mode, street, rows, val, own):
        if isinstance(node, Leaf):
            return val[node.id]
        if node.player != p:
            u = None
            for kid in node.kids:
                v = self._bwd(kid, p, mode, street, rows, val, own)
                u = v.copy() if u is None else u.__iadd__(v)
            return u
        us = np.stack([self._bwd(kid, p, mode, street, rows, val, own) for kid in node.kids], axis=1)
        if mode == "br":
            return us.max(axis=1)
        if mode == "cfr":
            rp, s = own.pop(node.id)
        else:
            s = self.strategy(street, node, mode, rows)
        u = np.einsum("ban,ban->bn", us, s)
        if mode == "cfr":
            key = (street, node.id)
            us -= u[:, None, :]
            self.regret[key][rows] += us
            if key in self.ssum:
                s *= rp[:, None, :]
                self.ssum[key][rows] += s
        return u

    def _river_chunk(self, p, o, mode, c0, c1, tr, run2, tval, r2val):
        lay, dt, n = self.lay, self.dt, self.deal.n
        k = c1 - c0
        rows = slice(c0 * 48, c1 * 48)
        al_o = self.alive_tr[o][c0:c1]                       # (k, 48, n_o)
        al_p = self.alive_tr[p][c0:c1]
        rec, own = {}, {}
        shows = []                                           # (key, leaf, ro (k*48, n_o))
        river_entries = []
        for lf in lay.leaves[4]:
            if lf.id not in tr or lf.kind not in ("next", "run1"):
                continue
            ro_t, rp_t = tr[lf.id]
            ro = (ro_t[c0:c1, None, :] * al_o).reshape(k * 48, n[o])
            rp = (rp_t[c0:c1, None, :] * al_p).reshape(k * 48, n[p]) if rp_t is not None else None
            if lf.kind == "next":
                river_entries.append(lf)
                self._fwd(lf.sub, ro, rp, p, mode, 5, rows, rec, own)
            else:
                shows.append((("t", lf.id), lf, ro))
        for lf, ro_t in run2:
            ro = (ro_t[c0:c1, None, :] * al_o).reshape(k * 48, n[o])
            shows.append((("f", lf.id), lf, ro))
        val: Dict[int, np.ndarray] = {}
        alp_flat = al_p.reshape(k * 48, n[p])
        for lf in lay.leaves[5]:
            if lf.id not in rec:
                continue
            ro = rec[lf.id][0]
            if lf.kind == "fold":
                val[lf.id] = self._fold(lf, p, ro, alp_flat)
            else:
                shows.append((("r", lf.id), lf, ro))
        # every showdown under each turn card at once: (48, n_p, n_o) @ (48, n_o, K)
        if shows:
            K = len(shows)
            # p's value: the stake less half the rake times (win - lose), less half the rake times the hands it meets
            # (a win pays the rake, a tie half of it: (W + met) / 2 of it)
            stakes = np.array([x[1].inv[0] - x[1].rake / 2 for x in shows], dtype=dt)
            res = np.empty((K, k * 48, n[p]), dtype=dt)
            for j in range(k):
                R = np.stack([x[2][j * 48:(j + 1) * 48] for x in shows], axis=2)      # (48, n_o, K)
                W = self.win[c0 + j].astype(dt)
                with QUIET():
                    U = np.matmul(W, R) if p == 0 else np.matmul(W.transpose(0, 2, 1), R)
                if p == 1:
                    U *= -1
                U *= stakes
                res[:, j * 48:(j + 1) * 48, :] = U.transpose(2, 0, 1)
            for i, (key, lf, ro) in enumerate(shows):
                v = res[i]
                if lf.rake:
                    with QUIET():
                        met = ro @ self.cf[p]
                    met *= alp_flat
                    met *= lf.rake / 2
                    v -= met
                if key[0] == "r":
                    val[key[1]] = v
                else:
                    agg = v.reshape(k, 48, n[p]).sum(axis=1) / RIVER_DIV
                    (tval if key[0] == "t" else r2val)[key[1]][c0:c1] = agg
        for lf in river_entries:
            v = self._bwd(lf.sub, p, mode, 5, rows, val, own)
            tval[lf.id][c0:c1] = v.reshape(k, 48, n[p]).sum(axis=1) / RIVER_DIV

    # ------------------------------------------------------------------------------------------- DCFR's discount
    def discount(self, ap: float, bn: float, av: float):
        for key, r in self.regret.items():
            pos = np.maximum(r, 0)
            r *= bn
            pos *= (ap - bn)
            r += pos
        for s in self.ssum.values():
            s *= av

    def nbytes(self) -> int:
        return sum(a.nbytes for a in self.regret.values()) + sum(a.nbytes for a in self.ssum.values()) + \
            sum(w.nbytes for w in self.win)


# ---------------------------------------------------------------------------------------------- workers
def _worker(conn, args):
    os.environ.setdefault("VECLIB_MAXIMUM_THREADS", "1")
    board, ranges, pot, stack, menu, turns, dtype, chunk, iso, river_avg, rake = args
    deal = Deal3(board, ranges, iso)
    lay = Layout(hu_tree(HUSpec(3, pot, stack, menu)), rake)
    sh = Shard(deal, lay, turns, dtype, chunk, river_avg)
    conn.send(("ready", sh.nbytes()))
    while True:
        msg = conn.recv()
        if msg[0] == "run":
            _, p, mode, reach, disc = msg
            out = sh.run(p, mode, reach)
            if disc is not None:
                sh.discount(*disc)
            conn.send(out)
        elif msg[0] == "rss":
            conn.send(peak_rss_mb())
        elif msg[0] == "stop":
            conn.close()
            return


def peak_rss_mb() -> float:
    v = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return v / (1 << 20) if sys.platform == "darwin" else v / 1024


# ---------------------------------------------------------------------------------------------- the game
class FlopGame:
    """A heads-up flop root, every turn and river dealt, solved by DCFR (hu.DCFR's schedule) with an exact best
    response. ranges: [{combo name: weight}, ...] for the out-of-position and in-position players; menu: rules.Menu.
    workers: 0 keeps every turn card in this process; k > 0 splits them over k processes. rake: (rate, cap) as
    hu.Chips, or None."""

    def __init__(self, board: Sequence[int], ranges: Sequence[Dict[str, float]], pot: float, stack: float, menu: Menu,
                 dtype=np.float32, iso: bool = True, workers: int = 0, chunk: int = 4, river_avg: bool = True,
                 alpha: float = 1.5, beta: float = 0.0, gamma: float = 2.0,
                 rake: Optional[Tuple[float, Optional[float]]] = None):
        self.board, self.pot, self.stack, self.menu = tuple(board), float(pot), float(stack), menu
        self.deal = Deal3(board, ranges, iso)
        self.tree = hu_tree(HUSpec(3, pot, stack, menu))
        self.rake = tuple(rake) if rake else None
        self.lay = Layout(self.tree, self.rake)
        self.dt = np.dtype(dtype)
        self.alpha, self.beta, self.gamma = alpha, beta, gamma
        self.t = 0
        n = self.deal.n
        self.regret = {x.id: np.zeros((1, len(x.names), n[x.player]), self.dt) for x in self.lay.nodes[3]}
        self.ssum = {x.id: np.zeros((1, len(x.names), n[x.player]), self.dt) for x in self.lay.nodes[3]}
        self.cf = [self.deal.compat.T.astype(np.float64).copy(), self.deal.compat.astype(np.float64)]   # (n_o, n_p)
        turns = self.deal.turns
        self.procs, self.conns, self.shards = [], [], []
        if workers and workers > 0:
            import multiprocessing as mp
            ctx = mp.get_context("spawn")
            parts = [turns[i::workers] for i in range(workers)]
            parts = [x for x in parts if x]
            ranges = [dict(zip(self.deal.names[p], self.deal.weights[p].tolist())) for p in (0, 1)]
            for part in parts:
                a, b = ctx.Pipe()
                pr = ctx.Process(target=_worker, args=(b, (self.board, ranges, pot, stack, menu, part,
                                                           self.dt.name, chunk, iso, river_avg, self.rake)),
                                 daemon=True)
                pr.start()
                self.procs.append(pr)
                self.conns.append(a)
            self.shard_bytes = [c.recv()[1] for c in self.conns]
        else:
            self.shards = [Shard(self.deal, self.lay, turns, self.dt, chunk, river_avg)]
            self.shard_bytes = [s.nbytes() for s in self.shards]

    def close(self):
        for c in self.conns:
            try:
                c.send(("stop",))
            except (BrokenPipeError, OSError):
                pass
        for pr in self.procs:
            pr.join(timeout=10)
        self.procs, self.conns = [], []

    def __del__(self):
        try:
            self.close()
        except Exception:
            pass

    def worker_rss_mb(self) -> List[float]:
        out = []
        for c in self.conns:
            c.send(("rss",))
            out.append(c.recv())
        return out

    # ------------------------------------------------------------------------------------------- the flop
    def _below(self, p: int, mode: str, reach, disc=None) -> Dict[int, np.ndarray]:
        tot: Dict[int, np.ndarray] = {}
        if self.conns:
            for c in self.conns:
                c.send(("run", p, mode, reach, disc))
            parts = [c.recv() for c in self.conns]
        else:
            parts = []
            for s in self.shards:
                parts.append(s.run(p, mode, reach))
                if disc is not None:
                    s.discount(*disc)
        for part in parts:
            for k, v in part.items():
                tot[k] = tot[k] + v if k in tot else v.copy()
        return {k: v / TURN_DIV for k, v in tot.items()}

    def _strategy(self, node: Node, mode: str) -> np.ndarray:
        if mode == "cfr":
            return Shard.match(self.regret[node.id])
        return Shard.average_of(self.ssum[node.id])

    def _pass(self, p: int, mode: str, disc=None) -> np.ndarray:
        """One pass at the flop for player p; returns p's root counterfactual values (n_p,), float64."""
        o = 1 - p
        rec, own = {}, {}
        w = self.deal.weights

        def fwd(node, ro, rp):
            if isinstance(node, Leaf):
                rec[node.id] = (ro, rp)
                return
            s = self._strategy(node, mode)[0].astype(np.float64)
            if node.player == p:
                own[node.id] = rp
                for a, kid in enumerate(node.kids):
                    fwd(kid, ro, rp * s[a] if rp is not None else None)
            else:
                for a, kid in enumerate(node.kids):
                    fwd(kid, ro * s[a], rp)

        fwd(self.lay.root, w[o].copy(), w[p].copy() if mode == "cfr" else None)
        reach = {}
        for lf in self.lay.leaves[3]:
            if lf.id in rec and lf.kind in ("next", "run2"):
                ro, rp = rec[lf.id]
                r = [None, None]
                r[o] = ro
                r[p] = rp if rp is not None else np.zeros(self.deal.n[p])
                reach[lf.id] = tuple(r)
        val = self._below(p, mode, reach, disc)
        for lf in self.lay.leaves[3]:
            if lf.kind == "fold":
                ro = rec[lf.id][0]
                chips = -lf.inv[p] if lf.folder == p else lf.inv[o] - lf.rake
                with QUIET():
                    val[lf.id] = chips * (ro @ self.cf[p])

        def bwd(node):
            if isinstance(node, Leaf):
                return val[node.id]
            us = [bwd(kid) for kid in node.kids]
            if node.player != p:
                return sum(us)
            us = np.stack(us, axis=0)                       # (A, n_p)
            if mode == "br":
                return us.max(axis=0)
            s = self._strategy(node, mode)[0].astype(np.float64)
            u = (us * s).sum(axis=0)
            if mode == "cfr":
                self.regret[node.id][0] += (us - u[None, :]).astype(self.dt)
                self.ssum[node.id][0] += (own[node.id][None, :] * s).astype(self.dt)
            return u

        return bwd(self.lay.root)

    # ------------------------------------------------------------------------------------------- solving
    def iterate(self, iters: int = 1):
        for _ in range(iters):
            self.t += 1
            t = float(self.t)
            ap, bn = t ** self.alpha, t ** self.beta
            ap, bn = ap / (ap + 1), bn / (bn + 1)
            av = (t / (t + 1)) ** self.gamma
            self._pass(0, "cfr")
            self._pass(1, "cfr", disc=(ap, bn, av))
            for x in self.regret.values():
                pos = np.maximum(x, 0)
                x *= bn
                x += pos * (ap - bn)
            for x in self.ssum.values():
                x *= av
        return self

    def root_values(self, mode: str = "avg") -> List[np.ndarray]:
        """Each player's counterfactual root values per combo (n_p,) under the average strategies (or "br": each
        best-responding to the other's average)."""
        return [self._pass(p, mode) for p in (0, 1)]

    def gains(self) -> dict:
        """hu.HUGame.gains for the average strategies: values and best responses per dealt pair, and each player's
        gain from best-responding; `expl_pct` is half their sum in percent of the pot (ACCURACY 14.2)."""
        w = self.deal.weights
        v = self.root_values("avg")
        b = self.root_values("br")
        val = [float(w[p] @ v[p]) / self.deal.pairs for p in (0, 1)]
        br = [float(w[p] @ b[p]) / self.deal.pairs for p in (0, 1)]
        gain = [br[0] - val[0], br[1] - val[1]]
        return {"value": val, "br": br, "gain": gain, "expl_pct": 100.0 * (gain[0] + gain[1]) / 2 / self.pot,
                "cf": v}

    def shares(self, cf: Optional[List[np.ndarray]] = None) -> List[dict]:
        """Per player and combo: its share of the pot at the flop root (EV over the hands it meets, the pot's half
        it put in counted back: 0 folds everything, 1 wins the pot) and its deal weight (its range weight times the
        opponent's mass it can meet). cf: root_values' output (else computed)."""
        cf = cf or self.root_values("avg")
        w = self.deal.weights
        out = []
        for p in (0, 1):
            with QUIET():
                mass = w[1 - p] @ self.cf[p]           # (n_p,): opponent's mass each combo meets
            ev = np.where(mass > 0, cf[p] / np.maximum(mass, 1e-300), 0.0)
            out.append({"names": list(self.deal.names[p]), "share": (ev + self.pot / 2) / self.pot,
                        "deal": w[p] * mass})
        return out

    def average(self) -> Dict[Tuple[int, int], np.ndarray]:
        """The flop's average strategies {(3, node id): (1, A, n)} (the turn's and river's stay in the shards)."""
        return {(3, k): Shard.average_of(v) for k, v in self.ssum.items()}
