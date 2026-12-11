// Sanity checks for the Kelly engine. Run: node test.js
var K = require('./kelly.js');
var fails = 0;
function near(name, got, want, tol) {
  var ok = Math.abs(got - want) <= tol * Math.max(1, Math.abs(want));
  if (!ok) fails++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + '  got=' + got + ' want=' + want);
}

var base = {
  fortune: 500e3, salePrice: 20e6, prefs: 0, dilution: 0, stake: 30, pFail: 15, pKill: 20, pZero: 90,
  dist: 'pareto', pt1p: 2, pt1x: 100e6, pt2p: 1, pt2x: 1e9
};
function with_(o) { var c = {}, k; for (k in base) c[k] = base[k]; for (k in o) c[k] = o[k]; return c; }

// 1. Pareto fit reproduces the user's example: 2% >= 100m, 1% >= 1b.
var f = K.fit('pareto', [{ p: 0.02, x: 100e6 }, { p: 0.01, x: 1e9 }]);
near('pareto alpha', f.params.alpha, Math.log(2) / Math.log(10), 1e-12);
near('pareto sf(100m)', f.sf(100e6), 0.02, 1e-9);
near('pareto sf(1b)', f.sf(1e9), 0.01, 1e-9);
near('pareto quantile at 1%', Math.exp(f.lnq(0.01)), 1e9, 1e-9);

// 2. Every 2-point fit passes through both points.
['lognormal', 'weibull'].forEach(function (d) {
  var g = K.fit(d, [{ p: 0.02, x: 100e6 }, { p: 0.01, x: 1e9 }]);
  near(d + ' sf(100m)', g.sf(100e6), 0.02, 1e-5);
  near(d + ' sf(1b)', g.sf(1e9), 0.01, 1e-5);
  near(d + ' quantile at 2%', Math.exp(g.lnq(0.02)), 100e6, 1e-6);
});
var e = K.fit('exponential', [{ p: 0.05, x: 50e6 }]);
near('exponential sf', e.sf(50e6), 0.05, 1e-12);

// 3. Expected log vs closed form: Pareto with a negligible fortune.
//    E[ln X ; top smax] = smax*ln(xm) - (smax*ln(smax) - smax)/alpha
var smax = 0.1, tiny = 1e-9;
var closed = (1 - smax) * Math.log(tiny) + smax * Math.log(f.params.xm) - (smax * Math.log(smax) - smax) / f.params.alpha;
near('expectedLog pareto closed form', K.expectedLog(tiny, 1, 0, f, smax), closed, 1e-6);

// 4. Binary bet closed form.
var r = K.evaluate(with_({ dist: 'fixed', pt1x: 100e6, pZero: 80, pKill: 0 }));
near('fixed eHold', r.eHold, 0.8 * Math.log(500e3) + 0.2 * Math.log(500e3 + 30e6), 1e-7);
near('fixed evHold', r.evHold, 0.2 * 30e6, 1e-12);

// 5. Means: exponential closed form vs numeric, lognormal untruncated.
var ln = K.fit('lognormal', [{ p: 0.5, x: 1e6 }, { p: 0.1586553, x: Math.E * 1e6 }]); // mu=ln 1e6, sigma=1
near('lognormal sigma', ln.params.sigma, 1, 1e-4);
near('lognormal mean', ln.mean(1), 1e6 * Math.exp(0.5), 1e-4);
near('exponential mean', e.mean(1), 1 / e.params.rate, 1e-12);

// 6. Goal seek lands on indifference for every slack variable that has one.
['salePrice', 'prefs', 'fortune', 'stake', 'pFail', 'pKill', 'dilution', 'pZero', 'pt1p', 'pt1x', 'pt2p', 'pt2x'].forEach(function (key) {
  var s = K.solve(base, key);
  if (s.error) { console.log('INFO no break-even for ' + key + ' (always ' + s.always + ')'); return; }
  var o = {}; o[key] = s.value;
  near('solve ' + key + ' = ' + s.value.toPrecision(6) + ' (above → ' + s.above + ')', K.evaluate(with_(o)).diff, 0, 1e-9);
});

// 7. With no failed-deal damage the close probability cannot matter.
var a = K.evaluate(with_({ pKill: 0, pFail: 5 })), b = K.evaluate(with_({ pKill: 0, pFail: 60 }));
near('pFail irrelevant when pKill=0', (a.diff > 0) === (b.diff > 0) ? 1 : 0, 1, 0);

// 8. Preferences come off the top of the sale and of every hold outcome.
var pf = K.evaluate(with_({ dist: 'fixed', pt1x: 100e6, pZero: 80, pKill: 0, pFail: 0, prefs: 15e6 }));
near('prefs proceeds', pf.proceeds, 0.3 * 5e6, 1e-12);
near('prefs eSell', pf.eSell, Math.log(500e3 + 1.5e6), 1e-12);
near('prefs eHold', pf.eHold, 0.8 * Math.log(500e3) + 0.2 * Math.log(500e3 + 0.3 * 85e6), 1e-7);
near('prefs evHold', pf.evHold, 0.2 * 0.3 * 85e6, 1e-12);
near('prefs above sale price pays nothing', K.evaluate(with_({ prefs: 25e6 })).proceeds, 0, 0);
// Exponential is memoryless: E[(X-P)+] = P(X>P)/rate.
var pe = K.evaluate(with_({ dist: 'exponential', pt1p: 5, pt1x: 50e6, pZero: 0, stake: 100, prefs: 10e6 }));
var rate = -Math.log(0.05) / 50e6;
near('prefs exponential evHold', pe.evHold, Math.exp(-rate * 10e6) / rate, 1e-9);

// 9. A failed deal kills the company with prob pKill, otherwise hold is unchanged.
//    15% fail, 20% kill: 3% dead outright, 12% back to the usual hold outcomes.
var kb = K.evaluate(with_({ dist: 'fixed', pt1x: 100e6, pZero: 90 }));
var lnF = Math.log(500e3), lnWin = Math.log(500e3 + 30e6);
near('pKill eSell', kb.eSell, 0.85 * Math.log(500e3 + 6e6) + 0.03 * lnF + 0.12 * (0.9 * lnF + 0.1 * lnWin), 1e-7);
near('pKill evSell', kb.evSell, 0.85 * 6e6 + 0.12 * 0.1 * 30e6, 1e-12);

// 10. Future dilution shrinks the hold stake but not the sale.
var dl = K.evaluate(with_({ dist: 'fixed', pt1x: 100e6, pZero: 80, pKill: 0, dilution: 25, prefs: 15e6 }));
near('dilution proceeds untouched', dl.proceeds, 0.3 * 5e6, 1e-12);
near('dilution eHold', dl.eHold, 0.8 * Math.log(500e3) + 0.2 * Math.log(500e3 + 0.225 * 85e6), 1e-7);
near('dilution evHold', dl.evHold, 0.2 * 0.225 * 85e6, 1e-12);
near('full dilution leaves the fortune', K.evaluate(with_({ dilution: 100 })).ceHold, 0, 1e-6);

// 11. A maximum price caps the company's value in the hold outcomes.
//     Exponential closed form: E[min(X, c)] = (1 - exp(-rate * c)) / rate.
var cx = K.evaluate(with_({ dist: 'exponential', pt1p: 5, pt1x: 50e6, pZero: 0, stake: 100, capOn: 1, cap: 80e6 }));
near('cap exponential evHold', cx.evHold, (1 - Math.exp(-rate * 80e6)) / rate, 1e-5);
near('cap sf above', cx.fit.sf(80e6 + 1), 0, 0);
near('cap sf at', cx.fit.sf(80e6), Math.exp(-rate * 80e6), 1e-12);
//     Pareto capped at its top point: everything from 1% up is worth exactly $1B.
var cp = K.evaluate(with_({ capOn: 1, cap: 1e9 }));
near('cap makes the pareto mean finite', isFinite(cp.evHold) ? 1 : 0, 1, 0);
near('cap lowers eHold', cp.eHold < K.evaluate(base).eHold ? 1 : 0, 1, 0);
near('cap quantile', Math.exp(cp.fit.lnq(0.001)), 1e9, 1e-12);
//     Off, far above the tail, or on a fixed value, it changes nothing.
near('cap off', K.evaluate(with_({ capOn: 0, cap: 1 })).eHold, K.evaluate(base).eHold, 0);
near('cap ignored for fixed', K.evaluate(with_({ dist: 'fixed', capOn: 1, cap: 1 })).eHold, K.evaluate(with_({ dist: 'fixed' })).eHold, 0);
//     Below the preferences, holding pays nothing.
near('cap below prefs', K.evaluate(with_({ capOn: 1, cap: 10e6, prefs: 15e6 })).eHold, Math.log(500e3), 1e-7);
near('cap below prefs evHold', K.evaluate(with_({ capOn: 1, cap: 10e6, prefs: 15e6 })).evHold, 0, 0);
//     Default for a new cap is the least likely point's value.
near('topPoint', K.topPoint(base), 1e9, 0);
near('topPoint swapped', K.topPoint(with_({ pt1p: 1, pt1x: 1e9, pt2p: 2, pt2x: 100e6 })), 1e9, 0);
near('topPoint one point', K.topPoint(with_({ dist: 'exponential' })), 100e6, 0);
var sc = K.solve(with_({ capOn: 1, cap: 1e9 }), 'cap');
if (!sc.error) near('solve cap = ' + sc.value.toPrecision(6), K.evaluate(with_({ capOn: 1, cap: sc.value })).diff, 0, 1e-9);

// 12. A list of preferences, each with the investor's share: they take the
//     bigger of the preference or converting. $2M for 16% and $1M for 5%.
var inv = [{ a: 2e6, m: 'pct', v: 16 }, { a: 1e6, m: 'pct', v: 5 }];
var wf = K.waterfall(inv);
near('waterfall total', wf.total, 3e6, 0);
near('waterfall below prefs', wf.unit(2.5e6), 0, 0);
near('waterfall nobody converts at 12M', wf.unit(12e6), 9e6 / 0.79, 1e-12);
//     First conversion when 100% is worth 2M/16% = 12.5M, i.e. V = 3M + 0.79 * 12.5M.
near('waterfall first breakpoint', wf.segs[1].from, 3e6 + 0.79 * 12.5e6, 1e-12);
near('waterfall continuous at breakpoint', wf.unit(wf.segs[1].from + 1e-3), 12.5e6, 1e-9);
near('waterfall one converts at 15M', wf.unit(15e6), 14e6 / 0.95, 1e-12);
near('waterfall second breakpoint', wf.segs[2].from, 20e6, 1e-12);
near('waterfall all convert at 50M', wf.unit(50e6), 50e6, 1e-12);
[1e6, 5e6, 13e6, 19e6, 80e6].forEach(function (u) { near('waterfall inverse at ' + u, wf.unit(wf.inv(u)), u, 1e-12); });
//     Nobody is better off switching: converters get at least their preference, takers at most.
[4e6, 12e6, 14e6, 19e6, 25e6].forEach(function (V) {
  var u = wf.unit(V), n = wf.at(V).n;
  near('waterfall stable at ' + V, (n >= 1 ? 0.16 * u >= 2e6 : 0.16 * u <= 2e6) && (n >= 2 ? 0.05 * u >= 1e6 : 0.05 * u <= 1e6) ? 1 : 0, 1, 0);
});
//     A valuation gives the same share: $2M at a $12.5M valuation is 16%.
near('waterfall valuation mode', K.waterfall([{ a: 2e6, m: 'val', v: 12.5e6 }, { a: 1e6, m: 'val', v: 20e6 }]).unit(15e6), 14e6 / 0.95, 1e-12);
//     A plain amount behaves exactly as a single off-the-top preference.
near('waterfall plain amount', K.evaluate(with_({ prefs: [{ a: 15e6, m: 'pct', v: 0 }] })).eHold, K.evaluate(with_({ prefs: 15e6 })).eHold, 0);
var pv = K.evaluate(with_({ dist: 'fixed', pt1x: 12e6, pZero: 80, pKill: 0, pFail: 0, stake: 38, salePrice: 15e6, prefs: inv }));
near('investors proceeds', pv.proceeds, 0.38 * 14e6 / 0.95, 1e-12);
near('investors evHold', pv.evHold, 0.2 * 0.38 * 9e6 / 0.79, 1e-12);
near('investors eHold', pv.eHold, 0.8 * Math.log(500e3) + 0.2 * Math.log(500e3 + 0.38 * 9e6 / 0.79), 1e-7);
//     Expected value across segments: exponential, numeric check.
var px2 = K.evaluate(with_({ dist: 'exponential', pt1p: 5, pt1x: 50e6, pZero: 0, stake: 38, prefs: inv }));
var num = 0, steps = 400000, hi = 2e9, dv = hi / steps;
for (var ii = 0; ii < steps; ii++) { var vv = (ii + 0.5) * dv; num += wf.unit(vv) * rate * Math.exp(-rate * vv) * dv; }
near('investors exponential evHold', px2.evHold, 0.38 * num, 1e-6);
near('shares over 100% rejected', K.evaluate(with_({ stake: 90, prefs: inv })).field === 'prefs' ? 1 : 0, 1, 0);

var rr = K.evaluate(base);
console.log('\nbase case:', rr.decision, 'ceHold=$' + K.compact(rr.ceHold), 'ceSell=$' + K.compact(rr.ceSell), 'evHold=' + rr.evHold, 'evSell=' + rr.evSell);
console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
