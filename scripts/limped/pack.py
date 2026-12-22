"""Pack limped.c's result for the app: engine/limped/<game><depth>bb[_r5c3].bin, read by engine/pf_limped.py; the game is
nothing for a limped pot, r3_ or r6_ for one raised to 3 or 6 and called, and s_ before either where it is straddled.

A decision is kept when it was visited MIN_VISITS times or more, and only on lines somebody limped or called into. Kept of it: each class's
frequencies in hundredths, noise under 3% dropped, and, up to a 3-bet, each action's value over folding (or over checking,
where folding isn't one) in 0.02bb: has_ev 2 where the standard error of the typical hand that gets there is under EV_SE
(shown), 1 where it is under EV_USE (only good enough to re-price a raise of another size), 0 where there is none. A class
that never gets there (most of a limper's, facing a raise) is read from the nearest decision it does get to (fill()): a
player who limped behind with 77, which the pool raises, still needs an answer. One that gets to none has no value: NONE.

File: zlib of u32 magic, u32 n, f32 stack, rate, cap; u64 key[n]; u32 visits[n]; u8 has_ev[n]; then for each action column
of each decision its 169 frequencies (u8), all columns in turn; then the values the same way (i16, 169 a column, first
column left out: it is the 0). Classes in read.py's order. Usage: pack.py RESULT.bin[.gz] [OUT.bin]
(a raised or straddled game's name isn't in its result: give OUT.bin)"""
from __future__ import annotations

import gzip
import re
import struct
import sys
import tempfile
import zlib
from pathlib import Path

import numpy as np

sys.path[:0] = [str(Path(__file__).resolve().parent), str(Path(__file__).resolve().parents[2])]
import read  # noqa: E402

from engine.pf_limped import COST, NEAR_MAX, NONE, SETTLED  # noqa: E402

ROLES = list(read.ROLES)

MAGIC = 0x4C4D5033
MIN_VISITS = 1500
EV_SE = (0.12, 0.2, 0.2)       # bb, over the limpers, facing a raise, facing a 3-bet: 1 to 3% of those pots
EV_USE = (0.6, 0.6, 2.0)        # ... and these good enough to re-price with, 2 to 5% of those pots; in a pot raised to 6, twice as much
EV_VISITS = 300                 # a hand of the typical class, each action
EV_STEP = 0.02


def clean(p: np.ndarray) -> np.ndarray:
    p = np.where(p < 0.03, 0, p)
    p = p / p.sum(1, keepdims=True)
    q = np.round(p * 100).astype(int)
    q[np.arange(169), p.argmax(1)] += 100 - q.sum(1)
    return q.astype("u1")


def typical(x: np.ndarray, w: np.ndarray) -> float:
    o = np.argsort(x)
    c = np.cumsum(w[o])
    return float(x[o][np.searchsorted(c, c[-1] / 2)])


def has_ev(v: dict, big: float = 1.0) -> int:
    held = v["w"].min(1) > 0
    w = v["w"].sum(1) * held
    if v["level"] >= len(EV_SE) or w.sum() <= 0 or typical(v["w"].min(1) / read.COMBOS, w) < EV_VISITS:
        return 0
    se = typical(v["se"].max(1), w)
    return 2 if se < EV_SE[v["level"]] else int(se < EV_USE[v["level"]] * big)


KEY = ("level", "role", "acted", "raiser", "jam", "small")        # (what a decision has to share with one read in its place)


def fill(nodes: dict) -> None:
    """Classes that never get to a decision, from the nearest one they do get to: frequencies, and values over folding."""
    groups = {}
    for k, v in nodes.items():
        v["held"] = (v["reach"] > 0) & (v["w"].min(1) / read.COMBOS >= EV_VISITS)
        v["over"] = v["ev"] - v["ev"][:, :1]
        v["jam"] = tuple(v["acts"])
        if v["level"]:
            groups.setdefault(tuple(v[f] for f in KEY), []).append(v)
    for g in groups.values():
        X = {f: np.array([ROLES.index(v[f]) if f == "first" else v[f] for v in g], float) for f in COST}
        H = np.array([v["held"] for v in g])
        thin = 0.75 * np.maximum(0, np.log2(SETTLED / np.array([v["n"] for v in g])))
        P, E = np.array([v["p"] for v in g]), np.array([v["over"] for v in g])
        for i, v in enumerate(g):
            far = thin + sum(c * np.abs(X[f] - X[f][i]) for f, c in COST.items())
            at = np.where(H, far[:, None], np.inf)
            j, c = at.argmin(0), np.arange(169)
            use = ~H[i] & (at[j, c] <= NEAR_MAX) & (v["reach"] <= 0)
            v["p"], v["over"] = v["p"].copy(), v["over"].copy()
            v["p"][use], v["over"][use] = P[j[use], c[use]], E[j[use], c[use]]
            v["held"] = v["held"] | use


def pack(d: dict, min_visits=MIN_VISITS, big: float = 1.0) -> bytes:
    keep = sorted(k for k, v in d["nodes"].items() if v["n"] >= min_visits and v["limpers"] + v["sbin"] > 0)
    fill({k: d["nodes"][k] for k in keep})
    freq, ev, has = [], [], []
    for k in keep:
        v = d["nodes"][k]
        freq.append(clean(v["p"]).T.tobytes())
        has.append(has_ev(v, big))
        if has[-1]:
            x = np.clip(np.round(v["over"] / EV_STEP), -32000, 32000).astype("<i2")
            x[~v["held"] & (v["w"].min(1) <= 0)] = NONE
            ev.append(x[:, 1:].T.tobytes())
    raw = struct.pack("<IIfff", MAGIC, len(keep), d["stack"], d["rake"], d["cap"])
    raw += np.array(keep, "<u8").tobytes() + np.array([d["nodes"][k]["n"] for k in keep], "<u4").tobytes()
    raw += np.array(has, "u1").tobytes() + b"".join(freq) + b"".join(ev)
    return zlib.compress(raw, 9)


def name(d: dict) -> str:
    return f"{d['stack']:g}bb" + (f"_r{d['rake'] * 100:g}c{d['cap']:g}" if d["rake"] > 1e-6 else "")


if __name__ == "__main__":
    src = Path(sys.argv[1])
    if src.suffix == ".gz":
        with tempfile.NamedTemporaryFile() as t:
            t.write(gzip.decompress(src.read_bytes()))
            t.flush()
            d = read.load(t.name)
    else:
        d = read.load(src)
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else read.ROOT / "engine" / "limped" / (name(d) + ".bin")
    out.parent.mkdir(exist_ok=True)
    first = re.search(r"r(\d+)_\d+bb", out.name)          # (what the pot was raised to: r6_200bb)
    b = pack(d, big=max(1.0, float(first[1]) / 3) if first else 1.0)
    out.write_bytes(b)
    n = struct.unpack_from("<I", zlib.decompress(b), 4)[0]
    print(f"{out.name}: {n} decisions of {len(d['nodes'])}, {len(b) / 1e6:.2f} MB")
