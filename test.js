// node test.js  (needs prices.js and reference.json; run `python3 build_data.py --demo && python3 reference.py` first)
const fs = require("fs");
const RY = require("./risk.js");
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.log("FAIL:", msg); } }
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
function eq(a, b, msg, tol) { ok(near(a, b, tol), msg + " (got " + a + ", want " + b + ")"); }

// tiny data sets: r values are in units of 0.01% (100 = +1%), same as prices.js
function mk(cols, nDays) {
  const n = nDays || Object.values(cols)[0].length, t = {};
  for (const k in cols) t[k] = { n: k, last: 100, r: cols[k] };
  const dates = []; for (let i = 0; i < n; i++) dates.push("d" + String(i).padStart(4, "0"));
  return RY.load({ asof: "x", demo: true, dates, t });
}
const flat = (v, n) => Array(n).fill(v);

// ---- 1. constant return: every path is the same, no falls
{
  const D = mk({ A: flat(10, 300) }), r = RY.run(D, [{ ticker: "A", amount: 1000 }], { paths: 50 });
  const want = 1000 * Math.pow(1.001, 252);
  ok(r.status === "ok", "run ok");
  eq(r.summary.mine.p10, want, "constant return: bad year = typical year", 1e-9); eq(r.summary.mine.p90, want, "constant return: great year", 1e-9);
  eq(r.summary.mine.ddBad, 0, "no fall when it only rises"); eq(r.summary.mine.probLoss, 0, "never ends lower");
  ok(r.summary.bench === null, "no benchmark when SPY is absent");
}
// ---- 2. two stocks, buy and hold (no rebalancing)
{
  const D = mk({ A: flat(10, 300), B: flat(-5, 300) }), r = RY.run(D, [{ ticker: "A", amount: 600 }, { ticker: "B", amount: 400 }], { paths: 20 });
  eq(r.summary.mine.p50, 600 * Math.pow(1.001, 252) + 400 * Math.pow(0.9995, 252), "two stocks keep their own dollars");
}
// ---- 3. a fall worked out by hand: +10%, -20%, +5%
{
  const D = mk({ A: [1000, -2000, 500, 0] }), prep = RY.prepare(D, [{ ticker: "A", amount: 1000 }], { minDays: 3, days: 3, block: 3 });
  const sim = RY.simulate(prep, Int32Array.from([0, 1, 2]), 1, 3);
  eq(sim.total[1], 1100, "day 1 = 1100"); eq(sim.total[2], 880, "day 2 = 880"); eq(sim.total[3], 924, "day 3 = 924");
  eq(sim.dd[0], 0.2, "biggest fall from the high = (1100-880)/1100 = 20%");
  const h = RY.history(prep, 3);
  eq(h.windows, 2, "two real 3-day windows"); eq(h.worst, 0.8 * 1.05 - 1, "worst real window = -16%"); ok(h.worstStart === "d0001", "worst window starts on row 1"); eq(h.best, 0.924 - 1, "best real window = -7.6%");
}
// ---- 4. percentiles match numpy's default
{
  const s = Float64Array.from([1, 2, 3, 4]);
  eq(RY.quantile(s, 0.5), 2.5, "median of 1..4"); eq(RY.quantile(s, 0.1), 1.3, "10th percentile of 1..4"); eq(RY.quantile(s, 0.9), 3.7, "90th percentile of 1..4");
}
// ---- 5. sampling: consecutive chunks, in range, repeatable
{
  const a = RY.makeIdx(50, 30, 25, 10, RY.mulberry32(1)), b = RY.makeIdx(50, 30, 25, 10, RY.mulberry32(1)), c = RY.makeIdx(50, 30, 25, 10, RY.mulberry32(2));
  let chunks = true, inRange = true;
  for (let p = 0; p < 30; p++) for (let t = 0; t < 25; t++) {
    const v = a[p * 25 + t]; if (v < 0 || v > 49) inRange = false;
    if (t % 10 !== 0 && v !== a[p * 25 + t - 1] + 1) chunks = false;
  }
  ok(inRange, "indices stay inside the history"); ok(chunks, "each chunk is 10 consecutive days (last one cut short)");
  ok(a.every((v, i) => v === b[i]), "same seed, same samples"); ok(!a.every((v, i) => v === c[i]), "different seed, different samples");
}
// ---- 6. risk share worked out by hand: two uncorrelated stocks, one twice as jumpy
{
  const D = mk({ A: [100, -100, 100, -100, 100, -100, 100, -100], B: [200, 200, -200, -200, 200, 200, -200, -200] });
  const prep = RY.prepare(D, [{ ticker: "A", amount: 500 }, { ticker: "B", amount: 500 }], { minDays: 8 }), rs = RY.riskShare(prep);
  eq(rs.items[0].money, 0.5, "money share A"); eq(rs.items[0].risk, 0.2, "risk share A = 1/(1+4)"); eq(rs.items[1].risk, 0.8, "risk share B = 4/(1+4)");
  const vA = 8 * 0.01 * 0.01 / 7; eq(rs.annVol, Math.sqrt((0.25 * vA + 0.25 * 4 * vA) * 252), "portfolio yearly swing");
}
// ---- 7. "would I have panicked" counting
{
  const dd = Float64Array.from([0.05, 0.1, 0.2, 0.3]);
  eq(RY.panicOdds(dd, 0.2), 0.5, "2 of 4 years fall 20% or more"); eq(RY.panicOdds(dd, 0.1), 0.75, "3 of 4 fall 10% or more"); eq(RY.panicOdds(dd, 0.5), 0, "none fall 50%");
}
// ---- 8. inputs
{
  ok(RY.normTicker(" brk.b ") === "BRK-B", "BRK.B -> BRK-B"); ok(RY.normTicker("d05.si") === "D05.SI", "keeps .SI"); ok(RY.normTicker("aapl") === "AAPL", "upper-case");
  const D = mk({ A: flat(10, 300), B: flat(5, 300) });
  let r = RY.run(D, [{ ticker: "ZZZZ", amount: 100 }]); ok(r.status === "error" && r.unknown[0] === "ZZZZ", "unknown ticker is named");
  r = RY.run(D, []); ok(r.status === "error", "empty portfolio is an error");
  r = RY.run(D, [{ ticker: "A", amount: -5 }]); ok(r.status === "error", "negative amount is an error");
  r = RY.run(D, [{ ticker: "A", amount: 100 }, { ticker: "a", amount: 50 }], { paths: 10 });
  eq(r.prep.start, 150, "duplicate tickers are added together"); ok(r.prep.tickers.length === 1, "merged into one row");
  const short = mk({ A: flat(10, 400), B: flat(null, 100).concat(flat(5, 300)) });
  r = RY.run(short, [{ ticker: "A", amount: 100 }, { ticker: "B", amount: 100 }], { paths: 10 });
  eq(r.prep.N, 300, "history is cut to the days both stocks have"); ok(r.warnings.length === 1, "short history is flagged");
  const tiny = mk({ A: flat(10, 300), B: flat(null, 280).concat(flat(5, 20)) });
  r = RY.run(tiny, [{ ticker: "A", amount: 100 }, { ticker: "B", amount: 100 }]); ok(r.status === "error" && /B has the least/.test(r.message), "too little shared history names the culprit");
}
// ---- 9. on the demo data: parity with the independent numpy version, three cases (incl. currency conversion)
const P = JSON.parse(fs.readFileSync("prices.js", "utf8").slice("window.PRICES = ".length, -2)), D = RY.load(P), REF = JSON.parse(fs.readFileSync("reference.json", "utf8")).cases;
const CLUSTER_PF = ["AAPL", "MSFT", "JPM", "BAC", "GS", "QQQ", "GLD", "D05.SI", "ES3.SI"];
const MINE = [{ ticker: "NVDA", amount: 4000 }, { ticker: "AAPL", amount: 3000 }, { ticker: "JPM", amount: 2000 }, { ticker: "GLD", amount: 1000 }];
const CASEPF = {
  usd_us_only: [MINE, "USD"],
  sgd_mixed: [[{ ticker: "AAPL", amount: 3000 }, { ticker: "D05.SI", amount: 2000 }, { ticker: "ES3.SI", amount: 1000 }], "SGD"],
  usd_mixed: [[{ ticker: "AAPL", amount: 3000 }, { ticker: "D05.SI", amount: 2000 }, { ticker: "ES3.SI", amount: 1000 }], "USD"],
};
for (const name of Object.keys(CASEPF)) {
  const R = REF[name], r = RY.run(D, CASEPF[name][0], { paths: 400, home: CASEPF[name][1] }), m = r.summary.mine, b = r.summary.bench, tag = name + ": ";
  ok(r.prep.N === R.N, tag + "same number of shared days as pandas");
  for (const q of ["p10", "p50", "p90", "probLoss", "ddMedian", "ddBad"]) { eq(m[q], R.mine[q], tag + "your " + q, 1e-9); eq(b[q], R.bench[q], tag + "index " + q, 1e-9); }
  eq(RY.panicOdds(r.sim.dd, 0.20), R.panic20, tag + "share of versions falling 20%"); eq(RY.panicOdds(r.sim.dd, 0.10), R.panic10, tag + "share falling 10%");
  for (const q of ["windows", "worst", "best", "median", "shareLoss"]) eq(r.hist[q], R.hist[q], tag + "real history " + q, 1e-9);
  ok(r.hist.worstStart === R.hist.worstStart, tag + "worst window starts on the same day");
  eq(r.risk.annVol, R.risk.annVol, tag + "yearly swing", 1e-9);
  r.risk.items.forEach((it, i) => { eq(it.money, R.risk.items[i].money, tag + "money share " + it.ticker); eq(it.risk, R.risk.items[i].risk, tag + "risk share " + it.ticker, 1e-9); });
  eq(r.risk.items.reduce((s, x) => s + x.risk, 0), 1, tag + "risk shares add to 100%");
  [0, 1, 10, 100, 252].forEach((t, i) => eq(r.sim.total[t], R.firstPaths[i], tag + "first simulated year, day " + t, 1e-9));
  eq(r.worstEnd, R.worstEnd, tag + "worst of all versions"); ok(r.picks.worst === R.worstPath, tag + "same worst version");
  const hd = RY.hitDays(r.sim, 0.20); ok(R.hit20.every((x, i) => hd[i] === x), tag + "day each version first falls 20% (first 60)");
  ok(m.p10 < m.p50 && m.p50 < m.p90, tag + "rough < typical < great");
}
ok(Math.abs(REF.sgd_mixed.mine.p50 - REF.usd_mixed.mine.p50) > 1, "the same stocks give different answers in S$ and in US$ (currency matters)");
// ---- 9b. currency by hand: a US stock that is flat, while the US dollar gains 1% a day against the Singapore dollar
{
  const n = 300, dates = []; for (let i = 0; i < n; i++) dates.push("d" + i);
  const C = RY.load({ asof: "x", demo: true, dates, fx: { USDSGD: { last: 1.3, r: flat(100, n) } }, t: { US: { n: "US", c: "USD", last: 100, r: flat(0, n) }, SG: { n: "SG", c: "SGD", last: 10, r: flat(0, n) } } });
  eq(RY.retIn(C, "US", "SGD")[5], 0.01, "flat US stock gains 1% a day in S$ when USD rises 1%"); eq(RY.retIn(C, "SG", "USD")[5], 1 / 1.01 - 1, "flat SG stock loses in US$ when USD rises");
  ok(RY.retIn(C, "US", "USD") === C.ret.US && RY.retIn(C, "SG", "SGD") === C.ret.SG, "no conversion when the stock is already in your currency");
  eq(RY.moves(C, "US", "SGD").w, Math.pow(1.01, 5) - 1, "week move in S$ includes the exchange rate"); eq(RY.moves(C, "US").w, 0, "without a home currency the move is the stock's own");
  eq(RY.toHome(C, "US", 100, "SGD"), 130, "US$100 is S$130 at 1.30"); eq(RY.toHome(C, "SG", 13, "USD"), 10, "S$13 is US$10 at 1.30"); eq(RY.toHome(C, "US", 100, "USD"), 100, "same currency, same number");
  const r = RY.run(C, [{ ticker: "US", amount: 1000 }], { paths: 20, home: "SGD" }); eq(r.summary.mine.p50, 1000 * Math.pow(1.01, 252), "a year of a rising US dollar, seen from S$", 1e-9);
  const noFx = RY.load({ asof: "x", dates, t: { US: { n: "US", last: 100, r: flat(0, n) } } }); ok(noFx.fx === null && RY.retIn(noFx, "US", "SGD") === noFx.ret.US, "no exchange-rate data: amounts are used as they are");
}
// ---- 9d. market mood: parity with the independent numpy version (chunks may only start on calm or stormy days)
const REF2 = JSON.parse(fs.readFileSync("reference.json", "utf8"));
const MOODPF = { sgd_mixed_calm: [CASEPF.sgd_mixed[0], "SGD", 0], sgd_mixed_stormy: [CASEPF.sgd_mixed[0], "SGD", 1], usd_us_stormy: [MINE, "USD", 1] };
for (const name of Object.keys(MOODPF)) {
  const R = REF2.cases[name], [pf, home, mood] = MOODPF[name], r = RY.run(D, pf, { paths: 400, home, mood }), m = r.summary.mine, tag = name + ": ";
  ok(r.status === "ok" && r.mood === mood, tag + "runs and reports the mood"); ok(r.moodStarts === R.nStarts, tag + "same number of allowed chunk starts as numpy");
  for (const q of ["p10", "p50", "p90", "probLoss", "ddMedian", "ddBad"]) eq(m[q], R.mine[q], tag + "your " + q, 1e-9);
  eq(RY.panicOdds(r.sim.dd, 0.20), R.panic20, tag + "share of versions falling 20%"); eq(r.worstEnd, R.worstEnd, tag + "worst of all versions");
  [0, 1, 10, 100, 252].forEach((tt, i) => eq(r.sim.total[tt], R.firstPaths[i], tag + "first simulated year, day " + tt, 1e-9));
  const mr = RY.moodRanges(D, pf, { paths: 400, home }); eq(mr[mood === 0 ? "calm" : "stormy"].swing, R.swing, tag + "yearly swing matches numpy", 1e-9);
}
ok(D.reg && D.reg.lab.length === D.dates.length && D.reg.names[1] === "stormy", "regime labels load with the dates");
{ const mr = RY.moodRanges(D, CASEPF.sgd_mixed[0], { paths: 400, home: "SGD" }); ok(mr.calm.swing < mr.all.swing && mr.all.swing < mr.stormy.swing, "stormy years swing more than calm years (" + mr.calm.swing.toFixed(3) + " < " + mr.all.swing.toFixed(3) + " < " + mr.stormy.swing.toFixed(3) + ")"); }
// same-bet finder: parity with scipy
for (const thr of ["0.5", "0.6"]) {
  const prep = RY.prepare(D, CLUSTER_PF.map(t => ({ ticker: t, amount: 1000 })), { home: "SGD" }), c = RY.clusters(prep, +thr), want = REF2.clusters[thr];
  const mine = c.groups.map(g => ({ tickers: g.tickers.slice().sort(), avgCorr: g.avgCorr })).sort((a, b) => a.tickers.join() < b.tickers.join() ? -1 : 1);
  ok(mine.length === want.length && mine.every((g, i) => g.tickers.join() === want[i].tickers.join()), "clusters at " + thr + " match scipy's average linkage: " + mine.filter(g => g.tickers.length > 1).map(g => g.tickers.join("+")).join(" | "));
  ok(mine.every((g, i) => Math.abs(g.avgCorr - want[i].avgCorr) < 1e-9), "average correlation inside each cluster matches at " + thr);
}
// ---- 9e. market mood and clustering by hand
{
  ok(RY.makeIdx(20, 2, 7, 3, RY.mulberry32(1), [5]).join() === "5,6,7,5,6,7,5,5,6,7,5,6,7,5", "chunks only start on the allowed rows (start 5, block 3)");
  const n = 300, dates = []; for (let i = 0; i < n; i++) dates.push("d" + i);
  const lab = []; for (let i = 0; i < n; i++) lab.push(i < 20 ? -1 : (i % 100 < 50 ? 0 : 1));
  const T = { asof: "x", demo: true, dates, t: { A: { n: "A", c: "USD", last: 10, r: flat(100, n) } }, reg: { lab, now: 1, share: [.5, .5], nextVol: [.1, .2], days: [140, 140], names: ["calm", "stormy"] } };
  const C = RY.load(T), prep = RY.prepare(C, [{ ticker: "A", amount: 100 }], { minDays: 50, bench: "none" });
  ok(prep.rowReg[0] === -1 && prep.rowReg[21] === lab[20] && prep.rowReg[100] === lab[99], "each row carries the label of the DAY BEFORE it (no peeking ahead)");
  const st = RY.startsFor(prep, 1); ok(st.length > 0 && st.every(s => lab[s - 1] === 1 && s <= n - 10), "stormy starts are exactly the rows after a stormy day");
  eq(RY.startsFor(prep, 0).length + st.length + prep.rowReg.slice(0, n - 9).filter(x => x < 0).length, n - 9, "calm + stormy + unlabelled starts add up to every possible start");
  const nr = RY.load(Object.assign({}, T, { reg: undefined })); ok(nr.reg === null && RY.run(nr, [{ ticker: "A", amount: 100 }], { minDays: 50, bench: "none", mood: 1 }).moodUnavailable === true, "no regime data: a mood run says so instead of crashing");
  const few = RY.load(Object.assign({}, T, { reg: Object.assign({}, T.reg, { lab: lab.map((x, i) => i > 25 ? 0 : x) }) })); const r2 = RY.run(few, [{ ticker: "A", amount: 100 }], { minDays: 50, bench: "none", mood: 1 });
  ok(r2.status === "error" && r2.moodUnavailable && /too few/.test(r2.message), "too few stormy days: refuses with a clear message");
  const r3 = RY.run(C, [{ ticker: "A", amount: 1000 }], { minDays: 50, bench: "none", paths: 30, mood: 0 }); eq(r3.summary.mine.p50, 1000 * Math.pow(1.01, 252), "constant +1% a day gives the same year in any mood", 1e-9);
  eq(RY.moodRanges(C, [{ ticker: "A", amount: 1000 }], { minDays: 50, bench: "none", paths: 30 }).calm.swing, 0, "constant returns have zero swing");
}
{
  // same-bet finder by hand: A and B always move together, C moves on its own, D is the opposite of A
  const n = 400, up = [], other = []; for (let i = 0; i < n; i++) { up.push(i % 2 ? 150 : -100); other.push(i % 3 === 0 ? 120 : i % 3 === 1 ? -60 : -20); }
  const D4 = mk({ A: up, B: up.map(x => x * 2), C: other, D: up.map(x => -x) }), prep = RY.prepare(D4, [{ ticker: "A", amount: 100 }, { ticker: "B", amount: 100 }, { ticker: "C", amount: 200 }, { ticker: "D", amount: 100 }], { minDays: 50, bench: "none" }), c = RY.clusters(prep, 0.6);
  ok(c.same.length === 1 && c.same[0].tickers.join() === "A,B", "A and B (move together) are one bet; C and D stand alone: " + c.groups.map(g => g.tickers.join("+")).join(" | "));
  eq(c.same[0].avgCorr, 1, "A and B are perfectly correlated", 1e-9); eq(c.same[0].money, 0.4, "their money share is 100+100 of 500", 1e-9);
  ok(c.top.corr > 0.999 && [c.top.a, c.top.b].sort().join() === "A,B", "closest pair is A and B");
  ok(RY.clusters(prep, 1.01).same.length === 0, "a threshold above 1 joins nothing"); ok(RY.clusters(prep, -2).groups.length === 1, "a threshold below -1 joins everything");
  eq(c.groups.reduce((s, g) => s + g.money, 0), 1, "money shares add to 100%", 1e-9);
}
// ---- 9c. suspense helpers
{
  ok(RY.turbulence(0.10) === "Smooth ride" && RY.turbulence(0.15) === "Bumpy" && RY.turbulence(0.29) === "Bumpy" && RY.turbulence(0.30) === "Rollercoaster" && RY.turbulence(0.45) === "Brace yourself", "turbulence words at their boundaries");
  const D2 = mk({ A: [1000, -2000, 500, 0] }), prep = RY.prepare(D2, [{ ticker: "A", amount: 1000 }], { minDays: 3, days: 3, block: 3 }), sim = RY.simulate(prep, Int32Array.from([0, 1, 2]), 1, 3);
  ok(RY.hitDays(sim, 0.20)[0] === 2, "a 20% fall from the high is first reached on day 2"); ok(RY.hitDays(sim, 0.21)[0] === -1, "a 21% fall is never reached"); ok(RY.hitDays(sim, 0.05)[0] === 2, "a 5% fall also first happens on day 2 (day 1 only rose)");
}
{
  const a = RY.run(D, MINE, { paths: 300, seed: 5 }), b = RY.run(D, MINE, { paths: 300, seed: 5 }), c = RY.run(D, MINE, { paths: 300, seed: 6 });
  eq(a.summary.mine.p50, b.summary.mine.p50, "same seed gives the same answer"); ok(a.summary.mine.p50 !== c.summary.mine.p50, "different seed changes the answer a little");
  const big = RY.run(D, MINE, { paths: 4000, seed: 5 }).summary.mine.p10, big2 = RY.run(D, MINE, { paths: 4000, seed: 9 }).summary.mine.p10;
  ok(Math.abs(big - big2) / big < 0.02, "with 4,000 paths the bad-year number moves under 2% between seeds");
}
{
  const spy = RY.run(D, [{ ticker: "SPY", amount: 5000 }], { paths: 200 });
  eq(spy.summary.mine.p10, spy.summary.bench.p10, "holding only the index equals the index line"); eq(spy.summary.mine.ddBad, spy.summary.bench.ddBad, "same falls too");
  const nv = RY.run(D, [{ ticker: "NVDA", amount: 5000 }], { paths: 1000 }), sp = RY.run(D, [{ ticker: "SPY", amount: 5000 }], { paths: 1000 });
  ok(nv.summary.mine.p10 < sp.summary.mine.p10, "one jumpy stock has a worse bad year than the index");
  ok(nv.summary.mine.ddBad > sp.summary.mine.ddBad, "and deeper falls");
  const mix = RY.run(D, [{ ticker: "NVDA", amount: 1000 }, { ticker: "JNJ", amount: 1000 }, { ticker: "KO", amount: 1000 }, { ticker: "BND", amount: 1000 }, { ticker: "GLD", amount: 1000 }], { paths: 1000 });
  ok(mix.risk.annVol < nv.risk.annVol, "spreading across stocks lowers the yearly swing");
}
// ---- 10. dashboard helpers (past moves)
{
  const D = mk({ A: flat(10, 300), B: flat(0, 300), C: flat(-10, 300), H: flat(null, 290).concat(flat(10, 10)) });
  eq(RY.change(D.ret.A, 5), Math.pow(1.001, 5) - 1, "5-day change of a steady riser");
  eq(RY.change(D.ret.B, 21), 0, "flat stock does not move");
  eq(RY.change(D.ret.C, 5), Math.pow(0.999, 5) - 1, "5-day change of a steady faller");
  ok(RY.change(D.ret.H, 21) === null, "no month change when the stock is younger than that");
  ok(RY.change(D.ret.H, 5) !== null, "but a week change is fine");
  const mv = RY.moves(D, "A"); eq(mv.y, Math.pow(1.001, 252) - 1, "year move"); eq(mv.m, Math.pow(1.001, 21) - 1, "month move"); ok(RY.moves(D, "H").y === null, "young stock has no year move");
  // portfolio: A rose 0.1%/day, B flat. Hold 1000 of each today: a week ago A was 1000/1.001^5.
  const pm = RY.portfolioMove(D, [{ ticker: "A", amount: 1000 }, { ticker: "B", amount: 1000 }], 5);
  eq(pm, 2000 / (1000 / Math.pow(1.001, 5) + 1000) - 1, "portfolio week move");
  ok(RY.portfolioMove(D, [{ ticker: "H", amount: 1000 }], 21) === null, "portfolio move is null if a stock lacks the history");
  const sp = RY.spark(D, "A", 100); ok(sp.length === 101 && sp[0] === 1, "spark has n+1 points starting at 1"); eq(sp[100], Math.pow(1.001, 100), "spark ends at the growth");
  const tm = RY.topMovers(D, 5, 1); ok(tm.up[0].t === "A" && tm.down[0].t === "C", "top riser and top faller"); ok(RY.topMovers(D, 21, 5).up.every(x => x.t !== "H"), "stocks without the history are left out of movers");
}
{
  const info = D.info.NVDA; ok(info && info.d.length > 10 && info.s === "Tech", "descriptions and labels come through load()");
  ok(Object.keys(D.ret).every(t => D.info[t] && D.info[t].d), "every stock has a one-line description");
  const hs = [{ ticker: "NVDA", amount: 1000 }], wk = RY.portfolioMove(D, hs, 5); eq(wk, RY.moves(D, "NVDA").w, "one-stock portfolio moves like the stock");
}
console.log(pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
