#!/usr/bin/env python3
"""How a decision played at unequal stacks may be graded without a solve of exactly those stacks (docs/ACCURACY.md section
50): on a stored game at one depth, and on a game with fewer seats or other stacks at the seats that folded.

The truth is the game at the table's own stacks, solved as the worker solves it (to 1.5 mbb/hand a seat, the stall rule).
The tables are drawn like scripts/qa/site_hands.py's (its stack_of: most seats near 100bb, some at 35-90, some at
110-230), and some with one or two seats at 8-35bb besides. Hands are dealt and played on the truth's tree as
scripts/pf/size_tolerance.py does (the other seats by the charts; the hero once by the charts' mix, "chart", and once
every option evenly, "uniform"), each decision graded on the truth and on each game it might be read at, by that script's
reads and verdicts (web/src/grading/grade.ts). A read is refused as the page refuses one: another seat to act, a raise or
an all-in past 10% from the game's, the chips in not the game's.

Parts, each adding to what the last wrote in --dir:
  play     solve the tables and write every decision, graded on the truth (decisions.jsonl, one a line)
  drop     the same decisions on the game of the seats left once the ones that folded before anyone put chips in are out
           (a 6-max hand folded to the cutoff: the 4-max game at the four stacks left; folded to the small blind: the
           3-max game, as heads-up the small blind has the button)
  stored   the same decisions on the stored games at one depth: the nearest to the hero's stack capped at the deepest other
           still in ("all"), and, facing a raise, capped at the deepest other seat that put chips in ("pot"); and both at
           once, the stored game of the seats "drop" leaves at that depth ("all-", "pot-")
  report   the error of each read the grade takes (`read_at`, the rule of web/src/features/analyze/grading.ts pfDepthAt)
           and of "drop", against the hand's own game; with --tight, against that game solved on, the browser's own stop
           beside them

    heavy .venv/bin/python -B scripts/pf/own_stacks.py --dir DIR --part play,drop,stored,report [--tables site6:20,short6:8,site9:6]

One process, under 1 GB.
"""
from __future__ import annotations

import argparse
import collections
import json
import math
import os
import random
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import size_tolerance as T  # noqa: E402  (sets the path for gto and engine)
from engine import pf_solve as S  # noqa: E402
from gto.preflop import SEATS  # noqa: E402

sys.path.insert(0, os.path.join(os.path.dirname(HERE), "qa"))
from site_hands import stack_of  # noqa: E402

DEPTHS = tuple(S.STORED_DEPTHS)
SIZE_TOL, SIZE_EPS, CHIP_EPS = 0.1, 0.051, 0.011          # web/src/features/practice/pfGrade.ts
AGGR = ("raise", "all-in")
half = lambda x: round(x * 2) / 2  # noqa: E731


def table(kind: str, k: int, seed: int):
    """The k-th table of a kind ("site6", "short6", "site9"): its stacks in seat order, to the half big blind, each capped
    at the deepest other."""
    n = int(kind[-1])
    rnd = random.Random(f"{seed}:{kind}:{k}")
    st = [half(stack_of(rnd, False)) for _ in range(n)]
    if kind.startswith("short"):
        for q in rnd.sample(range(n), rnd.choice((1, 1, 2))):
            st[q] = half(rnd.uniform(8, 35))
    return [min(s, max(st[:i] + st[i + 1:])) for i, s in enumerate(st)]


def solved(n: int, stacks, tree=None):
    """The game at these stacks, solved as the worker solves it."""
    pos = SEATS[n]
    spec, why = S.spec_of({"players": n, "stack": stacks[0], "stacks": dict(zip(pos, stacks)), "pf_tree": {"sizing": "chart", **(tree or {})}})
    if spec is None:
        raise SystemExit(f"{stacks}: {why}")
    t0, c0 = time.time(), time.process_time()
    s = S.Solve(spec)
    while not s.done:
        s.run(30.0)
    return s, {"key": spec.key, "iterations": s.iters, "mbb": round(s.mbb, 3), "stalled": s.stalled, "seconds": round(time.time() - t0, 1),
               "cpu": round(time.process_time() - c0, 1), "estimate_s": round(T.PS.estimate_seconds(spec), 1)}


def tighter(sol, its: int):
    """The same solve gone on to `its` iterations, past where the worker stops."""
    while sol.iters < its:
        sol.game.iterate(sol.iters + 1)
        sol.iters += 1
    sol._vals = None
    sol.measure()
    return sol


class Reader:
    """A solve's nodes, each read once."""

    def __init__(self, sol):
        self.sol, self.nodes = sol, {}

    def node(self, line):
        key = tuple((m["pos"], m["action"], m.get("to")) for m in line)
        hit = self.nodes.get(key)
        if hit is None:
            r = self.sol.node([dict(m) for m in line])
            why = "off-tree" if r.get("error") or r.get("study") != "node" else "rough" if r.get("rough") else "untrained" if T.untrained(r) else None
            tos = [] if why == "off-tree" else [m[2] for m in self.sol.walk(line)[0].line if m[1] in AGGR]
            hit = self.nodes[key] = (r, why, tos)
        return hit


def grade(reader, line, hero, hole, kind, truth=None):
    """[verdict, loss % of the pot, pot, to call, the line's raises and your own] on a solve, or why it isn't read. `truth`: the
    read of the hand's own game, whose sizes and chips this one's must be near (pfGrade.ts pfPlayed, chipsOff)."""
    r, why, tos = reader.node(line)
    if why:
        return why
    if r.get("actor") != hero:
        return "off-tree"
    cell = r["grid"]["cells"].get(T.class_of(hole))
    if cell is None:
        return "class-gone"
    acts, names = r["actions"], r["grid"]["actions"]
    want = AGGR if kind in AGGR else ("call", "check") if kind == "call" else (kind,)
    a = next((i for i, x in enumerate(acts) if x["action"] in want), None)
    if a is None:
        return "no-move"
    order = [names.index(x["action"]) for x in acts]
    evs, freqs = [cell["ev"][k] for k in order], [cell["f"][k] for k in order]
    pot, call = float(r["pot_bb"]), float(r["to_call_bb"])
    tos = [*tos, *([acts[a]["amount_bb"]] if kind in AGGR else [])]
    if truth is not None:
        _, _, pot0, call0, tos0 = truth
        if len(tos) != len(tos0) or any(abs(x / y - 1) > SIZE_TOL + 1e-9 for x, y in zip(tos0, tos)):
            return "size"
        dev = max([abs(x / y - 1) for x, y in zip(tos0, tos)] or [0.0])
        dev = 0.0 if all(abs(x - y) <= SIZE_EPS for x, y in zip(tos0, tos)) else dev
        n = len(reader.sol.game.positions)
        if abs(pot - pot0) > (dev * max(pot, pot0) + SIZE_EPS * n if dev else CHIP_EPS) or \
                abs(call - call0) > (dev * 2 * (call0 + pot0) + 2 * SIZE_EPS if dev else CHIP_EPS):
            return "chips"
    loss = max(0.0, max(evs) - evs[a]) / pot * 100
    return [T.verdict(evs, freqs, a, pot), round(loss, 3), pot, call, tos]


def dealt(adv, sol, stacks, hands, policy, seed, forced=None):
    """Hands played on a game's tree (its solve isn't read): each of the hero's decisions, the move made as "kind". `forced`:
    the table's ante, straddle and rake, where it has any."""
    rnd = random.Random(seed)
    pos = sol.game.positions
    st = dict(zip(pos, stacks))
    for h in range(hands):
        deck = T.DECK[:]
        rnd.shuffle(deck)
        holes = {p: deck[2 * i] + deck[2 * i + 1] for i, p in enumerate(pos)}
        hero = pos[(h * 7 + 3) % len(pos)]
        line = []
        node = sol.game.root
        while node.kind == "dec":
            p, names = pos[node.player], node.names
            req = dict(players=len(pos), stack=st[hero], stacks=st, board="", preflop=[dict(m) for m in line], flop=[], turn=[],
                       river=[], hero=hero, hole=holes[hero], **(forced or {}))
            try:
                if p != hero:
                    k = str(adv.play(req, p, holes[p], rnd.randrange(1 << 30)).get("action", "fold")).split()[0]
                    kinds = [(k, 1.0)]
                elif policy == "uniform":
                    kinds = [(k, 1.0) for k in names]
                else:
                    kinds = [(str(o["action"]).split()[0], max(0.0, o.get("freq") or 0.0)) for o in adv.advise(req)["actions"]]
            except Exception:
                break
            w = collections.Counter()
            for k, f in kinds:
                k = ("raise" if "raise" in names else "all-in" if "all-in" in names else "call") if k in ("raise", "all-in", "bet") \
                    else "call" if k in ("call", "check") else "fold"
                if k in names:
                    w[k] += f
            if sum(w.values()) <= 0:
                break                              # (the tree has no such move: the hand leaves the measure)
            kind = rnd.choices(list(w), list(w.values()))[0]
            if p == hero:
                yield {"pol": policy, "hero": hero, "hole": holes[hero], "line": [dict(m) for m in line], "kind": kind}
            child = node.children[names.index(kind)]
            if kind == "fold":
                line.append({"pos": p, "action": "fold"})
                if p == hero:
                    break
            elif kind == "call":
                line.append({"pos": p, "action": "call"})
            else:
                line.append({"pos": p, "action": kind, "to": child.line[-1][2]})
            node = child


def play(adv, reader, stacks, hands, policy, seed):
    """dealt()'s decisions graded on the truth's solve, those it can grade."""
    cant = collections.Counter()
    for d in dealt(adv, reader.sol, stacks, hands, policy, seed):
        got = grade(reader, d["line"], d["hero"], d["hole"], d["kind"])
        cant[got if isinstance(got, str) else "read"] += 1
        if not isinstance(got, str):
            yield {**d, "truth": got}
    print(f"    {policy}: " + ", ".join(f"{k} {v}" for k, v in cant.most_common()), flush=True)


def leading(line) -> int:
    """The seats that folded before anyone put chips in."""
    return next((i for i, m in enumerate(line) if m["action"] != "fold"), len(line))


def fewer(line, hero, n, m):
    """The line and the hero's seat at a table of the last m of n seats, the first n - m having folded first."""
    name = dict(zip(SEATS[n][n - m:], SEATS[m]))
    return [{**x, "pos": name[x["pos"]]} for x in line[n - m:]], name[hero]


def roles(d, stacks, n):
    """{seat still in: (its stack, "hero" / "pot": it put chips in by choice / "wait": still to act or in a blind)}."""
    out = [m["pos"] for m in d["line"] if m["action"] == "fold"]
    vol = {m["pos"] for m in d["line"] if m["action"] in ("call", *AGGR)}
    return {p: (s, "hero" if p == d["hero"] else "pot" if p in vol else "wait") for p, s in zip(SEATS[n], stacks) if p not in out}


def nearest(x: float) -> float:
    return min(DEPTHS, key=lambda d: abs(math.log(x / d)))


def depths_of(d, stacks, n):
    """The stored depth a decision might be read at: by every seat still in, and by those with chips in by choice."""
    r = roles(d, stacks, n)
    mine = r[d["hero"]][0]
    out = {"all": nearest(min(mine, max(s for q, (s, _) in r.items() if q != d["hero"])))}
    pot = [s for s, how in r.values() if how == "pot"]
    if pot:
        out["pot"] = nearest(min(mine, max(pot)))
    return out


TOL, WAIT, POT_DEEP, SHORT = 0.15, (0.4, 2.5), 2.0, 40.0  # web/src/features/analyze/grading.ts PF_DEPTH_TOL, PF_WAIT_STACKS, PF_POT_DEEP, PF_WAIT_DEPTH


def read_at(d, stacks, n):
    """The stored game the grade reads the decision at (grading.ts pfDepthAt): (which read of "stored", why it may): "near",
    every seat still in within TOL of one depth, each stack taken as no deeper than the deepest other still in; "wait", you
    and the seats with chips in by choice so, and the seats yet to act within WAIT times the depth. Else None: the hand's own
    game. "short" was tried and isn't taken (TAKEN): the same under SHORT bb, a seat yet to act no shorter than the depth."""
    r = roles(d, stacks, n)
    live = {p: s for p, (s, _) in r.items()}
    off = lambda x, dep: abs(x / dep - 1) > TOL + 1e-9  # noqa: E731
    eff = {p: min(s, max(x for q, x in live.items() if q != p)) for p, s in live.items()}
    if not any(off(x, nearest(eff[d["hero"]])) for x in eff.values()):
        return "all", "near"
    by = lambda how: [p for p, (_, h) in r.items() if h == how]  # noqa: E731
    me, pot = live[d["hero"]], [live[p] for p in by("pot")]
    mine = min(me, max(pot or [live[p] for p in by("wait")]))
    dep = nearest(mine)
    if off(mine, dep) or any(off(min(x, me), dep) for x in pot):
        return None
    short = dep < SHORT
    lo, hi = (1 - TOL, math.inf) if short else WAIT
    if any(not lo - 1e-9 <= eff[p] / dep <= hi + 1e-9 for p in by("wait")) or (not short and any(eff[p] / dep > POT_DEEP + 1e-9 for p in by("pot"))):
        return None
    return "pot" if pot else "all", "short" if short else "wait"


class Count:
    """Decisions read: how many, and how the read's verdict and loss stand against the truth's."""

    def __init__(self):
        self.c = collections.Counter()

    def add(self, truth, got):
        c = self.c
        if isinstance(got, str) or isinstance(truth, str):
            c["unread"] += 1
            return
        a, b = T.ORDER.index(truth[0]), T.ORDER.index(got[0])
        c["n"] += 1
        c["same"] += a == b
        c["two"] += abs(a - b) >= 2
        c["false"] += b >= 3 and a <= 1
        c["diff"] += abs(truth[1] - got[1])

    def cells(self):
        c, n = self.c, max(1, self.c["n"])
        return f"{c['n']:,} | {c['unread']:,} | {100 * c['same'] / n:.1f} | {100 * c['two'] / n:.2f} | {100 * c['false'] / n:.2f} | {c['diff'] / n:.2f}"


LEFT = 6                                                  # web/src/grading/pfTable.ts PF_LEFT_PLAYERS
TAKEN = ("near", "wait")                                  # of read_at's: "short" was tried and missed
KINDS = {"site6": "site-like 6-max", "short6": "6-max with short stacks", "site9": "site-like 9-max"}
WHY = {"near": "every seat near one depth (the rule before)", "wait": "seats yet to act at other stacks", "short": "you short (under 40bb), the others deeper (tried, not taken)",
       "own, seats left": "its own stacks, the seats that folded first left out"}


def report(tabs, ds, drop, stored):
    """The error of what the grade does with a hand at unequal stacks, against the hand's own game."""
    out, alone = collections.defaultdict(Count), collections.Counter()
    for k, d in enumerate(ds):
        st = tabs[d["table"]]["stacks"]
        n, kind = len(st), KINDS[d["table"].split("-")[0]]
        got = read_at(d, st, n)
        why = got[1] if got else None
        fac = "facing a raise or a limp" if any(m["action"] != "fold" for m in d["line"]) else "first in"
        less = drop["reads"].get(str(k))
        if got:
            full = stored[str(k)][got[0]][1]
            left = stored[str(k)].get(got[0] + "-")
            for line in (kind, "all of them", fac):
                out["A", why, line].add(d["truth"], full)
            if left:
                out["B", why, kind].add(d["truth"], left[1])
        if why not in TAKEN:
            alone[kind] += 1
        if less:
            out["C", f"{n} to {less[0]}", kind].add(d["truth"], less[1])
        # what the page reads: the game of the seats left at LEFT players or fewer, else the hand's own game
        taken, own = why in TAKEN, n <= LEFT and less is not None
        page = (left[1] if n <= LEFT and left else full) if taken else less[1] if own else d["truth"]
        how = why if taken else "own, seats left" if own else "own"
        if how != "own":
            for line in (kind, "all of them", fac):
                out["P", how, line].add(d["truth"], page)
        if "tight" in d:
            for line in (kind, "all of them"):
                out["D", "own, as the browser stops it", line].add(d["tight"], d["truth"])
                if how != "own":
                    out["D", how, line].add(d["tight"], page)
    head = "| decisions | not read | same verdict | two grades or more apart | Mistake+ where its own game says OK | mean loss difference (% of pot) |"
    names = {"P": f"as the page grades them (the seats that folded first left out at {LEFT} players or fewer)", "A": "read at a stored game of as many seats",
             "B": "read at the stored game of the seats left", "C": "its own stacks, the seats that folded first left out",
             "D": "as the page grades them, against their own game solved on (--tight)"}
    for part, title in names.items():
        its = [k for k in out if k[0] == part]
        if its:
            print(f"\n{title}\n\n| | {head}\n|---|---|" + "---:|" * 6)
            for k in sorted(its, key=lambda k: (str(k[1]), k[2])):
                print(f"| {WHY.get(k[1], k[1])} | {k[2]} | {out[k].cells()} |")
    print("\nleft to their own game: " + ", ".join(f"{n:,} ({k})" for k, n in sorted(alone.items())) + f" of {len(ds):,}")


def rows(path):
    with open(path) as f:
        return [json.loads(x) for x in f]


def merge(dirs, at):
    """One run's files from its shares': the decisions one after another, what reads them by number moved along."""
    tabs, ds, drop, stored = [], [], {"solves": [], "reads": {}}, {}
    for d in dirs:
        off = len(ds)
        tabs += rows(os.path.join(d, "tables.jsonl"))
        ds += rows(os.path.join(d, "decisions.jsonl"))
        with open(os.path.join(d, "drop.json")) as f:
            one = json.load(f)
        drop["solves"] += one["solves"]
        drop["reads"].update({str(int(k) + off): v for k, v in one["reads"].items()})
        with open(os.path.join(d, "stored.json")) as f:
            stored.update({str(int(k) + off): v for k, v in json.load(f).items()})
    for name, xs in (("tables.jsonl", tabs), ("decisions.jsonl", ds)):
        with open(at(name), "w") as f:
            f.writelines(json.dumps(x, separators=(",", ":")) + "\n" for x in xs)
    for name, x in (("drop.json", drop), ("stored.json", stored)):
        with open(at(name), "w") as f:
            json.dump(x, f)
    print(f"{len(tabs)} tables, {len(ds)} decisions from {len(dirs)} shares")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dir", required=True)
    ap.add_argument("--part", default="play,drop,stored,report")
    ap.add_argument("--tables", default="site6:20,short6:8,site9:6")
    ap.add_argument("--only", help="site6-0,site9-2: these of --tables alone, a share of a run split over machines")
    ap.add_argument("--merge", nargs="+", metavar="DIR", help="put the shares a split run left in these into --dir, in this order")
    ap.add_argument("--hands", type=int, default=4000)
    ap.add_argument("--seed", type=int, default=20261216)
    ap.add_argument("--tight", type=int, default=0, help="grade each decision once more on its game solved on to this many iterations")
    a = ap.parse_args()
    parts = a.part.split(",")
    os.makedirs(a.dir, exist_ok=True)
    at = lambda f: os.path.join(a.dir, f)  # noqa: E731
    names = [(k, i) for k, n in (x.split(":") for x in a.tables.split(",")) for i in range(int(n))]
    if a.only:
        names = [(k, i) for k, i in names if f"{k}-{i}" in a.only.split(",")]
    if a.merge:
        return merge(a.merge, at)

    if "play" in parts:
        done = {json.loads(x)["table"] for x in open(at("tables.jsonl"))} if os.path.exists(at("tables.jsonl")) else set()
        adv = T.Advisor()
        for kind, i in names:
            name = f"{kind}-{i}"
            if name in done:
                continue
            st = table(kind, i, a.seed)
            sol, row = solved(len(st), st)
            print(f"== {name} {st}: {row['iterations']} its, {row['mbb']} mbb, cpu {row['cpu']} s (estimate {row['estimate_s']})", flush=True)
            rd, c0 = Reader(sol), time.process_time()
            played = [{"table": name, **d} for pol in ("chart", "uniform") for d in play(adv, rd, st, a.hands, pol, a.seed + i)]
            if a.tight:
                rd = Reader(tighter(sol, a.tight))
                row["tight_mbb"] = round(sol.mbb, 3)
                for d in played:
                    d["tight"] = grade(rd, d["line"], d["hero"], d["hole"], d["kind"], d["truth"])
                print(f"  on to {a.tight} iterations: {row['tight_mbb']} mbb", flush=True)
            with open(at("decisions.jsonl"), "a") as f:
                f.writelines(json.dumps(d, separators=(",", ":")) + "\n" for d in played)
            with open(at("tables.jsonl"), "a") as f:
                f.write(json.dumps({"table": name, "stacks": st, **row, "play_cpu": round(time.process_time() - c0, 1)}) + "\n")
            del sol, rd

    if "drop" in parts or "stored" in parts or "report" in parts:
        tabs = {t["table"]: t for t in rows(at("tables.jsonl"))}
        ds = [d for d in rows(at("decisions.jsonl")) if d["table"] in tabs]
        by = collections.defaultdict(list)
        for k, d in enumerate(ds):
            by[d["table"]].append(k)

    if "drop" in parts:
        out = {}
        solves = []
        for name, ks in by.items():
            st = tabs[name]["stacks"]
            n = len(st)
            want = collections.defaultdict(list)
            for k in ks:
                lead = leading(ds[k]["line"])
                if lead:
                    want[max(3, n - lead)].append(k)
            for m, ks2 in sorted(want.items()):
                if m == n:
                    continue
                own = [min(s, max(st[n - m:][:i] + st[n - m:][i + 1:])) for i, s in enumerate(st[n - m:])]
                sol, row = solved(m, own)
                solves.append({"table": name, "players": m, **row})
                rd = Reader(sol)
                for k in ks2:
                    line, hero = fewer(ds[k]["line"], ds[k]["hero"], n, m)
                    out[k] = [m, grade(rd, line, hero, ds[k]["hole"], ds[k]["kind"], ds[k]["truth"])]
                print(f"  {name} from {n} to {m} seats {own}: {row['mbb']} mbb, cpu {row['cpu']} s, {len(ks2)} decisions", flush=True)
                del sol, rd
        with open(at("drop.json"), "w") as f:
            json.dump({"solves": solves, "reads": out}, f)

    if "stored" in parts:
        out = collections.defaultdict(dict)
        want = collections.defaultdict(list)
        for k, d in enumerate(ds):
            st = tabs[d["table"]]["stacks"]
            m = max(3, len(st) - leading(d["line"]))
            for how, depth in depths_of(d, st, len(st)).items():
                want[(len(st), depth)].append((k, how, False))
                if m < len(st):
                    want[(m, depth)].append((k, how + "-", True))
        for (n, depth), xs in sorted(want.items()):
            sol = S.held(S.chart_sized(S.Spec(n, (depth,))))
            if sol is None:
                raise SystemExit(f"no stored {n}-max game at {depth:g}bb")
            rd = Reader(sol)
            for k, how, less in xs:
                line, hero = fewer(ds[k]["line"], ds[k]["hero"], len(tabs[ds[k]["table"]]["stacks"]), n) if less else (ds[k]["line"], ds[k]["hero"])
                out[k][how] = [depth, grade(rd, line, hero, ds[k]["hole"], ds[k]["kind"], ds[k]["truth"])]
            print(f"  stored {n}-max {depth:g}bb: {len(xs)} reads", flush=True)
            S._HELD.clear()
            del sol, rd
        with open(at("stored.json"), "w") as f:
            json.dump(out, f)

    if "report" in parts:
        with open(at("drop.json")) as f:
            drop = json.load(f)
        with open(at("stored.json")) as f:
            report(tabs, ds, drop, json.load(f))


if __name__ == "__main__":
    main()
