/* Kelly engine for shouldisellmystartup.com
 *
 * Model
 *   Each investor holds a liquidation preference and a share of the company.
 *   In any exit they take whichever is bigger: the preference, or their share
 *   as if converted to ordinary shares (non-participating preferred). What is
 *   left after the preferences taken is split among everyone else by share:
 *          payout(V) = stake * unit(V)
 *          unit(V)   = max(0, V - prefs taken) / (1 - shares of those who took one)
 *   A preference with no share is simply an amount off the top.
 *   Hold:  company value X is 0 for the bottom pZero of scenarios; above that it
 *          follows the quantiles of a distribution fitted to the user's
 *          "p% chance of at least $x" points (probabilities are unconditional).
 *          An optional maximum price caps X: scenarios the fit puts above the
 *          cap are worth exactly the cap.
 *          Future dilution shrinks your stake in these outcomes only:
 *          your fortune ends at F + (1 - dilution) * payout(X).
 *   Sell:  with prob (1 - pFail) you bank F + payout(salePrice).
 *          with prob pFail the deal dies and you are back to holding, except that
 *          with prob pKill the failed process kills the company outright.
 *   Kelly: pick the option with the higher E[ln(fortune)].
 */
(function (root) {
  'use strict';

  var DISTS = {
    pareto: {
      label: 'Pareto',
      points: 2,
      blurb: 'Power-law tail. Most survivors are small, a few are enormous. The classic venture shape.'
    },
    lognormal: {
      label: 'Log-normal',
      points: 2,
      blurb: 'Outcomes spread evenly in multiples. Heavy tail, but tamer than Pareto.'
    },
    weibull: {
      label: 'Weibull',
      points: 2,
      blurb: 'Flexible tail: stretches from thin to heavy depending on the two points.'
    },
    exponential: {
      label: 'Exponential',
      points: 1,
      blurb: 'Thin tail fixed by a single point. Huge outcomes are very rare.'
    },
    fixed: {
      label: 'Single value',
      points: 1,
      noProb: true,
      blurb: 'Binary bet: either zero, or one fixed value.'
    }
  };

  var MONEY_KEYS = { fortune: 1, salePrice: 1, prefs: 1, pt1x: 1, pt2x: 1, cap: 1 };

  // ---------- normal distribution helpers ----------

  // Acklam's inverse normal CDF (relative error ~1e-9).
  function normInv(p) {
    if (!(p > 0 && p < 1)) return p === 0 ? -Infinity : p === 1 ? Infinity : NaN;
    var a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
    var b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    var c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    var d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    var q, r;
    if (p < 0.02425) {
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p > 1 - 0.02425) return -normInv(1 - p);
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  // Upper-tail normal probability P(Z > z) (abs error ~1e-7).
  function normSf(z) {
    if (z < 0) return 1 - normSf(-z);
    var t = 1 / (1 + 0.2316419 * z);
    var poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI) * poly;
  }

  // ---------- fitting ----------
  // A fit exposes:
  //   lnq(s): log of the value exceeded with probability s (s = upper-tail probability)
  //   sf(x):  probability of exceeding x
  //   mean(smax): E[X ; top smax of scenarios]  (may be Infinity)

  function fit(dist, pts) {
    var def = DISTS[dist];
    if (!def) return { error: 'Unknown distribution.' };
    var i, p;
    for (i = 0; i < def.points; i++) {
      p = pts[i];
      if (!p || !(p.x > 0) || !isFinite(p.x)) return { error: 'Values must be greater than zero.' };
      if (!def.noProb && !(p.p > 0 && p.p < 1)) return { error: 'Point probabilities must be between 0% and 100%.' };
    }
    if (def.points === 2) {
      var hi = pts[0].x > pts[1].x ? pts[0] : pts[1];
      var lo = hi === pts[0] ? pts[1] : pts[0];
      if (!(hi.x > lo.x)) return { error: 'The two points need different values.' };
      if (!(hi.p < lo.p)) return { error: 'The bigger outcome must be the less likely one.' };
      return FITTERS[dist](lo, hi);
    }
    return FITTERS[dist](pts[0]);
  }

  var FITTERS = {
    pareto: function (lo, hi) {
      var alpha = Math.log(lo.p / hi.p) / Math.log(hi.x / lo.x);
      var lnxm = Math.log(lo.x) + Math.log(lo.p) / alpha;
      return {
        params: { alpha: alpha, xm: Math.exp(lnxm) },
        describe: 'tail index α = ' + alpha.toFixed(2),
        lnq: function (s) { return lnxm - Math.log(s) / alpha; },
        sf: function (x) { return x <= 0 ? 1 : Math.min(1, Math.exp(alpha * (lnxm - Math.log(x)))); },
        mean: function (smax) {
          if (alpha <= 1) return Infinity;
          var k = 1 - 1 / alpha;
          return Math.exp(lnxm) * Math.pow(smax, k) / k;
        }
      };
    },
    lognormal: function (lo, hi) {
      var zlo = -normInv(lo.p), zhi = -normInv(hi.p);
      var sigma = (Math.log(hi.x) - Math.log(lo.x)) / (zhi - zlo);
      var mu = Math.log(lo.x) - sigma * zlo;
      return {
        params: { mu: mu, sigma: sigma },
        describe: 'median ' + '$' + compact(Math.exp(mu)) + ', σ = ' + sigma.toFixed(2),
        lnq: function (s) { return mu - sigma * normInv(s); },
        sf: function (x) { return x <= 0 ? 1 : normSf((Math.log(x) - mu) / sigma); },
        mean: function (smax) {
          var e = mu + sigma * sigma / 2;
          if (e > 700) return Infinity;
          // E[X; X > q] = exp(mu + s^2/2) * P(Z > z_q - sigma)
          return Math.exp(e) * (smax >= 1 ? 1 : normSf(-normInv(smax) - sigma));
        }
      };
    },
    weibull: function (lo, hi) {
      var ylo = Math.log(-Math.log(lo.p)), yhi = Math.log(-Math.log(hi.p));
      var k = (yhi - ylo) / (Math.log(hi.x) - Math.log(lo.x));
      var lnlam = Math.log(lo.x) - ylo / k;
      var f = {
        params: { k: k, lambda: Math.exp(lnlam) },
        describe: 'shape k = ' + k.toFixed(2),
        lnq: function (s) { return lnlam + Math.log(-Math.log(s)) / k; },
        sf: function (x) { return x <= 0 ? 1 : Math.exp(-Math.exp(k * (Math.log(x) - lnlam))); },
        mean: function (smax) { return numericMean(f, smax); }
      };
      return f;
    },
    exponential: function (pt) {
      var rate = -Math.log(pt.p) / pt.x;
      return {
        params: { rate: rate },
        describe: 'mean $' + compact(1 / rate),
        lnq: function (s) { return Math.log(-Math.log(s) / rate); },
        sf: function (x) { return x <= 0 ? 1 : Math.exp(-rate * x); },
        mean: function (smax) { return smax * (-Math.log(smax) / rate + 1 / rate); }
      };
    },
    fixed: function (pt) {
      var lx = Math.log(pt.x);
      return {
        params: { value: pt.x },
        describe: '',
        lnq: function () { return lx; },
        sf: function (x) { return x < pt.x ? 1 : 0; },
        mean: function (smax) { return smax * pt.x; }
      };
    }
  };

  // ---------- preferences ----------
  // `prefs` is a plain amount, or a list of { a: amount, m: 'pct' | 'val', v }
  // where v is the investor's share in percent, or the valuation they invested
  // at (their share is then a / v).
  // unit(V) is piecewise linear: investors convert one by one as V rises, in
  // order of the value per 100% (a / share) at which converting beats the preference.
  function waterfall(prefs) {
    var raw = typeof prefs === 'number' ? [{ a: prefs }] : (prefs || []);
    var list = [], i, r, o, P = 0, S = 1;
    for (i = 0; i < raw.length; i++) {
      r = raw[i];
      if (!(r.a >= 0) || !isFinite(r.a)) return { error: 'Preferences cannot be negative.' };
      if (r.m === 'val') {
        if (!(r.v > 0) || !isFinite(r.v)) return { error: 'Each valuation must be greater than zero.' };
        o = r.a / r.v;
        if (o > 1) return { error: 'A preference cannot be bigger than the valuation it was invested at.' };
      } else {
        o = (r.v || 0) / 100;
        if (!(o >= 0 && o <= 1)) return { error: 'Each investor’s share must be between 0% and 100%.' };
      }
      list.push({ A: r.a, o: o, t: o > 0 ? r.a / o : Infinity });
      P += r.a; S -= o;
    }
    if (!(S > 1e-12)) return { error: 'The investors’ shares add up to 100% or more, leaving nothing for you.' };
    list.sort(function (x, y) { return x.t - y.t; });
    var total = P, shares = 1 - S;
    // Segment k applies from company value `from`: k investors have converted.
    var segs = [{ from: P, P: P, S: S, n: 0 }];
    for (i = 0; i < list.length && isFinite(list[i].t); i++) {
      var from = P + S * list[i].t;
      P = Math.max(0, P - list[i].A); S += list[i].o;
      segs.push({ from: from, P: P, S: S, n: i + 1 });
    }
    function at(V) {
      var k = 0, j;
      for (j = 1; j < segs.length; j++) if (segs[j].from <= V) k = j;
      return segs[k];
    }
    return {
      total: total, shares: shares, count: list.length, segs: segs, at: at,
      // Value of 100% of the ordinary shares at company value V.
      unit: function (V) { var s = at(V), u = (V - s.P) / s.S; return u > 0 ? u : 0; },
      // Company value at which 100% of the ordinary shares is worth u.
      inv: function (u) {
        if (!(u > 0)) return segs[0].from;
        var k = 0, j;
        for (j = 1; j < segs.length; j++) if ((segs[j].from - segs[j].P) / segs[j].S <= u) k = j;
        return segs[k].P + segs[k].S * u;
      }
    };
  }

  // Cap a fit at a maximum company value: X becomes min(X, cap).
  function capFit(f, cap) {
    var lc = Math.log(cap);
    var c = {
      params: f.params,
      describe: f.describe,
      cap: cap,
      lnq: function (s) { return Math.min(f.lnq(s), lc); },
      sf: function (x) { return x > cap ? 0 : f.sf(x); },   // chance of at least x
      mean: function (smax) { return numericMean(c, smax); }
    };
    return c;
  }

  // The value of the least likely point: the default for a newly enabled cap.
  function topPoint(st) {
    var def = DISTS[st.dist];
    if (def && def.points === 2 && !(st.pt1p < st.pt2p)) return st.pt2x;
    return st.pt1x;
  }

  // ---------- integration over the top `smax` of scenarios ----------
  // Substituting s = smax * v^4 bunches nodes into the extreme tail, where the
  // integrand has a (mild, integrable) singularity.
  var N = 3000;
  function tailIntegral(smax, g) {
    var sum = 0, h = 1 / N, v, i;
    for (i = 0; i < N; i++) {
      v = (i + 0.5) * h;
      sum += g(smax * v * v * v * v) * v * v * v;
    }
    return 4 * smax * h * sum;
  }

  function numericMean(f, smax) {
    var m = tailIntegral(smax, function (s) { return Math.exp(f.lnq(s)); });
    return isFinite(m) ? m : Infinity;
  }

  // E[ln(F + stake * unit(X))] where X = 0 for the bottom (1 - smax) of
  // scenarios. `prefs` is an amount, a list, or a waterfall.
  function expectedLog(F, stake, prefs, f, smax) {
    var lnF = Math.log(F);
    if (!(stake > 0) || !(smax > 0)) return lnF;
    var w = prefs && prefs.unit ? prefs : waterfall(prefs);
    var lns = Math.log(stake);
    var tail = tailIntegral(smax, function (s) {
      var l = f.lnq(s);
      if (l > 600) return l + lns;         // F and prefs are negligible; avoids overflow
      var v = w.unit(Math.exp(l));
      return v > 0 ? Math.log(F + stake * v) : lnF;
    });
    return (1 - smax) * lnF + tail;
  }

  // E[unit(X)] over the top smax of scenarios, one linear segment at a time.
  function expectedValue(w, f, smax) {
    var total = 0, k, seg, s, sNext, m;
    for (k = 0; k < w.segs.length; k++) {
      seg = w.segs[k];
      s = Math.min(smax, f.sf(seg.from));                                  // scenarios at or above this segment
      sNext = k + 1 < w.segs.length ? Math.min(smax, f.sf(w.segs[k + 1].from)) : 0;
      if (!(s > sNext)) continue;
      m = f.mean(s);
      if (!isFinite(m)) return Infinity;
      total += (m - (sNext > 0 ? f.mean(sNext) : 0) - seg.P * (s - sNext)) / seg.S;
    }
    return total;
  }

  // ---------- evaluation ----------

  function evaluate(st) {
    var F = st.fortune, S = st.salePrice;
    var stake = st.stake / 100, q = st.pFail / 100, k = st.pKill / 100, p0 = st.pZero / 100;
    var dil = (st.dilution || 0) / 100;
    if (!(F > 0) || !isFinite(F)) return { error: 'Your outside fortune must be greater than zero. Kelly scores the logarithm of your fortune, which is undefined at nothing, so with zero it would sell at any price.', field: 'fortune' };
    if (!(S >= 0) || !isFinite(S)) return { error: 'Enter a sale price.', field: 'salePrice' };
    if (!(stake > 0 && stake <= 1)) return { error: 'Your share must be between 0% and 100%.', field: 'stake' };
    if (!(q >= 0 && q <= 1)) return { error: 'The chance the deal fails must be between 0% and 100%.', field: 'pFail' };
    if (!(dil >= 0 && dil <= 1)) return { error: 'Future dilution must be between 0% and 100%.', field: 'dilution' };
    if (!(k >= 0 && k <= 1)) return { error: 'The chance a failed deal kills the company must be between 0% and 100%.', field: 'pKill' };
    if (!(p0 >= 0 && p0 < 1)) return { error: 'The chance of zero must be at least 0% and below 100%.', field: 'pZero' };
    var w = waterfall(st.prefs || 0);
    if (w.error) return { error: w.error, field: 'prefs' };
    if (stake + w.shares > 1 + 1e-9) return { error: 'Your share and the investors’ shares add up to more than 100%.', field: 'prefs' };
    var P = w.total;

    var f = fit(st.dist, [
      { p: st.pt1p / 100, x: st.pt1x },
      { p: st.pt2p / 100, x: st.pt2x }
    ]);
    if (f.error) return { error: f.error, field: 'dist' };
    // A single fixed value has no tail to cap.
    var cap = st.capOn && !DISTS[st.dist].noProb ? st.cap : null;
    if (cap !== null) {
      if (!(cap > 0) || !isFinite(cap)) return { error: 'The maximum price must be greater than zero.', field: 'cap' };
      f = capFit(f, cap);
    }

    var smax = 1 - p0;
    var proceeds = stake * w.unit(S);
    var holdStake = stake * (1 - dil);   // the sale happens before any further dilution
    var eHold = expectedLog(F, holdStake, w, f, smax);
    // Deal fails: the company dies with prob k, otherwise the hold outcomes are unchanged.
    var eAfterFail = k * Math.log(F) + (1 - k) * eHold;
    var eSell = (1 - q) * Math.log(F + proceeds) + q * eAfterFail;
    var evHold = holdStake > 0 ? holdStake * expectedValue(w, f, smax) : 0;

    return {
      fit: f,
      smax: smax,
      eHold: eHold,
      eSell: eSell,
      diff: eSell - eHold,
      ceHold: Math.exp(eHold) - F,       // certain payout you'd value equally
      ceSell: Math.exp(eSell) - F,
      evHold: evHold,
      evSell: (1 - q) * proceeds + (q * (1 - k) > 0 ? q * (1 - k) * evHold : 0),
      proceeds: proceeds,
      prefs: P,                          // every preference added up
      waterfall: w,
      sale: w.at(S),                     // who converts at the sale price
      cap: cap,
      holdStake: holdStake,
      payChance: holdStake > 0 ? Math.min(smax, f.sf(P)) : 0,   // chance holding pays you anything
      decision: eSell >= eHold ? 'sell' : 'hold'
    };
  }

  function diffAt(st, key, v) {
    var c = {}, k;
    for (k in st) c[k] = st[k];
    c[key] = v;
    var r = evaluate(c);
    return r.error ? NaN : r.diff;
  }

  // ---------- goal seek ----------
  // Find the value of st[key] at which sell and hold have equal expected log-wealth.
  // Scans the whole plausible range and returns the break-even closest to the
  // current value, so it is robust to non-monotonic inputs.
  function solve(st, key) {
    var grid = [], i;
    if (MONEY_KEYS[key]) {
      for (i = 0; i <= 280; i++) grid.push(Math.pow(10, i / 20));        // $1 .. $100T
    } else {
      for (i = 0; i <= 400; i++) grid.push(i / 4);                        // 0% .. 100%
    }
    var cur = st[key], best = null, prevV = null, prevD = NaN, anyPos = false, anyNeg = false;
    var dist = function (v) {
      if (!(cur > 0) && MONEY_KEYS[key]) return v;
      return MONEY_KEYS[key] ? Math.abs(Math.log(v / cur)) : Math.abs(v - cur);
    };
    for (i = 0; i < grid.length; i++) {
      var v = grid[i], d = diffAt(st, key, v);
      if (d > 0) anyPos = true;
      if (d < 0) anyNeg = true;
      if (isFinite(d) && isFinite(prevD) && ((d <= 0 && prevD > 0) || (d >= 0 && prevD < 0))) {
        var score = Math.min(dist(prevV), dist(v));
        if (!best || score < best.score) best = { a: prevV, b: v, da: prevD, score: score };
      }
      prevV = v; prevD = d;
    }
    if (!best) {
      return {
        error: true,
        always: anyPos && !anyNeg ? 'sell' : anyNeg && !anyPos ? 'hold' : null
      };
    }
    var a = best.a, b = best.b, da = best.da, m, dm;
    for (i = 0; i < 60; i++) {
      m = MONEY_KEYS[key] ? Math.sqrt(a * b) : (a + b) / 2;
      dm = diffAt(st, key, m);
      if (!isFinite(dm)) break;
      if ((dm > 0) === (da > 0)) { a = m; da = dm; } else { b = m; }
    }
    m = MONEY_KEYS[key] ? Math.sqrt(a * b) : (a + b) / 2;
    // Which way does the decision go above the break-even?
    var up = diffAt(st, key, best.b), down = diffAt(st, key, best.a);
    return { value: m, above: up > down ? 'sell' : 'hold' };
  }

  // ---------- formatting shared with the UI ----------
  function compact(n) {
    if (!isFinite(n)) return '∞';
    var a = Math.abs(n), units = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']], i;
    for (i = 0; i < units.length; i++) {
      if (a >= units[i][0] * 0.9995) {
        var v = n / units[i][0];
        return (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)).replace(/\.0+$|(\.\d*[1-9])0+$/, "$1") + units[i][1];
      }
    }
    return a >= 100 ? n.toFixed(0) : String(+n.toFixed(2));
  }

  var api = {
    DISTS: DISTS, MONEY_KEYS: MONEY_KEYS,
    fit: fit, waterfall: waterfall, topPoint: topPoint, evaluate: evaluate, solve: solve, expectedLog: expectedLog, compact: compact,
    normInv: normInv, normSf: normSf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Kelly = api;
})(this);
