"""The grading scale's live noise and clear-blunder line, measured (W17; docs/ACCURACY.md section 42: section 27's
method, wider).

For each spot (a 6-max 100bb hand up to a decision: heads-up flops, turns and rivers in single-raised and 3bet pots,
both players, first to act, after a check and facing a bet, on six boards; 3-way flops; 4-way flops) this asks the
browser worker's Advisor, run natively as scripts/qa/advserver.py builds it (its Fast and Accurate configs, threaded),
for Study's answer at the decision: the actor's whole range, every combo's mix and per-action EV. A heads-up line is
played as Fast's solve plays it (`line_for`: each bet its bettor's most played size; a line with an action its range
takes under RARE_LINE is left out, `off_line`). It records, per combo of the actor's range at the node and per action,
unrounded:

- `fast`: Practice's Fast answer (state budget 8 s, prior 3 s, as client.ts MODE_BUDGETS.worker sends it), the
  street's solve as the advisor stopped it (hu_settled 0.2% of the pot, its time budget), with `practice`: Practice's
  own (non-Study) answer for one hand there, which carries what provenance.ts reads that Study's leaves out;
- `cN`: the same game (the Fast solve's own board, ranges, pot, stack, bets and trimmed tree: the arguments of the
  gto.solver.solve call that made it) solved again from scratch and read at N iterations (default 10, 25, 50, 100,
  200, 300, 500), the node reached by the same line through it: a Fast answer stopped further from equilibrium (a slow
  device, a solve cut short), whose band can be fair, approximate or rough;
- `ref`: that solve run on to 1,000 iterations (a 3- or 4-way spot: Fast's own multiway solve run on to 1,000), the
  reference;
- `quick` (with --quick): Practice's Quick answer at the same decision (quick: true, 1.5 s, 0.8 s on the river, the
  earlier streets narrowed by the betting rules where the hand hasn't solved them), on its own tree and ranges;
- `rules` (4-way spots): Quick's answer for 30 of the actor's hands drawn by their reach, one hand at a time as Practice
  asks: the betting rules' Monte Carlo answer (source "rules"), graded against the 4-way solve's reference;
- `acc` (with --accurate): the Accurate answer (60 s, prior 12 s), as a second reference across abstractions.

Each set keeps its exploitability (% of the street's root pot, as the answer reports it), iterations, the node's pot,
the actor's reach per combo, and which actions are rough (advisor.py RARE_BRANCH, as _study_node marks rough_ev). The
answer JSON itself (its grid and combos left out) rides along for provenance.ts to read. One JSON line per spot.
scripts/benchmarks/grade_noise_report.mjs grades every combo and action through grade.ts gradeAnswer and prints the
tables (node scripts/benchmarks/grade_noise_report.mjs grade_noise.jsonl --rules all > report.md).

Run (long: about 1-3 CPU minutes a heavy turn spot, seconds a flop or river one; 3- and 4-way ones up to a minute; on
the Mac mini under heavy, from a frozen copy of the code):
    QA_NOLIB=1 heavy .venv/bin/python -B scripts/benchmarks/grade_noise.py --out grade_noise.jsonl --quick --skip-done
        [--only TEXT] [--spots N] [--checkpoints 10,25,...] [--accurate] [--no-mw] [--rules-combos N]
QA_NOLIB=1 (the default here) solves flops live: the flop library answers a stored flop at every speed, and its own
noise is LIBRARY_NOISE_STEPS'. QA_THREADS (default 2) sets the native solver's threads. One process, about 0.2-0.8 GB,
up to 1.5 GB on the single-raised small-blind turns (the 2026-12-14 run: 462 spots, about 4-5 CPU hours, QA_THREADS=3).
"""
import argparse
import json
import os
import sys
import time
import traceback

os.environ.setdefault("QA_NOLIB", "1")
os.environ.setdefault("QA_CACHE_MB", "400")
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "scripts", "qa"))
sys.dont_write_bytecode = True

import numpy as np  # noqa: E402

import advserver as srv  # noqa: E402  (the worker's advisors, natively: scripts/qa/advserver.py)
import gto.advisor as GA  # noqa: E402
from gto.advisor import Advisor, RARE_BRANCH  # noqa: E402
from gto.solver import Decision, solve as _solve  # noqa: E402

# ---- what Practice's answer stood on, caught as the advisor makes it

CAP: dict = {}


def _solve_kept(board, r_oop, r_ip, pot, stack, bets=(0.0, 0.0), to_act=0, n_raises=0, cfg=None, **kw):
    """gto.solver.solve, with the game it solved kept on the Solution (`_inputs`) for the reference to solve again."""
    sol = _solve(board, r_oop, r_ip, pot, stack, bets=bets, to_act=to_act, n_raises=n_raises, cfg=cfg, **kw)
    sol._inputs = dict(board=tuple(board), r0=np.array(r_oop, copy=True), r1=np.array(r_ip, copy=True), pot=pot,
                       stack=stack, bets=tuple(bets), to_act=to_act, n_raises=n_raises, cfg=cfg or sol.ctx.cfg)
    return sol


GA.solve = _solve_kept   # (advisor.py calls the name it imported: _solve_cached's solve)

_study_node = Advisor._study_node
_study_mw_node = Advisor._study_mw_node


def _hu_hook(self, sol, node, n_r0, n_r1, evs, strat, cur, hero, villain, hero_p, board, to_call, behind, expl,
             lib_sol, positions, notes, t0):
    CAP["hu"] = dict(sol=sol, node=node, r0=np.array(n_r0, copy=True), r1=np.array(n_r1, copy=True),
                     evs=np.array(evs, dtype=np.float64, copy=True), strat=np.array(strat, dtype=np.float64, copy=True),
                     hero_p=hero_p, expl=float(expl), lib=lib_sol is not None)
    return _study_node(self, sol, node, n_r0, n_r1, evs, strat, cur, hero, villain, hero_p, board, to_call, behind, expl,
                       lib_sol, positions, notes, t0)


def _mw_hook(self, sol, node, R, players, hp, shown, strat, evs, to_call, behind, board, cur, positions, solver, notes,
             t0, precomputed=None):
    CAP["mw"] = dict(sol=sol, node=node, R=np.array(R, copy=True), hp=hp, strat=np.array(strat, dtype=np.float64, copy=True),
                     evs=np.array(evs, dtype=np.float64, copy=True), solver=dict(solver), precomputed=precomputed)
    return _study_mw_node(self, sol, node, R, players, hp, shown, strat, evs, to_call, behind, board, cur, positions,
                          solver, notes, t0, precomputed)


Advisor._study_node = _hu_hook
Advisor._study_mw_node = _mw_hook
# (Practice's Fast 3-way flop runs its time budget; Study's would get MW_STUDY_FLOP_BUDGET, 15 s)
GA.MW_STUDY_FLOP_BUDGET = 0.0

FAST, ACC = srv.advs["fast"], srv.advs["accurate"]


def reset() -> None:
    """Both advisors with nothing solved: each spot is a fresh hand (their cache is shared: _held)."""
    for a in (FAST, ACC):
        for d in ("_cache", "_by_spot", "_mw_cache", "_mw_lines", "_one_rows"):
            getattr(a, d).clear()
        a._presolved.clear()
    FAST._held.clear()
    import gc
    gc.collect()


# ---- spots: 6-max 100bb lines (the flop library's own preflop lines and sizes)

def F(p):
    return {"pos": p, "action": "fold"}


PRE = {
    "srp_btn_bb": ([F("UTG"), F("HJ"), F("CO"), {"pos": "BTN", "action": "raise", "to": 2.5}, F("SB"),
                    {"pos": "BB", "action": "call"}], ("BB", "BTN"), 5.5),
    "srp_sb_bb": ([F("UTG"), F("HJ"), F("CO"), F("BTN"), {"pos": "SB", "action": "raise", "to": 3}, {"pos": "BB", "action": "call"}],
                  ("SB", "BB"), 6.0),
    "srp_co_btn": ([F("UTG"), F("HJ"), {"pos": "CO", "action": "raise", "to": 2.5}, {"pos": "BTN", "action": "call"}, F("SB"),
                    F("BB")], ("CO", "BTN"), 6.5),
    "3bp_bb_btn": ([F("UTG"), F("HJ"), F("CO"), {"pos": "BTN", "action": "raise", "to": 2.5}, F("SB"),
                    {"pos": "BB", "action": "raise", "to": 10}, {"pos": "BTN", "action": "call"}], ("BB", "BTN"), 20.5),
    "3bp_btn_co": ([F("UTG"), F("HJ"), {"pos": "CO", "action": "raise", "to": 2.5}, {"pos": "BTN", "action": "raise", "to": 7.5},
                    F("SB"), F("BB"), {"pos": "CO", "action": "call"}], ("CO", "BTN"), 16.5),
    "mw_co_btn_bb": ([F("UTG"), F("HJ"), {"pos": "CO", "action": "raise", "to": 2.5}, {"pos": "BTN", "action": "call"}, F("SB"),
                      {"pos": "BB", "action": "call"}], ("BB", "CO", "BTN"), 8.0),
}

BOARDS = {   # flop, turn, river: dry, wet, ace-high, paired, monotone, low
    "dry": ("Kd7c2h", "5s", "Jd"),
    "wet": ("Th9h7c", "2d", "Qh"),
    "ace": ("As8d4c", "Kh", "4h"),
    "paired": ("8s8d3c", "Ac", "6d"),
    "mono": ("9h6h3h", "Kc", "2s"),
    "low": ("5c4d2s", "9h", "3d"),
}


def hu_spots():
    """Heads-up decisions: 5 preflop lines x 6 boards, each at 4 flop, 5 turn and 5 river decisions: first to act (o),
    after a check (i), facing a bet after checking (ob), facing a lead (ib); earlier streets bet and called (bc) or
    checked through (x). The line's bets are built as the hand is played (`line_for`): each its bettor's most played size."""
    plan = [   # (earlier streets' closed lines, decision kind)
        ((), "o"), ((), "i"), ((), "ob"), ((), "ib"),
        (("bc",), "o"), (("bc",), "i"), (("bc",), "ob"), (("bc",), "ib"), (("x",), "ob"),
        (("bc", "bc"), "o"), (("bc", "bc"), "ob"), (("bc", "bc"), "ib"), (("x", "bc"), "i"), (("bc", "x"), "ob"),
    ]
    out = []
    for pre in PRE:
        if pre.startswith("mw"):
            continue
        for bname in BOARDS:
            for closed, kind in plan:
                street = ("flop", "turn", "river")[len(closed)]
                out.append((f"{pre}/{bname}/{street}/{'-'.join(closed) or 'pre'}/{kind}",
                            {"pre": pre, "board": bname, "closed": closed, "kind": kind}))
    return out


def _study(st):
    res, _ = ask(FAST, dict(st, study=True, speed="fast", budget=8, prior_budget=3))
    if res.get("study") != "node":
        raise RuntimeError(f"line: {str(res.get('error') or res.get('study') or res)[:200]}")
    return res


def _share(res, name):
    return sum(float(a["freq"]) for a in res["actions"] if a["action"] == name)


class OffLine(RuntimeError):
    """The decision's line is one the solve rarely plays (a share under RARE_LINE): left out, as a hand rarely gets there."""


def _top_bet(res):
    """The bet (a raise, all-in) the actor plays most: (the action as the state says it, its share, all bets' share, its
    name). Under RARE_LINE in all, the line is off the solve: OffLine."""
    bets = [a for a in res["actions"] if a["action"].startswith(("bet", "raise", "all-in")) and a.get("amount_bb") is not None]
    total = sum(float(a["freq"]) for a in bets)
    if not bets or total < GA.RARE_LINE:
        raise OffLine(f"the actor bets {total:.0%} here")
    top = max(bets, key=lambda a: float(a["freq"]))
    act = {"action": "all-in"} if top["action"] == "all-in" else {"action": "bet", "to": float(top["amount_bb"])}
    return act, float(top["freq"]), total, top["action"]


def _need(name, share):
    if share < GA.RARE_LINE:
        raise OffLine(f"{name}: {share:.0%}")
    return (name, share)


def line_for(spec):
    """The state at the decision `spec` names, its line played as Fast's solve plays it: a bet street is led by the first
    player when they bet 30% or more of the time there (else checked to the second, who bets), the bet its bettor's most
    played size, called. Returns (state, the share of the actor's range that took each action of the line, by action).
    A line with an action its player's range takes under RARE_LINE (all bets together, for a bet) is OffLine."""
    pf, (oop, ip), _ = PRE[spec["pre"]]
    flop, turn, river = BOARDS[spec["board"]]
    boards = (flop, flop + turn, flop + turn + river)
    streets = ("flop", "turn", "river")
    st = {"players": 6, "stack": 100, "preflop": pf}
    shares = []

    def at(k, acts):
        return _study(dict(st, board=boards[k], **{streets[k]: acts}))

    chk_o, chk_i = {"pos": oop, "action": "check"}, {"pos": ip, "action": "check"}
    for k, ck in enumerate(spec["closed"]):
        r = at(k, [])
        if ck == "x":
            shares.append(_need(f"{streets[k]} {oop} check", _share(r, "check")))
            r = at(k, [chk_o])
            shares.append(_need(f"{streets[k]} {ip} check", _share(r, "check")))
            st[streets[k]] = [chk_o, chk_i]
            continue
        try:
            bet, sh, all_, nm = _top_bet(r)
        except OffLine:
            all_ = 0.0
        if all_ >= 0.3:
            acts = [dict(bet, pos=oop)]
            shares.append((f"{streets[k]} {oop} {nm}", sh))
            caller = ip
        else:
            shares.append(_need(f"{streets[k]} {oop} check", _share(r, "check")))
            r = at(k, [chk_o])
            bet, sh, _, nm = _top_bet(r)
            acts = [chk_o, dict(bet, pos=ip)]
            shares.append((f"{streets[k]} {ip} {nm}", sh))
            caller = oop
        r = at(k, acts)
        shares.append(_need(f"{streets[k]} {caller} call", _share(r, "call")))
        st[streets[k]] = acts + [{"pos": caller, "action": "call"}]
    k = len(spec["closed"])
    kind = spec["kind"]
    st["board"] = boards[k]
    if kind == "o":
        acts = []
    elif kind == "i" or kind == "ob":
        r = at(k, [])
        shares.append(_need(f"{streets[k]} {oop} check", _share(r, "check")))
        acts = [chk_o]
        if kind == "ob":
            r = at(k, acts)
            bet, sh, _, nm = _top_bet(r)
            acts = acts + [dict(bet, pos=ip)]
            shares.append((f"{streets[k]} {ip} {nm}", sh))
    else:   # ib
        r = at(k, [])
        bet, sh, _, nm = _top_bet(r)
        acts = [dict(bet, pos=oop)]
        shares.append((f"{streets[k]} {oop} {nm}", sh))
    st[streets[k]] = acts
    return st, shares


PRE4 = [F("UTG"), F("HJ"), {"pos": "CO", "action": "raise", "to": 2.5}, {"pos": "BTN", "action": "call"},
        {"pos": "SB", "action": "call"}, {"pos": "BB", "action": "call"}]


def rules_spots():
    """4-way flops (CO opens, BTN, SB and BB call): Quick leaves them to the betting rules (a Monte Carlo heuristic, source
    "rules"), Fast solves them with the 4-player solve. The SB first, the BB and CO after checks, the BTN facing a third-pot
    bet called twice."""
    x = lambda p: {"pos": p, "action": "check"}  # noqa: E731
    out = []
    for bname, (flop, _, _) in BOARDS.items():
        for kind, acts in (("sb", []), ("bb", [x("SB")]), ("co", [x("SB"), x("BB")]),
                           ("btnb", [{"pos": "SB", "action": "bet", "to": 3.5}, {"pos": "BB", "action": "call"},
                                     {"pos": "CO", "action": "call"}])):
            out.append((f"rules4_co_btn_sb_bb/{bname}/flop/pre/{kind}", {"players": 6, "stack": 100, "preflop": PRE4,
                                                                         "board": flop, "flop": acts}))
    return out


def mw_spots():
    """3-way flop decisions (CO opens, BTN and BB call): the BB first, the CO after a check, the BTN after two."""
    pf, (bb, co, btn), _ = PRE["mw_co_btn_bb"]
    out = []
    for bname, (flop, _, _) in BOARDS.items():
        for kind, acts in (("bb", []), ("co", [{"pos": "BB", "action": "check"}]),
                           ("btn", [{"pos": "BB", "action": "check"}, {"pos": "CO", "action": "check"}])):
            out.append((f"mw_co_btn_bb/{bname}/flop/pre/{kind}", {"players": 6, "stack": 100, "preflop": pf, "board": flop,
                                                                    "flop": acts}))
    return out


# ---- reading a solve at the decision

def path_to(root, node, depth=8):
    """The actions (indices) from `root` to `node` through the street's decisions, or None."""
    if root is node:
        return []
    if depth == 0 or not isinstance(root, Decision):
        return None
    for a, ch in enumerate(root.children):
        if isinstance(ch, Decision):
            p = path_to(ch, node, depth - 1)
            if p is not None:
                return [a] + p
    return None


def at_node(sol, path):
    """(node, r0, r1, evs, strat) at the end of `path` in a heads-up solve: each player's reach times its average
    strategy along the line, as Advisor._walk narrows them on the street advised on."""
    node, r0, r1 = sol.root, sol.r0.copy(), sol.r1.copy()
    for a in path:
        s = node.avg_strategy0()[a]
        if node.player == 0:
            r0 = r0 * s
        else:
            r1 = r1 * s
        node = node.children[a]
    evs = sol.solver.node_action_evs(node, r0, r1)
    return node, r0, r1, np.asarray(evs, dtype=np.float64), np.asarray(node.avg_strategy0(), dtype=np.float64)


def pack(ctx_active, reach, strat, evs, names, pot, expl, iters, extra=None):
    """One answer's numbers at the node: per combo in the actor's range (global combo index), its reach, mix and EVs."""
    keep = np.flatnonzero(reach > 1e-6)
    rare = (strat * reach).sum(axis=1) < RARE_BRANCH * max(float(reach.sum()), 1e-12)
    out = {"actions": list(names), "pot": float(pot), "expl": float(expl), "iters": int(iters),
           "combos": [int(ctx_active[i]) for i in keep], "reach": [round(float(reach[i]), 5) for i in keep],
           "strat": [[round(float(strat[a, i]), 5) for i in keep] for a in range(len(names))],
           "evs": [[round(float(evs[a, i]), 5) for i in keep] for a in range(len(names))],
           "rough": [bool(x) for x in rare]}
    if extra:
        out.update(extra)
    return out


def stripped(res: dict) -> dict:
    """The answer as provenance.ts reads it, without its range tables."""
    return {k: v for k, v in res.items() if k not in ("grid", "combos", "opponent_grid", "categories", "breakdown")}


def ask(adv, state):
    CAP.clear()
    t = time.time()
    res = adv.advise(state)
    return res, time.time() - t


def practice_answer(adv, st, res, reach, active, more):
    """Practice's own answer at the decision (not Study's) for the combo of the actor's range that reaches it most: it
    carries what provenance.ts reads that Study's leaves out (off_solution, widened). The street's solve is in hand by
    now, so it answers from it; the Study numbers were taken before."""
    i = int(np.argmax(reach))
    hole = GA.cards_str(sorted(GA.ALL_COMBOS[int(active[i])], reverse=True))
    try:
        r = adv.advise(dict(st, hero=res.get("actor"), hole=hole, **more))
    except Exception as e:  # noqa: BLE001
        return {"error": f"{type(e).__name__}: {e}"}
    keep = ("solver", "notes", "off_solution", "widened", "approximate", "precomputed", "fallback_reason", "source",
            "street", "players", "pot_bb", "multiway", "solved")
    return {k: r[k] for k in keep if k in r}


def hu_capture(res):
    c = CAP.get("hu")
    if c is None:
        return None
    sol, node, hp = c["sol"], c["node"], c["hero_p"]
    reach = c["r0"] if hp == 0 else c["r1"]
    return c, sol, node, hp, reach


def hu_spot(name, spec, checkpoints, ref_iters, quick, accurate):
    reset()
    try:
        st, shares = line_for(spec)
    except OffLine as e:
        return {"spot": name, "state": spec, "players": 2, "off_line": str(e)}
    rec = {"spot": name, "state": st, "players": 2, "line_shares": shares}
    res, secs = ask(FAST, dict(st, study=True, speed="fast", budget=8, prior_budget=3))
    if "study" not in res or res.get("study") != "node":
        return dict(rec, error=f"fast: {str(res.get('error') or res.get('study') or res)[:300]}")
    got = hu_capture(res)
    if got is None:
        return dict(rec, error="fast: no heads-up node captured")
    c, sol, node, hp, reach = got
    if not hasattr(sol, "_inputs"):
        return dict(rec, error="fast: the solve's inputs weren't kept (a library or stored answer)")
    path = path_to(sol.root, node)
    if path is None:
        return dict(rec, error="fast: the node isn't on the street's tree")
    names, pot, active = list(node.names), float(node.pot_now), sol.ctx.active
    # (the walk reproduced on Fast's own solve: the reach and EVs Practice graded with, to check `at_node`)
    _, w0, w1, wev, wst = at_node(sol, path)
    wr = w0 if hp == 0 else w1
    on = reach > 1e-6
    rec["walk_check"] = {"reach": float(np.abs(wr - reach).max()), "evs": float(np.abs(wev - c["evs"])[:, on].max()) if on.any() else 0.0,
                         "strat": float(np.abs(wst - c["strat"]).max())}
    rec["fast"] = pack(active, reach, c["strat"], c["evs"], names, pot, c["expl"], sol.iters,
                       {"secs": round(secs, 2), "answer": stripped(res), "path": path, "hero_p": hp})
    rec["fast"]["practice"] = practice_answer(FAST, st, res, reach, active, dict(speed="fast", budget=8, prior_budget=3))
    # the same game from scratch, read at the checkpoints, on to the reference (the hand's solves let go first: memory)
    inp = sol._inputs
    del sol, node, c, got
    CAP.clear()
    reset()
    t0 = time.time()
    cps = sorted(set(k for k in checkpoints if k < ref_iters)) + [ref_iters]
    s2 = _solve(inp["board"], inp["r0"], inp["r1"], inp["pot"], inp["stack"], bets=inp["bets"], to_act=inp["to_act"],
                n_raises=inp["n_raises"], cfg=inp["cfg"], time_budget=1e9, max_iters=cps[0], horizon=ref_iters)
    sets = {}
    for k in cps:
        if s2.iters < k:
            s2.extend(1e9, max_iters=k)
        n2, r0, r1, ev2, st2 = at_node(s2, path)
        if list(n2.names) != names:
            return dict(rec, error=f"the reference's node has other actions: {n2.names} vs {names}")
        rr = r0 if hp == 0 else r1
        sets["ref" if k == ref_iters else f"c{k}"] = pack(s2.ctx.active, rr, st2, ev2, names, n2.pot_now, s2.exploitability(),
                                                          s2.iters)
    rec.update(sets)
    rec["ref_secs"] = round(time.time() - t0, 1)
    del s2
    if quick:
        reset()
        street = {3: "flop", 4: "turn", 5: "river"}[len(st["board"]) // 2]
        qb = {"flop": 1.5, "turn": 1.5, "river": 0.8}[street]
        qres, qs = ask(FAST, dict(st, study=True, speed="fast", budget=qb, prior_budget=0.3, quick=True))
        got = hu_capture(qres) if qres.get("study") == "node" else None
        if got is None:
            rec["quick"] = {"error": str(qres.get("error") or qres.get("study") or "no node")[:300], "answer": stripped(qres)}
        else:
            qc, qsol, qnode, qhp, qreach = got
            rec["quick"] = pack(qsol.ctx.active, qreach, qc["strat"], qc["evs"], list(qnode.names), qnode.pot_now, qc["expl"],
                                qsol.iters, {"secs": round(qs, 2), "answer": stripped(qres), "hero_p": qhp})
            rec["quick"]["practice"] = practice_answer(FAST, st, qres, qreach, qsol.ctx.active,
                                                       dict(speed="fast", budget=qb, prior_budget=0.3, quick=True))
    if accurate:
        reset()
        ares, as_ = ask(ACC, dict(st, study=True, speed="accurate", budget=60, prior_budget=12))
        got = hu_capture(ares) if ares.get("study") == "node" else None
        if got is None:
            rec["acc"] = {"error": str(ares.get("error") or ares.get("study") or "no node")[:300]}
        else:
            ac, asol, anode, ahp, areach = got
            rec["acc"] = pack(asol.ctx.active, areach, ac["strat"], ac["evs"], list(anode.names), anode.pot_now, ac["expl"],
                              asol.iters, {"secs": round(as_, 2), "answer": stripped(ares)})
    return rec


def mw_pack(sol, node, R, hp, strat, evs, names, expl):
    reach = np.asarray(R[hp, 0], dtype=np.float64)
    return pack(sol.hands.active, reach, strat, evs, names, node.pot_now, expl, sol.iters)


def mw_spot(name, st, ref_iters, quick):
    rec = {"spot": name, "state": st, "players": 3}
    reset()
    res, secs = ask(FAST, dict(st, study=True, speed="fast", budget=8, prior_budget=3))
    c = CAP.get("mw")
    if c is None or res.get("study") != "node":
        return dict(rec, error=f"fast: {str(res.get('error') or res.get('study') or res)[:300]}")
    sol, node, hp = c["sol"], c["node"], c["hp"]
    if node is not sol.root:
        return dict(rec, error="fast: the decision isn't the multiway solve's root")
    names = list(res["grid"]["actions"]) if "grid" in res else list(node.names)
    expl = float(c["solver"].get("exploitability_pct", 0.0))
    rec["fast"] = dict(mw_pack(sol, node, c["R"], hp, c["strat"], c["evs"], names, expl),
                       secs=round(secs, 2), answer=stripped(res), hero_p=hp)
    rec["fast"]["practice"] = practice_answer(FAST, st, res, np.asarray(c["R"][hp, 0]), sol.hands.active,
                                              dict(speed="fast", budget=8, prior_budget=3))
    t0 = time.time()
    if sol.iters < ref_iters:
        sol.run(iters=ref_iters - sol.iters, time_budget=1e9, min_iters=1)
    gains = sol.br_gains() / sol.root_pot() * 100
    root = sol.root
    rec["ref"] = mw_pack(sol, root, sol.reach0, hp, np.asarray(root.avg_strategy()[0], dtype=np.float64),
                         np.asarray(sol.action_evs(), dtype=np.float64), names, float(np.mean(gains)))
    rec["ref_secs"] = round(time.time() - t0, 1)
    if quick:
        reset()
        qres, qs = ask(FAST, dict(st, study=True, speed="fast", budget=1.5, prior_budget=0.3, quick=True))
        qc = CAP.get("mw")
        if qc is None or qres.get("study") != "node":
            rec["quick"] = {"error": str(qres.get("error") or qres.get("study") or "no node")[:300], "answer": stripped(qres)}
        else:
            qn = list(qres["grid"]["actions"]) if "grid" in qres else list(qc["node"].names)
            rec["quick"] = dict(mw_pack(qc["sol"], qc["node"], qc["R"], qc["hp"], qc["strat"], qc["evs"], qn,
                                        float(qc["solver"].get("exploitability_pct", 0.0))),
                                secs=round(qs, 2), answer=stripped(qres), hero_p=qc["hp"])
            rec["quick"]["practice"] = practice_answer(FAST, st, qres, np.asarray(qc["R"][qc["hp"], 0]), qc["sol"].hands.active,
                                                       dict(speed="fast", budget=1.5, prior_budget=0.3, quick=True))
    return rec


def rules_spot(name, st, ref_iters, n_combos, seed=7):
    """A 4-way flop: Fast's 4-player solve (the whole range, as mw_spot) run on to `ref_iters` as the reference, and Quick's
    answer by the betting rules for `n_combos` of the actor's combos drawn by their reach (Practice's own request, one
    hand at a time: the rules answer one hand)."""
    rec = {"spot": name, "state": st, "players": 4}
    reset()
    res, secs = ask(FAST, dict(st, study=True, speed="fast", budget=8, prior_budget=3))
    c = CAP.get("mw")
    if c is None or res.get("study") != "node":
        return dict(rec, error=f"fast: {str(res.get('error') or res.get('study') or res)[:300]}")
    sol, node, hp = c["sol"], c["node"], c["hp"]
    if node is not sol.root:
        return dict(rec, error="fast: the decision isn't the multiway solve's root")
    names = list(res["grid"]["actions"]) if "grid" in res else list(node.names)
    rec["fast"] = dict(mw_pack(sol, node, c["R"], hp, c["strat"], c["evs"], names,
                               float(c["solver"].get("exploitability_pct", 0.0))),
                       secs=round(secs, 2), answer=stripped(res), hero_p=hp)
    t0 = time.time()
    if sol.iters < ref_iters:
        sol.run(iters=ref_iters - sol.iters, time_budget=1e9, min_iters=1)
    gains = sol.br_gains() / sol.root_pot() * 100
    root = sol.root
    rec["ref"] = mw_pack(sol, root, sol.reach0, hp, np.asarray(root.avg_strategy()[0], dtype=np.float64),
                         np.asarray(sol.action_evs(), dtype=np.float64), names, float(np.mean(gains)))
    rec["ref_secs"] = round(time.time() - t0, 1)
    reach = np.asarray(sol.reach0[hp, 0], dtype=np.float64)
    active = sol.hands.active
    actor = res.get("actor")
    del sol, node, c
    CAP.clear()
    reset()
    rng = np.random.default_rng(seed)
    p = reach / reach.sum()
    pick = rng.choice(len(reach), size=min(n_combos, int((reach > 1e-6).sum())), replace=False, p=p)
    rules = []
    for i in pick:
        hole = GA.cards_str(sorted(GA.ALL_COMBOS[int(active[i])], reverse=True))
        t = time.time()
        r = FAST.advise(dict(st, hero=actor, hole=hole, speed="fast", budget=1.5, prior_budget=0.3, quick=True))
        acts = r.get("actions") or []
        rules.append({"combo": int(active[i]), "hole": hole, "secs": round(time.time() - t, 2), "pot": r.get("pot_bb"),
                      "actions": [a["action"] for a in acts], "freqs": [a["freq"] for a in acts],
                      "evs": [a.get("ev_bb") for a in acts], "rough": [bool(a.get("rough_ev")) for a in acts],
                      "answer": {k: r[k] for k in ("solver", "notes", "fallback", "multiway", "solved", "street", "players",
                                                   "error", "fallback_reason", "off_solution", "widened", "approximate")
                                 if k in r}})
    rec["rules"] = rules
    return rec


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--only", default="")
    ap.add_argument("--spots", type=int, default=0, help="at most this many spots (0: all)")
    ap.add_argument("--checkpoints", default="10,25,50,100,200,300,500")
    ap.add_argument("--ref-iters", type=int, default=1000)
    ap.add_argument("--quick", action="store_true")
    ap.add_argument("--accurate", action="store_true")
    ap.add_argument("--no-mw", action="store_true")
    ap.add_argument("--rules-combos", type=int, default=30, help="combos a 4-way rules spot asks Quick for (0: no rules spots)")
    ap.add_argument("--skip-done", action="store_true", help="skip spots already in --out (resume)")
    a = ap.parse_args()
    cps = [int(x) for x in a.checkpoints.split(",") if x]
    spots = [("hu", n, s) for n, s in hu_spots()] + ([] if a.no_mw else [("mw", n, s) for n, s in mw_spots()]) + \
        ([("rules", n, s) for n, s in rules_spots()] if a.rules_combos else [])
    spots = [x for x in spots if a.only in x[1]]
    if a.spots:
        spots = spots[:a.spots]
    done = set()
    if a.skip_done and os.path.exists(a.out):
        with open(a.out) as f:
            done = {json.loads(line)["spot"] for line in f if line.strip()}
    print(f"{len(spots)} spots ({len(done)} done)", flush=True)
    for i, (kind, name, st) in enumerate(spots):
        if name in done:
            continue
        t = time.time()
        try:
            rec = hu_spot(name, st, cps, a.ref_iters, a.quick, a.accurate) if kind == "hu" else \
                mw_spot(name, st, a.ref_iters, a.quick) if kind == "mw" else rules_spot(name, st, a.ref_iters, a.rules_combos)
        except Exception as e:  # noqa: BLE001
            rec = {"spot": name, "state": st, "error": f"{type(e).__name__}: {e}", "tb": traceback.format_exc()[-1500:]}
        rec["secs"] = round(time.time() - t, 1)
        rec["mem"] = srv.memory()
        with open(a.out, "a") as f:
            f.write(json.dumps(rec) + "\n")
        f_ = rec.get("fast", {})
        print(f"[{i + 1}/{len(spots)}] {name}: {rec['secs']}s"
              + (f" ERROR {rec['error'][:200]}" if "error" in rec else f" off the solve's lines ({rec['off_line']})" if "off_line" in rec else
                 f" fast {f_.get('iters')} it {f_.get('expl', 0):.3f}% ref {rec.get('ref', {}).get('expl', 0):.4f}%"
                 f" walk {rec.get('walk_check')} rss {rec['mem']['rss_now']:.0f}MB"), flush=True)


if __name__ == "__main__":
    main()
