/*
  The Sleep Test: the engine. Plain JavaScript, runs in the browser and in Node (for the tests).

  Idea: take the stocks you hold and replay the past. Each simulated year is built from random 10-day chunks of
  real history, with every stock taken from the SAME days, so stocks that crash together in history crash
  together in the simulation. Do that 2,000 times and look at the spread of results.

  Assumes you buy and hold (no selling, no topping up) for the year.
*/
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RoughYear = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const DEF = { days: 252, block: 10, paths: 2000, seed: 20261124, minDays: 250, goodDays: 750, bench: "SPY", home: null };
  const SYM = { SGD: "S$", USD: "US$" };

  // Small seeded random number generator, so the same inputs always give the same result.
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function normTicker(s) {
    s = String(s == null ? "" : s).trim().toUpperCase().replace(/\s+/g, "");
    return /\.SI$/.test(s) ? s : s.replace(/\./g, "-");     // BRK.B -> BRK-B, but keep D05.SI
  }

  // ---- currency. Prices are in each stock's own currency (USD, or SGD for .SI). To show a portfolio in `home`
  // (SGD or USD) the stock's daily return is combined with the USD/SGD exchange-rate change, so a falling US
  // dollar counts as a loss for someone who thinks in S$. fx[i] = daily % change of "S$ per US$".
  function retIn(data, t, home) {
    const a = data.ret[t];
    if (!home || !data.fx) return a;
    const c = data.ccy[t], up = c === "USD" && home === "SGD", down = c === "SGD" && home === "USD";
    if (!up && !down) return a;
    const key = t + "|" + home; if (data._adj[key]) return data._adj[key];
    const out = new Float64Array(a.length), fx = data.fx;
    for (let i = 0; i < a.length; i++) { const r = a[i], f = fx[i]; out[i] = (r === r && f === f) ? (up ? (1 + r) * (1 + f) - 1 : (1 + r) / (1 + f) - 1) : NaN; }
    return (data._adj[key] = out);
  }
  // A price level in the stock's own currency -> `home`, using the latest exchange rate.
  function toHome(data, t, v, home) {
    if (!home || !data.fxLast) return v;
    const c = data.ccy[t];
    return c === "USD" && home === "SGD" ? v * data.fxLast : c === "SGD" && home === "USD" ? v / data.fxLast : v;
  }

  // PRICES (from prices.js) -> arrays of daily returns, NaN where a stock had no price yet.
  function load(P) {
    const ret = {}, names = {}, last = {}, info = {}, ccy = {}, list = [];
    for (const t of Object.keys(P.t)) {
      const src = P.t[t].r, a = new Float64Array(src.length);
      for (let i = 0; i < src.length; i++) a[i] = src[i] == null ? NaN : src[i] / 1e4;
      ret[t] = a; names[t] = P.t[t].n; last[t] = P.t[t].last; info[t] = { s: P.t[t].s || "", d: P.t[t].i || "" }; ccy[t] = P.t[t].c || "USD"; list.push({ t, n: P.t[t].n });
    }
    list.sort((x, y) => x.t.localeCompare(y.t));
    let fx = null, fxLast = null;
    if (P.fx && P.fx.USDSGD) { fx = new Float64Array(P.fx.USDSGD.r.length); P.fx.USDSGD.r.forEach((v, i) => { fx[i] = v == null ? NaN : v / 1e4; }); fxLast = P.fx.USDSGD.last; }
    let reg = null;
    if (P.reg && Array.isArray(P.reg.lab) && P.reg.lab.length === P.dates.length) reg = { lab: Int8Array.from(P.reg.lab), now: P.reg.now, share: P.reg.share, nextVol: P.reg.nextVol, days: P.reg.days, names: P.reg.names || ["calm", "stormy"] };
    return { asof: P.asof, demo: !!P.demo, dates: P.dates, ret, names, last, info, ccy, fx, fxLast, reg, list, _adj: {} };
  }

  // Same method numpy uses by default (linear between the two nearest values).
  function quantile(sorted, p) {
    const h = (sorted.length - 1) * p, lo = Math.floor(h), hi = Math.min(lo + 1, sorted.length - 1);
    return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
  }
  const sortedCopy = a => Float64Array.from(a).sort();

  // holdings: [{ticker, amount}] -> the rows of history all these stocks share.
  function prepare(data, holdings, opts) {
    const o = Object.assign({}, DEF, opts);
    const amt = new Map(), unknown = [];
    for (const h of holdings || []) {
      const t = normTicker(h.ticker), a = Number(h.amount);
      if (!t && !(a > 0)) continue;
      if (!t || !(a > 0)) return { status: "error", message: "Each stock needs a ticker and an amount above zero." };
      if (!data.ret[t]) { if (unknown.indexOf(t) < 0) unknown.push(t); continue; }
      amt.set(t, (amt.get(t) || 0) + a);
    }
    if (unknown.length) return { status: "error", unknown, message: unknown.join(", ") + (unknown.length > 1 ? " aren't" : " isn't") + " in my price data yet." };
    if (!amt.size) return { status: "error", message: "Add at least one stock and how much you hold." };
    const tickers = [...amt.keys()], amounts = tickers.map(t => amt.get(t)), k = tickers.length;
    const hasBench = !!data.ret[o.bench];
    const cols = tickers.map(t => retIn(data, t, o.home)); if (hasBench) cols.push(retIn(data, o.bench, o.home));
    const nc = cols.length, total = data.dates.length, rows = [], dates = [];
    for (let i = 0; i < total; i++) { let ok = true; for (let j = 0; j < nc; j++) if (!(cols[j][i] === cols[j][i])) { ok = false; break; } if (ok) { rows.push(i); dates.push(data.dates[i]); } }
    const N = rows.length, R = new Float64Array(N * nc);
    // market mood going INTO each row = the model's label for the day before it (so a chunk never "knows" its own future)
    const rowReg = data.reg ? Int8Array.from(rows, i => i >= 1 ? data.reg.lab[i - 1] : -1) : null;
    for (let r = 0; r < N; r++) for (let j = 0; j < nc; j++) R[r * nc + j] = cols[j][rows[r]];
    if (N < o.minDays) {
      let short = tickers[0], sn = Infinity;
      tickers.forEach((t, j) => { let c = 0; for (let i = 0; i < total; i++) if (cols[j][i] === cols[j][i]) c++; if (c < sn) { sn = c; short = t; } });
      return { status: "error", message: "These stocks only share " + N + " days of price history, and I need at least " + o.minDays + ". " + short + " has the least (" + sn + " days)." };
    }
    const warnings = [];
    if (N < o.goodDays) warnings.push("These stocks only share about " + (N / 252).toFixed(1) + " years of history. With less history the results are rougher.");
    return { status: "ok", o, tickers, amounts, k, nc, hasBench, N, R, dates, rowReg, start: amounts.reduce((a, b) => a + b, 0), warnings };
  }

  // idx[p*days + t] = which row of history path p uses on day t. Chunks of `block` consecutive days.
  // If `starts` is given, chunks may only begin on those rows (used for "calm" and "stormy" years).
  function makeIdx(N, nPaths, days, block, rng, starts) {
    block = Math.min(block, N);
    const idx = new Int32Array(nPaths * days);
    for (let p = 0; p < nPaths; p++) {
      let pos = 0;
      while (pos < days) {
        const s = starts ? starts[Math.floor(rng() * starts.length)] : Math.floor(rng() * (N - block + 1));
        for (let j = 0; j < block && pos < days; j++) idx[p * days + pos++] = s + j;
      }
    }
    return idx;
  }

  // Buy and hold: each stock keeps its own dollars growing. Also tracks the biggest fall from a high on the way.
  function simulate(prep, idx, nPaths, days) {
    const { k, nc, R, amounts, start, hasBench } = prep, L = days + 1;
    const total = new Float64Array(nPaths * L), bench = hasBench ? new Float64Array(nPaths * L) : null;
    const dd = new Float64Array(nPaths), benchDD = hasBench ? new Float64Array(nPaths) : null, v = new Float64Array(k);
    for (let p = 0; p < nPaths; p++) {
      for (let j = 0; j < k; j++) v[j] = amounts[j];
      let peak = start, worst = 0, b = start, bpeak = start, bworst = 0;
      total[p * L] = start; if (hasBench) bench[p * L] = start;
      for (let t = 0; t < days; t++) {
        const row = idx[p * days + t] * nc; let s = 0;
        for (let j = 0; j < k; j++) { v[j] *= 1 + R[row + j]; s += v[j]; }
        total[p * L + t + 1] = s;
        if (s > peak) peak = s; const d = (peak - s) / peak; if (d > worst) worst = d;
        if (hasBench) { b *= 1 + R[row + k]; bench[p * L + t + 1] = b; if (b > bpeak) bpeak = b; const e = (bpeak - b) / bpeak; if (e > bworst) bworst = e; }
      }
      dd[p] = worst; if (hasBench) benchDD[p] = bworst;
    }
    return { total, bench, dd, benchDD, nPaths, days, start };
  }

  function endStats(series, nPaths, days, start, ddArr) {
    const L = days + 1, ends = new Float64Array(nPaths); let loss = 0;
    for (let p = 0; p < nPaths; p++) { ends[p] = series[p * L + days]; if (ends[p] < start) loss++; }
    const e = sortedCopy(ends), d = sortedCopy(ddArr);
    return { p10: quantile(e, 0.10), p50: quantile(e, 0.50), p90: quantile(e, 0.90), probLoss: loss / nPaths,
             ddMedian: quantile(d, 0.50), ddBad: quantile(d, 0.90), ends };
  }

  function summarize(sim) {
    const mine = endStats(sim.total, sim.nPaths, sim.days, sim.start, sim.dd);
    const bench = sim.bench ? endStats(sim.bench, sim.nPaths, sim.days, sim.start, sim.benchDD) : null;
    return { start: sim.start, mine, bench };
  }

  // Share of simulated years in which the portfolio fell at least x (0.20 = 20%) from a high at some point.
  function panicOdds(ddArr, x) { let c = 0; for (let i = 0; i < ddArr.length; i++) if (ddArr[i] >= x - 1e-12) c++; return c / ddArr.length; }

  // What really happened: buy these amounts on every possible day in the history and hold `days` days.
  function history(prep, days) {
    const { k, nc, R, amounts, start, N, dates, hasBench } = prep;
    if (N <= days) return null;
    const G = new Float64Array((N + 1) * nc);
    for (let r = 0; r < N; r++) for (let j = 0; j < nc; j++) G[(r + 1) * nc + j] = G[r * nc + j] + Math.log1p(R[r * nc + j]);
    const rets = [], brets = [];
    for (let s = 0; s + days <= N; s++) {
      let end = 0;
      for (let j = 0; j < k; j++) end += amounts[j] * Math.exp(G[(s + days) * nc + j] - G[s * nc + j]);
      rets.push(end / start - 1);
      if (hasBench) brets.push(Math.exp(G[(s + days) * nc + k] - G[s * nc + k]) - 1);
    }
    let wi = 0, bi = 0; rets.forEach((x, i) => { if (x < rets[wi]) wi = i; if (x > rets[bi]) bi = i; });
    const sorted = sortedCopy(rets);
    return { windows: rets.length, worst: rets[wi], worstStart: dates[wi], best: rets[bi], bestStart: dates[bi],
             median: quantile(sorted, 0.5), shareLoss: rets.filter(x => x < 0).length / rets.length,
             benchWorst: hasBench ? Math.min.apply(null, brets) : null };
  }

  // Money share vs risk share: how much of the swings each stock is responsible for.
  function riskShare(prep) {
    const { k, nc, R, amounts, start, N, tickers } = prep;
    const mean = new Float64Array(k);
    for (let r = 0; r < N; r++) for (let j = 0; j < k; j++) mean[j] += R[r * nc + j] / N;
    const cov = new Float64Array(k * k);
    for (let r = 0; r < N; r++) for (let a = 0; a < k; a++) { const da = R[r * nc + a] - mean[a]; for (let b = a; b < k; b++) cov[a * k + b] += da * (R[r * nc + b] - mean[b]) / (N - 1); }
    for (let a = 0; a < k; a++) for (let b = 0; b < a; b++) cov[a * k + b] = cov[b * k + a];
    const w = amounts.map(x => x / start), sw = new Float64Array(k);
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) sw[a] += cov[a * k + b] * w[b];
    let s2 = 0; for (let a = 0; a < k; a++) s2 += w[a] * sw[a];
    return { annVol: Math.sqrt(s2 * 252),
             items: tickers.map((t, a) => ({ ticker: t, money: w[a], risk: w[a] * sw[a] / s2, vol: Math.sqrt(cov[a * k + a] * 252) })) };
  }


  // ---- for the dashboard: how have things moved lately? (past moves only, not predictions)
  // Growth over the last n trading days, or null if any of those days has no price.
  function change(arr, n) {
    const L = arr.length; if (L < n) return null;
    let g = 1; for (let i = L - n; i < L; i++) { const r = arr[i]; if (!(r === r)) return null; g *= 1 + r; }
    return g - 1;
  }
  const WINDOWS = { w: 5, m: 21, q: 63, y: 252 };       // week, month, 3 months, year in trading days
  function moves(data, t, home) { const a = retIn(data, t, home); return { w: change(a, WINDOWS.w), m: change(a, WINDOWS.m), q: change(a, WINDOWS.q), y: change(a, WINDOWS.y) }; }
  // The portfolio's move if you had held today's amounts through the last n days.
  function portfolioMove(data, holdings, n, home) {
    let now = 0, then = 0;
    for (const h of holdings) {
      const t = normTicker(h.ticker), a = Number(h.amount), g = data.ret[t] ? change(retIn(data, t, home), n) : null;
      if (g == null || !(a > 0)) return null;
      now += a; then += a / (1 + g);
    }
    return then > 0 ? now / then - 1 : null;
  }
  // Price line for the hover card: starts at 1, one point per day (a missing day counts as flat).
  function spark(data, t, n, home) {
    const a = retIn(data, t, home), L = a.length, from = Math.max(0, L - (n || 252)), out = [1]; let v = 1;
    for (let i = from; i < L; i++) { v *= a[i] === a[i] ? 1 + a[i] : 1; out.push(v); }
    return out;
  }
  // Biggest risers and fallers over the last n days among everything in the data.
  function topMovers(data, n, k, home) {
    const list = [];
    for (const t of Object.keys(data.ret)) { const g = change(retIn(data, t, home), n); if (g != null) list.push({ t, g }); }
    list.sort((x, y) => y.g - x.g || x.t.localeCompare(y.t));
    return { up: list.slice(0, k), down: list.slice(-k).reverse() };
  }

  // A one-word feel for how bumpy the ride is, from the fall that 1 year in 10 reaches (my own rule of thumb).
  function turbulence(ddBad) { return ddBad < 0.15 ? "Smooth ride" : ddBad < 0.30 ? "Bumpy" : ddBad < 0.45 ? "Rollercoaster" : "Brace yourself"; }

  // First day each version's fall from its high reaches `line` (0.20 = 20%), or -1 if it never does.
  function hitDays(sim, line) {
    const L = sim.days + 1, out = new Int16Array(sim.nPaths);
    for (let p = 0; p < sim.nPaths; p++) {
      let peak = sim.total[p * L], hit = -1;
      for (let t = 1; t < L; t++) { const v = sim.total[p * L + t]; if (v > peak) peak = v; if ((peak - v) / peak >= line - 1e-12) { hit = t; break; } }
      out[p] = hit;
    }
    return out;
  }

  // How big the day-to-day moves are across all simulated days, as a yearly figure (std of daily % change x sqrt(252)).
  function swingOf(sim) {
    const L = sim.days + 1; let n = 0, sum = 0, sum2 = 0;
    for (let p = 0; p < sim.nPaths; p++) for (let t = 1; t < L; t++) { const a = sim.total[p * L + t - 1], b = sim.total[p * L + t], r = b / a - 1; n++; sum += r; sum2 += r * r; }
    const mean = sum / n; return Math.sqrt(Math.max(0, (sum2 - n * mean * mean) / (n - 1)) * 252);
  }
  // The same stress test three ways: any market, only calm starts, only stormy starts.
  function moodRanges(data, holdings, opts) {
    const out = { all: null, calm: null, stormy: null, now: data.reg ? data.reg.now : null };
    ["all", "calm", "stormy"].forEach((k, i) => {
      const r = run(data, holdings, Object.assign({}, opts, { mood: k === "all" ? null : i - 1 }));
      if (r.status !== "ok") { out[k] = null; if (r.moodUnavailable) out[k + "Why"] = r.message; return; }
      const m = r.summary.mine; out[k] = { p10: m.p10, p50: m.p50, p90: m.p90, ddBad: m.ddBad, probLoss: m.probLoss, swing: swingOf(r.sim), dd: r.sim.dd, starts: r.moodStarts, start: r.summary.start };
    });
    return out;
  }

  // Same-bet finder: unsupervised hierarchical clustering of the stocks you hold. Start with every stock on its own,
  // then keep joining the two groups whose members move most alike (average correlation) until none are alike enough.
  function clusters(prep, thr) {
    thr = thr == null ? 0.6 : thr;
    const { k, nc, R, N, amounts, start, tickers } = prep, mean = new Float64Array(k);
    for (let r = 0; r < N; r++) for (let j = 0; j < k; j++) mean[j] += R[r * nc + j] / N;
    const cov = new Float64Array(k * k);
    for (let r = 0; r < N; r++) for (let a = 0; a < k; a++) { const da = R[r * nc + a] - mean[a]; for (let b = a; b < k; b++) cov[a * k + b] += da * (R[r * nc + b] - mean[b]) / (N - 1); }
    const corr = (a, b) => { const c = a <= b ? cov[a * k + b] : cov[b * k + a], d = Math.sqrt(cov[a * k + a] * cov[b * k + b]); return d > 0 ? c / d : 0; };
    let groups = tickers.map((_, i) => [i]);
    for (;;) {
      let best = -Infinity, bi = -1, bj = -1;
      for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
        let s = 0; for (const a of groups[i]) for (const b of groups[j]) s += corr(a, b);
        const avg = s / (groups[i].length * groups[j].length);
        if (avg > best + 1e-12) { best = avg; bi = i; bj = j; }
      }
      if (bi < 0 || best < thr) break;
      groups[bi] = groups[bi].concat(groups[bj]).sort((x, y) => x - y); groups.splice(bj, 1);
    }
    const w = amounts.map(x => x / start), rs = riskShare(prep).items;
    let top = null;
    for (let a = 0; a < k; a++) for (let b = a + 1; b < k; b++) { const c = corr(a, b); if (!top || c > top.corr) top = { a: tickers[a], b: tickers[b], corr: c }; }
    const out = groups.map(g => {
      let s = 0, n = 0; for (let x = 0; x < g.length; x++) for (let y = x + 1; y < g.length; y++) { s += corr(g[x], g[y]); n++; }
      return { tickers: g.map(i => tickers[i]), money: g.reduce((a, i) => a + w[i], 0), risk: g.reduce((a, i) => a + rs[i].risk, 0), avgCorr: n ? s / n : 1 };
    }).sort((a, b) => b.money - a.money || a.tickers[0].localeCompare(b.tickers[0]));
    return { thr, groups: out, same: out.filter(g => g.tickers.length > 1), top };
  }

  const MIN_STARTS = 60;       // need at least this many possible chunk starts in a mood, or I don't run it
  function startsFor(prep, mood) {
    if (!prep.rowReg) return null;
    const out = [], last = prep.N - Math.min(prep.o.block, prep.N);
    for (let s = 0; s <= last; s++) if (prep.rowReg[s] === mood) out.push(s);
    return out;
  }

  function run(data, holdings, opts) {
    const prep = prepare(data, holdings, opts);
    if (prep.status !== "ok") return prep;
    const o = prep.o, rng = mulberry32(o.seed);
    let starts = null;
    if (o.mood === 0 || o.mood === 1) {
      starts = startsFor(prep, o.mood);
      const nm = data.reg ? data.reg.names[o.mood] : "";
      if (!starts) return { status: "error", moodUnavailable: true, message: "Market-mood data isn't loaded, so I can't run a calm or stormy year." };
      if (starts.length < MIN_STARTS) return { status: "error", moodUnavailable: true, message: "Only " + starts.length + " " + nm + " days in the history your stocks share, which is too few for a " + nm + " year." };
    }
    const idx = makeIdx(prep.N, o.paths, o.days, o.block, rng, starts);
    const sim = simulate(prep, idx, o.paths, o.days);
    const sum = summarize(sim), L = o.days + 1;
    const near = target => { let best = 0, bd = Infinity; for (let p = 0; p < sim.nPaths; p++) { const d = Math.abs(sim.total[p * L + o.days] - target); if (d < bd) { bd = d; best = p; } } return best; };
    let worstPath = 0; for (let p = 1; p < sim.nPaths; p++) if (sim.total[p * L + o.days] < sim.total[worstPath * L + o.days]) worstPath = p;
    return { status: "ok", prep, sim, summary: sum, hist: history(prep, o.days), risk: riskShare(prep),
             picks: { p10: near(sum.mine.p10), p50: near(sum.mine.p50), p90: near(sum.mine.p90), worst: worstPath }, worstEnd: sum.mine.ends[worstPath], mood: starts ? o.mood : null, moodStarts: starts ? starts.length : null, warnings: prep.warnings };
  }

  return { DEF, SYM, MIN_STARTS, startsFor, moodRanges, clusters, WINDOWS, retIn, toHome, turbulence, hitDays, mulberry32, normTicker, load, quantile, prepare, makeIdx, simulate, summarize, panicOdds, history, riskShare, change, moves, portfolioMove, spark, topMovers, run };
});
