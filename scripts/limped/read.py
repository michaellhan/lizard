"""Read what limped.c writes: every preflop decision's average strategy and the value of each action, by hand class."""
from __future__ import annotations

import struct
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "solver"))
R = "AKQJT98765432"
CODES = ("fold", "call", "raise", "big", "jam")
ROLES = ("seat", "limper", "SB", "BB")


def class_name(i: int) -> str:
    r, c = divmod(i, 13)
    return R[r] * 2 if r == c else R[r] + R[c] + "s" if r < c else R[c] + R[r] + "o"


NAMES = [class_name(i) for i in range(169)]
COMBOS = np.array([6 if len(n) == 2 else 4 if n[2] == "s" else 12 for n in NAMES], float)


def unpack(k: int) -> dict:
    f = lambda sh, b: (k >> sh) & ((1 << b) - 1)
    return dict(level=f(1, 3), role=ROLES[f(4, 2)], acted=f(6, 2), left=f(8, 4), limpers=f(12, 4), sbin=f(16, 1),
                raiser=ROLES[f(17, 2)], ip=f(19, 1), callers=f(20, 3), mask=f(24, 5), hu=f(30, 1),
                rj=f(31, 3), first=ROLES[f(34, 2)], fj=f(36, 3), solved=f(39, 1), small=f(40, 1))


def load(path) -> dict:
    """{key: {n, acts, p [169, na], ev [169, na], se, w}}; ev is chips won over the hand (a fold is minus what is in)."""
    b = Path(path).read_bytes()
    magic, n, _, _ = struct.unpack_from("<4I", b, 0)
    stack, rake, cap, _ = struct.unpack_from("<4f", b, 16)
    assert magic == 0x4C4D5432, path
    out, o = {}, 32
    for _ in range(n):
        key, visits, na = struct.unpack_from("<QII", b, o)
        o += 16
        a = np.frombuffer(b, "<f4", 4 * 169 * na, o).reshape(4, 169, na).astype(float)
        o += 16 * 169 * na
        s = a[0].sum(1, keepdims=True)
        p = np.where(s > 1e-9, a[0] / np.maximum(s, 1e-9), 1 / na)
        w = np.maximum(a[3], 1e-9)
        ev = a[1] / w
        acts = [CODES[c] for c in range(5) if key >> 24 >> c & 1]
        out[key] = dict(n=visits, acts=acts, p=p, reach=s[:, 0], ev=ev, w=a[3],
                        se=np.sqrt(np.maximum(a[2] / w - ev ** 2, 0) / w), **unpack(key))
    return dict(stack=stack, rake=rake, cap=cap, nodes=out)


def find(d: dict, **want) -> list:
    r = [v for v in d["nodes"].values() if all(v[k] == x for k, x in want.items())]
    return sorted(r, key=lambda v: -v["n"])


def shares(v: dict, w=None) -> dict:
    """The action shares, over all hands or a range's class weights."""
    w = COMBOS * (1 if w is None else w)
    t = (v["p"] * w[:, None]).sum(0) / w.sum()
    return dict(zip(v["acts"], t))


def line(v: dict, w=None) -> str:
    s = " ".join(f"{a} {x * 100:.1f}" for a, x in shares(v, w).items())
    where = f"{v['role']} left={v['left']} L={v['limpers']}{'+sb' if v['sbin'] else ''}{' (a solved limper)' if v['solved'] else ''}"
    if v["level"]:
        where += f" lvl={v['level']} vs {v['raiser']}{v['rj']}{'/' + v['first'] + str(v['fj']) if v['level'] > 1 else ''}{' ip' if v['ip'] else ' oop'} callers={v['callers']} acted={v['acted']}"
    return f"{where:58s} {s}   n={v['n']}"


def grid(v: dict, act: str) -> str:
    p = v["p"][:, v["acts"].index(act)].reshape(13, 13)
    return "\n".join(" ".join(f"{class_name(i * 13 + j):3s}{round(p[i, j] * 99):2d}" for j in range(13)) for i in range(13))


if __name__ == "__main__":
    d = load(sys.argv[1])
    for v in sorted(d["nodes"].values(), key=lambda v: (v["level"], v["limpers"], -v["n"]))[: int(sys.argv[2]) if len(sys.argv) > 2 else 60]:
        print(line(v))
