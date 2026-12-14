"""The bounty model measured (docs/ACCURACY.md 43.3): upstream gto/icm.py's proportional model against a model of who
actually busts whom, on the stored bounty spots.

The proportional model (icm.Model._bounty_money) gives each player the bounty money still in play (P: every head, or a
mystery's envelopes left) in proportion to its chips, s_i / T x P, and a bust its cash (KO all, PKO half, mystery an
envelope). That is exact when whoever busts a player is drawn in proportion to chips: then every unit on any head is
worth s_i / T to player i, so it doesn't matter whose head the money is on, and a PKO's half added to the winner's head
is worth the winner's chip share of it, as the model has it. The question is how far real elimination odds are from
that. Here they are modelled by a tournament's dynamics played out (Monte Carlo): two of the players left, drawn at
random, play a fair all-in for the smaller stack ("allin"), or a fair bet of a tenth of the average stack ("small",
for the start states only: thousands of steps), until one is left (the other tables' players at stacks drawn around
their average, gamma(2), a draw a game); each bust pays by the format's own rules (KO the
whole head, PKO half in cash and half onto the winner's head, mystery an envelope of the average left), and the winner
collects its own head. Under both dynamics a player's chance of winning is its chip share (a fair game's stacks are a
martingale), as the proportional model's; what differs is who busts whom, and so whose head is worth what to whom.

    .venv/bin/python scripts/pf_icm/bounty_models.py start [NAME...] [--sims 4000] [--small]
                    # each spot's start state (no names: a sample of the bounty set, 128 spots)
    .venv/bin/python scripts/pf_icm/bounty_models.py solve NAME... [--sims 2000] [--iters 1500]
                    # each spot solved twice, the terminals' bounty money by each model; the strategies compared

`start`: each seat's future bounty money by each model, as a share of the pool, and the difference as a share of the
seat's whole equity (prizes and bounties). `solve`: the same game with its terminals' bounty money by the dynamics
(each distinct stack-and-heads state after a hand played out `--sims` times, common random numbers across states), then
the strategy distance (the reach-weighted share of each decision's mix that moves) and the proportional strategy's EV
loss in the dynamics' game (what each seat gains by best-responding to it there, less the dynamics' own solve's).
Over a minute of CPU: run it under `heavy` on the mini.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "solver"))
sys.path.insert(0, str(ROOT))

EPS = 1e-9
MAX_STEPS = 200_000


# ----------------------------------------------------------------------------- the dynamics
def future_money(S0: np.ndarray, H0: np.ndarray, fmt: str, envelope: float, left: np.ndarray, sims: int,
                 seed: int = 1, unit: float = 0.0, se: bool = False, spread: int = 0):
    """Each player's bounty money still to come (B, n), from states S0 (B, n) chips (0: out) and H0 (B, n) heads (KO,
    PKO; mystery: unused), `left` (B,) mystery envelopes left, each state played out `sims` times: a random pair of the
    players left plays a fair all-in for the smaller stack (unit 0) or a fair bet of `unit` chips (the smaller stack at
    most). Common random numbers: every state draws the same numbers. `se`: the standard errors too. `spread`: the last
    `spread` players (the other tables', given at their average) get stacks drawn around it, gamma(2) scaled to the
    same total, a draw a game: identical stacks would make every win against them a knockout or none at all."""
    B, n = S0.shape
    rng = np.random.default_rng(seed)
    s = np.repeat(S0.astype(float), sims, axis=0)
    if spread:
        g = np.random.default_rng(seed + 1000).gamma(2.0, size=(sims, spread))
        s[:, n - spread:] *= np.tile(g / g.mean(1, keepdims=True), (B, 1))
    h = np.repeat(H0.astype(float), sims, axis=0)
    env = np.repeat(np.asarray(left, dtype=float), sims)
    money = np.zeros_like(s)
    alive = s > EPS
    rows = np.arange(len(s))
    for _ in range(MAX_STEPS):
        live = alive.sum(1) >= 2
        if not live.any():
            break
        u = np.tile(rng.random((sims, n)), (B, 1))
        coin = np.tile(rng.random(sims) < 0.5, B)
        u = np.where(alive, u, -1.0)
        i = u.argmax(1)
        u[rows, i] = -1.0
        j = u.argmax(1)
        stake = np.minimum(s[rows, i], s[rows, j])
        if unit > 0:
            stake = np.minimum(stake, unit)
        stake = np.where(live, stake, 0.0)
        w = np.where(coin, i, j)
        lo = np.where(coin, j, i)
        s[rows, w] += stake
        s[rows, lo] -= stake
        bust = live & (s[rows, lo] <= EPS)
        if bust.any():
            r, wb, lb = rows[bust], w[bust], lo[bust]
            if fmt == "ko":
                money[r, wb] += h[r, lb]
            elif fmt == "pko":
                money[r, wb] += h[r, lb] / 2
                h[r, wb] += h[r, lb] / 2
            else:
                take = env[r] > 0.5
                money[r[take], wb[take]] += envelope
                env[r[take]] -= 1
            h[r, lb] = 0.0
            s[r, lb] = 0.0
            alive[r, lb] = False
    else:
        raise RuntimeError("the dynamics didn't finish")
    if fmt in ("ko", "pko"):
        money += h * alive          # (the winner collects its own head)
    money = money.reshape(B, sims, n)
    if se:
        return money.mean(1), money.std(1) / np.sqrt(sims)
    return money.mean(1)


# ----------------------------------------------------------------------------- a spot's players
class Spot:
    """A stored bounty spot: its game's spec and prize model, and every player left (the table's seats, then the other
    tables' players, each with their average stack and bounty) with their chips and heads."""

    def __init__(self, name: str):
        from engine import pf_icm_stored as ST
        from engine import pf_icm_study as IS
        from gto.advisor import Advisor
        self.name = name
        self.stage = next(s for s in ST.ALL if s[0] == name)
        self.req = ST.request(self.stage)
        spec, why = IS.spec_of(Advisor(), {**self.req, "bb": 1.0, "street": "preflop", "board": ""})
        if spec is None:
            raise SystemExit(f"{name}: {why}")
        self.spec = spec
        self.m = spec.model
        b = self.m.bounty
        self.fmt = b.fmt
        self.seats = list(self.m.seats)
        self.n = len(self.seats)
        fld = self.req.get("field")
        self.others = int(fld["players"]) if fld else 0
        other_chips = fld["chips"] / fld["players"] if fld else 0.0
        self.S0 = np.array([self.m.stacks[p] for p in self.seats] + [other_chips] * self.others)
        if self.fmt == "mystery":
            self.envelope = float(b.envelope)
            self.H0 = np.zeros(len(self.S0))
            self.left0 = int(round(self.m.bounty_pool / self.envelope))
        else:
            self.envelope = 0.0
            avg = b.field if b.field is not None else float(np.mean([self.m.bounties[p] for p in self.seats]))
            self.H0 = np.array([self.m.bounties[p] for p in self.seats] + [avg] * self.others)
            self.left0 = 0
        self.P, self.T = self.m.bounty_pool, self.m.chips_real

    def proportional(self) -> np.ndarray:
        return self.S0 * self.P / self.T

    def dynamics(self, sims: int, unit: float = 0.0, seed: int = 1):
        """(each player's future bounty money, its standard error)"""
        m, e = future_money(self.S0[None], self.H0[None], self.fmt, self.envelope, np.array([self.left0]), sims,
                            seed=seed, unit=unit, se=True, spread=self.others)
        return m[0], e[0]


def start(names, sims: int, small: bool) -> list:
    """Each spot's start state by both models (and the small-bet dynamics where asked and the field is small)."""
    out = []
    for nm in names:
        sp = Spot(nm)
        t0 = time.time()
        n_all = len(sp.S0)
        k = sims if n_all <= 20 else max(200, sims * 20 // n_all)
        prop = sp.proportional()
        dyn, se = sp.dynamics(k)
        row = {"name": nm, "format": sp.fmt, "players": sp.n, "others": sp.others, "pool": sp.P, "sims": k,
               "prop": [round(float(x), 4) for x in prop[:sp.n]], "allin": [round(float(x), 4) for x in dyn[:sp.n]]}
        # a seat's whole equity (its prizes and its bounty money, proportional), for the difference's size
        eq = np.array([sp.m.base[p] for p in sp.seats]) + prop[:sp.n]
        row["allin_pool_pct"] = round(float(np.max(np.abs(dyn[:sp.n] - prop[:sp.n])) / sp.P * 100), 3)
        row["allin_equity_pct"] = round(float(np.max(np.abs(dyn[:sp.n] - prop[:sp.n]) / eq) * 100), 3)
        row["allin_se_pool_pct"] = round(float(np.max(se[:sp.n]) / sp.P * 100), 3)
        row["allin_se_equity_pct"] = round(float(np.max(se[:sp.n] / eq) * 100), 3)
        if small and n_all <= 20:
            unit = float(np.mean(sp.S0)) / 10
            sm, _ = sp.dynamics(k, unit=unit)
            row["small"] = [round(float(x), 4) for x in sm[:sp.n]]
            row["small_pool_pct"] = round(float(np.max(np.abs(sm[:sp.n] - prop[:sp.n])) / sp.P * 100), 3)
            row["small_equity_pct"] = round(float(np.max(np.abs(sm[:sp.n] - prop[:sp.n]) / eq) * 100), 3)
        # (the money still to come, summed, is the pool exactly: a check on the rules played)
        row["sum_err_pct"] = round(float(abs(dyn.sum() - sp.P) / sp.P * 100), 6)
        row["seconds"] = round(time.time() - t0, 1)
        print(json.dumps(row), flush=True)
        out.append(row)
    return out


# ----------------------------------------------------------------------------- the game re-solved
def dynamics_payoff(sp: Spot, sims: int, seed: int = 1):
    """engine/pf_icm.Prizes with each outcome's bounty money by the dynamics: the proportional model's continuation
    (each seat's chips over the chips in play, times the pool after the hand's cash) taken out of Prizes' values and the
    dynamics' put in (each distinct state after the hand: the stacks, the heads as the busts leave them, the envelopes
    left), the cash each bust pays as before, all in Prizes' chip equivalents (bounty_k)."""
    from engine import pf_icm as I

    class Dyn(I.Prizes):
        def values(self, puts, wons, kos):
            base = super().values(puts, wons, kos)
            m, n, k = sp.m, sp.n, sp.m.bounty_k
            R = len(puts)
            end = np.maximum(self.stacks[None, :] - puts + wons, 0.0)
            S = np.concatenate([end, np.broadcast_to(sp.S0[n:], (R, len(sp.S0) - n))], axis=1)
            H = np.repeat(sp.H0[None], R, axis=0)
            paid = np.zeros(R)
            left = np.full(R, sp.left0)
            for r, ko in enumerate(kos):
                for b, w in ko:
                    paid[r] += m.cash[sp.seats[b]]
                    if sp.fmt == "pko":
                        H[r, w] += sp.H0[b] / 2
                    H[r, b] = 0.0
                    left[r] -= 1
            prop_end = end * (sp.P - paid)[:, None] / sp.T
            prop_start = sp.S0[None, :n] * sp.P / sp.T
            # the distinct states, played out once each
            key = np.concatenate([np.round(S, 6), np.round(H, 6), left[:, None]], axis=1)
            uniq, inv = np.unique(key, axis=0, return_inverse=True)
            inv = inv.reshape(-1)
            Us, Uh, Ul = uniq[:, :S.shape[1]], uniq[:, S.shape[1]:2 * S.shape[1]], uniq[:, -1]
            cont = np.zeros((len(uniq), S.shape[1]))
            batch = max(1, 200_000 // (sims * S.shape[1]))
            for a in range(0, len(uniq), batch):
                cont[a:a + batch] = future_money(Us[a:a + batch], Uh[a:a + batch], sp.fmt, sp.envelope,
                                                 Ul[a:a + batch], sims, seed=seed, spread=sp.others)
            c0 = future_money(sp.S0[None], sp.H0[None], sp.fmt, sp.envelope, np.array([sp.left0]), sims, seed=seed,
                              spread=sp.others)[0]
            alt_end = cont[inv][:, :n]
            alt_start = c0[None, :n]
            self.states = len(uniq)
            return base + k * ((alt_end - alt_start) - (prop_end - prop_start))

    return Dyn(sp.m, sp.seats)


def strategy_distance(g_ref, g_alt) -> dict:
    """How far the two games' average strategies are apart: at each decision, the share of the mix that moves (total
    variation, per class, weighted by the acting seat's reach in the reference and the classes' prior), averaged over
    the decisions by that weight; and the biggest move at a decision reached by at least 1% of the hands."""
    sr, sa = g_ref.average(), g_alt.average()
    reach = g_ref.reach()
    tot = wsum = 0.0
    worst = (0.0, "")
    for d, node in enumerate(g_ref.dec):
        p = g_ref.player[d]
        w = reach[node, p]                                    # (K,): prior times the seat's own reach
        tv = 0.5 * np.abs(sr[d] - sa[d]).sum(0)               # (K,)
        tot += float((w * tv).sum())
        wsum += float(w.sum())
        if w.sum() > 0.01:
            m = float((w * tv).sum() / w.sum())
            if m > worst[0]:
                line = getattr(g_ref.nodes_all[node], "line", ()) or ()
                said = ", ".join(" ".join(str(x) for x in step[:2]) for step in line) or "first in"
                worst = (m, f"{g_ref.positions[p]} after {said}")
    return {"tv": tot / max(wsum, 1e-12), "worst_tv": worst[0], "worst_at": worst[1]}


def _dyn_game(sp: Spot, sims: int, seed: int, iters: int):
    """The spot's game, the same tree and flop model, its terminals priced by the dynamics (this seed's numbers), solved."""
    from engine import pf_icm as I
    from gto import pf_study as PS
    g = I.game(sp.spec.positions(), list(sp.spec.stacks), list(sp.spec.antes), icm_model=None, cold4=sp.spec.cold4)
    g.payoff = dynamics_payoff(sp, sims, seed=seed)
    g._prep_terminals()
    g.avg_power = PS.AVG_POWER
    for t in range(1, iters + 1):
        g.iterate(t)
    return g


def _loss(g_game, g_strategy) -> list:
    """What each seat gains in g_game by best-responding to g_strategy's average strategy, bb a hand."""
    keep = g_game.ssum
    g_game.ssum = g_strategy.ssum.copy()
    try:
        return g_game.exploitability(per_seat=True)
    finally:
        g_game.ssum = keep


def resolve(name: str, sims: int, iters: int) -> dict:
    """The spot solved by the proportional model and by the dynamics (two seeds: the second gives the Monte Carlo's own
    noise floor, the same comparison between two draws of the same model)."""
    from gto import pf_study as PS
    sp = Spot(name)
    t0 = time.time()
    g = sp.spec.game()
    g.avg_power = PS.AVG_POWER
    for t in range(1, iters + 1):
        g.iterate(t)
    t1 = time.time()
    g2 = _dyn_game(sp, sims, 1, iters)
    t2 = time.time()
    g3 = _dyn_game(sp, sims, 2, iters)
    n = sp.n
    e_ref, e_alt, e_alt2 = (x.exploitability(per_seat=True) for x in (g, g2, g3))
    loss = _loss(g2, g)              # the proportional strategy played in the dynamics' game
    noise = _loss(g2, g3)            # the other seed's dynamics strategy played there
    d, dn = strategy_distance(g, g2), strategy_distance(g3, g2)
    mbb = lambda xs: round(1000 * sum(xs) / n, 3)  # noqa: E731
    row = {"name": name, "format": sp.fmt, "players": n, "nodes": g.N, "states": g2.payoff.states, "sims": sims,
           "iters": iters, "mbb_prop": mbb(e_ref), "mbb_dyn": mbb(e_alt), "mbb_dyn2": mbb(e_alt2),
           "loss_mbb": round(mbb(loss) - mbb(e_alt), 3),
           "loss_mbb_seats": [round(1000 * (a - b), 3) for a, b in zip(loss, e_alt)],
           "noise_loss_mbb": round(mbb(noise) - mbb(e_alt), 3),
           "tv_pct": round(100 * d["tv"], 2), "worst_tv_pct": round(100 * d["worst_tv"], 2), "worst_at": d["worst_at"],
           "noise_tv_pct": round(100 * dn["tv"], 2), "noise_worst_tv_pct": round(100 * dn["worst_tv"], 2),
           "seconds": {"solve": round(t1 - t0, 1), "dynamics": round(t2 - t1, 1), "total": round(time.time() - t0, 1)}}
    print(json.dumps(row), flush=True)
    return row


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["start", "solve"])
    ap.add_argument("names", nargs="*")
    ap.add_argument("--sims", type=int, default=4000)
    ap.add_argument("--iters", type=int, default=1500)
    ap.add_argument("--small", action="store_true", help="start: the small-bet dynamics too")
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    import gto.native  # noqa: F401  (BLAS held to one thread)
    if a.what == "start":
        from engine import pf_icm_stored as ST
        # (no names: the bounty set's first 36, its unequal heads and mystery spots, and every fourth of its wide PKO grid)
        names = a.names or [s[0] for s in ST.BOUNTY_ORIGINAL + ST.BOUNTY_HEADS + ST.MYSTERY_SET + ST.BOUNTY_WIDE[::4]]
        rows = start(names, a.sims, a.small)
    else:
        rows = [resolve(nm, a.sims, a.iters) for nm in a.names]
    if a.out:
        Path(a.out).write_text("".join(json.dumps(r) + "\n" for r in rows))


if __name__ == "__main__":
    main()
