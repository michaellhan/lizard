#!/usr/bin/env python3
"""The stored preflop games' nodes that the grade reads by EV, and what the check for untrained moves
(web/src/features/practice/pfGrade.ts untrainedMoves) leaves to the chart there, or would if it asked for more
(docs/ACCURACY.md section 51): the cash games at the charts' sizes (engine/pf) and the tournament presets (engine/pf_icm).

For every node that isn't rough: its moves made by under UNTRAINED_SHARE of the range, with the strongest hand's EV of each
against folding and against its own best. With --solve N each game is solved once more as the browser solves one
(engine/pf_tremble.py), from a random start, for N iterations, and every class's every move at every such node is graded on
the file and on that solve (web/src/grading/grade.ts): what a version of the check drops that was right, and what it
leaves that wasn't.

    .venv/bin/python -B scripts/pf/untrained_scan.py --out FILE.jsonl --set cash|icm [--every 20] [--share 0/8] [--solve 500]
    .venv/bin/python -B scripts/pf/untrained_scan.py --report FILE.jsonl...

Reads the files only. About 2 minutes of CPU for all of them without --solve; a game already in FILE is skipped.
"""
from __future__ import annotations

import argparse
import collections
import json
import math
import os
import sys
from pathlib import Path

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import size_tolerance as T  # noqa: E402  (sets the path for gto and engine)
from engine import pf_solve as S  # noqa: E402
from engine import pf_tremble as TR  # noqa: E402
from gto import pf_game as G  # noqa: E402
from gto.pf_classes import CLASSES, N_IN  # noqa: E402

PS, K = S.PS, len(CLASSES)
MISTAKE = T.ORDER.index("Mistake")


def games(which: str, but: str = ""):
    """(set, key, its spec, its file) of the stored games, the presets whose name starts with `but` left out."""
    if which == "cash":
        for s in S.stored_games() + S.forced_games():
            if s.chart and s.key in S.STORED_KEYS:
                yield "cash", s.key, (lambda s=s: (S.Solve, s, S.read_stored(s.key)))
        return
    from engine import pf_icm_stored as ST
    from engine import pf_icm_study as IS
    from gto.advisor import Advisor
    adv = Advisor()
    for e in json.loads(Path(ST.MANIFEST).read_text()):
        if but and e["name"].startswith(but):
            continue

        def made(e=e):
            spec, why = IS.spec_of(adv, {**e["request"], "bb": 1.0, "street": "preflop", "board": ""})
            assert spec is not None, why
            return IS.Solve, spec, Path(ST.DIR, e["key"] + ".bin").read_bytes()
        yield "preset", e["key"], made


def read(sol):
    """{decision: its node as the page reads it} where it isn't rough: pf_study.Solve.node's numbers, for every node at once."""
    g = sol.game
    s, reach, M, V = sol._values()
    antes = list(getattr(sol.spec, "antes", None) or [sol.spec.ante] * g.n)
    out = {}
    for d, k in enumerate(g.dec):
        node = g.nodes_all[k]
        p, names = node.player, node.names
        if (reach[k].sum(1) < 1e-9).any():
            continue
        norm = np.ones(K)
        for q in range(g.n):
            if q != p:
                norm = norm * M[k, q]
        w = reach[k, p] / G.PRIOR
        live = w > PS.LIVE_W
        combos = w * N_IN
        if not live.any() or combos[live].sum() < 1:
            continue
        folded = {x for x, act, _ in node.line if act == "fold"}
        acted = {x for x, act, _ in node.line} - folded - {g.positions[p]}
        ranges = [reach[k, g.positions.index(x)] / G.PRIOR for x in acted]
        if any((x * N_IN)[x > PS.LIVE_W].sum() < 1 for x in ranges):
            continue
        with np.errstate(all="ignore"):
            ev = np.array([V[node.children[a].index, p] / np.maximum(norm, 1e-300) for a in range(len(names))])
        mix = s[d, :len(names)]
        held = combos * norm / max(float(norm[live].max()), 1e-300)
        if float((held * (ev.max(0) - (mix * ev).sum(0)))[live].sum() / held[live].sum()) >= PS.ROUGH_BB:
            continue
        bets = {}
        for x, act, to in node.line:
            if act != "fold":
                bets[x] = to
        sb, bb = g.positions[-2:]
        bets.setdefault(sb, 0.5), bets.setdefault(bb, 1.0)
        if sol.spec.straddle:
            bets.setdefault(getattr(sol.spec, "straddler", None) or g.positions[0], 2.0)
        share = (mix * combos)[:, live].sum(1) / combos[live].sum()
        rel = ev - (ev[names.index("fold")] if "fold" in names else 0.0)
        at = np.nonzero(live)[0]
        top = at[np.argmax(rel[:, at].max(0))]
        rare = [[nm, round(float(share[a]), 5), CLASSES[top], round(float(rel[a, top]), 2), round(float(ev[a, top] - ev[:, top].max()), 2)]
                for a, nm in enumerate(names) if nm != "fold" and share[a] < T.UNTRAINED_SHARE]
        out[d] = {"line": " ".join(f"{x}:{a}{round(to, 2) if to else ''}" for x, a, to in node.line if a != "fold") + f" | {g.positions[p]}",
                  "p": float(np.prod(reach[k].sum(1))), "rare": rare, "names": names, "ev": ev, "mix": mix, "live": live, "w": combos * live,
                  "pot": sum(bets.values()) + sum(antes)}
    return out


def verdicts(x) -> np.ndarray:
    """Every class's every move at a node as grade.ts grades it (size_tolerance.verdict): (moves, classes), places in ORDER."""
    gap = np.maximum(0.0, x["ev"].max(0) - x["ev"])
    noise = x["pot"] * (4 + 2.75 * math.log(max(x["pot"], 1.0))) / 100
    past = (gap - noise) / x["pot"] * 100
    v = np.where(past < T.INACCURACY_PCT, 2, np.where(past < T.MISTAKE_PCT, 3, 4))
    return np.where(gap <= T.TOL, 0, np.where((x["mix"] >= T.MIX) | (gap <= noise), 1, v))


def again(made, its: int):
    """The game solved once more, trembling, from a random start."""
    cls, spec, _ = made
    s = cls(spec)
    g = s.game
    g.tremble = TR.TREMBLE
    g.regret = 1e-9 * np.random.default_rng(7).random(g.regret.shape) * g.valid[:, :, None]
    for t in range(1, its + 1):
        g.iterate(t)
    s.iters = its
    s.measure()
    return s


def against(a, b):
    """Over a node's hands (by combos) and moves (each as likely), the file's grades against the solve's: the share of the
    same ones, of those two or more apart, of false Mistakes and of missed ones; and each move's part of the four, with the
    part the file grades Mistake or worse."""
    va, vb = verdicts(a), verdicts(b)
    w = np.where(b["live"], a["w"], 0.0)
    if w.sum() <= 0:
        return None
    w = w / w.sum() / len(va)
    per = [(m * w).sum(1) for m in (va == vb, abs(va - vb) >= 2, (va >= MISTAKE) & (vb <= 1), (vb >= MISTAKE) & (va <= 1), va >= MISTAKE)]
    return [round(float(x.sum()), 5) for x in per[:4]], {nm: [round(float(x[i]), 5) for x in per] for i, nm in enumerate(a["names"])}


# each check's rule for a move under UNTRAINED_SHARE: (the move, its EV for the strongest hand against folding, and against
# that hand's best, the pot); "as it was" is the one until section 51, "10% of the pot, and that much under its best" the page's
CHECKS = {
    "as it was: loses 0.5bb against folding": lambda m, rel, gap, pot: rel <= -0.5,
    "... or a call or raise worth under 5% of the pot": lambda m, rel, gap, pot: rel <= -0.5 or (m != "all-in" and rel < 0.05 * pot),
    "... or a call or raise worth under 10% of the pot": lambda m, rel, gap, pot: rel <= -0.5 or (m != "all-in" and rel < 0.1 * pot),
    "... or a call or raise worth under 10% of the pot, and that much under its best": lambda m, rel, gap, pot: rel <= -0.5 or (m != "all-in" and rel < 0.1 * pot and gap < -0.1 * pot),
    "... or a call or raise worth under 25% of the pot": lambda m, rel, gap, pot: rel <= -0.5 or (m != "all-in" and rel < 0.25 * pot),
    "... or any move worth under 10% of the pot": lambda m, rel, gap, pot: rel <= -0.5 or rel < 0.1 * pot,
    "... or a raise 0.5bb under its best": lambda m, rel, gap, pot: rel <= -0.5 or (gap <= -0.5 and m == "raise"),
    "... or any move 0.5bb under its best": lambda m, rel, gap, pot: rel <= -0.5 or gap <= -0.5,
}


def report(paths):
    for which in ("cash", "preset"):
        rows = [json.loads(x) for p in paths for x in open(p)]
        rows = [r for r in rows if r["set"] == which]
        if not rows:
            continue
        n = sum(r["graded"] for r in rows)
        solved = [r for r in rows if "all" in r]
        print(f"\n{which}: {len(rows)} games, {n:,} nodes not rough" + (f"; {len(solved)} solved again" if solved else ""))
        print("| Check | Nodes it touches | Grades to the chart | by how often the node comes up | Of those, right (solved again) | False Mistakes left | by how often |\n|---|---:|---:|---:|---:|---:|---:|")
        tp = sum(r["p"] for r in rows)
        N, P = (sum(r["all"][k] for r in solved) for k in ("n", "p"))
        false, pf = (sum(r["all"][k][2] for r in solved) for k in ("sum", "psum"))
        base = CHECKS["as it was: loses 0.5bb against folding"]
        for name, f, alone in [("none", lambda *_: False, False), *((k, f, False) for k, f in CHECKS.items()), *((f"{k}, the move alone", f, True) for k, f in CHECKS.items() if f is not base)]:
            # what it leaves to the chart: (game, node, its share of the node's grades, their [same, two apart, false, missed])
            drop = []
            for r in rows:
                for x in r["rare"]:
                    hit = [m[0] for m in x[2] if f(m[0], *m[3:], x[6])]
                    whole = not alone or any(base(m[0], *m[3:], x[6]) for m in x[2])
                    if hit and (whole or x[4] is None):
                        drop.append((r, x, 1.0 if whole else 0.0, x[3]))
                    elif hit:
                        drop.append((r, x, len(hit) / x[5], [sum(x[4][m][c] for m in hit) for c in range(4)]))
            line = f"| {name} | {len(drop):,} | {100 * sum(d[2] for d in drop) / n:.2f}% | {100 * sum(d[1][1] * d[2] for d in drop) / tp:.3f}% |"
            if solved:
                got = [d for d in drop if "all" in d[0] and d[3]]
                line += (f" {100 * sum(d[3][0] for d in got) / max(1e-9, sum(d[2] for d in got)):.1f}% of them | {100 * (false - sum(d[3][2] for d in got)) / max(1, N - sum(d[2] for d in got)):.3f}% |"
                         f" {100 * (pf - sum(d[1][1] * d[3][2] for d in got)) / (P - sum(d[1][1] * d[2] for d in got)):.4f}% |")
            print(line)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out")
    ap.add_argument("--set", choices=("cash", "icm"), default="cash")
    ap.add_argument("--but", default="", help="leave out the presets whose name starts with this, as 'Final table' (19 in 20 of them)")
    ap.add_argument("--every", type=int, default=1, help="each N-th game alone")
    ap.add_argument("--share", default="0/1", help="i/n: the i-th of n shares of them")
    ap.add_argument("--solve", type=int, default=0)
    ap.add_argument("--report", nargs="+")
    a = ap.parse_args()
    if a.report:
        return report(a.report)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    have = {json.loads(x)["key"] for x in open(a.out)} if os.path.exists(a.out) else set()
    i, n = map(int, a.share.split("/"))
    for j, (which, key, made) in enumerate(games(a.set, a.but)):
        if j % a.every or (j // a.every) % n != i or key in have:
            continue
        made = made()
        sol = made[0](made[1], made[2])
        at = read(sol)
        row = {"set": which, "key": key, "graded": len(at), "p": sum(x["p"] for x in at.values())}
        mine = {d: None for d in at}
        if a.solve:
            del sol
            ref = again(made, a.solve)
            row["mbb"] = round(ref.mbb, 3)
            other = read(ref)
            mine = {d: against(x, other[d]) if d in other else None for d, x in at.items()}
            both = [(at[d]["p"], v[0]) for d, v in mine.items() if v]
            row["all"] = {"n": len(both), "p": sum(p for p, _ in both), "sum": [sum(v[c] for _, v in both) for c in range(4)],
                          "psum": [sum(p * v[c] for p, v in both) for c in range(4)]}
            del ref, other
        # (a node's line, how often it comes up, its rare moves, its four shares, those moves' parts of them, its moves, the pot)
        row["rare"] = [[x["line"], x["p"], x["rare"], *((v[0], {m[0]: v[1][m[0]] for m in x["rare"]}) if (v := mine[d]) else (None, None)), len(x["names"]), round(x["pot"], 2)]
                       for d, x in at.items() if x["rare"]]
        with open(a.out, "a") as f:
            f.write(json.dumps(row, separators=(",", ":")) + "\n")
        print(key, row["graded"], row.get("mbb"), flush=True)


if __name__ == "__main__":
    main()
