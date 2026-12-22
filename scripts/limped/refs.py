"""The solver on the 6-max 100bb game without limpers, against the published solves (solver/tests/preflop_refs.py)."""
import sys

import numpy as np
from read import COMBOS, find, load, shares

d = load(sys.argv[1])


def one(**k):
    r = find(d, **k)
    return r[0] if r else None


SEAT = {"UTG": 5, "HJ": 4, "CO": 3, "BTN": 2, "SB": 1}
ROLE = lambda p: p if p in ("SB", "BB") else "seat"
rows = []


def add(name, v, want, w=None, thin=False):
    got = {"fold": 0.0, "call": 0.0, "raise": 0.0}
    for a, x in shares(v, w).items():
        got["raise" if a in ("raise", "jam") else a] += x
    rows.append((name, got, want))


opens = {p: one(level=0, role=ROLE(p), left=n) for p, n in SEAT.items()}
for p, x in (("UTG", .183), ("HJ", .226), ("CO", .293), ("BTN", .445), ("SB", .445)):
    add(f"{p} open", opens[p], {"raise": x})
J = {"UTG": 3, "HJ": 2, "CO": 1, "BTN": 0}
for o, (f, c, r) in {"UTG": (.786, .168, .045), "HJ": (.744, .196, .059), "CO": (.686, .238, .077), "BTN": (.587, .298, .115)}.items():
    add(f"BB vs {o} open", one(level=1, role="BB", raiser="seat", callers=0, rj=J[o]), {"fold": f, "call": c, "raise": r})
add("BB vs SB open", one(level=1, role="BB", raiser="SB", callers=0), {"fold": .50, "call": .338, "raise": .162})
add("SB vs BTN open", one(level=1, role="SB", raiser="seat", callers=0, rj=0), {"fold": .837, "call": .047, "raise": .115})
add("SB vs CO open", one(level=1, role="SB", raiser="seat", callers=0, rj=1), {"raise": .082})
add("BTN vs CO open", one(level=1, role="seat", raiser="seat", callers=0, rj=1, left=2), {"raise": .112})
for h, c, left in (("HJ", .021, 4), ("CO", .029, 3), ("BTN", .046, 2)):
    add(f"{h} vs UTG open", one(level=1, role="seat", raiser="seat", callers=0, rj=3, left=left), {"call": c})
add("SB vs UTG open", one(level=1, role="SB", raiser="seat", callers=0, rj=3), {"call": .041})
fr = lambda v: v["p"][:, [i for i, a in enumerate(v["acts"]) if a in ("raise", "jam")]].sum(1)
add("SB open vs BB 3bet", one(level=2, role="SB", acted=1, raiser="BB"), {"fold": .636, "call": .214, "raise": .150}, fr(opens["SB"]))
for o, r, rj, want in (("UTG", "seat", 0, (.570, .244, .187)), ("HJ", "seat", 1, (.636, .183, .181)), ("CO", "seat", 0, (.640, .169, .192)),
                       ("CO", "BB", 0, (.680, .224, .096)), ("BTN", "SB", 0, (.757, .139, .104)), ("BTN", "BB", 0, (.697, .200, .103))):
    v = one(level=2, role="seat", acted=1, raiser=r, rj=rj, fj=J[o], callers=0, left=0)
    add(f"{o} open vs {r}{rj} 3bet", v, dict(zip(("fold", "call", "raise"), want)), fr(opens[o]))
err = []
for name, got, want in rows:
    print(f"{name:32s}", "  ".join(f"{k} {got[k] * 100:5.1f} ({x * 100:4.1f})" for k, x in want.items()))
    err += [abs(got[k] - x) for k, x in want.items()]
print(f"mean gap {np.mean(err) * 100:.2f} points over {len(err)} shares")
