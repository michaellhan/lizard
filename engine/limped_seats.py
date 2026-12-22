"""The seats of a multiway pot as scripts/limped/limped.c numbers them (engine/pf_limped.py, engine/mw_limped.py)."""
from __future__ import annotations

from typing import List

SEAT, LIMPER, SB, BB = range(4)          # a limper, or in a pot raised first in, whoever called that raise


class Seats:
    """The seats as limped.c numbers them: in the order they act before the flop, a straddler last of three blinds."""

    def __init__(self, positions):
        self.straddle = bool(getattr(positions, "straddle", False))
        self.names = positions.preflop_order() if self.straddle else list(positions)
        self.n, self.blinds = len(self.names), 2 + self.straddle
        self.unit = 2.0 if self.straddle else 1.0          # the solve counts in straddles
        self.ok = list(positions)[-2:] == ["SB", "BB"] and self.n > self.blinds and not getattr(positions, "ante", 0.0) \
            and getattr(positions, "icm", None) is None

    def role(self, p, joined) -> int:
        i = self.names.index(p)
        return BB if i == self.n - 1 else SB if i == self.n - 2 else LIMPER if p in joined else SEAT

    def behind(self, p, joined) -> int:
        return 0 if self.role(p, joined) != SEAT else min(7, self.n - 3 - self.names.index(p))

    def order(self, p) -> int:
        """Its turn after the flop."""
        i, first = self.names.index(p), self.n - self.blinds
        return i - first if i >= first else i + self.blinds

    def blind(self, p) -> bool:
        return self.names.index(p) >= self.n - self.blinds

    def joined(self, preflop: List[dict]) -> tuple:
        """(who came in before the first of the seats a solve starts from: the limpers, or whoever called the first raise;
        whether the pot was raised and called without a limp; whether the small blind of the two last came in too)."""
        limped, called, raised, opener = [], [], 0, None
        for a in preflop:
            if a["action"] in ("raise", "all-in", "bet"):
                raised += 1
                opener = opener or a["pos"]
            elif a["action"] == "call" and raised < 2:
                (called if raised else limped).append(a["pos"])
        last = self.names[-2:]
        who = limped if [p for p in limped if p not in last] else called if not limped and opener and not self.blind(opener) else []
        return [p for p in who if p not in last], who is called, last[0] in who
