"""What the answer Lizard gives after the flop with five players in or more gives up against the solved play.

limped.c's spots=N prices every action at N decisions the solved play comes to (OUT.spots, a JSON line each): over folding
now, in bb, the others holding what the line says they do and playing on as solved, the hand held playing on as solved
too. This asks the advisor for its answer at each and prices that. A solve's own play is priced beside it, by its
mix. The yardstick is the solve's world, opponents included, so a gap says the rules lose to that play, not to every table.

    postflop.py OUT.spots [-n 200] [--part I/N] [--off]     --off: without engine/mw_limped.py, the rules alone
    --dir DIR: the packed play read from there (a table packed without the run the spots are from)"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "solver"), str(ROOT), str(ROOT / "scripts" / "engine")]
import engine.pf_charts  # noqa: E402,F401
import engine.pf_limped  # noqa: E402,F401
from gto import preflop as P  # noqa: E402
from test_mw_narrowing import worker_fast  # noqa: E402

STREET = ("preflop", "flop", "turn", "river")


def unit(s: dict) -> float:
    """What the spot counts in, bb: a straddled pot's is the straddle."""
    return 2.0 if s.get("strad") else 1.0


def state_of(s: dict) -> dict:
    strad, opened = s.get("strad", 0), s.get("open", 0)
    n, u = s["k"] + s["j"] + 2 + strad, unit(s)
    seat = P.Table(P.SEATS[n], 0.0, bool(strad)).preflop_order()
    st = {"players": n, "hero": seat[s["hero"]], "hole": s["hand"], "board": s["board"], "stack": s["stack"] * u,
          "preflop": [{"pos": seat[p], "action": "call"} for p in range(s["k"])], **({"straddle": True} if strad else {})}
    if opened:
        st["preflop"][0] = {"pos": seat[0], "action": "raise", "to": opened * u}
    base, cur, street = {0: 0.0}, opened or 1.0, 0
    put = {p: cur if p < s["k"] else {n - 1: 1.0, n - 2: 0.5, n - 3: 0.25 * strad}.get(p, 0.0) for p in range(n)}
    for t, p, a, to in s["line"]:
        if t != street:
            base[t], street = cur, t
        x = {"pos": seat[p], "action": a}
        if a == "raise":
            x["to"] = round((to - base[t]) * u, 3)
            if t and cur <= base[t] + 1e-6:
                x["action"] = "bet"
            if to >= s["stack"] - 1e-3:
                x = {"pos": seat[p], "action": "all-in"}
            cur = to
        elif a == "call" and cur - put[p] <= 1e-6:
            x["action"] = "check"
        if a != "fold":
            put[p] = max(put[p], cur)
        st.setdefault(STREET[t], []).append(x)
    return st


def trained(s: dict) -> list:
    """The priced actions the solve's opponents learned to answer. A bet of a third is a flop size alone: on the turn and
    river nobody in the solve ever faced one, so its price is against play that never learned."""
    first = s["cur"] <= s["base"] + 1e-6
    small = lambda a: first and len(s["board"]) > 6 and a[0] == "raise" and (a[1] - s["cur"]) / s["pot"] < 0.4237
    return [a for a in s["acts"] if not small(a)]


def price(s: dict, r: dict):
    """(what the advisor's mix is worth, its actions) by the spot's own prices, each size as the nearest one priced."""
    evs = {"fold": 0.0}
    raises = []
    for a, to, ev, _, _ in trained(s):
        if a == "raise":
            raises.append((to - s["base"], ev))
        else:
            evs[a] = ev
    tot, said = 0.0, []
    for a in r["actions"]:
        f, name = a.get("freq") or 0.0, a["action"]
        if f <= 0:
            continue
        if name in ("fold",):
            ev = 0.0
        elif name in ("check", "call"):
            ev = evs["call"]
        else:
            to = a.get("amount_bb")
            to = s["stack"] - s["base"] if to is None else to / unit(s)
            ev = min(raises, key=lambda x: abs(np.log(max(x[0], 0.1) / max(to, 0.1))))[1] if raises else evs["call"]
        tot += f * ev
        said.append(f"{name}{'' if a.get('amount_bb') is None else ' ' + format(a['amount_bb'], 'g')} {f:.2f} ({ev:+.2f})")
    return tot, said


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("spots"); ap.add_argument("-n", type=int, default=200); ap.add_argument("--part", default="0/1")
    ap.add_argument("--off", action="store_true"); ap.add_argument("--dir"); ap.add_argument("-v", action="store_true")
    a = ap.parse_args()
    if not a.off:
        try:
            import engine.mw_limped as M
            M.DIR = a.dir or M.DIR
        except ImportError:
            pass
    i, m = map(int, a.part.split("/"))
    rows = [json.loads(x) for x in open(a.spots)]
    rows = [s for s in rows if s["k"] + s["j"] + 2 + s.get("strad", 0) in P.SEATS][:a.n][i::m]
    adv = worker_fast()
    for s in rows:
        t = time.time()
        r = adv.advise(state_of(s))
        if "actions" not in r:
            print(json.dumps({"error": r.get("error"), "spot": s["line"]})); continue
        got, said = price(s, r)
        own = sum(x[2] * x[4] for x in s["acts"])
        best = max(x[2] for x in trained(s))
        print(json.dumps({"street": STREET[len(s["board"]) // 2 - 2], "in": s["in"], "pot": s["pot"], "facing": s["cur"] > s["base"] + 1e-6 and s["cur"] > s["put"] + 1e-6,
                          "advice": round(got, 3), "solved": round(own, 3), "best": round(best, 3), "se": max(x[3] for x in s["acts"]),
                          "by": "limped" if r.get("mw_limped") else "rules" if "expl" not in str(r.get("solver")) else "solve", "s": round(time.time() - t, 2),
                          **({"say": said, "hand": s["hand"], "board": s["board"], "acts": s["acts"]} if a.v else {})}), flush=True)


if __name__ == "__main__":
    main()
