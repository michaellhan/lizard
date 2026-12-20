"""The preflop games solved in the browser try every action a little, and each seat learns its answer to a move at full
speed however rarely the move is made.

pf_game.Game.iterate learns a seat's answer to a move only while someone makes that move. In a game at a hand's own stacks
the seat after the opener can stop 3betting early, for good: the seats behind keep the answer they had to the 3bets of the
first few iterations, its 3bet's EV is read against that, and the solve ends in an equilibrium (within 1.5 mbb/hand by
best responses) that no other start ends in, where aces make 4.1bb by the 3bet and 5.9bb by the call. More iterations
don't bring it back (docs/ACCURACY.md section 51).

Trembling.iterate, two changes:

* each seat's strategy as the others meet it (the reaches) plays every action of every node with at least TREMBLE / the
  number of actions. Its own strategy, the one regrets are measured on and that is averaged into the answer, is left as it
  is, so a move no one makes still shows as never made;
* an iteration's regrets at a node the others come to less than SELDOM of the time are scaled up to what they'd be at
  SELDOM. Without that the first few iterations, when everyone still plays everything, outweigh thousands of those that come
  after at a node the others then all but stop coming to, and the answer there is right only after 1,000 to 2,000 iterations
  where the solve ends at 300. At a node that keeps its traffic nothing changes. (Scaled up at every node, SELDOM 1, a
  9-handed game can swing for hundreds of iterations: what a node teaches when it's busy has to count for more.)

`tremble` is 0 but for a solve run here (Live): the stored games (engine/pf, engine/pf_icm) were solved without any of this
and their builders don't set it. `taught` says a game's answers come from such a solve: engine/pf_offpath.py then reads a
line through a move no one makes as it reads any other.

pack(): pf_study.pack without its rule that a class never brought to a node folds there, under a mark of its own (PFT1), so
a solve handed back from the browser's cache is known for a taught one and answers as it did when it finished.

solver/ is untouched. Tests: scripts/engine/test_pf_tremble.py.
"""
from __future__ import annotations

import zlib

import numpy as np

from gto import pf_game as G

TREMBLE = 1e-3
SELDOM = 0.1
STORED, TAUGHT = b"PFS1", b"PFT1"        # pf_study.pack's mark, and pack()'s here


class Trembling:
    """A pf_game.Game that may be solved with every action tried a little (mixed in ahead of it)."""

    tremble = 0.0
    taught = False

    def iterate(self, t: int):
        if not self.tremble:
            return super().iterate(t)
        s = self.current()
        met = s * (1.0 - self.tremble)
        met += (self.tremble / self.valid.sum(1))[:, None, None] * self.valid[:, :, None]
        reach = self._down(met)
        seldom = np.minimum(1.0, self._come(reach) / SELDOM)
        self.regret *= seldom                                # (so what _up adds is divided by it, and the rest is kept)
        self._up(reach, s, t if self.avg_power == 1.0 else float(t) ** self.avg_power, update=True)
        self.regret /= seldom
        # (pf_game.Game.iterate's discounting)
        pa = t ** 1.5 / (t ** 1.5 + 1)
        self.regret *= np.where(self.regret > 0, pa, 0.5)

    def _come(self, reach: np.ndarray) -> np.ndarray:
        """At each decision node (D, 1, 1), the chance the seats other than the one to act play to it."""
        share = reach[self.dec].sum(2) / self.root_reach.sum(1)
        share[np.arange(len(self.dec)), self.player] = 1.0
        return share.prod(1)[:, None, None]


class Live:
    """A pf_study.Solve that trembles where it is run here, and not where it came as a file (mixed in ahead of it)."""

    def __init__(self, spec, stored=None):
        kept = stored is not None and stored[:4] == TAUGHT
        super().__init__(spec, STORED + stored[4:] if kept else stored)
        self.game.taught = kept or stored is None
        if stored is None:
            self.game.tremble = TREMBLE


def pack(g: G.Game, mbb: float = float("nan")) -> bytes:
    """pf_study.pack's bytes under TAUGHT, every class's mix at every node as the solve has it."""
    s = g.average()
    nA = g.valid.sum(1)
    raw = np.concatenate([np.round(s[d, 1:nA[d]] * 255).astype(np.uint8).ravel() for d in range(len(g.dec))]).tobytes()
    return TAUGHT + np.uint32(len(g.dec)).tobytes() + np.float32(mbb).tobytes() + zlib.compress(raw, 9)
