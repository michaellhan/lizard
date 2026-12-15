#!/usr/bin/env python3
"""Lines played on the preflop solver's trees at a hand's own raise sizes, for web/src/grading/pfLineSizes.test.ts: the
page works out which game a hand's line needs by walking it as engine/pf_engine.py build would (the charts' sizes, their
all-in rule, pf_tree "at", the seats that limp), so the two walks are held together by these. Each case: a table, the
sizes its tree was built at, a line of it ending in your move, and what each raise of it is to on that tree.

    .venv/bin/python -B scripts/pf/line_sizes_fixture.py            (writes web/src/grading/pfLineSizes.fixture.json)
"""
import json
import os
import random
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path[:0] = [os.path.join(ROOT, "solver"), ROOT]
OUT = os.path.join(ROOT, "web", "src", "grading", "pfLineSizes.fixture.json")
# (grid points of pfLineSizes.ts PF_SIZE_GRID well off the charts' own size)
OFF = {"open": [2.1, 3, 3.5, 4.1, 5], "sb_open": [2.1, 2.5, 3.5, 4.1, 5], "iso": [2.1, 2.5, 3.5, 4.1, 5],
       "blind_iso": [2.5, 3, 4.8, 5.8], "ip_3bet": [2.1, 2.5, 3.5, 4.1, 5], "blind_3bet": [2.5, 3, 3.5, 4.8, 5.8],
       "bvb_3bet": [2.1, 2.5, 4.1, 5], "four_x": [1.9, 2.75, 3.3], "five_x": [1.9, 2.75, 3.3]}
TABLES = [(2, 100, 0, False), (2, 40, 0, False), (3, 100, 0, False), (4, 60, 0.25, False), (5, 100, 0, True),
          (6, 100, 0, False), (6, 100, 0, True), (6, 40, 0.17, False), (6, 25, 0, False), (6, 200, 0, False),
          (9, 100, 0, False), (9, 50, 0.11, False)]


def cases(seed=46, per=3, lines=14):
    from engine import pf_engine as E
    from engine import pf_solve as S
    rnd = random.Random(seed)
    out = []
    for players, depth, ante, straddle in TABLES:
        for k in range(per):
            at = {} if k == 0 else {key: ("jam" if rnd.random() < 0.12 else rnd.choice(OFF[key]))
                                    for key in E.AT_KEYS if rnd.random() < 0.6}
            seats = S.Spec(players).positions()
            limpers = [] if k == 0 or players == 2 or straddle or rnd.random() < 0.4 else \
                sorted(rnd.sample(seats[:-1], 1 if players > 6 else min(2, players - 1)), key=seats.index)
            tree = {"sizing": "chart", **({"at": at} if at else {}), **({"limpers": limpers} if limpers else {})}
            spec, why = S.spec_of({"players": players, "stack": depth, "bb": 1, "ante": ante, "straddle": straddle, "pf_tree": tree})
            assert spec is not None, why
            root, pos = spec.build()
            got = set()
            for _ in range(lines * 6):
                node, line = root, []
                stop = rnd.randint(1, players + 4)
                while node.kind == "dec":
                    w = [0.45 if nm == "fold" else 1.0 for nm in node.names]
                    i = rnd.choices(range(len(node.names)), w)[0]
                    p, act, to = node.children[i].line[-1]
                    if act == "call" and to <= (1.0 if p == "BB" else 0.0) + 1e-9 and node.n_raises == 0:
                        act = "check"
                    line.append([p, act] + ([round(to, 4)] if act in ("raise", "all-in") else []))
                    node = node.children[i]
                    if len(line) >= stop and act != "fold":
                        break
                key = json.dumps(line)
                if key in got or all(m[1] in ("fold", "check") for m in line):
                    continue
                got.add(key)
                out.append({"players": players, "depth": depth, "ante": ante, "straddle": straddle, "at": at,
                            "limpers": limpers, "line": line})
                if len(got) >= lines:
                    break
    return out


if __name__ == "__main__":
    rows = cases()
    with open(OUT, "w") as f:
        f.write("[\n" + ",\n".join(json.dumps(r, separators=(",", ":")) for r in rows) + "\n]\n")
    print(f"{len(rows)} lines, {os.path.getsize(OUT)} bytes")
