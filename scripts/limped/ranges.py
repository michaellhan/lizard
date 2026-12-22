"""The hands limpers hold, for limped.c (raised_3x.txt and raised_6x.txt, beside this, have the hands of whoever raised and
whoever called: see docs/ACCURACY.md section 53): the charts' limping range for the first limper, and for a later one the same less
what the charts raise over two or more limpers (HJ to BTN)."""
import sys

import numpy as np
from read import COMBOS, NAMES

from gto import preflop as pf
from gto.pf_classes import CLASS_OF, CLASSES

IX = [CLASSES.index(n) for n in NAMES]


def by_class(r) -> np.ndarray:
    n = np.bincount(CLASS_OF)
    return (np.bincount(CLASS_OF, weights=np.asarray(r, float)) / n)[IX]


def ranges():
    first = by_class(pf.LIMP)
    iso = np.mean([by_class(pf.ISO_MULTI[p]) for p in ("HJ", "CO", "BTN")], axis=0)
    return first, first * (1 - iso)


if __name__ == "__main__":
    a, b = ranges()
    for r in (a, b):
        print(" ".join(f"{x:.4f}" for x in r))
    print(f"first {a @ COMBOS / 13.26:.1f}% of hands, later {b @ COMBOS / 13.26:.1f}%", file=sys.stderr)
