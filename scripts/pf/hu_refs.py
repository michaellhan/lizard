"""Published heads-up 100bb preflop solutions: each decision's action frequencies, percent of the hands that reach it
(W20, docs/ACCURACY.md section 47). Aggregates only; each with its source, what is known of its game, and how it was
read. Nothing here is from memory: every number was read from the page or file named, on 2026-12-15.

No source gives a seat's EV or any EV by hand, so they can only be compared in frequency.

Keys are hu_game.py's lines with the sizes left out: "" the small blind first in, "c" the big blind over a limp, "r" over
an open, "r-r" the small blind facing a 3bet, and so on; actions in the order fold, call (limp, check), raise.
"""
from __future__ import annotations

REFS = {
    # SolvePoker (solvepoker.app): its own MonkerSolver heads-up cash solve. Read from https://solvepoker.app/
    # nlhe-preflop-charts (rake and sizes) and the spot pages https://solvepoker.app/solver/nlhe/hu-100bb/<spot>
    # (ip-open, oop-vs-ip-limp, oop-vs-ip-open, ip-vs-oop-3bet, oop-vs-ip-4bet, ip-vs-oop-5bet, ip-vs-oop-limp-raise,
    # oop-vs-ip-limp-3bet). 5% rake capped at 2bb, no ante mentioned, accuracy not stated. Opens 2.5bb, 3bets 10bb, 4bets
    # 23bb; over a limp 3.5bb, re-raised to 11bb and 25.1bb. The last line is reached by 0.2% of the limps it follows.
    "solvepoker": {
        "spec": "solvepoker", "rake": (0.05, 2.0), "date": "2026 (page modified 2026-10-30)",
        "": (13.8, 17.1, 69.2), "c": (None, 58.4, 41.6), "r": (41.6, 33.8, 24.6), "r-r": (58.7, 29.2, 12.2),
        "r-r-r": (43.8, 31.1, 25.1), "r-r-r-r": (46.4, 53.6), "c-r": (40.7, 59.2, 0.2),
    },
    # The ranges bundled with OpenSolver (github.com/weston/OpenSolver, viewer/defaults/preflop/Heads-up/100bb/No rake.json,
    # added 2026-11-29), whose `source` field reads "PioSOLVER Ranges/HUNL/0 Rake/100BB/2.5_11_25_100": no rake, no ante, open
    # 2.5bb or fold (no limp), 3bet 11bb, 4bet 25bb, all-in. Frequencies summed here from its per-hand weights.
    "pio25": {
        "spec": "pio25", "rake": None, "date": "2026-11-29 (file added; the solve's own date isn't given)",
        "": (19.0, 81.0), "r": (27.4, 49.2, 23.4), "r-r": (56.6, 34.9, 8.5), "r-r-r": (21.1, 62.8, 16.1),
        "r-r-r-r": (30.3, 69.7),
    },
    # RangeConverter (rangeconverter.com/articles/poker-charts-heads-up-100bb-500z-no-limit-texas-holdem, updated
    # November 2026): 5% rake capped at 0.3bb, solver not named, hands rounded to 50%, no limp shown. Close to no rake, so
    # it stands beside "pio25" at a slightly smaller 3bet (10bb) and 4bet (23bb): how far two published solves of nearly
    # the same game are apart. The small blind's lines are on the page; the big blind's is in its PDF only.
    "rangeconverter": {
        "spec": None, "rake": (0.05, 0.3), "date": "updated 2026-11",
        "": (20.4, 79.6), "r": (26.3, 50.0, 23.7), "r-r": (54.8, 35.9, 9.3),
    },
}


def compare(freq: dict, ref: dict) -> dict:
    """A strategy's frequencies (hu_game.frequencies, keys with sizes) beside a reference's: {line: (ours, theirs, half the
    summed absolute difference in points)}."""
    out = {}
    for key, f in freq.items():
        line = "-".join(x[0] for x in key.split("-")) if key else ""
        if line in ref:
            t = [x for x in ref[line] if x is not None]
            if len(t) != len(f):
                raise ValueError(f"{key}: {len(f)} actions, the reference has {len(t)}")
            out[key] = (list(f), t, 0.5 * sum(abs(a - b) for a, b in zip(f, t)))
    return out
