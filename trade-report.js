/* Trade Report Card: the analysis engine.
 * Pure functions, no page code, so it runs in the browser AND in Node (for tests).
 * Flow: CSV text -> rows -> detect columns -> trades -> FIFO matching -> five habit grades.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TradeReport = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ------------------------------------------------------------------ CSV */
  // Small CSV reader: quotes, "" escapes, BOM, comma / semicolon / tab files.
  function parseCSV(text) {
    text = String(text).replace(/^﻿/, "");
    const firstLine = text.split(/\r?\n/, 1)[0] || "";
    const counts = { ",": 0, ";": 0, "\t": 0 };
    for (const ch of firstLine) if (ch in counts) counts[ch]++;
    const delim = counts[";"] > counts[","] && counts[";"] >= counts["\t"] ? ";" : counts["\t"] > counts[","] ? "\t" : ",";
    const rows = [];
    let row = [], field = "", inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
        else field += c;
      } else if (c === '"') inQ = true;
      else if (c === delim) { row.push(field.trim()); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field.trim()); field = "";
        if (row.some(x => x !== "")) rows.push(row);
        row = [];
      } else field += c;
    }
    row.push(field.trim());
    if (row.some(x => x !== "")) rows.push(row);
    return rows;
  }

  /* -------------------------------------------------------- column detect */
  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
  // For each field: regexes in priority order (first = best), plus words that rule a header out.
  const RULES = {
    date: { pats: [/^(trade|execution|executed|fill|filled)(date|time|datetime)/, /^(date|datetime|timestamp|time)$/, /(date|time)/], not: /settle|expir|update|creat|modif|valuedate/ },
    ticker: { pats: [/^(symbol|ticker)$/, /^(code|stockcode|securitycode|underlying)$/, /(symbol|ticker)/, /^(stock|security|instrument|asset)$/, /^(name|stockname|description)$/], not: /^$/ },
    side: { pats: [/^(side|buysell|bs|action|direction)$/, /^(transactiontype|tradetype|buysellindicator|type)$/], not: /order/ },
    qty: { pats: [/^(quantity|qty)$/, /(fillqty|filledqty|fillquantity|filledquantity|execqty|executedqty|shares|units)/, /(quantity|qty)/], not: /remain|leave|cum|open|pending/ },
    price: { pats: [/^(price|tradeprice|avgprice|averageprice|fillprice|filledprice|executionprice|avgfillprice|unitprice)$/, /price/], not: /limit|stop|trigger|close|market|cost/ },
    fee: { pats: [/^(fee|fees|commission|totalfee|totalfees|totalcommission|charges)$/, /(fee|commission|charge)/], not: /rate|percent|pct/ },
  };
  const ORDER = ["date", "ticker", "side", "qty", "price", "fee"];

  function guessColumns(header) {
    const n = header.map(norm), used = new Set(), map = {};
    for (const f of ORDER) {
      const { pats, not } = RULES[f];
      let best = -1, bestRank = 99;
      n.forEach((h, i) => {
        if (!h || used.has(i) || (not.test(h) && f !== "ticker")) return;
        for (let r = 0; r < pats.length; r++) if (pats[r].test(h)) { if (r < bestRank) { bestRank = r; best = i; } break; }
      });
      if (best >= 0) { map[f] = best; used.add(best); }
    }
    return map;
  }

  /* ------------------------------------------------------- value parsing */
  function parseNumber(s) {
    if (s == null) return NaN;
    let t = String(s).trim();
    if (!t) return NaN;
    let neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    t = t.replace(/[^0-9.,\-+eE]/g, "");
    if (/,\d{1,2}$/.test(t) && !/\./.test(t)) t = t.replace(",", ".");   // 12,5 -> 12.5
    t = t.replace(/,/g, "");
    const v = parseFloat(t);
    return neg ? -v : v;
  }
  const DAY = 86400000;
  // Decide day-first vs month-first by looking at the whole column.
  function dateStyle(values) {
    let dayFirst = false, monthFirst = false;
    for (const v of values) {
      const m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})/.exec(v);
      if (!m) continue;
      if (+m[1] > 12) dayFirst = true;
      if (+m[2] > 12) monthFirst = true;
    }
    return monthFirst && !dayFirst ? "mdy" : "dmy";   // ambiguous -> day first (Singapore / UK style)
  }
  function parseDate(s, style) {
    s = String(s).trim();
    let y, mo, d, h = 0, mi = 0, se = 0, m;
    if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; h = +(m[4] || 0); mi = +(m[5] || 0); se = +(m[6] || 0); }
    else if ((m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s))) {
      const a = +m[1], b = +m[2]; y = +m[3]; if (y < 100) y += 2000;
      if (style === "mdy") { mo = a; d = b; } else { d = a; mo = b; }
      h = +(m[4] || 0); mi = +(m[5] || 0); se = +(m[6] || 0);
    } else {
      const p = Date.parse(s);
      if (isNaN(p)) return null;
      const dt = new Date(p); y = dt.getFullYear(); mo = dt.getMonth() + 1; d = dt.getDate(); h = dt.getHours(); mi = dt.getMinutes(); se = dt.getSeconds();
    }
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const t = Date.UTC(y, mo - 1, d, h, mi, se);
    return { t, day: Math.floor(Date.UTC(y, mo - 1, d) / DAY) };
  }
  const dayToISO = day => new Date(day * DAY).toISOString().slice(0, 10);

  function parseSide(v) {
    const t = String(v).trim().toLowerCase();
    if (!t) return null;
    if (/short|cover/.test(t)) return "unsupported";
    if (/^(b|buy|bot|bought|purchase|long)/.test(t)) return "buy";
    if (/^(s|sell|sold|sale|sld)/.test(t)) return "sell";
    return null;
  }

  /* ---------------------------------------------------- rows -> trades */
  function toTrades(dataRows, map) {
    const dateVals = dataRows.map(r => r[map.date] || "");
    const style = dateStyle(dateVals);
    const hasSide = map.side != null;
    const trades = [], skipped = { bad: 0, unsupported: 0 };
    dataRows.forEach((r, idx) => {
      const dt = parseDate(r[map.date] || "", style);
      const ticker = String(r[map.ticker] || "").trim().toUpperCase();
      let qty = parseNumber(r[map.qty]), price = parseNumber(r[map.price]);
      const fee = map.fee != null ? Math.abs(parseNumber(r[map.fee]) || 0) : 0;
      let side = hasSide ? parseSide(r[map.side]) : (qty < 0 ? "sell" : qty > 0 ? "buy" : null);
      if (side === "unsupported") { skipped.unsupported++; return; }
      qty = Math.abs(qty);
      if (!dt || !ticker || !side || !(qty > 0) || !(price > 0)) { skipped.bad++; return; }
      trades.push({ idx, ticker, side, qty, price, fee, t: dt.t, day: dt.day });
    });
    return { trades, skipped, dateStyle: style };
  }

  /* ----------------------------------------------------- FIFO matching */
  // Every SELL is one closed trade. It is matched against the oldest buys (first in, first out).
  function matchTrades(trades) {
    const sorted = trades.slice().sort((a, b) => a.t - b.t || (a.side === b.side ? 0 : a.side === "buy" ? -1 : 1) || a.idx - b.idx);
    sorted.forEach((x, i) => (x.ord = i));
    const lots = new Map(), closed = [];
    let unmatched = 0;
    for (const x of sorted) {
      if (x.side === "buy") {
        if (!lots.has(x.ticker)) lots.set(x.ticker, []);
        lots.get(x.ticker).push({ qty: x.qty, price: x.price, feePerUnit: x.fee / x.qty, day: x.day });
        continue;
      }
      const q = lots.get(x.ticker) || [];
      let left = x.qty, matched = 0, cost = 0, dayWeighted = 0, buyFees = 0;
      while (left > 1e-9 && q.length) {
        const lot = q[0], take = Math.min(lot.qty, left);
        cost += take * lot.price; buyFees += take * lot.feePerUnit; dayWeighted += take * lot.day;
        matched += take; left -= take; lot.qty -= take;
        if (lot.qty <= 1e-9) q.shift();
      }
      if (left > 1e-9) unmatched += left;
      if (matched <= 1e-9) continue;
      const sellFee = x.fee * (matched / x.qty), proceeds = matched * x.price - sellFee, totalCost = cost + buyFees;
      const entryDay = dayWeighted / matched;
      closed.push({ ticker: x.ticker, qty: matched, exitDay: x.day, exitT: x.t, exitOrd: x.ord, entryDay,
        heldDays: Math.max(0, x.day - entryDay), cost: totalCost, proceeds, pnl: proceeds - totalCost,
        ret: (proceeds - totalCost) / totalCost, fees: buyFees + sellFee });
    }
    const open = [];
    lots.forEach((q, t) => { const sum = q.reduce((a, l) => a + l.qty, 0); if (sum > 1e-9) open.push({ ticker: t, qty: sum }); });
    return { sorted, closed, open, unmatchedSellQty: unmatched };
  }

  /* ------------------------------------------------------------- grades */
  const LETTERS = ["F", "D", "C", "B", "A"];
  const gradeLow = (v, c) => (v <= c[0] ? "A" : v <= c[1] ? "B" : v <= c[2] ? "C" : v <= c[3] ? "D" : "F");   // lower is better
  const gradeHigh = (v, c) => (v >= c[0] ? "A" : v >= c[1] ? "B" : v >= c[2] ? "C" : v >= c[3] ? "D" : "F");  // higher is better
  const points = g => (g == null ? null : LETTERS.indexOf(g));
  const THRESHOLDS = {
    hold: [1.0, 1.3, 2.0, 3.0],            // avg days held (losers / winners)
    payoff: [10, 3, -3, -10],              // win rate minus break-even win rate, in percentage points
    afterloss: [5, 15, 25, 40],            // re-entry within a day after a loss minus after a win, in points
    concentration: [0.20, 0.30, 0.45, 0.60], // biggest stock's share of money put in
    fees: [0.10, 0.25, 0.50, 1.00],        // fees as % of money traded
  };
  const TIPS = {
    hold: "Before you buy, write down the price where you'd admit you were wrong. When it gets there, sell.",
    payoff: "Make your wins bigger than your losses, or cut losers faster. Winning often isn't enough.",
    afterloss: "After a loss, wait until tomorrow before the next trade.",
    concentration: "Decide the most you'd put in one stock before you buy, and stick to it.",
    fees: "Trade less often, or look for a cheaper plan. Small fees add up when you trade a lot.",
  };

  const money = x => (x < 0 ? "−" : "") + "$" + Math.round(Math.abs(x)).toLocaleString("en-US");
  const pc = x => Math.round(x * 100) + "%";
  const r1 = x => { const s = x.toFixed(1); return s.endsWith(".0") ? s.slice(0, -2) : s; };
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;

  function analyze(m, trades, hasFeeColumn) {
    const closed = m.closed, wins = closed.filter(c => c.pnl > 0), losses = closed.filter(c => c.pnl < 0);
    const lastDay = trades.reduce((a, t) => Math.max(a, t.day), -Infinity);
    const habits = [];
    const na = (id, title, why) => habits.push({ id, title, grade: null, points: null, value: null, text: why, tip: TIPS[id] });

    // 1. Cutting losses: do you hold losers longer than winners?
    if (wins.length >= 3 && losses.length >= 3) {
      const mw = mean(wins.map(c => c.heldDays)), ml = mean(losses.map(c => c.heldDays)), ratio = ml / Math.max(mw, 1);
      const g = gradeLow(ratio, THRESHOLDS.hold);
      habits.push({ id: "hold", title: "Cutting your losses", grade: g, points: points(g), value: ratio, detail: { meanWinDays: mw, meanLossDays: ml },
        text: ratio > 1.05
          ? `You held losing trades for ${r1(ml)} days on average and winning trades for ${r1(mw)}. That's ${r1(ratio)}x longer for the ones that hurt.`
          : `You held losers ${r1(ml)} days and winners ${r1(mw)} days on average. You're not clinging to losing trades.`, tip: TIPS.hold });
    } else na("hold", "Cutting your losses", "Not enough winning and losing trades to compare (I need at least 3 of each).");

    // 2. Win rate vs payoff: do your wins pay for your losses?
    if (wins.length >= 1 && losses.length >= 1 && wins.length + losses.length >= 8) {
      const winRate = wins.length / (wins.length + losses.length), avgWin = mean(wins.map(c => c.pnl)), avgLoss = Math.abs(mean(losses.map(c => c.pnl)));
      const need = avgLoss / (avgWin + avgLoss), edge = (winRate - need) * 100, g = gradeHigh(edge, THRESHOLDS.payoff);
      habits.push({ id: "payoff", title: "Wins vs losses", grade: g, points: points(g), value: edge, detail: { winRate, avgWin, avgLoss, need },
        text: `You win ${pc(winRate)} of your trades. Your average win is ${money(avgWin)} and your average loss is ${money(avgLoss)}, so you need to win ${pc(need)} just to break even. ` + (edge >= 0 ? "You're above that line." : "You're below that line."), tip: TIPS.payoff });
    } else na("payoff", "Wins vs losses", "I need at least 8 closed trades with both wins and losses to grade this.");

    // 3. After a loss: do you jump straight back in?
    const buys = m.sorted.filter(t => t.side === "buy");
    const follow = c => buys.some(b => b.ord > c.exitOrd && b.day <= c.exitDay + 1);
    const eligible = closed.filter(c => c.exitDay < lastDay);
    const L = eligible.filter(c => c.pnl < 0), W = eligible.filter(c => c.pnl > 0);
    if (L.length >= 5 && W.length >= 5) {
      const pL = L.filter(follow).length / L.length, pW = W.filter(follow).length / W.length, gap = (pL - pW) * 100, g = gradeLow(gap, THRESHOLDS.afterloss);
      habits.push({ id: "afterloss", title: "After a loss", grade: g, points: points(g), value: gap, detail: { pLoss: pL, pWin: pW },
        text: `After a losing trade you bought something new within a day ${pc(pL)} of the time, compared with ${pc(pW)} after a winning trade. ` + (gap > 15 ? "You tend to jump back in fast after a loss." : gap < -5 ? "You slow down after losses, which is healthy." : "About the same either way."), tip: TIPS.afterloss });
    } else na("afterloss", "After a loss", "I need at least 5 winning and 5 losing trades to compare.");

    // 4. Concentration: how much of your money went into one stock?
    const byT = {}; let total = 0;
    for (const t of buys) { const v = t.qty * t.price; byT[t.ticker] = (byT[t.ticker] || 0) + v; total += v; }
    const ranked = Object.entries(byT).sort((a, b) => b[1] - a[1]);
    if (ranked.length) {
      const [topT, topV] = ranked[0], share = topV / total, g = gradeLow(share, THRESHOLDS.concentration);
      habits.push({ id: "concentration", title: "Eggs in one basket", grade: g, points: points(g), value: share, detail: { top: topT, n: ranked.length },
        text: ranked.length === 1 ? `All of your money went into ${topT}.` : `${topT} made up ${pc(share)} of the money you put in, across ${ranked.length} stocks.`, tip: TIPS.concentration });
    } else na("concentration", "Eggs in one basket", "No buys found.");

    // 5. Fees
    const fees = trades.reduce((a, t) => a + t.fee, 0), turnover = trades.reduce((a, t) => a + t.qty * t.price, 0);
    if (!hasFeeColumn) na("fees", "What trading costs you", "There's no fee column in your file, so I can't grade this. Add one to see what trading costs you.");
    else if (fees === 0) habits.push({ id: "fees", title: "What trading costs you", grade: "A", points: 4, value: 0, text: "No fees in your file.", tip: TIPS.fees });
    else {
      const p = fees / turnover * 100, g = gradeLow(p, THRESHOLDS.fees), cf = closed.reduce((a, c) => a + c.fees, 0), gross = closed.reduce((a, c) => a + c.pnl, 0) + cf;
      habits.push({ id: "fees", title: "What trading costs you", grade: g, points: points(g), value: p, detail: { fees, turnover },
        text: `You paid ${money(fees)} in fees on ${money(turnover)} traded (${p.toFixed(2)}%).` + (gross > 0 ? ` On your closed trades, fees took ${pc(cf / gross)} of your profit.` : ""), tip: TIPS.fees });
    }

    // Overall + the one thing to fix first
    const graded = habits.filter(h => h.grade);
    let overall = null;
    if (graded.length >= 3) { const gpa = mean(graded.map(h => h.points)); overall = gpa >= 3.5 ? "A" : gpa >= 2.5 ? "B" : gpa >= 1.5 ? "C" : gpa >= 0.5 ? "D" : "F"; }
    const worst = graded.slice().sort((a, b) => a.points - b.points)[0] || null;   // stable sort keeps the habit order on ties
    const net = closed.reduce((a, c) => a + c.pnl, 0);
    return {
      habits, overall, fixFirst: worst && worst.points <= 2 ? worst : null, watch: worst,
      summary: { nClosed: closed.length, nWins: wins.length, nLosses: losses.length, netPnl: net, totalFees: fees, turnover, nTickers: ranked.length,
        firstDay: trades.length ? Math.min.apply(null, trades.map(t => t.day)) : null, lastDay: isFinite(lastDay) ? lastDay : null,
        open: m.open, unmatchedSellQty: m.unmatchedSellQty, hasFeeColumn },
      points: closed.map(c => ({ ticker: c.ticker, held: c.heldDays, ret: c.ret, pnl: c.pnl, exit: c.exitDay })),
    };
  }

  /* ------------------------------------------------------------ the API */
  function labelMap(header, map) { const o = {}; for (const k in map) o[k] = header[map[k]]; return o; }

  // Main entry: CSV text (and optionally a column map the person picked) -> result object.
  function run(text, override) {
    let rows;
    try { rows = parseCSV(text); } catch (e) { return { status: "error", message: "I couldn't read that file as a CSV." }; }
    if (rows.length < 2) return { status: "error", message: "That file looks empty. It needs a header row and your trades." };
    // find the header: some brokers put notes above it
    let h = 0;
    for (let i = 0; i < Math.min(rows.length, 12); i++) { const g = guessColumns(rows[i]); if (["date", "ticker", "qty", "price"].filter(k => g[k] != null).length >= 3) { h = i; break; } }
    const header = rows[h], data = rows.slice(h + 1);
    let map = override || guessColumns(header);
    const need = ["date", "ticker", "qty", "price"];
    // a side column is optional only if quantities carry a sign
    const signed = map.qty != null && data.some(r => parseNumber(r[map.qty]) < 0);
    const sideOk = map.side != null && data.filter(r => parseSide(r[map.side]) != null).length >= data.length * 0.6;   // buy, sell or short all count as "a side column"
    if (!override && (need.some(k => map[k] == null) || (!sideOk && !signed))) {
      if (!sideOk) delete map.side;
      return { status: "needs_mapping", header, guess: map, rowCount: data.length, rows: data };
    }
    if (override && !sideOk && override.side != null && !signed) { /* user chose; let it through, bad rows will be counted */ }
    const t = toTrades(data, map);
    if (!t.trades.length) return { status: "error", message: t.skipped.unsupported ? "Your file only has short sales or covers. I can only grade normal buy-then-sell trades for now." : "I couldn't find any valid trades. Check the column choices (date, ticker, buy/sell, quantity, price)." };
    const m = matchTrades(t.trades);
    if (m.closed.length < 5) return { status: "error", message: `I found ${t.trades.length} trades, but only ${m.closed.length} of them ${m.closed.length === 1 ? "is a closed trade" : "are closed trades"} (a buy that you later sold). I need at least 5 to grade you. Open positions don't count until you sell.` };
    const report = analyze(m, t.trades, map.fee != null);
    report.read = { columns: labelMap(header, map), nRows: data.length, nTrades: t.trades.length, skipped: t.skipped, dateStyle: t.dateStyle };
    return { status: "ok", report };
  }

  // Used by Rough Year: what do I still hold? Net open positions from a broker file (no minimum of closed trades).
  function holdings(text, override) {
    let rows;
    try { rows = parseCSV(text); } catch (e) { return { status: "error", message: "I couldn't read that file as a CSV." }; }
    if (rows.length < 2) return { status: "error", message: "That file looks empty. It needs a header row and your trades." };
    let h = 0;
    for (let i = 0; i < Math.min(rows.length, 12); i++) { const g = guessColumns(rows[i]); if (["date", "ticker", "qty", "price"].filter(k => g[k] != null).length >= 3) { h = i; break; } }
    const header = rows[h], data = rows.slice(h + 1), map = override || guessColumns(header);
    const signed = map.qty != null && data.some(r => parseNumber(r[map.qty]) < 0);
    const sideOk = map.side != null && data.filter(r => parseSide(r[map.side]) != null).length >= data.length * 0.6;
    if (["date", "ticker", "qty", "price"].some(k => map[k] == null) || (!sideOk && !signed)) return { status: "error", message: "I couldn't tell which columns are the date, ticker, buy/sell, quantity and price. Type your stocks in instead, or rename the headers in the file." };
    const t = toTrades(data, map);
    if (!t.trades.length) return { status: "error", message: "I couldn't find any valid buys in that file." };
    const m = matchTrades(t.trades);
    return { status: "ok", positions: m.open, nTrades: t.trades.length, skipped: t.skipped };
  }

  return { holdings, run, parseCSV, guessColumns, parseNumber, parseDate, dateStyle, parseSide, toTrades, matchTrades, analyze, dayToISO, money, THRESHOLDS, TIPS, gradeLow, gradeHigh };
});
