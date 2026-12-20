#!/usr/bin/env python3
"""A preflop hand's value over all 1,755 flops from solves on a few of them (W20, docs/ACCURACY.md section 47).

    heavy python scripts/pf/flop_sample.py build --out FEATURES --workers 4        # once: about 15 CPU minutes, 0.8 GB

A class's share of a flop pot swings by a third of the pot from flop to flop, so a plain mean over 100 flops is 0.03-0.04
of the pot off: 0.2 bb in a single-raised pot, where preflop decisions turn on hundredths. Most of the swing is what the
flop does to the hand, which needs no solve: its equity against the opponent's range there and how that equity is spread
over the runouts. So a regression of the solved shares on those features (`Basis`), fitted to the subset's own solves, is
evaluated on every flop, and the solves only have to give the mean of what it misses (`estimate`):

    value[class] = mean over all 1,755 flops of g(features) + mean over the subset of (solved share - g(features))

That is unbiased for any g (a bad one only leaves more noise); each flop's residual comes from a g fitted without it (by
folds), so the spread of the residuals is an honest standard error.

The features file holds, per flop and combo, the equity against each of the 169 classes (so against any range by one
matrix product) and four numbers on its runouts. Equity reads every fourth runout: it is a feature, and both means use the
same one, so its noise costs nothing but a little precision.
"""
from __future__ import annotations

import argparse
import itertools
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path[:0] = [p for p in (os.path.join(ROOT, "solver"), ROOT) if p not in sys.path]

import numpy as np  # noqa: E402

from gto.cards import ALL_COMBOS, cards_str  # noqa: E402
from gto.pf_classes import CLASS_OF, CLASSES, COMPAT  # noqa: E402

K = len(CLASSES)
STEP = 4                        # every fourth runout
ORDER = np.argsort(CLASS_OF, kind="stable")
STARTS = np.searchsorted(CLASS_OF[ORDER], np.arange(K))
_CA, _CB = np.array([c[0] for c in ALL_COMBOS]), np.array([c[1] for c in ALL_COMBOS])


def flops():
    """Every canonical flop, in representative_flops' order, and how many of the 22,100 each stands for."""
    from gto import flop_library as fl
    fs = fl.representative_flops(10 ** 6)
    n = fl.all_flops()
    return fs, np.array([n[f] for f in fs], float)


def live_mask(flop) -> np.ndarray:
    f = list(flop)
    return ~(np.isin(_CA, f) | np.isin(_CB, f))


def by_class(m: np.ndarray) -> np.ndarray:
    """(1326, 1326) -> (1326, 169): each row summed over the column combos' classes."""
    return np.add.reduceat(m[:, ORDER], STARTS, axis=1)


def meet(flop) -> np.ndarray:
    """(1326, 169): how many live combos of each class each live combo can meet on a flop."""
    live = live_mask(flop)
    has = np.zeros((52, K), np.float32)                                     # live combos of a class with a card
    np.add.at(has, (_CA[live], CLASS_OF[live]), 1)
    np.add.at(has, (_CB[live], CLASS_OF[live]), 1)
    out = np.bincount(CLASS_OF[live], minlength=K).astype(np.float32) - has[_CA] - has[_CB]
    out[np.arange(1326), CLASS_OF] += 1                                     # (itself, taken off with each of its cards)
    out[~live] = 0.0
    return out


def flop_features(flop, step: int = STEP):
    """(1326, 169) equity against each class (0 where none is live) and (1326, 4): over the runouts, the mean strength
    percentile, its mean square, and how often it is over 0.75 and over 0.92."""
    from gto.evaluator import eval_boards
    live = np.nonzero(live_mask(flop))[0]
    n = len(live)
    rest = [c for c in range(52) if c not in set(flop)]
    boards = [list(flop) + list(r) for r in itertools.combinations(rest, 2)][::step]
    S = np.concatenate([eval_boards(boards[k:k + 64], live) for k in range(0, len(boards), 64)])
    ok = S >= 0
    acc = np.zeros((n, n), np.int32)
    st = np.zeros((n, 4))
    for s, o in zip(S, ok):
        w = 2 * (s[:, None] > s[None, :]).view(np.int8) + (s[:, None] == s[None, :]).view(np.int8)
        w = w * (o[:, None] & o[None, :])
        acc += w
        q = np.searchsorted(np.sort(s[o]), s, side="left") / o.sum()
        st += np.stack([q, q * q, q > 0.75, q > 0.92], 1) * o[:, None]
    with np.errstate(all="ignore"):
        both = ok.T.astype(np.float32) @ ok.astype(np.float32)
    st /= np.maximum(ok.sum(0), 1)[:, None]
    comp = COMPAT[np.ix_(live, live)]
    eq = np.where(comp & (both > 0), acc / (2.0 * np.maximum(both, 1)), 0.0)
    full = np.zeros((1326, 1326), np.float32)
    full[np.ix_(live, live)] = eq
    cnt = np.zeros((1326, 1326), np.float32)
    cnt[np.ix_(live, live)] = comp
    C = by_class(cnt)
    E = by_class(full) / np.maximum(C, 1)
    T = np.zeros((1326, 4), np.float32)
    T[live] = st
    return E, T


def _build(job):
    i, flop, path = job
    out = os.path.join(path, f"{i}.npy")
    if not os.path.exists(out):
        E, T = flop_features(flop)
        np.save(out + ".tmp.npy", np.concatenate([E, T], 1).astype(np.float16))
        os.replace(out + ".tmp.npy", out)
    return i


class Features:
    """The features file: `at(i)` gives flop i's (equity by class, runout statistics)."""

    def __init__(self, path: str):
        self.flops, self.count = flops()
        self.index = {f: i for i, f in enumerate(self.flops)}
        self.data = np.load(os.path.join(path, "features.npy"), mmap_mode="r")
        assert self.data.shape == (len(self.flops), 1326, K + 4)

    def at(self, i: int):
        x = np.asarray(self.data[i], dtype=np.float32)
        return x[:, :K], x[:, K:]


class FewFeatures:
    """Features worked out for some flops only (a test's, standing for all of them)."""

    def __init__(self, fl, count=None):
        self.flops = list(fl)
        self.count = np.ones(len(self.flops)) if count is None else np.asarray(count, float)
        self.index = {f: i for i, f in enumerate(self.flops)}
        self.data = [flop_features(f, 12) for f in self.flops]

    def at(self, i):
        return self.data[i]


class Some:
    """The first n flops of another's features (to time a pass over them)."""

    def __init__(self, feat, n: int):
        self.flops, self.count, self.at = feat.flops[:n], feat.count[:n], feat.at
        self.index = {f: i for i, f in enumerate(self.flops)}


KNOTS = (0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.96)


def texture(flop) -> np.ndarray:
    """Two-tone, monotone, paired, high card (0 to 1)."""
    s, r = [c % 4 for c in flop], [c // 4 for c in flop]
    k = len(set(s))
    return np.array([k == 2, k == 1, len(set(r)) < 3, max(r) / 12.0], float)


def basis(x: np.ndarray, st: np.ndarray, adv: float, tex: np.ndarray) -> np.ndarray:
    """(n, B) regressors: equity against the range (piecewise linear), its spread over the runouts, the whole range's
    equity on the flop (`adv`) and the flop's texture, with the products that matter."""
    h = [np.maximum(x - k, 0) for k in KNOTS]
    one = np.ones_like(x)
    cols = [one, x] + h
    for j in range(st.shape[1]):
        cols += [st[:, j], st[:, j] * x]
    cols += [st[:, 1] * st[:, 0], st[:, 3] * st[:, 3], st[:, 3] * h[6]]
    cols += [adv * one, adv * x, adv * h[4], adv * h[7]]
    for t in tex:
        cols += [t * one, t * x, t * h[6]]
    return np.stack(cols, 1)


def _parts(feat, i, ranges, own):
    """Flop i for several pairs: what each combo can meet (1326, J), its equity against it, its runout statistics, each
    pair's range advantage, the texture and the live combos."""
    E, st = feat.at(i)
    f = feat.flops[i]
    C = meet(f)
    with np.errstate(all="ignore"):
        mass = C @ ranges.T
        x = (E * C) @ ranges.T / np.maximum(mass, 1e-12)
    w = own[:, CLASS_OF].T * mass
    adv = (w * x).sum(0) / np.maximum(w.sum(0), 1e-300)
    return mass, x, st, adv, texture(f), live_mask(f)


def moments(feat, sample, shares, ranges, own, fold, folds: int):
    """What the regression needs of the solved flops: (XtX (J, folds, B, B), Xty (J, folds, B), plain, den (J, F, K)), the
    last two each class's summed weight times share and weight on each flop. `fold` (F,): each flop's fold."""
    J, F = len(ranges), len(sample)
    ranges, own = np.asarray(ranges, float), np.asarray(own, float)
    XtX, plain, den = None, np.zeros((J, F, K)), np.zeros((J, F, K))
    for k, f in enumerate(sample):
        mass, x, st, adv, tex, live = _parts(feat, feat.index[tuple(f)], ranges, own)
        for j in range(J):
            X = basis(x[live, j], st[live], adv[j], tex)
            y, m = np.asarray(shares[j][k], float)[live], mass[live, j]
            W = m / max(m.mean(), 1e-300)
            if XtX is None:
                B = X.shape[1]
                XtX, Xty = np.zeros((J, folds, B, B)), np.zeros((J, folds, B))
            with np.errstate(all="ignore"):
                XtX[j, fold[k]] += (X * W[:, None]).T @ X
                Xty[j, fold[k]] += (X * W[:, None]).T @ y
            plain[j, k] = np.bincount(CLASS_OF[live], weights=m * y, minlength=K)
            den[j, k] = np.bincount(CLASS_OF[live], weights=m, minlength=K)
    return XtX, Xty, plain, den


def coefficients(XtX, Xty, out: bool, ridge: float = 1e-3, prior=None) -> np.ndarray:
    """(J, folds, B): the regression each fold's residuals are taken from, fitted on the other folds (`out`; else on all).
    `prior`: (XtX, Xty) of the same shapes already without the fold, added to it."""
    J, folds, B = Xty.shape
    coef = np.zeros((J, folds, B))
    for j in range(J):
        for q in range(folds):
            A = XtX[j].sum(0) - (XtX[j, q] if out else 0)
            b = Xty[j].sum(0) - (Xty[j, q] if out else 0)
            if prior is not None:
                A, b = A + prior[0][j, q], b + prior[1][j, q]
            coef[j, q] = np.linalg.solve(A + ridge * np.diag(np.maximum(np.diag(A), 1e-9)), b)
    return coef


def finish(feat, sample, coef, plain, den, ranges, own, fold):
    """estimate's answer from the coefficients and moments' sums."""
    J, F, folds = len(ranges), len(sample), coef.shape[1]
    ranges, own = np.asarray(ranges, float), np.asarray(own, float)
    at = {feat.index[tuple(f)]: k for k, f in enumerate(sample)}
    num, G, D = np.zeros((J, F, K)), np.zeros((J, folds, K)), np.zeros((J, K))
    for i, n in enumerate(feat.count):                                      # the regression over every flop
        mass, x, st, adv, tex, live = _parts(feat, i, ranges, own)
        cl, k = CLASS_OF[live], at.get(i)
        for j in range(J):
            m = mass[live, j]
            with np.errstate(all="ignore"):
                p = basis(x[live, j], st[live], adv[j], tex) @ coef[j].T    # (live, folds)
            for q in range(folds):
                G[j, q] += np.bincount(cl, weights=n * m * p[:, q], minlength=K)
            D[j] += np.bincount(cl, weights=n * m, minlength=K)
            if k is not None:
                num[j, k] = plain[j, k] - np.bincount(cl, weights=m * p[:, fold[k]], minlength=K)
    share = np.bincount(fold, minlength=folds) / F
    G = np.einsum("q,jqk->jk", share, G) / np.maximum(D, 1e-300)
    tot = np.maximum(den.sum(1), 1e-300)
    r = num.sum(1) / tot
    resid = (num - r[:, None] * den) / tot[:, None]
    pl = plain.sum(1) / tot
    raw = (plain - pl[:, None] * den) / tot[:, None]
    c = F / max(F - 1, 1)
    sd = np.stack([np.sqrt(np.median(F * c * (z ** 2).sum(1), axis=1)) for z in (raw, resid)], 1)
    return {"value": G + r, "se": np.sqrt(c * (resid ** 2).sum(1)), "plain": pl, "resid": resid, "sd": sd}


def estimate(feat, sample, shares, ranges, own, folds: int = 4, ridge: float = 1e-3):
    """Class values over all flops for several (spot, player) pairs at once.

    sample: the solved flops (as feat.flops has them); shares: (J, F, 1326), each solved combo's pot share on each flop (any
    number on dead combos); ranges: (J, 169), the opponent's range each was solved against, and own: (J, 169), the
    player's own (the flop's range advantage). Returns per pair j: `value` (J, K), `se` (J, K), `plain` (J, K) the
    subset's mean without the regression, `resid` (J, F, K), each flop's contribution to value's second term, and `sd`,
    (J, 2) the typical swing of a class's share from flop to flop before and after the regression."""
    fold = np.arange(len(sample)) % folds
    XtX, Xty, plain, den = moments(feat, sample, shares, ranges, own, fold, folds)
    return finish(feat, sample, coefficients(XtX, Xty, len(sample) > folds, ridge), plain, den, ranges, own, fold)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("--out", required=True)
    b.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    import multiprocessing as mp
    final = os.path.join(a.out, "features.npy")
    if os.path.exists(final):
        return
    tmp = os.path.join(a.out, "parts")
    os.makedirs(tmp, exist_ok=True)
    fs, _ = flops()
    with mp.get_context("spawn").Pool(a.workers) as pool:
        for n, _ in enumerate(pool.imap_unordered(_build, [(i, f, tmp) for i, f in enumerate(fs)], chunksize=8), 1):
            if n % 200 == 0:
                print(f"{n}/{len(fs)} flops ({cards_str(fs[n - 1])})", flush=True)
    out = np.lib.format.open_memmap(final + ".tmp.npy", mode="w+", dtype=np.float16, shape=(len(fs), 1326, K + 4))
    for i in range(len(fs)):
        out[i] = np.load(os.path.join(tmp, f"{i}.npy"))
    out.flush()
    del out
    os.replace(final + ".tmp.npy", final)
    for i in range(len(fs)):
        os.remove(os.path.join(tmp, f"{i}.npy"))
    os.rmdir(tmp)
    print(f"wrote {final}")


if __name__ == "__main__":
    main()
