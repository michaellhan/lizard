"""Heads-up preflop, class by class, with each flop pot paid by whatever values it is given (W20, docs/ACCURACY.md 47).

A second, independent preflop game: its tree is written out by hand from a list of raise sizes, its solver (DCFR) and its
best response are its own, and nothing is imported from the engine or from gto/pf_game.py (only the hand classes, the
class-pair card removal and the all-in equity table of gto/pf_classes.py, which test_hu_fixed_point.py checks combo by
combo). So it serves two purposes: the game scripts/pf/hu_fixed_point.py iterates on, and a check that the engine's
preflop game is what it says it is.

Two players: 0 the small blind (the button, in position after the flop), 1 the big blind. Heads-up there is no third
hand, so a game over the 169 classes is the whole game: every combo of a class plays alike before the flop, and folds,
all-ins and flop values are exact sums over class pairs with their card removal. What a flop pot pays is an input:

- `Values`: per flop spot and player, each class's share of the pot against the opponent's range as it arrives there
  (a counterfactual value: it doesn't depend on the player's own range). With the values solved at a strategy's own
  ranges, `gains` is what either player could win by deviating before the flop against the opponent's actual play.
- `Pairs`: the same values spread over class pairs, share = equity + a[i] - c[j], the unique such pair that gives every
  class its value at those ranges. That is the local model the next preflop solve runs on.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np

from gto.pf_classes import CLASSES, N_IN, PAIR_COMPAT, equity_matrix

K = len(CLASSES)
PRIOR = N_IN / N_IN.sum()
DEAL = N_IN[None, :] * PAIR_COMPAT / 1225.0       # [i, j]: the chance the opponent holds class j when you hold i
SB, BB = 0, 1
SEATS = ("SB", "BB")


@dataclass(frozen=True)
class Spec:
    """A heads-up game: stacks and antes in big blinds, the raise ladder (each raise's total) after an open and after a
    limp, rake as (rate, cap) on any pot that sees a flop or an all-in."""
    name: str
    open: Tuple[float, ...] = (3.0, 10.0, 23.0, 100.0)
    limp: Optional[Tuple[float, ...]] = (3.5, 10.5, 24.15, 100.0)      # None: no limp
    stack: float = 100.0
    ante: float = 0.0                                                  # a player's, dead money
    rake: Optional[Tuple[float, Optional[float]]] = None


# lizard: the stored heads-up 100bb game's tree (engine/pf_solve.py's sizes). The others are the published references'
# games, at their own sizes and rake (scripts/pf/hu_refs.py says where each comes from).
SPECS = {
    "lizard": Spec("lizard"),
    "solvepoker": Spec("solvepoker", open=(2.5, 10.0, 23.0, 100.0), limp=(3.5, 11.0, 25.3, 100.0), rake=(0.05, 2.0)),
    "pio25": Spec("pio25", open=(2.5, 11.0, 25.0, 100.0), limp=None),
}


@dataclass
class Node:
    key: str                                  # the line so far, e.g. "r3-r10-c" ("" the root)
    kind: str                                 # dec, fold, allin, flop
    player: int = -1
    names: List[str] = field(default_factory=list)
    kids: List["Node"] = field(default_factory=list)
    inv: Tuple[float, float] = (0.0, 0.0)     # chips in, the antes included (terminals)
    folder: int = -1
    raises: int = 0
    aggr: int = -1                            # the last raiser


def tree(spec: Spec) -> Node:
    A, S = spec.ante, spec.stack

    def show(key, to, raises, aggr):
        return Node(key, "allin" if to >= S - 1e-9 else "flop", inv=(to + A, to + A), raises=raises, aggr=aggr)

    def facing(key, me, bets, ladder, raises):
        """`me` faces a raise: fold, call, or the ladder's next size."""
        o, to = 1 - me, max(bets)
        nd = Node(key, "dec", me, raises=raises, aggr=o)
        nd.names, nd.kids = ["fold", "call"], [
            Node(key + "-f", "fold", inv=(bets[0] + A, bets[1] + A), folder=me, raises=raises, aggr=o),
            show(key + "-c", to, raises, o)]
        if ladder:
            nd.names.append("raise")
            nd.kids.append(facing(f"{key}-r{ladder[0]:g}", o, _put(bets, me, ladder[0]), ladder[1:], raises + 1))
        return nd

    root = Node("", "dec", SB)
    root.names, root.kids = ["fold"], [Node("f", "fold", inv=(0.5 + A, 1.0 + A), folder=SB)]
    if spec.limp:
        check = Node("c", "dec", BB)
        check.names = ["call", "raise"]
        check.kids = [show("c-c", 1.0, 0, -1),
                      facing(f"c-r{spec.limp[0]:g}", SB, (1.0, spec.limp[0]), spec.limp[1:], 1)]
        root.names.append("call")
        root.kids.append(check)
    root.names.append("raise")
    root.kids.append(facing(f"r{spec.open[0]:g}", BB, (spec.open[0], 1.0), spec.open[1:], 1))
    return root


def _put(bets, p, to):
    b = list(bets)
    b[p] = to
    return tuple(b)


def walk(nd: Node):
    yield nd
    for k in nd.kids:
        yield from walk(k)


Profile = Dict[str, np.ndarray]                 # decision key -> (actions, K) probabilities
Values = Dict[str, np.ndarray]                  # flop key -> (2, K) shares of the pot, player 0's and player 1's


class Game:
    def __init__(self, spec: Spec, root: Optional[Node] = None):
        """`root`: another tree than the spec's (a test's, with the flop's betting written into it)."""
        self.spec = spec
        self.root = root or tree(spec)
        self.nodes = {n.key: n for n in walk(self.root)}
        self.decs = [n for n in walk(self.root) if n.kind == "dec"]
        self.flops = [n for n in walk(self.root) if n.kind == "flop"]
        self.eq = equity_matrix()

    # ------------------------------------------------------------------------------------------ strategies
    def uniform(self) -> Profile:
        return {n.key: np.full((len(n.names), K), 1.0 / len(n.names)) for n in self.decs}

    def reaches(self, prof: Profile) -> Dict[str, np.ndarray]:
        """Each node's (2, K): how much of each class each player arrives with (1: every combo)."""
        out = {}

        def rec(nd, r):
            out[nd.key] = r
            for a, k in enumerate(nd.kids):
                r2 = r.copy()
                r2[nd.player] = r2[nd.player] * prof[nd.key][a]
                rec(k, r2)
        rec(self.root, np.ones((2, K)))
        return out

    def mix(self, a: Profile, b: Profile, step: float) -> Profile:
        """The strategy that plays `b` with probability `step` and `a` otherwise, the coin flipped once before the deal
        (a mixture of whole strategies, not of each decision's frequencies, so each line's range is the mixture too)."""
        ra, rb = self.reaches(a), self.reaches(b)
        out = {}
        for n in self.decs:
            wa, wb = (1 - step) * ra[n.key][n.player], step * rb[n.key][n.player]
            tot = wa + wb
            half = 0.5 * (a[n.key] + b[n.key])
            out[n.key] = np.where(tot > 1e-12, (wa * a[n.key] + wb * b[n.key]) / np.maximum(tot, 1e-12), half)
        return out

    # ------------------------------------------------------------------------------------------ payoffs
    def raked(self, inv: Sequence[float]) -> float:
        if not self.spec.rake:
            return 0.0
        rate, cap = self.spec.rake
        r = rate * 2 * min(inv)
        return r if cap is None else min(r, cap)

    def _terminal(self, nd: Node, p: int, ro: np.ndarray, share, pairs) -> np.ndarray:
        """Player p's counterfactual value by class: chips won, summed over the opponent's classes by the chance they
        hold them and arrive here."""
        W = DEAL * ro[None, :]
        mass = W.sum(1)
        pot = sum(nd.inv)
        if nd.kind == "fold":
            return mass * (-nd.inv[p] if nd.folder == p else pot - nd.inv[p])
        if nd.kind == "allin":
            return (pot - self.raked(nd.inv)) * (W * self.eq).sum(1) - nd.inv[p] * mass
        if share is not None:
            return mass * (pot * share[nd.key][p] - nd.inv[p])
        return pot * (W * pairs[nd.key][p]).sum(1) - nd.inv[p] * mass

    def cfvs(self, prof: Profile, p: int, share: Optional[Values] = None, pairs=None, br: bool = False,
             reach=None) -> Dict[str, np.ndarray]:
        """Player p's counterfactual values at every node, (K,), and at p's decisions also each action's under
        "key|a": on-policy, or best-responding (`br`) against the opponent's strategy."""
        reach = self.reaches(prof) if reach is None else reach
        out: Dict[str, np.ndarray] = {}

        def rec(nd):
            if nd.kind != "dec":
                v = self._terminal(nd, p, reach[nd.key][1 - p], share, pairs)
            else:
                kids = np.array([rec(k) for k in nd.kids])
                if nd.player != p:
                    v = kids.sum(0)
                else:
                    for a, x in enumerate(kids):
                        out[f"{nd.key}|{a}"] = x
                    v = kids.max(0) if br else (prof[nd.key] * kids).sum(0)
            out[nd.key] = v
            return v
        rec(self.root)
        return out

    def value(self, prof: Profile, p: int, share=None, pairs=None, br=False) -> float:
        """Player p's value, bb a hand."""
        return float(PRIOR @ self.cfvs(prof, p, share, pairs, br)[""])

    def gains(self, prof: Profile, share=None, pairs=None, br_share=None) -> Tuple[float, float]:
        """What each player wins by best-responding to the other's strategy, bb a hand. `br_share`: the flop values of
        a player who deviates after the flop too (defaults to `share`: before the flop only)."""
        return tuple(self.value(prof, p, br_share if br_share is not None else share, pairs, br=True)
                     - self.value(prof, p, share, pairs) for p in (0, 1))

    def best_reply(self, prof: Profile, p: int, share=None, pairs=None) -> Profile:
        """The strategy in which player p best-responds, hand by hand, to the other's (who plays as in `prof`)."""
        v = self.cfvs(prof, p, share, pairs, br=True)
        out = dict(prof)
        for n in self.decs:
            if n.player == p:
                q = np.array([v[f"{n.key}|{a}"] for a in range(len(n.names))])
                out[n.key] = (np.arange(len(q))[:, None] == q.argmax(0)[None, :]).astype(float)
        return out

    def action_evs(self, prof: Profile, share=None, pairs=None) -> Dict[str, np.ndarray]:
        """Each decision's (actions, K): the EV of taking the action with that hand and best-responding afterwards,
        bb a hand that gets there (against the opponent's strategy; nan where the opponent never arrives)."""
        reach = self.reaches(prof)
        out = {}
        for p in (0, 1):
            v = self.cfvs(prof, p, share, pairs, br=True, reach=reach)
            for n in self.decs:
                if n.player == p:
                    mass = (DEAL * reach[n.key][1 - p][None, :]).sum(1)
                    out[n.key] = np.array([np.where(mass > 1e-12, v[f"{n.key}|{a}"] / np.maximum(mass, 1e-12), np.nan)
                                           for a in range(len(n.names))])
        return out

    # ------------------------------------------------------------------------------------------ solving
    def solve(self, pairs, iters: int = 2000, start: Optional[Profile] = None) -> Profile:
        """DCFR on the class game with flop pots paid by `pairs` ({flop key: (S0, S1)}, each player's (K, K) share by
        own class and opponent's). Linear-in-t^2 averaging; the average strategy."""
        D = self.decs
        ix = {n.key: i for i, n in enumerate(D)}
        A = max(len(n.names) for n in D)
        M = self._matrices(pairs)
        reg = np.zeros((len(D), A, K))
        ssum = np.zeros((len(D), A, K))
        valid = np.zeros((len(D), A, 1))
        for n in D:
            valid[ix[n.key], :len(n.names)] = 1
        uni = valid / valid.sum(1, keepdims=True)
        if start is not None:
            for n in D:
                reg[ix[n.key], :len(n.names)] = 1e-3 * start[n.key]

        def strat():
            pos = np.maximum(reg, 0) * valid
            tot = pos.sum(1, keepdims=True)
            return np.where(tot > 1e-15, pos / np.maximum(tot, 1e-15), uni)

        def pass_(p, s, t):
            def rec(nd, rp, ro):
                if nd.kind != "dec":
                    return M[nd.key, p] @ ro
                i = ix[nd.key]
                if nd.player != p:
                    return sum(rec(k, rp, ro * s[i, a]) for a, k in enumerate(nd.kids))
                n = len(nd.kids)
                q = np.array([rec(k, rp * s[i, a], ro) for a, k in enumerate(nd.kids)])
                v = (s[i, :n] * q).sum(0)
                reg[i, :n] += q - v
                ssum[i, :n] += t * t * rp * s[i, :n]
                return v
            rec(self.root, np.ones(K), np.ones(K))

        with np.errstate(all="ignore"):          # (macOS Accelerate's spurious matmul warnings)
            for t in range(1, iters + 1):
                for p in (0, 1):                 # alternating updates
                    pass_(p, strat(), t)
                f = t ** 1.5 / (t ** 1.5 + 1)
                reg *= np.where(reg > 0, f, 0.5)
        tot = ssum.sum(1, keepdims=True)
        avg = np.where(tot > 1e-15, ssum / np.maximum(tot, 1e-15), strat())
        return {n.key: avg[ix[n.key], :len(n.names)].copy() for n in D}


    def near(self, pairs, center: Profile, lam: float, iters: int = 1500, floor: float = 1e-4) -> Profile:
        """The equilibrium of the same game when leaving `center` costs: each hand at each decision plays an action in
        proportion to center's chance of it times exp(its EV / lam), EVs in bb a hand that gets there. A hand whose
        actions differ by much more than `lam` moves all the way, one that is all but indifferent stays about where it
        was. (Magnetic mirror descent, whose steps this takes until they stop.)"""
        mag = {k: np.log(np.maximum(x, floor)) for k, x in center.items()}
        logs = {k: x.copy() for k, x in mag.items()}
        M = self._matrices(pairs)
        eta = 0.5 / max(lam, 1e-9) / 4
        prof = {k: _soft(x) for k, x in logs.items()}
        with np.errstate(all="ignore"):
            for t in range(iters):
                q = self._action_values(prof, M)
                far = 0.0
                for k in logs:
                    new = (logs[k] + eta * lam * mag[k] + eta * q[k]) / (1 + eta * lam)
                    new -= new.max(0)
                    y = _soft(new)
                    far = max(far, float(np.abs(y - prof[k]).max()))
                    logs[k], prof[k] = new, y
                if far < 1e-5:
                    break
        return prof

    def _matrices(self, pairs):
        """Per terminal and player, the matrix that turns the opponent's reach into the player's values."""
        M = {}
        for nd in self.nodes.values():
            if nd.kind == "dec":
                continue
            pot = sum(nd.inv)
            for p in (0, 1):
                if nd.kind == "fold":
                    M[nd.key, p] = DEAL * (-nd.inv[p] if nd.folder == p else pot - nd.inv[p])
                else:
                    S = self.eq * (1 - self.raked(nd.inv) / pot) if nd.kind == "allin" else pairs[nd.key][p]
                    M[nd.key, p] = DEAL * (pot * S - nd.inv[p])
        return M

    def _action_values(self, prof: Profile, M) -> Profile:
        """Each decision's (actions, K) EVs, bb a hand that gets there, both players playing `prof`."""
        out = {}

        def rec(nd, r0, r1):
            """(player 0's, player 1's) counterfactual values."""
            if nd.kind != "dec":
                return M[nd.key, 0] @ r1, M[nd.key, 1] @ r0
            s, p = prof[nd.key], nd.player
            kids = [rec(k, r0 * s[a] if p == 0 else r0, r1 * s[a] if p == 1 else r1) for a, k in enumerate(nd.kids)]
            q = np.array([k[p] for k in kids])
            mass = DEAL @ (r1 if p == 0 else r0)
            out[nd.key] = q / np.maximum(mass, 1e-12)
            mine, other = (s * q).sum(0), sum(k[1 - p] for k in kids)
            return (mine, other) if p == 0 else (other, mine)
        rec(self.root, np.ones(K), np.ones(K))
        return out


def _soft(x: np.ndarray) -> np.ndarray:
    y = np.exp(x - x.max(0))
    return y / y.sum(0)


# ---------------------------------------------------------------------------------------------- the local model
def at_ranges(S: np.ndarray, r_opp: np.ndarray) -> np.ndarray:
    """Each class's share against the opponent's range, from its pair shares (own class, opponent's)."""
    W = DEAL * r_opp[None, :]
    return (W * S).sum(1) / np.maximum(W.sum(1), 1e-300)


def fit_pairs(v: np.ndarray, reach: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """(S0, S1), the pair shares eq + a[i] - c[j] (and the rest of the pot, what rake leaves, for player 1) that give
    every class of both players its value `v` (2, K) at the ranges `reach` (2, K). What the two ranges take together
    (1 without rake) is read from the values; a small leftover is the constant's, so both sides meet theirs."""
    eq = equity_matrix()
    W0, W1 = DEAL * reach[1][None, :], DEAL * reach[0][None, :]
    m0, m1 = W0.sum(1), W1.sum(1)
    P0, P1 = W0 / np.maximum(m0, 1e-300)[:, None], W1 / np.maximum(m1, 1e-300)[:, None]
    w0, w1 = N_IN * reach[0] * m0, N_IN * reach[1] * m1
    total = float(w0 @ v[0] / w0.sum() + w1 @ v[1] / w1.sum())
    x0 = v[0] - (P0 * eq).sum(1)                                  # a - P0 c
    x1 = v[1] - total + (P1 * eq.T).sum(1)                        # c - P1 a
    M = np.block([[np.eye(K), -P0], [-P1, np.eye(K)]])
    sol = np.linalg.lstsq(M, np.concatenate([x0, x1]), rcond=1e-10)[0]     # (a and c up to one shared constant)
    a, c = sol[:K], sol[K:]
    S0 = eq + a[:, None] - c[None, :]
    return S0, total - S0.T


# ---------------------------------------------------------------------------------------------- comparisons
def frequencies(game: Game, prof: Profile) -> Dict[str, List[float]]:
    """Each decision's action frequencies over the hands that reach it, percent."""
    reach = game.reaches(prof)
    out = {}
    for n in game.decs:
        w = PRIOR * reach[n.key][n.player] * (DEAL * reach[n.key][1 - n.player][None, :]).sum(1)
        out[n.key] = [float(100 * (w @ x) / max(w.sum(), 1e-300)) for x in prof[n.key]]
    return out


def arrival(game: Game, prof: Profile) -> Dict[str, np.ndarray]:
    """Each decision's (K,): the chance a hand is dealt, is this class and gets there (sums over classes: how often the
    decision comes up)."""
    reach = game.reaches(prof)
    return {n.key: PRIOR * reach[n.key][n.player] * (DEAL * reach[n.key][1 - n.player][None, :]).sum(1)
            for n in game.decs}


def distance(game: Game, a: Profile, b: Profile) -> Dict[str, float]:
    """How far two strategies are, per decision: half the summed absolute difference of the action frequencies, hand by
    hand, averaged over the hands that get there under `b`, in points."""
    w = arrival(game, b)
    return {k: float(50 * (w[k] @ np.abs(a[k] - b[k]).sum(0)) / max(w[k].sum(), 1e-300)) for k in w}
