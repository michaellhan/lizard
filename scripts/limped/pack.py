"""Pack limped.c's result for the app: engine/limped/<depth>bb[_r5c3].bin, read by engine/pf_limped.py.

A decision is kept when it was visited MIN_VISITS times or more, and only on lines that limp. Kept of it: each class's
frequencies in hundredths, noise under 3% dropped, and, up to the first raise, each action's value over folding (or over
checking, where folding isn't one) in 0.02bb: has_ev 2 where the typical class's standard error is under EV_SE (shown),
1 where it is under EV_USE (only good enough to re-price a raise of another size), 0 where there is none.

File: zlib of u32 magic, u32 n, f32 stack, rate, cap; u64 key[n]; u32 visits[n]; u8 has_ev[n]; then for each action column
of each decision its 169 frequencies (u8), all columns in turn; then the values the same way (i16, 169 a column, first
column left out: it is the 0). Classes in read.py's order. Usage: pack.py RESULT.bin[.gz] [OUT.bin]"""
from __future__ import annotations

import gzip
import struct
import sys
import tempfile
import zlib
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import read  # noqa: E402

MAGIC = 0x4C4D5033
MIN_VISITS = 1500
EV_SE = 0.12
EV_USE = 0.35
EV_STEP = 0.02


def clean(p: np.ndarray) -> np.ndarray:
    p = np.where(p < 0.03, 0, p)
    p = p / p.sum(1, keepdims=True)
    q = np.round(p * 100).astype(int)
    q[np.arange(169), p.argmax(1)] += 100 - q.sum(1)
    return q.astype("u1")


def pack(d: dict, min_visits=MIN_VISITS) -> bytes:
    keep = sorted(k for k, v in d["nodes"].items() if v["n"] >= min_visits and v["limpers"] + v["sbin"] > 0)
    freq, ev, has = [], [], []
    for k in keep:
        v = d["nodes"][k]
        freq.append(clean(v["p"]).T.tobytes())
        se, met = float(np.median(v["se"].max(1))), float(np.median(v["w"].min(1) / read.COMBOS))
        has.append(0 if v["level"] > 1 or se > EV_USE or met < 1000 else 2 if se < EV_SE else 1)
        if has[-1]:
            x = np.clip(np.round((v["ev"] - v["ev"][:, :1]) / EV_STEP), -32000, 32000).astype("<i2")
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
    b = pack(d)
    out.write_bytes(b)
    n = struct.unpack_from("<I", zlib.decompress(b), 4)[0]
    print(f"{out.name}: {n} decisions of {len(d['nodes'])}, {len(b) / 1e6:.2f} MB")
