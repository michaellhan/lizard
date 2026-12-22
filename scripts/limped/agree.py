"""How far two runs of one game from different random numbers part: what a limped pot's answer can't tell from none.

    agree.py A.bin.gz B.bin.gz        (limped.c's result files, plain or gzipped)

By level (0 over the limpers, 1 facing a raise, ...), each hand class weighed by how often it comes to the decision:
the gap in each action's share of the range; the gap in a class's own mix; what playing B's mix gives up by A's values; and
the gap in an action's loss against the best (bb), its mean, 90th and 95th percentile, over actions either run plays 2%+."""
from __future__ import annotations

import gzip
import sys
import tempfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from read import COMBOS, load  # noqa: E402

LEAST = 2000          # decisions met less often than this in either run aren't shown with values


def opened(path):
    if not str(path).endswith(".gz"):
        return load(path)
    with tempfile.NamedTemporaryFile(suffix=".bin") as t:
        t.write(gzip.decompress(Path(path).read_bytes())); t.flush()
        return load(t.name)


def quantile(x, w, q):
    o = np.argsort(x)
    c = np.cumsum(w[o])
    return float(x[o][np.searchsorted(c, q * c[-1])])


def main(a, b):
    A, B = opened(a)["nodes"], opened(b)["nodes"]
    print(f"{len(A)} and {len(B)} decisions, {len(A.keys() & B.keys())} in both")
    print("level  decisions  share gap  mix gap | gives up (bb) | loss gap (bb): mean   90%   95%")
    for lv in range(5):
        keys = [k for k in A.keys() & B.keys() if A[k]["level"] == lv and min(A[k]["n"], B[k]["n"]) >= LEAST]
        if not keys:
            continue
        sh, mx, gu, W, d, dw = [], [], [], [], [], []
        for k in keys:
            x, y = A[k], B[k]
            w = COMBOS * np.maximum(x["w"].sum(1) / COMBOS, 0) if x["w"].sum() > 0 else COMBOS
            w = w / w.sum()
            n = np.sqrt(float(x["n"]) * y["n"])
            sh.append(np.abs((w[:, None] * (x["p"] - y["p"])).sum(0)).max())
            mx.append((w * np.abs(x["p"] - y["p"]).sum(1) / 2).sum())
            lx, ly = (v["ev"].max(1, keepdims=True) - v["ev"] for v in (x, y))
            gu.append((w * ((x["p"] * x["ev"]).sum(1) - (y["p"] * x["ev"]).sum(1))).sum())
            W.append(n)
            on = (np.maximum(x["p"], y["p"]) >= 0.02) & (np.minimum(x["w"], y["w"]) > 50)
            d.append(np.abs(lx - ly)[on]); dw.append((np.broadcast_to(w[:, None], on.shape) * n)[on])
        W = np.array(W); W = W / W.sum()
        d, dw = np.concatenate(d), np.concatenate(dw)
        print(f"{lv:5}  {len(keys):9}  {100 * (W * sh).sum():8.2f}%  {100 * (W * mx).sum():6.2f}% | {(W * gu).sum():13.4f} | "
              f"{(d * dw).sum() / dw.sum():19.3f} {quantile(d, dw, .9):5.3f} {quantile(d, dw, .95):5.3f}")


if __name__ == "__main__":
    main(*sys.argv[1:3])
