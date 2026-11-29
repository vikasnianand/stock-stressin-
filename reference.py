"""
Independent check of the engine. Recomputes everything with numpy/pandas straight from prices.js and writes
reference.json. test.js then checks that risk.js gives the same numbers.

Three cases: a US-only portfolio in US$ (no conversion), and a mixed US + Singapore portfolio shown in S$ and in US$
(this checks the currency conversion). It uses its own Python copy of the random number generator (mulberry32), so a
match also proves the sampling steps are the same, not just the arithmetic.
"""
import json
import numpy as np

SEED, PATHS, DAYS, BLOCK = 20261124, 400, 252, 10
CASES = {
    "usd_us_only": ({"NVDA": 4000.0, "AAPL": 3000.0, "JPM": 2000.0, "GLD": 1000.0}, "USD"),
    "sgd_mixed": ({"AAPL": 3000.0, "D05.SI": 2000.0, "ES3.SI": 1000.0}, "SGD"),
    "usd_mixed": ({"AAPL": 3000.0, "D05.SI": 2000.0, "ES3.SI": 1000.0}, "USD"),
}
MOOD_CASES = {      # same stocks, but chunks may only start on calm (0) or stormy (1) days
    "sgd_mixed_calm": ({"AAPL": 3000.0, "D05.SI": 2000.0, "ES3.SI": 1000.0}, "SGD", 0),
    "sgd_mixed_stormy": ({"AAPL": 3000.0, "D05.SI": 2000.0, "ES3.SI": 1000.0}, "SGD", 1),
    "usd_us_stormy": ({"NVDA": 4000.0, "AAPL": 3000.0, "JPM": 2000.0, "GLD": 1000.0}, "USD", 1),
}
CLUSTER_PF = ["AAPL", "MSFT", "JPM", "BAC", "GS", "QQQ", "GLD", "D05.SI", "ES3.SI"]
M = 0xFFFFFFFF


def mulberry32(seed):
    a = seed & M
    def rnd():
        nonlocal a
        a = (a + 0x6D2B79F5) & M
        t = ((a ^ (a >> 15)) * (1 | a)) & M
        t = (((t + (((t ^ (t >> 7)) * (61 | t)) & M)) & M) ^ t)
        return ((t ^ (t >> 14)) & M) / 4294967296
    return rnd


P = json.loads(open("prices.js").read()[len("window.PRICES = "):-2])
FX = np.array([np.nan if x is None else x / 1e4 for x in P["fx"]["USDSGD"]["r"]])


def series(t, home):
    r = np.array([np.nan if x is None else x / 1e4 for x in P["t"][t]["r"]])
    c = P["t"][t]["c"]
    if c == "USD" and home == "SGD": return (1 + r) * (1 + FX) - 1       # US stock, thinking in S$
    if c == "SGD" and home == "USD": return (1 + r) / (1 + FX) - 1       # Singapore stock, thinking in US$
    return r


def run_case(portfolio, home, mood=None):
    names = list(portfolio) + ["SPY"]
    df = np.array([series(t, home) for t in names]).T
    keep = ~np.isnan(df).any(axis=1)
    R, dates = df[keep], np.array(P["dates"])[keep]
    gidx = np.where(keep)[0]
    LAB = np.array(P["reg"]["lab"])
    row_reg = np.array([LAB[i - 1] if i >= 1 else -1 for i in gidx])          # mood going INTO each row (the day before)
    N = len(R); amounts = np.array(list(portfolio.values())); k = len(amounts); start = amounts.sum()
    rng = mulberry32(SEED)
    idx = np.zeros((PATHS, DAYS), dtype=int)
    starts = np.where(row_reg[: N - BLOCK + 1] == mood)[0] if mood is not None else None
    for p in range(PATHS):
        pos = 0
        while pos < DAYS:
            s = int(starts[int(np.floor(rng() * len(starts)))]) if starts is not None else int(np.floor(rng() * (N - BLOCK + 1)))
            for j in range(BLOCK):
                if pos >= DAYS: break
                idx[p, pos] = s + j; pos += 1

    def paths(cols, amts):
        growth = np.cumprod(1 + R[idx][:, :, cols], axis=1)
        val = (growth * amts).sum(axis=2)
        return np.concatenate([np.full((PATHS, 1), amts.sum()), val], axis=1)

    def dd(x):
        peak = np.maximum.accumulate(x, axis=1)
        return ((peak - x) / peak).max(axis=1)

    def stats(x, d):
        e = x[:, -1]
        return {"p10": float(np.percentile(e, 10)), "p50": float(np.percentile(e, 50)), "p90": float(np.percentile(e, 90)),
                "probLoss": float((e < start).mean()), "ddMedian": float(np.percentile(d, 50)), "ddBad": float(np.percentile(d, 90))}

    tot, ben = paths(list(range(k)), amounts), paths([k], np.array([start]))
    dmine, dben = dd(tot), dd(ben)
    H = R[:, :k]
    lg = np.vstack([np.zeros(k), np.cumsum(np.log1p(H), axis=0)])
    wins = (np.exp(lg[DAYS:] - lg[:-DAYS]) * amounts).sum(axis=1) / start - 1
    cov = np.cov(H.T, ddof=1); w = amounts / start; s2 = float(w @ cov @ w)
    pk = np.maximum.accumulate(tot, axis=1)
    hit20 = [int(np.argmax(row >= 0.20 - 1e-12)) + 1 if (row >= 0.20 - 1e-12).any() else -1 for row in ((pk - tot) / pk)[:, 1:]]
    d = np.diff(tot, axis=1) / tot[:, :-1]
    swing = float(np.sqrt(d.var(ddof=1) * 252))
    return {"home": home, "N": int(N), "start": float(start), "swing": swing, "nStarts": None if starts is None else int(len(starts)), "mine": stats(tot, dmine), "bench": stats(ben, dben),
            "panic20": float((dmine >= 0.20 - 1e-12).mean()), "panic10": float((dmine >= 0.10 - 1e-12).mean()),
            "worstEnd": float(tot[:, -1].min()), "worstPath": int(tot[:, -1].argmin()), "hit20": hit20[:60],
            "hist": {"windows": int(len(wins)), "worst": float(wins.min()), "worstStart": str(dates[int(wins.argmin())]), "best": float(wins.max()),
                     "median": float(np.median(wins)), "shareLoss": float((wins < 0).mean())},
            "risk": {"annVol": float(np.sqrt(s2 * 252)), "items": [{"ticker": t, "money": float(w[i]), "risk": float(w[i] * (cov @ w)[i] / s2)} for i, t in enumerate(portfolio)]},
            "firstPaths": [float(x) for x in tot[0, [0, 1, 10, 100, 252]]]}


out = {"cases": {}}
for name, (pf, home) in CASES.items():
    out["cases"][name] = run_case(pf, home)
    c = out["cases"][name]
    print(f"{name:12s} N={c['N']} | rough/typical/great: {[round(c['mine'][q]) for q in ('p10','p50','p90')]} | index rough: {round(c['bench']['p10'])} | worst of all: {round(c['worstEnd'])}")
for name, (pf, home, mood) in MOOD_CASES.items():
    out["cases"][name] = run_case(pf, home, mood)
    c = out["cases"][name]
    print(f"{name:18s} starts={c['nStarts']} | rough/typical/great: {[round(c['mine'][q]) for q in ('p10','p50','p90')]} | swing {c['swing']:.3f}")

# same-bet finder: scipy's average-linkage clustering, cut where the average correlation falls below the threshold
from scipy.cluster.hierarchy import linkage, fcluster
from scipy.spatial.distance import squareform
out["clusters"] = {}
for home in ("SGD",):
    df = np.array([series(t, home) for t in CLUSTER_PF]).T
    H = df[~np.isnan(df).any(axis=1)]
    C = np.corrcoef(H.T)
    for thr in (0.5, 0.6):
        Z = linkage(squareform(1 - C, checks=False), method="average")
        lab = fcluster(Z, t=1 - thr, criterion="distance")
        groups = {}
        for i, l in enumerate(lab): groups.setdefault(int(l), []).append(CLUSTER_PF[i])
        res = []
        for g in groups.values():
            ii = [CLUSTER_PF.index(t) for t in g]
            pairs = [C[a, b] for x, a in enumerate(ii) for b in ii[x + 1:]]
            res.append({"tickers": sorted(g), "avgCorr": float(np.mean(pairs)) if pairs else 1.0})
        out["clusters"][str(thr)] = sorted(res, key=lambda x: x["tickers"])
        print("clusters", thr, [(g["tickers"], round(g["avgCorr"], 2)) for g in res if len(g["tickers"]) > 1])
json.dump(out, open("reference.json", "w"), indent=1)
