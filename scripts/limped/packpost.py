"""Pack limped.c's decisions after the flop (RESULT.bin.post, five players in or more) for the app: engine/limped/post.bin,
read by engine/mw_limped.py.

A decision's key says the stack behind as a share of the pot, not in big blinds, so the depths' files hold the same
decisions and are pooled: each hand bucket's mix and values are averaged over the files by how often the bucket came there.
Kept: decisions met MIN_VISITS times or more in all.

File: zlib of u32 magic, u32 n, u32 clusters a texture, u32 textures; the cluster centres (f32, flop then turn, as
limped.c's Clus); u64 key[n]; u32 visits[n]; then, all decisions in turn: how much each bucket came (u8, 2 log2 of it);
each action but the last's share of its mix (u8, 200ths; an action's buckets in turn); each action but a fold's value
over folding (i16, 100ths of the pot, NONE where never seen; the same order).
Usage: packpost.py [--flops] OUT.bin RESULT.bin.post[.gz] ...      (--flops: only those: post_raised.bin, section 53)"""
from __future__ import annotations

import gzip
import struct
import sys
import zlib
from pathlib import Path

import numpy as np

MAGIC, OUT_MAGIC = 0x4C4D5136, 0x4C4D5137
MIN_VISITS = 40000          # (rarer lines are read from their neighbours: keeping them made no difference, section 52)
NONE = -32768


def load(path):
    """(kpt, centres' bytes, {key: (visits, na, weight [nb], mix [nb, na], ev [nb, na] in pots, NaN where none)})"""
    b = Path(path).read_bytes()
    b = gzip.decompress(b) if str(path).endswith(".gz") else b
    magic, n, kpt, ntex = struct.unpack_from("<4I", b, 0)
    if magic != MAGIC:
        raise ValueError(f"{path} isn't a limped.c .post file")
    size = 2 * ntex * 4 * 5 * (2 + kpt)
    cent, o, rows = b[32:32 + size], 32 + size, {}
    for _ in range(n):
        key, v, na = struct.unpack_from("<QII", b, o); o += 16
        nb = 256 if key >> 2 & 3 == 3 else kpt * ntex
        w = np.frombuffer(b, "u1", nb, o); o += nb
        m = np.frombuffer(b, "u1", nb * na, o).reshape(nb, na); o += nb * na
        e = np.frombuffer(b, "<i2", nb * na, o).reshape(nb, na); o += 3 * nb * na     # (and its error, a byte each)
        rows[key] = (v, na, 2 ** (w / 10.0) - 1, m / 255.0, np.where(e == NONE, np.nan, e / 500.0))
    return kpt, cent, rows


def pool(files):
    kpt = cent = None
    out = {}
    for p in files:
        k, c, rows = load(p)
        if cent is not None and (k != kpt or c != cent):
            raise ValueError(f"{p} was solved on other buckets")
        kpt, cent = k, c
        for key, (v, na, w, m, e) in rows.items():
            t = out.setdefault(key, [0, na, np.zeros(len(w)), np.zeros_like(m), np.zeros_like(m), np.zeros_like(m)])
            seen = ~np.isnan(e)
            t[0] += v; t[2] += w; t[3] += w[:, None] * m
            g = np.where(seen, (w[:, None] + 1e-3), 0)
            t[4] += g * np.where(seen, e, 0); t[5] += g
    return kpt, cent, out


def pack(files, min_visits=MIN_VISITS, flops=False) -> bytes:
    kpt, cent, rows = pool(files)
    keep = sorted(k for k, t in rows.items() if t[0] >= min_visits and not (flops and k >> 2 & 3 != 1))
    body = []
    for k in keep:
        v, na, w, m, e, g = rows[k]
        mix = np.where(w[:, None] > 0, m / np.maximum(w, 1e-9)[:, None], 1 / na)
        ev = np.where(g > 0, np.clip(np.round(100 * e / np.maximum(g, 1e-12)), -32000, 32000), NONE).astype("<i2")
        body.append(np.clip(np.round(2 * np.log2(1 + w)), 0, 255).astype("u1").tobytes())
        body.append(np.round(200 * mix[:, :-1]).astype("u1").T.tobytes())
        body.append(ev[:, int(k >> 34 & 1):].T.tobytes())
    raw = struct.pack("<4I", OUT_MAGIC, len(keep), kpt, 3) + cent
    raw += np.array(keep, "<u8").tobytes() + np.array([min(rows[k][0], 2 ** 32 - 1) for k in keep], "<u4").tobytes() + b"".join(body)
    return zlib.compress(raw, 9)


if __name__ == "__main__":
    flops = "--flops" in sys.argv
    out, *files = [x for x in sys.argv[1:] if x != "--flops"]
    b = pack(files, flops=flops)
    Path(out).write_bytes(b)
    print(f"{out}: {struct.unpack_from('<I', zlib.decompress(b), 4)[0]} decisions, {len(b) / 1e6:.2f} MB")
