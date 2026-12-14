"""The preflop solve's EVs for a hand class its range doesn't hold at a node: the class's own counterfactual values there,
for the grade (web/src/features/practice/pfGrade.ts), where the node's answer (pf_study.Solve.node) lists only the
classes the range holds (LIVE_W, a fifth of a percent of their combos or more).

A class the solve folds earlier (the charts open K9o from the hijack, the solve doesn't) still has an EV for each move at a
later node it can't reach in the solve: the class-level game's counterfactual value of the move for that class, against
the other seats' strategies there, which don't depend on the class held (they see only the betting). pf_study.Solve
already works these out for every class (its values pass, pf_game.Game._up); with engine/pf_offpath.py a class the solve
never brings to a later decision of its own plays its best response there (not the stored fold). So the EV is the move,
then the class's best response, against the solve's own ranges and strategies at and after the node. That stands only
where those strategies were trained against this line (`why_not`): the node isn't one the solve rarely plays (its
"rough": a seat it never brings here, a range of under a combo, or a range giving up 0.05bb or more to its best actions
here), and every seat still in reached it by moves each made by at least pf_offpath.UNTRAINED_SHARE of its range
(pf_offpath.trained). A move at the node the solve never trained (one under that share of the range) is left out of the
class's best response; pfGrade.ts leaves a node with one to the charts anyway.

The class has no mix of its own here (it isn't in the range), so its frequencies are its best response: all of it on the
best of the moves it may take. The grade then reads its EVs alone, labelled "off the solve's path" (provenance.ts).

The worker's preflop-solve request (worker-edits.mjs, scripts/qa/advserver.py) comes here: `answer` is
engine/pf_solve.py's, with `off_range` added to a node's answer where the request names a hand (`hole`) whose class the
node's grid doesn't hold: {"cls", "f", "ev", "evm", "w", "trained"} or {"cls", "none": why}. Nothing else changes, so a
request without a hand, Study's, gets the same answer as before. Solving, the stored files and engine/pf_* are untouched.
Measured against more iterations in docs/ACCURACY.md section 41 (scripts/pf/offrange_stability.py); tests
scripts/engine/test_offrange.py.
"""
from __future__ import annotations

from typing import List, Optional, Tuple

import numpy as np

from gto import pf_game as G
from gto.pf_classes import CLASSES

from . import pf_offpath as OP
from . import pf_solve as S

RANKS = "23456789TJQKA"
ORDER = {"raise": 0, "all-in": 0, "call": 1, "fold": 2}   # pf_study.Solve.node's order of a node's actions


def class_of(hole: str) -> Optional[str]:
    """'AhKd' -> 'AKo', '7s7c' -> '77'; None for anything but two cards."""
    h = str(hole or "").replace(" ", "")
    if len(h) != 4 or h[0] not in RANKS or h[2] not in RANKS:
        return None
    a, b = (h[0], h[1]), (h[2], h[3])
    if RANKS.index(a[0]) < RANKS.index(b[0]):
        a, b = b, a
    if a[0] == b[0]:
        return a[0] + b[0]
    return a[0] + b[0] + ("s" if a[1] == b[1] else "o")


def line_of(node: G.Node) -> List[dict]:
    """A tree node's line as a Study request's preflop list."""
    return [{"pos": p, "action": a, **({"to": t} if a in ("raise", "all-in", "call") else {})} for p, a, t in node.line]


def order_of(node: G.Node) -> List[int]:
    return sorted(range(len(node.names)), key=lambda a: ORDER[node.names[a]])


def node_evs(s, node: G.Node, bets: dict) -> Tuple[np.ndarray, np.ndarray, np.ndarray, list]:
    """Every class's EV of each of the node's moves (bb from here, relative to folding now, as pf_study.Solve.node), in
    the node's own order (not the answer's), with the reaches, the card-removal norm and the seats never brought here."""
    g = s.game
    k, p = node.index, node.player
    _s, reach, M, V, never = s._at(k)            # (OffPathValues._at: pf_offpath's values)
    norm = np.ones(G.K)
    for q in range(g.n):
        if q != p:
            norm = norm * M[k, q]
    inv = bets[g.positions[p]] + s.spec.ante
    evs = np.zeros((len(node.names), G.K))
    with np.errstate(all="ignore"):
        for a in range(len(node.names)):
            evs[a] = V[node.children[a].index, p] / np.maximum(norm, 1e-300) + inv
    return evs, reach, norm, never


def why_not(s, node: G.Node, reach: np.ndarray, never: list, rough: bool) -> Optional[str]:
    """Why the class's counterfactual EVs at this node can't be read as its EVs (see the module's doc); None where they
    can."""
    g = s.game
    if never:
        return f"the solve never brings {' and '.join(never)} here, so nothing after this line was trained"
    if rough:
        return "this is a line the solve rarely plays, so its strategies after it are rough"
    tr = OP.trained(g, reach)
    folded = {x for x, act, _ in node.line if act == "fold"}
    for q, x in enumerate(g.positions):
        if x not in folded and not tr[node.index, q]:
            return f"{x}'s line here has a move the solve almost never makes, so the seats after it never trained against it"
    return None


def trained_moves(s, node: G.Node, reach: np.ndarray) -> np.ndarray:
    """Per move of the node (its own order): a fold, a move that ends the betting, or one the solve trained (made by at
    least UNTRAINED_SHARE of the range here): the moves a best response may take (pf_offpath.values' rule)."""
    g = s.game
    fold, ends = OP._shape(g)
    tr = OP.trained(g, reach)
    d = int(g.dec_of[node.index])
    ch = g.ch[d][:len(node.names)]
    return fold[d][:len(node.names)] | ends[ch] | tr[ch, node.player]


def off_cell(s, node: G.Node, bets: dict, cls: str, rough: bool) -> dict:
    """The class's cell at the node, in the answer's order of moves, or {"cls", "none": why}."""
    i = CLASSES.index(cls)
    evs, reach, norm, never = node_evs(s, node, bets)
    why = why_not(s, node, reach, never, rough)
    if why:
        return {"cls": cls, "none": why}
    if not norm[i] > 1e-12:
        return {"cls": cls, "none": f"the other ranges here hold no hand {cls} can be dealt against"}
    ok = trained_moves(s, node, reach)
    order = order_of(node)
    ev = [float(evs[a, i]) for a in order]
    allowed = [bool(ok[a]) for a in order]
    if not any(allowed) or not all(np.isfinite(ev)):
        return {"cls": cls, "none": "the solve has no EV for this class here"}
    best = max((j for j in range(len(order)) if allowed[j]), key=lambda j: ev[j])
    f = [1.0 if j == best else 0.0 for j in range(len(order))]
    w = float(reach[node.index, node.player][i] / G.PRIOR[i])
    return {"cls": cls, "f": f, "ev": [round(x, 3) for x in ev], "evm": round(ev[best], 3), "w": round(w, 6),
            "trained": allowed}


def answer(adv, state: dict) -> dict:
    """engine/pf_solve.py's answer, with `off_range` for the request's hand where the node's grid doesn't hold its class."""
    res = S.answer(adv, state)
    cls = class_of(state.get("hole")) if isinstance(state.get("hole"), str) else None
    if res.get("study") != "node" or cls is None or cls in (res.get("grid") or {}).get("cells", {}):
        return res
    try:
        st = {k: v for k, v in state.items() if k != "preflop_solve"}
        spec, _ = S.spec_of(st)
        s = S.held(spec, load=False) if spec is not None else None
        if s is None:
            return res
        from gto.advisor import _norm_actions
        node, _, bets = s.walk(_norm_actions(st.get("preflop"), float(st.get("bb", 1.0))))
        if node is None or node.kind != "dec":
            return res
        res["off_range"] = off_cell(s, node, bets, cls, bool(res.get("rough")))
    except Exception as e:   # noqa: BLE001  (the answer stands without it)
        res["off_range"] = {"cls": cls, "none": f"couldn't be worked out ({type(e).__name__})"}
    return res
