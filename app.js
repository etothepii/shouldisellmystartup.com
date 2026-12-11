/* UI for shouldisellmystartup.com — state lives in localStorage. */
(function () {
  'use strict';
  var K = window.Kelly;
  var LS_KEY = 'shouldisellmystartup:v1';
  var DEFAULTS = {
    fortune: 500e3, prefs: 0, stake: 30,
    salePrice: 20e6, pFail: 15, pKill: 20,
    dilution: 0, pZero: 90, dist: 'pareto',
    pt1p: 2, pt1x: 100e6, pt2p: 1, pt2x: 1e9,
    capOn: 0, cap: 1e9
  };
  var LABELS = {
    fortune: 'your outside fortune',
    prefs: 'the preferences',
    stake: 'your share',
    salePrice: 'the sale price',
    pFail: 'the chance the deal fails',
    pKill: 'the chance a failed deal kills the company',
    dilution: 'the future dilution',
    pZero: 'the chance of zero',
    pt1p: 'the first point’s probability',
    pt1x: 'the first point’s value',
    pt2p: 'the second point’s probability',
    pt2x: 'the second point’s value',
    cap: 'the maximum price'
  };

  var $ = function (id) { return document.getElementById(id); };
  var state = load();
  var controls = {};
  // Result of the most recent press of a "solve" button. Solving is one-shot:
  // the value is set once and any later edit clears this, so nothing re-solves.
  var lastSolve = null;
  var TOSS_UP = 0.01;   // options within 1% of each other count as a toss-up
  function edited() { lastSolve = null; update(); }

  // ---------- persistence ----------
  function load() {
    var s = {}, k, saved = {};
    try { saved = JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch (e) { saved = {}; }
    for (k in DEFAULTS) {
      s[k] = DEFAULTS[k];
      if (k === 'dist') { if (K.DISTS[saved.dist]) s.dist = saved.dist; }
      else if (typeof saved[k] === 'number' && isFinite(saved[k])) s[k] = saved[k];
    }
    applyLink(s);
    return s;
  }

  // ---------- shareable links ----------
  // A link carries every input as a query parameter named after its state key.
  function makeLink() {
    var q = Object.keys(DEFAULTS).map(function (k) { return k + '=' + encodeURIComponent(state[k]); });
    return location.href.split(/[?#]/)[0] + '?' + q.join('&');
  }
  // Values in the URL win over saved ones. The query is then dropped from the
  // address bar so that a reload keeps later edits rather than reverting to the link.
  function applyLink(s) {
    var params, k, v, found = false;
    try { params = new URLSearchParams(location.search); } catch (e) { return; }
    for (k in DEFAULTS) {
      if (!params.has(k)) continue;
      if (k === 'dist') { if (K.DISTS[params.get(k)]) { s.dist = params.get(k); found = true; } continue; }
      v = parseFloat(params.get(k));
      if (isFinite(v) && v >= 0) { s[k] = v; found = true; }
    }
    if (found) {
      try { history.replaceState(null, '', location.pathname); } catch (e) { /* file:// in some browsers */ }
    }
  }
  function copyText(text, done) {
    var fallback = function () {
      var t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(t);
      done(ok);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
    } else fallback();
  }
  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { /* private mode */ }
  }

  // ---------- formatting ----------
  function money(n) { return (n < 0 ? '−$' : '$') + K.compact(Math.abs(n)); }
  function moneyInput(n) {
    if (!isFinite(n)) return '';
    return n >= 100 ? Math.round(n).toLocaleString('en-US') : String(+n.toFixed(2));
  }
  function pctInput(n) { return String(+n.toFixed(n < 1 ? 3 : 2)); }
  function pct(n) { return pctInput(n) + '%'; }
  function fmt(key, v) { return K.MONEY_KEYS[key] ? '$' + moneyInput(v) : pct(v); }

  function parse(key, str) {
    var t = String(str).replace(/[$,%\s]/g, '').toLowerCase();
    var m = /^(\d*\.?\d+)(k|m|mm|b|bn|t)?$/.exec(t);
    if (!m) return NaN;
    var mult = { k: 1e3, m: 1e6, mm: 1e6, b: 1e9, bn: 1e9, t: 1e12 }[m[2]] || 1;
    if (m[2] && !K.MONEY_KEYS[key]) return NaN;
    return parseFloat(m[1]) * mult;
  }

  // ---------- build controls ----------
  Array.prototype.forEach.call(document.querySelectorAll('[data-ctl]'), function (el) {
    var key = el.getAttribute('data-ctl'), isMoney = !!K.MONEY_KEYS[key];
    el.className = 'ctl ' + (isMoney ? 'money' : 'pct');
    el.innerHTML =
      (isMoney ? '<span class="affix">$</span>' : '') +
      '<input type="text" inputmode="decimal" autocomplete="off" aria-label="' + LABELS[key] + '">' +
      (isMoney ? '' : '<span class="affix">%</span>') +
      '<button type="button" class="slack" title="Solve for ' + LABELS[key] +
      ' once: set it to the value where Kelly is indifferent">solve</button>';
    var input = el.querySelector('input'), btn = el.querySelector('button');
    controls[key] = { el: el, input: input, btn: btn };

    input.addEventListener('input', function () {
      var v = parse(key, input.value);
      el.classList.toggle('bad', !isFinite(v));
      if (isFinite(v)) { state[key] = v; edited(); }
    });
    input.addEventListener('blur', function () { el.classList.remove('bad'); paintInputs(); });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') input.blur(); });
    btn.addEventListener('click', function () {
      var r = K.solve(state, key);
      if (!r.error) state[key] = r.value;
      lastSolve = { key: key, result: r };
      update();
    });
  });

  Object.keys(K.DISTS).forEach(function (d) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.textContent = K.DISTS[d].label;
    b.addEventListener('click', function () { state.dist = d; edited(); });
    $('dist').appendChild(b);
    K.DISTS[d].button = b;
  });

  // Maximum price: ticking the box starts it at the least likely point's value.
  $('capOn').addEventListener('change', function () {
    state.capOn = this.checked ? 1 : 0;
    if (this.checked) state.cap = K.topPoint(state);
    edited();
  });

  // "How this works" tooltip: hover or focus shows it; click pins it for touch.
  var info = $('info'), infoBtn = info.querySelector('button');
  function setInfo(open) {
    info.classList.toggle('open', open);
    infoBtn.setAttribute('aria-expanded', String(open));
  }
  infoBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    setInfo(!info.classList.contains('open'));
  });
  document.addEventListener('click', function (e) { if (!info.contains(e.target)) setInfo(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { setInfo(false); infoBtn.blur(); } });

  var linkBtn = $('link'), linkTimer;
  linkBtn.addEventListener('click', function () {
    var url = makeLink();
    copyText(url, function (ok) {
      if (!ok) { window.prompt('Copy this link:', url); return; }
      linkBtn.textContent = 'Link copied';
      linkBtn.classList.add('done');
      clearTimeout(linkTimer);
      linkTimer = setTimeout(function () { linkBtn.textContent = 'Make link'; linkBtn.classList.remove('done'); }, 1800);
    });
  });

  $('reset').addEventListener('click', function () {
    var k; for (k in DEFAULTS) state[k] = DEFAULTS[k];
    edited();
  });

  // ---------- render ----------
  function paintInputs() {
    Object.keys(controls).forEach(function (key) {
      var c = controls[key], isSlack = !!lastSolve && lastSolve.key === key && !lastSolve.result.error;
      if (document.activeElement !== c.input || isSlack) {
        c.input.value = K.MONEY_KEYS[key] ? moneyInput(state[key]) : pctInput(state[key]);
      }
      c.el.classList.toggle('is-slack', isSlack);
    });
  }

  function update() {
    var def = K.DISTS[state.dist];
    var res = K.evaluate(state);
    save();

    Object.keys(K.DISTS).forEach(function (d) {
      K.DISTS[d].button.setAttribute('aria-checked', String(d === state.dist));
    });
    $('dist-blurb').textContent = def.blurb;
    $('row2').hidden = def.points < 2;
    $('row1').querySelector('.with-prob').hidden = !!def.noProb;
    $('row1').querySelector('.no-prob').hidden = !def.noProb;
    $('cap-row').hidden = !!def.noProb;
    $('capOn').checked = !!state.capOn;
    controls.cap.el.hidden = !state.capOn;
    $('fit-note').textContent = res.error ? '' :
      (res.fit.describe ? 'Fitted ' + def.label + ': ' + res.fit.describe + '. ' : '') +
      'Values are for the whole company.';

    paintInputs();
    paintVerdict(res);
    lastRes = res;
    drawChart(res);
  }

  function paintVerdict(res) {
    var v = $('verdict'), notes = [];
    v.className = 'verdict';
    $('scores').innerHTML = '';
    if (res.error) {
      $('v-eyebrow').textContent = 'Check your inputs';
      $('v-head').textContent = 'Hmm.';
      $('v-sub').textContent = res.error;
      $('notes').innerHTML = '';
      return;
    }
    var other = function (d) { return d === 'sell' ? 'hold' : 'sell'; };
    var key = lastSolve && lastSolve.key, solved = lastSolve && lastSolve.result;
    // Toss-up when the two "worth to you" figures are within 1% of each other.
    var even = Math.abs(res.ceSell - res.ceHold) <= TOSS_UP * Math.max(Math.abs(res.ceSell), Math.abs(res.ceHold));

    if (even) {
      v.classList.add('even');
      $('v-eyebrow').textContent = 'Kelly is indifferent';
      $('v-head').textContent = 'Toss-up.';
      $('v-sub').innerHTML = !(solved && !solved.error)
        ? 'Selling is worth a certain <strong>' + money(res.ceSell) + '</strong> to you and holding <strong>' + money(res.ceHold) + '</strong>. That is within 1% of each other, too close to call.'
        : 'Selling and holding are worth the same to you when ' + LABELS[key] +
        ' is <strong>' + fmt(key, solved.value) + '</strong>. Above that, ' + solved.above +
        '. Below it, ' + other(solved.above) + '.';
    } else {
      v.classList.add(res.decision);
      $('v-eyebrow').textContent = 'Kelly says';
      $('v-head').textContent = res.decision === 'sell' ? 'Sell.' : 'Hold.';
      $('v-sub').innerHTML = res.decision === 'sell'
        ? 'Taking the offer is worth a certain <strong>' + money(res.ceSell) + '</strong> to you. Holding on is only worth <strong>' + money(res.ceHold) + '</strong>.'
        : 'Holding on is worth a certain <strong>' + money(res.ceHold) + '</strong> to you. Taking the offer is only worth <strong>' + money(res.ceSell) + '</strong>.';
    }
    if (solved && solved.error) {
      notes.push(solved.always
        ? 'No break-even exists for ' + LABELS[key] + ': Kelly says ' + solved.always + ' at every value it could take.'
        : 'No break-even could be found for ' + LABELS[key] + ' with the other inputs as they are.');
    }

    $('scores').classList.toggle('picked', !even);
    $('scores').innerHTML = ['sell', 'hold'].map(function (d) {
      var ce = d === 'sell' ? res.ceSell : res.ceHold;
      var ev = d === 'sell' ? res.evSell : res.evHold;
      var e = d === 'sell' ? res.eSell : res.eHold;
      var win = !even && res.decision === d;
      return '<div class="score ' + d + (win ? ' win' : '') + '">' +
        '<h3>' + (d === 'sell' ? 'Sell now' : 'Hold on') + (win ? '<span class="badge">Kelly’s pick</span>' : '') + '</h3>' +
        '<div class="big">' + money(ce) + '</div>' +
        '<div class="cap">worth to you, as a certain payout</div>' +
        '<dl><dt>Average payout</dt><dd>' + (isFinite(ev) ? money(ev) : 'Unbounded') + '</dd>' +
        '<dt>Growth of your fortune</dt><dd>×' + K.compact(Math.exp(e - Math.log(state.fortune))) + '</dd>' +
        '<dt>Expected log-fortune</dt><dd>' + e.toFixed(4) + '</dd></dl></div>';
    }).join('');

    if (!isFinite(res.evHold)) {
      notes.push('The fitted tail is so heavy that its average payout is unbounded, so a pure expected-value view would never sell at any price. Kelly weighs how much each outcome changes your life instead.');
    } else if (!even && (res.evHold > res.evSell) !== (res.decision === 'hold')) {
      notes.push('Average payout points the other way (' + money(res.evSell) + ' selling against ' + money(res.evHold) + ' holding). Kelly disagrees because you only get to run this startup once.');
    }
    if (res.prefs > 0 && res.proceeds === 0) {
      notes.push('The preferences swallow the whole sale price, so selling pays you nothing.');
    } else if (res.prefs > 0) {
      notes.push('After ' + money(res.prefs) + ' of preferences, the sale leaves ' + money(state.salePrice - res.prefs) + ', of which ' + money(res.proceeds) + ' is yours.');
    }
    if (state.pKill === 0 && state.pFail > 0 && state.pFail < 100) {
      notes.push('With no chance of a failed deal killing the company, the chance of it failing cannot change the answer: a dead deal just puts you back to holding.');
    }
    var smaxPct = 100 - state.pZero, def = K.DISTS[state.dist];
    if (!def.noProb && (state.pt1p > smaxPct + 1e-9 || (def.points > 1 && state.pt2p > smaxPct + 1e-9))) {
      notes.push('A point with a probability above ' + pct(smaxPct) + ' sits inside the scenarios set to zero. It still shapes the fit but never pays out.');
    }
    if (res.cap !== null) {
      var capped = Math.min(res.smax, res.fit.sf(res.cap)) * 100;
      if (capped > 0) notes.push('The maximum price holds the company at ' + money(res.cap) + ' in the ' + pct(capped) + ' of scenarios the fitted shape would put above it.');
    }
    $('notes').innerHTML = notes.map(function (n) { return '<li>' + n + '</li>'; }).join('');
  }

  // ---------- chart: chance of at least each payout ----------
  var lastRes = null, geom = null;
  var NS = 'http://www.w3.org/2000/svg';
  function node(tag, attrs, text) {
    var n = document.createElementNS(NS, tag), k;
    for (k in attrs) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    return n;
  }

  function drawChart(res) {
    var svg = $('chart');
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    $('tip').hidden = true;
    geom = null;
    if (!res || res.error) { $('chart-sub').textContent = ''; return; }
    if (!(res.holdStake > 0)) { $('chart-sub').textContent = 'With your stake fully diluted, holding pays you nothing in every scenario.'; return; }

    var stake = res.holdStake, f = res.fit, smax = res.smax, def = K.DISTS[state.dist];
    var P = res.prefs, nothing = (1 - res.payChance) * 100;
    $('chart-sub').textContent = (nothing > 0 ? 'In ' + pct(nothing) + ' of scenarios you get nothing. ' : '') +
      'The curve shows the chance of walking away with at least each amount.';

    var W = svg.clientWidth || 600, H = 300, m = { l: 46, r: 16, t: 26, b: 30 };
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);

    // x range (log10 of your payout)
    var top = stake * (Math.exp(f.lnq(smax / 300)) - P);
    if (!(top > 0)) top = Math.max(res.proceeds, 1);
    var pay = function (s) {
      var v = stake * (Math.exp(f.lnq(s)) - P);
      // Scenarios wiped out by preferences have no place on a log axis, so start the axis six decades below the top.
      return Math.log(v > 0 ? Math.max(v, top / 1e10) : top / 1e6) / Math.LN10;
    };
    var xs = [pay(Math.min(smax, 0.98)), Math.log(top) / Math.LN10];
    if (res.proceeds > 0) xs.push(Math.log(res.proceeds) / Math.LN10);
    var pts = [];
    for (var i = 1; i <= def.points; i++) {
      var px = (state['pt' + i + 'x'] - P) * stake, pp = def.noProb ? smax : state['pt' + i + 'p'] / 100;
      if (px > 0 && pp <= smax + 1e-12) { pts.push({ x: px, p: pp }); xs.push(Math.log(px) / Math.LN10); }
    }
    var x0 = Math.min.apply(null, xs) - 0.4, x1 = Math.max.apply(null, xs) + 0.4;
    x0 = Math.max(x0, x1 - 14);
    var X = function (lx) { return m.l + (lx - x0) / (x1 - x0) * (W - m.l - m.r); };
    var Y = function (p) { return H - m.b - p / smax * (H - m.t - m.b); };
    var chance = function (lx) { return Math.min(smax, f.sf(Math.pow(10, lx) / stake + P)); };

    // grid + axes
    [0, 0.5, 1].forEach(function (t) {
      svg.appendChild(node('line', { class: 'gridline', x1: m.l, x2: W - m.r, y1: Y(t * smax), y2: Y(t * smax) }));
      svg.appendChild(node('text', { x: m.l - 8, y: Y(t * smax) + 4, 'text-anchor': 'end' }, pct(t * smax * 100)));
    });
    var step = Math.ceil((x1 - x0) / Math.max(2, Math.floor((W - m.l - m.r) / 70)));
    for (var d = Math.ceil(x0); d <= x1; d += step) {
      svg.appendChild(node('text', { x: X(d), y: H - 9, 'text-anchor': 'middle' }, '$' + K.compact(Math.pow(10, d))));
    }

    // curve
    var path = '', n = 240, lx, j;
    for (j = 0; j <= n; j++) {
      lx = x0 + (x1 - x0) * j / n;
      path += (j ? 'L' : 'M') + X(lx).toFixed(1) + ' ' + Y(chance(lx)).toFixed(1);
    }
    svg.appendChild(node('path', { class: 'area', d: path + 'L' + X(x1) + ' ' + Y(0) + 'L' + X(x0) + ' ' + Y(0) + 'Z' }));
    svg.appendChild(node('path', { class: 'curve', d: path }));
    pts.forEach(function (p) {
      svg.appendChild(node('circle', { class: 'pt', r: 5, cx: X(Math.log(p.x) / Math.LN10), cy: Y(p.p) }));
    });

    // the offer
    if (res.proceeds > 0) {
      var sx = X(Math.log(res.proceeds) / Math.LN10);
      svg.appendChild(node('line', { class: 'mark', x1: sx, x2: sx, y1: m.t - 4, y2: H - m.b }));
      var right = sx > W - 150;
      svg.appendChild(node('text', { class: 'mark-label', x: sx + (right ? -6 : 6), y: m.t - 10, 'text-anchor': right ? 'end' : 'start' },
        'Sale pays you ' + money(res.proceeds)));
    }

    // hover layer
    var cross = node('line', { class: 'cross', y1: m.t, y2: H - m.b, visibility: 'hidden' });
    var dot = node('circle', { class: 'pt', r: 5, visibility: 'hidden' });
    svg.appendChild(cross); svg.appendChild(dot);
    geom = { x0: x0, x1: x1, m: m, W: W, X: X, Y: Y, chance: chance, cross: cross, dot: dot };
  }

  function hover(e) {
    if (!geom) return;
    var svg = $('chart'), r = svg.getBoundingClientRect(), g = geom;
    var px = Math.max(g.m.l, Math.min(g.W - g.m.r, e.clientX - r.left));
    var lx = g.x0 + (px - g.m.l) / (g.W - g.m.l - g.m.r) * (g.x1 - g.x0);
    var p = g.chance(lx), tip = $('tip');
    g.cross.setAttribute('x1', px); g.cross.setAttribute('x2', px); g.cross.setAttribute('visibility', 'visible');
    g.dot.setAttribute('cx', px); g.dot.setAttribute('cy', g.Y(p)); g.dot.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.textContent = pct(p * 100) + ' chance of at least ' + money(Math.pow(10, lx));
    var half = tip.offsetWidth / 2;
    tip.style.left = Math.max(half, Math.min(g.W - half, px)) + 'px';
    tip.style.top = Math.max(34, g.Y(p)) + 'px';
  }
  function unhover() {
    if (!geom) return;
    geom.cross.setAttribute('visibility', 'hidden');
    geom.dot.setAttribute('visibility', 'hidden');
    $('tip').hidden = true;
  }
  $('chart').addEventListener('pointermove', hover);
  $('chart').addEventListener('pointerdown', hover);
  $('chart').addEventListener('pointerleave', unhover);
  window.addEventListener('resize', function () { drawChart(lastRes); });

  update();
})();
