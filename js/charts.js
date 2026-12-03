/*!
 * charts.js — 轻量级 SVG 图表（无第三方依赖）
 * ------------------------------------------------------------------
 * 为什么自己画：ECharts 等库体积大、依赖 CDN，一旦网络受限图表就会空白。
 * 本项目所有图表均由真实计算结果绘制，采用原生 SVG + viewBox 自适应，
 * 具备 hover 提示、坐标轴、图例与数值标注。
 *
 * 许可证：MIT
 */
(function (global) {
  'use strict';

  var C = {
    A: '#7C97BE',        // A 组：低饱和蓝灰
    A_FILL: 'rgba(124,151,190,0.55)',
    B: '#2F7DF6',        // B 组：主蓝
    B_FILL: 'rgba(47,125,246,0.55)',
    ink: '#10203A',
    ink2: '#43546E',
    ink3: '#7A889F',
    ink4: '#A6B2C6',
    line: '#E3E9F3',
    grid: '#EFF3F9',
    band: 'rgba(47,125,246,0.10)',
    warn: '#D33A3A',
    ok: '#0E9F6E',
    amber: '#C77A0A'
  };

  var W = 560, H = 300;
  var PAD = { l: 46, r: 18, t: 26, b: 42 };

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmt(x, digits) {
    if (x === null || x === undefined || (typeof x === 'number' && !isFinite(x))) return '—';
    if (typeof x !== 'number') return String(x);
    var a = Math.abs(x);
    if (a === 0) return '0';
    if (a < 0.001 || a >= 100000) return x.toExponential(1);
    if (digits === undefined) {
      if (a < 0.01) return x.toFixed(4);
      if (a < 1) return x.toFixed(3);
      if (a < 100) return x.toFixed(2);
      return x.toFixed(a < 1000 ? 1 : 0);
    }
    return x.toFixed(digits);
  }

  /** 生成"好看"的坐标刻度 */
  function niceTicks(min, max, count) {
    if (!isFinite(min) || !isFinite(max)) return [0, 1];
    if (min === max) { min -= 0.5; max += 0.5; }
    var span = max - min;
    var step = Math.pow(10, Math.floor(Math.log(span / count) / Math.LN10));
    var err = (span / count) / step;
    if (err >= 7.5) step *= 10;
    else if (err >= 3.5) step *= 5;
    else if (err >= 1.5) step *= 2;
    var start = Math.floor(min / step) * step;
    var end = Math.ceil(max / step) * step;
    var ticks = [];
    for (var v = start; v <= end + step * 0.5; v += step) {
      ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    }
    return { ticks: ticks, min: start, max: end };
  }

  function svgOpen(extra) {
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" role="img" ' +
      (extra || '') + '>';
  }

  function tip(text) {
    return ' data-tip="' + esc(text).replace(/"/g, '&quot;') + '"';
  }

  function axesX(labels, positions, y0) {
    var out = '';
    positions.forEach(function (x, i) {
      out += '<line x1="' + x + '" y1="' + y0 + '" x2="' + x + '" y2="' + (y0 + 4) +
        '" stroke="' + C.ink4 + '" stroke-width="1"/>';
      out += '<text x="' + x + '" y="' + (y0 + 17) + '" text-anchor="middle" font-size="10.5" fill="' +
        C.ink3 + '">' + esc(labels[i]) + '</text>';
    });
    return out;
  }

  /* ============================================================
   * 1. 两组分布直方图（并列柱）
   * ============================================================ */
  function histogram(el, opt) {
    var A = opt.A || [], B = opt.B || [];
    if (!A.length || !B.length) { el.innerHTML = empty('缺少数据'); return; }
    var all = A.concat(B);
    var min = Math.min.apply(null, all), max = Math.max.apply(null, all);
    if (min === max) { min -= 0.5; max += 0.5; }
    var k = Math.max(6, Math.min(18, Math.round(Math.sqrt(all.length))));
    var binW = (max - min) / k;
    function bins(arr) {
      var c = new Array(k).fill(0);
      arr.forEach(function (v) {
        var i = Math.floor((v - min) / binW);
        if (i >= k) i = k - 1;
        if (i < 0) i = 0;
        c[i]++;
      });
      return c;
    }
    var cA = bins(A), cB = bins(B);
    var maxC = Math.max.apply(null, cA.concat(cB));
    var plotW = W - PAD.l - PAD.r, plotH = H - PAD.t - PAD.b;
    var yScale = niceTicks(0, maxC, 4);
    function y(v) { return PAD.t + plotH - (v - yScale.min) / (yScale.max - yScale.min) * plotH; }
    var slot = plotW / k;
    var bw = Math.max(3, slot * 0.36);

    var s = svgOpen('aria-label="两组数据分布直方图"');
    // 网格
    yScale.ticks.forEach(function (t) {
      var yy = y(t);
      s += '<line x1="' + PAD.l + '" y1="' + yy + '" x2="' + (W - PAD.r) + '" y2="' + yy +
        '" stroke="' + C.grid + '" stroke-width="1"/>';
      s += '<text x="' + (PAD.l - 8) + '" y="' + (yy + 3.5) + '" text-anchor="end" font-size="10" fill="' +
        C.ink4 + '">' + fmt(t, 0) + '</text>';
    });
    // 柱
    for (var i = 0; i < k; i++) {
      var x0 = PAD.l + i * slot;
      var l = min + i * binW, r = l + binW;
      var lab = fmt(l) + ' ~ ' + fmt(r);
      if (cA[i] > 0) {
        var hA = PAD.t + plotH - y(cA[i]);
        s += '<rect x="' + (x0 + slot / 2 - bw - 1) + '" y="' + y(cA[i]) + '" width="' + bw +
          '" height="' + hA + '" fill="' + C.A_FILL + '" stroke="' + C.A + '" stroke-width="0.8" rx="2"' +
          tip('A 组  ' + lab + '\n频数：' + cA[i]) + ' class="ch-hit"/>';
      }
      if (cB[i] > 0) {
        var hB = PAD.t + plotH - y(cB[i]);
        s += '<rect x="' + (x0 + slot / 2 + 1) + '" y="' + y(cB[i]) + '" width="' + bw +
          '" height="' + hB + '" fill="' + C.B_FILL + '" stroke="' + C.B + '" stroke-width="0.8" rx="2"' +
          tip('B 组  ' + lab + '\n频数：' + cB[i]) + ' class="ch-hit"/>';
      }
    }
    // 轴
    s += '<line x1="' + PAD.l + '" y1="' + (PAD.t + plotH) + '" x2="' + (W - PAD.r) + '" y2="' +
      (PAD.t + plotH) + '" stroke="' + C.ink4 + '" stroke-width="1"/>';
    // x 轴刻度（取 5 个）
    var xLabels = [], xPos = [];
    for (var t = 0; t <= 5; t++) {
      var vv = min + (max - min) * t / 5;
      xLabels.push(fmt(vv));
      xPos.push(PAD.l + plotW * t / 5);
    }
    s += axesX(xLabels, xPos, PAD.t + plotH);
    s += '<text x="' + (PAD.l + plotW / 2) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="10.5" fill="' +
      C.ink3 + '">' + esc(opt.xLabel || '指标取值') + '</text>';
    s += '<text x="11" y="' + (PAD.t + plotH / 2) + '" text-anchor="middle" font-size="10.5" fill="' + C.ink3 +
      '" transform="rotate(-90 11 ' + (PAD.t + plotH / 2) + ')">频数</text>';
    // 图例
    s += legend([{ c: C.A, t: 'A 组 (n=' + A.length + ')' }, { c: C.B, t: 'B 组 (n=' + B.length + ')' }]);
    s += '</svg>';
    el.innerHTML = s;
  }

  function legend(items) {
    var x = W - PAD.r;
    var out = '';
    for (var i = items.length - 1; i >= 0; i--) {
      var w = 9 + items[i].t.length * 6.4;
      x -= w;
      out += '<rect x="' + x + '" y="4" width="8" height="8" rx="2" fill="' + items[i].c + '"/>' +
        '<text x="' + (x + 12) + '" y="11.5" font-size="10.5" fill="' + C.ink2 + '">' + esc(items[i].t) + '</text>';
      x -= 12;
    }
    return out;
  }

  /* ============================================================
   * 2. 箱线图
   * ============================================================ */
  function boxplot(el, opt) {
    var a = opt.statA, b = opt.statB;
    if (!a || !b || a.n === 0 || b.n === 0) { el.innerHTML = empty('缺少数据'); return; }
    var lo = Math.min(a.min, b.min, a.loFence, b.loFence);
    var hi = Math.max(a.max, b.max, a.hiFence, b.hiFence);
    var pad = (hi - lo) * 0.08 || 1;
    var yScale = niceTicks(lo - pad, hi + pad, 5);
    var plotW = W - PAD.l - PAD.r, plotH = H - PAD.t - PAD.b;
    function y(v) { return PAD.t + plotH - (v - yScale.min) / (yScale.max - yScale.min) * plotH; }

    var s = svgOpen('aria-label="两组数据箱线图"');
    yScale.ticks.forEach(function (t) {
      var yy = y(t);
      s += '<line x1="' + PAD.l + '" y1="' + yy + '" x2="' + (W - PAD.r) + '" y2="' + yy + '" stroke="' +
        C.grid + '"/>';
      s += '<text x="' + (PAD.l - 8) + '" y="' + (yy + 3.5) + '" text-anchor="end" font-size="10" fill="' +
        C.ink4 + '">' + fmt(t) + '</text>';
    });

    var centers = [PAD.l + plotW * 0.3, PAD.l + plotW * 0.7];
    var bw = 62;
    [[a, 0, C.A, 'A 组'], [b, 1, C.B, 'B 组']].forEach(function (item) {
      var st = item[0], idx = item[1], col = item[2], name = item[3];
      var cx = centers[idx];
      var inliers = st.outliers.filter(function (v) { return v >= st.loFence && v <= st.hiFence; });
      // 上须：不超过上界的最大值
      var up = st.q3, low = st.q1;
      if (st.outliers.length === 0) { up = st.max; low = st.min; }
      else {
        up = Math.min(st.hiFence, st.max);
        low = Math.max(st.loFence, st.min);
        // 若须端点恰好是离群值则回退到四分位
        if (up < st.q3) up = st.q3;
        if (low > st.q1) low = st.q1;
      }
      var q1 = y(st.q1), q3 = y(st.q3), upy = y(up), loy = y(low), med = y(st.median);
      // 须线
      s += '<line x1="' + cx + '" y1="' + q3 + '" x2="' + cx + '" y2="' + upy + '" stroke="' + col +
        '" stroke-width="1.2"/>';
      s += '<line x1="' + cx + '" y1="' + q1 + '" x2="' + cx + '" y2="' + loy + '" stroke="' + col +
        '" stroke-width="1.2"/>';
      s += '<line x1="' + (cx - 15) + '" y1="' + upy + '" x2="' + (cx + 15) + '" y2="' + upy + '" stroke="' + col +
        '" stroke-width="1.4"' + tip(name + ' 上须：' + fmt(up)) + '/>';
      s += '<line x1="' + (cx - 15) + '" y1="' + loy + '" x2="' + (cx + 15) + '" y2="' + loy + '" stroke="' + col +
        '" stroke-width="1.4"' + tip(name + ' 下须：' + fmt(low)) + '/>';
      // 箱体
      s += '<rect x="' + (cx - bw / 2) + '" y="' + q3 + '" width="' + bw + '" height="' + Math.max(1, q1 - q3) +
        '" fill="' + (idx === 0 ? 'rgba(124,151,190,.28)' : 'rgba(47,125,246,.22)') + '" stroke="' + col +
        '" stroke-width="1.3" rx="3"' +
        tip(name + '\nQ3：' + fmt(st.q3) + '\n中位数：' + fmt(st.median) + '\nQ1：' + fmt(st.q1)) + '/>';
      // 中位数
      s += '<line x1="' + (cx - bw / 2) + '" y1="' + med + '" x2="' + (cx + bw / 2) + '" y2="' + med +
        '" stroke="' + C.ink + '" stroke-width="2.2"/>';
      // 离群值
      st.outliers.slice(0, 40).forEach(function (v) {
        s += '<circle cx="' + cx + '" cy="' + y(v) + '" r="2.6" fill="none" stroke="' + C.warn +
          '" stroke-width="1.1" opacity="0.85"' + tip(name + ' 离群值：' + fmt(v)) + '/>';
      });
      // 组名
      s += '<text x="' + cx + '" y="' + (PAD.t + plotH + 17) + '" text-anchor="middle" font-size="11" fill="' +
        C.ink2 + '">' + name + '</text>';
      s += '<text x="' + cx + '" y="' + (PAD.t + plotH + 31) + '" text-anchor="middle" font-size="9.5" fill="' +
        C.ink4 + '">n=' + st.n + ' · 离群 ' + st.outlierCount + '</text>';
    });
    s += '<line x1="' + PAD.l + '" y1="' + (PAD.t + plotH) + '" x2="' + (W - PAD.r) + '" y2="' + (PAD.t + plotH) +
      '" stroke="' + C.ink4 + '"/>';
    s += '<text x="11" y="' + (PAD.t + plotH / 2) + '" text-anchor="middle" font-size="10.5" fill="' + C.ink3 +
      '" transform="rotate(-90 11 ' + (PAD.t + plotH / 2) + ')">' + esc(opt.unit || '取值') + '</text>';
    s += '</svg>';
    el.innerHTML = s;
  }

  /* ============================================================
   * 3. 均值 / 率及置信区间
   * ============================================================ */
  function meanCI(el, opt) {
    var vals = opt.values, lows = opt.lows, highs = opt.highs;
    if (!vals || vals.length < 2) { el.innerHTML = empty('缺少数据'); return; }
    var all = lows.concat(highs).concat(vals).filter(isFinite);
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
    var pad = (hi - lo) * 0.25 || Math.abs(hi || 1) * 0.2;
    var lower = opt.isBinary ? Math.min(lo, 0) : lo - pad * 0.5;
    var yScale = niceTicks(lower, hi + pad, 4);
    var plotW = W - PAD.l - PAD.r, plotH = H - PAD.t - PAD.b;
    function y(v) { return PAD.t + plotH - (v - yScale.min) / (yScale.max - yScale.min) * plotH; }
    var s = svgOpen('aria-label="均值及置信区间对比"');
    yScale.ticks.forEach(function (t) {
      var yy = y(t);
      s += '<line x1="' + PAD.l + '" y1="' + yy + '" x2="' + (W - PAD.r) + '" y2="' + yy + '" stroke="' +
        C.grid + '"/>';
      s += '<text x="' + (PAD.l - 8) + '" y="' + (yy + 3.5) + '" text-anchor="end" font-size="10" fill="' +
        C.ink4 + '">' + fmt(opt.isBinary ? t * 100 : t, opt.isBinary ? 1 : undefined) +
        (opt.isBinary ? '%' : '') + '</text>';
    });
    var colorFor = function (i) { return i === 0 ? C.A : C.B; };
    [0, 1].forEach(function (i) {
      var cx = PAD.l + plotW * (i === 0 ? 0.3 : 0.7);
      var col = colorFor(i);
      // 区间
      s += '<line x1="' + cx + '" y1="' + y(highs[i]) + '" x2="' + cx + '" y2="' + y(lows[i]) +
        '" stroke="' + col + '" stroke-width="2"' +
        tip(opt.labels[i] + ' 估计值：' + fmt(vals[i]) + '\n' + (opt.conf || 95) + '% 区间：[' +
          fmt(lows[i]) + ', ' + fmt(highs[i]) + ']') + '/>';
      s += '<line x1="' + (cx - 12) + '" y1="' + y(highs[i]) + '" x2="' + (cx + 12) + '" y2="' + y(highs[i]) +
        '" stroke="' + col + '" stroke-width="2"/>';
      s += '<line x1="' + (cx - 12) + '" y1="' + y(lows[i]) + '" x2="' + (cx + 12) + '" y2="' + y(lows[i]) +
        '" stroke="' + col + '" stroke-width="2"/>';
      // 点
      s += '<circle cx="' + cx + '" cy="' + y(vals[i]) + '" r="6.5" fill="#fff" stroke="' + col +
        '" stroke-width="2.6"/>';
      s += '<circle cx="' + cx + '" cy="' + y(vals[i]) + '" r="2.6" fill="' + col + '"/>';
      // 数值
      s += '<text x="' + cx + '" y="' + (y(highs[i]) - 9) + '" text-anchor="middle" font-size="10.5" fill="' +
        C.ink2 + '" font-family="ui-monospace,monospace">' + fmt(vals[i]) + '</text>';
      s += '<text x="' + cx + '" y="' + (PAD.t + plotH + 18) + '" text-anchor="middle" font-size="11" fill="' +
        C.ink2 + '">' + esc(opt.labels[i]) + '</text>';
      s += '<text x="' + cx + '" y="' + (PAD.t + plotH + 32) + '" text-anchor="middle" font-size="9.5" fill="' +
        C.ink4 + '">' + (opt.ns ? 'n=' + opt.ns[i] : '') + '</text>';
    });
    s += '<line x1="' + PAD.l + '" y1="' + (PAD.t + plotH) + '" x2="' + (W - PAD.r) + '" y2="' + (PAD.t + plotH) +
      '" stroke="' + C.ink4 + '"/>';
    s += '<text x="11" y="' + (PAD.t + plotH / 2) + '" text-anchor="middle" font-size="10.5" fill="' + C.ink3 +
      '" transform="rotate(-90 11 ' + (PAD.t + plotH / 2) + ')">' + esc(opt.yLabel || '取值') + '</text>';
    s += '</svg>';
    el.innerHTML = s;
  }

  /* ============================================================
   * 4. 差异森林图（与最小有意义效应对比）
   * ============================================================ */
  function forest(el, opt) {
    var diff = opt.diff, low = opt.low, high = opt.high, mme = opt.mme;
    if (!isFinite(diff) || !isFinite(low) || !isFinite(high)) { el.innerHTML = empty('该数据不支持区间图'); return; }
    var span = Math.max(Math.abs(low), Math.abs(high), isFinite(mme) ? mme : 0, Math.abs(diff)) * 1.35 || 1;
    var xmin = Math.min(-span, low - span * 0.15), xmax = Math.max(span, high + span * 0.15);
    var plotW = W - PAD.l - PAD.r, plotH = H - PAD.t - PAD.b;
    function x(v) { return PAD.l + (v - xmin) / (xmax - xmin) * plotW; }
    var yMid = PAD.t + plotH / 2;
    var s = svgOpen('aria-label="差异及置信区间"');
    // 阈值带
    if (isFinite(mme) && mme > 0) {
      s += '<rect x="' + x(-mme) + '" y="' + PAD.t + '" width="' + Math.max(1, x(mme) - x(-mme)) +
        '" height="' + plotH + '" fill="' + C.band + '"/>';
      s += '<line x1="' + x(mme) + '" y1="' + PAD.t + '" x2="' + x(mme) + '" y2="' + (PAD.t + plotH) +
        '" stroke="#BFD4F2" stroke-width="1" stroke-dasharray="3 3"/>';
      s += '<line x1="' + x(-mme) + '" y1="' + PAD.t + '" x2="' + x(-mme) + '" y2="' + (PAD.t + plotH) +
        '" stroke="#BFD4F2" stroke-width="1" stroke-dasharray="3 3"/>';
      s += '<text x="' + x(mme) + '" y="' + (PAD.t + plotH + 30) + '" text-anchor="middle" font-size="9.5" fill="' +
        C.ink4 + '">+MME</text>';
      s += '<text x="' + x(-mme) + '" y="' + (PAD.t + plotH + 30) + '" text-anchor="middle" font-size="9.5" fill="' +
        C.ink4 + '">−MME</text>';
    }
    // 零线
    s += '<line x1="' + x(0) + '" y1="' + (PAD.t - 6) + '" x2="' + x(0) + '" y2="' + (PAD.t + plotH) +
      '" stroke="' + C.ink3 + '" stroke-width="1.2" stroke-dasharray="4 4"/>';
    s += '<text x="' + x(0) + '" y="' + (PAD.t - 12) + '" text-anchor="middle" font-size="10" fill="' + C.ink3 +
      '">无差异 (0)</text>';
    // 区间线
    var col = (low > 0 || high < 0) ? C.B : C.ink3;
    s += '<line x1="' + x(low) + '" y1="' + yMid + '" x2="' + x(high) + '" y2="' + yMid + '" stroke="' + col +
      '" stroke-width="3" stroke-linecap="round"' +
      tip('差异 = ' + fmt(diff) + '\n区间：[' + fmt(low) + ', ' + fmt(high) + ']') + '/>';
    s += '<line x1="' + x(low) + '" y1="' + (yMid - 9) + '" x2="' + x(low) + '" y2="' + (yMid + 9) +
      '" stroke="' + col + '" stroke-width="2.4"/>';
    s += '<line x1="' + x(high) + '" y1="' + (yMid - 9) + '" x2="' + x(high) + '" y2="' + (yMid + 9) +
      '" stroke="' + col + '" stroke-width="2.4"/>';
    // 点估计
    s += '<circle cx="' + x(diff) + '" cy="' + yMid + '" r="7" fill="#fff" stroke="' + col +
      '" stroke-width="2.8"/>';
    s += '<circle cx="' + x(diff) + '" cy="' + yMid + '" r="3" fill="' + col + '"/>';
    s += '<text x="' + x(diff) + '" y="' + (yMid - 16) + '" text-anchor="middle" font-size="11" fill="' + C.ink +
      '" font-weight="600" font-family="ui-monospace,monospace">' + fmt(diff) + '</text>';
    // x 轴
    var xt = niceTicks(xmin, xmax, 5);
    s += '<line x1="' + PAD.l + '" y1="' + (PAD.t + plotH) + '" x2="' + (W - PAD.r) + '" y2="' + (PAD.t + plotH) +
      '" stroke="' + C.ink4 + '"/>';
    xt.ticks.forEach(function (t) {
      if (t < xmin || t > xmax) return;
      s += '<line x1="' + x(t) + '" y1="' + (PAD.t + plotH) + '" x2="' + x(t) + '" y2="' + (PAD.t + plotH + 4) +
        '" stroke="' + C.ink4 + '"/>';
      s += '<text x="' + x(t) + '" y="' + (PAD.t + plotH + 17) + '" text-anchor="middle" font-size="9.8" fill="' +
        C.ink4 + '">' + fmt(t) + '</text>';
    });
    s += '</svg>';
    el.innerHTML = s;
  }

  /* ============================================================
   * 5. 样本量 — 功效曲线
   * ============================================================ */
  function powerCurve(el, opt) {
    var pts = (opt.points || []).filter(function (p) { return isFinite(p.power); });
    if (pts.length < 2) { el.innerHTML = empty('该情形暂不支持功效曲线'); return; }
    var maxN = pts[pts.length - 1].n;
    var plotW = W - PAD.l - PAD.r, plotH = H - PAD.t - PAD.b;
    function x(v) { return PAD.l + (v - pts[0].n) / Math.max(1, maxN - pts[0].n) * plotW; }
    function y(v) { return PAD.t + plotH - v * plotH; }
    var s = svgOpen('aria-label="样本量与统计功效关系"');
    [0, 0.25, 0.5, 0.75, 1].forEach(function (t) {
      s += '<line x1="' + PAD.l + '" y1="' + y(t) + '" x2="' + (W - PAD.r) + '" y2="' + y(t) + '" stroke="' +
        C.grid + '"/>';
      s += '<text x="' + (PAD.l - 8) + '" y="' + (y(t) + 3.5) + '" text-anchor="end" font-size="10" fill="' +
        C.ink4 + '">' + (t * 100) + '%</text>';
    });
    // 目标功效线
    var tp = opt.targetPower || 0.8;
    s += '<line x1="' + PAD.l + '" y1="' + y(tp) + '" x2="' + (W - PAD.r) + '" y2="' + y(tp) +
      '" stroke="' + C.ok + '" stroke-width="1.2" stroke-dasharray="5 4"/>';
    s += '<text x="' + (W - PAD.r) + '" y="' + (y(tp) - 6) + '" text-anchor="end" font-size="9.5" fill="' +
      C.ok + '">目标功效 ' + (tp * 100) + '%</text>';
    // 曲线
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + x(p.n).toFixed(1) + ' ' + y(p.power).toFixed(1); }).join(' ');
    s += '<path d="' + d + '" fill="none" stroke="' + C.B + '" stroke-width="2.4" stroke-linejoin="round"/>';
    s += '<path d="' + d + ' L' + x(maxN) + ' ' + y(0) + ' L' + x(pts[0].n) + ' ' + y(0) + ' Z" fill="rgba(47,125,246,.08)"/>';
    pts.forEach(function (p) {
      s += '<circle cx="' + x(p.n) + '" cy="' + y(p.power) + '" r="3" fill="#fff" stroke="' + C.B +
        '" stroke-width="1.8"' + tip('每组 n = ' + p.n + '\n预期功效：' + (p.power * 100).toFixed(1) + '%') + '/>';
    });
    // 当前样本量
    if (isFinite(opt.currentN) && opt.currentN >= pts[0].n && opt.currentN <= maxN) {
      s += '<line x1="' + x(opt.currentN) + '" y1="' + PAD.t + '" x2="' + x(opt.currentN) + '" y2="' +
        (PAD.t + plotH) + '" stroke="' + C.amber + '" stroke-width="1.2" stroke-dasharray="3 3"/>';
      s += '<text x="' + x(opt.currentN) + '" y="' + (PAD.t - 8) + '" text-anchor="middle" font-size="9.5" fill="' +
        C.amber + '">当前 n=' + Math.round(opt.currentN) + '</text>';
    }
    s += '<line x1="' + PAD.l + '" y1="' + (PAD.t + plotH) + '" x2="' + (W - PAD.r) + '" y2="' + (PAD.t + plotH) +
      '" stroke="' + C.ink4 + '"/>';
    var xt = niceTicks(pts[0].n, maxN, 5);
    xt.ticks.forEach(function (t) {
      if (t < pts[0].n || t > maxN) return;
      s += '<text x="' + x(t) + '" y="' + (PAD.t + plotH + 17) + '" text-anchor="middle" font-size="9.8" fill="' +
        C.ink4 + '">' + (t >= 1000 ? (t / 1000).toFixed(1) + 'k' : t) + '</text>';
    });
    s += '<text x="' + (PAD.l + plotW / 2) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="10.5" fill="' +
      C.ink3 + '">每组样本量</text>';
    s += '<text x="11" y="' + (PAD.t + plotH / 2) + '" text-anchor="middle" font-size="10.5" fill="' + C.ink3 +
      '" transform="rotate(-90 11 ' + (PAD.t + plotH / 2) + ')">预期功效</text>';
    s += '</svg>';
    el.innerHTML = s;
  }

  /* ============================================================
   * 6. 分组柱状图（转化率 / 类别频数）
   * ============================================================ */
  function bars(el, opt) {
    var groups = opt.groups || [];
    if (!groups.length) { el.innerHTML = empty('缺少数据'); return; }
    var maxV = Math.max.apply(null, groups.map(function (g) { return g.value; }).concat([opt.maxHint || 0]));
    var yScale = niceTicks(0, maxV * 1.18 || 1, 4);
    var plotW = W - PAD.l - PAD.r, plotH = H - PAD.t - PAD.b;
    function y(v) { return PAD.t + plotH - (v - 0) / yScale.max * plotH; }
    var s = svgOpen('aria-label="两组结果对比"');
    yScale.ticks.forEach(function (t) {
      var yy = y(t);
      s += '<line x1="' + PAD.l + '" y1="' + yy + '" x2="' + (W - PAD.r) + '" y2="' + yy + '" stroke="' +
        C.grid + '"/>';
      s += '<text x="' + (PAD.l - 8) + '" y="' + (yy + 3.5) + '" text-anchor="end" font-size="10" fill="' +
        C.ink4 + '">' + (opt.isBinary ? (t * 100).toFixed(1) + '%' : fmt(t, 0)) + '</text>';
    });
    var slot = plotW / groups.length;
    var bw = Math.min(58, slot * 0.42);
    groups.forEach(function (g, i) {
      var cx = PAD.l + slot * (i + 0.5);
      var col = i === 0 ? C.A : C.B;
      var h = PAD.t + plotH - y(g.value);
      s += '<rect x="' + (cx - bw / 2) + '" y="' + y(g.value) + '" width="' + bw + '" height="' + Math.max(2, h) +
        '" fill="' + (i === 0 ? C.A_FILL : C.B_FILL) + '" stroke="' + col + '" stroke-width="1.2" rx="4"' +
        tip(g.label + '：' + (opt.isBinary ? (g.value * 100).toFixed(2) + '%' : fmt(g.value)) +
          (isFinite(g.low) ? '\n区间：[' + fmt(g.low) + ', ' + fmt(g.high) + ']' : '')) + '/>';
      // 误差线
      if (isFinite(g.low) && isFinite(g.high)) {
        s += '<line x1="' + cx + '" y1="' + y(g.low) + '" x2="' + cx + '" y2="' + y(g.high) + '" stroke="' +
          C.ink2 + '" stroke-width="1.4"/>';
        s += '<line x1="' + (cx - 7) + '" y1="' + y(g.high) + '" x2="' + (cx + 7) + '" y2="' + y(g.high) +
          '" stroke="' + C.ink2 + '" stroke-width="1.4"/>';
        s += '<line x1="' + (cx - 7) + '" y1="' + y(g.low) + '" x2="' + (cx + 7) + '" y2="' + y(g.low) +
          '" stroke="' + C.ink2 + '" stroke-width="1.4"/>';
      }
      s += '<text x="' + cx + '" y="' + (y(Math.max(g.value, g.high || 0)) - 12) +
        '" text-anchor="middle" font-size="11" font-weight="600" fill="' + C.ink +
        '" font-family="ui-monospace,monospace">' +
        (opt.isBinary ? (g.value * 100).toFixed(1) + '%' : fmt(g.value)) + '</text>';
      s += '<text x="' + cx + '" y="' + (PAD.t + plotH + 18) + '" text-anchor="middle" font-size="11" fill="' +
        C.ink2 + '">' + esc(g.label) + '</text>';
      if (g.sub) {
        s += '<text x="' + cx + '" y="' + (PAD.t + plotH + 32) + '" text-anchor="middle" font-size="9.5" fill="' +
          C.ink4 + '">' + esc(g.sub) + '</text>';
      }
    });
    s += '<line x1="' + PAD.l + '" y1="' + (PAD.t + plotH) + '" x2="' + (W - PAD.r) + '" y2="' + (PAD.t + plotH) +
      '" stroke="' + C.ink4 + '"/>';
    s += '</svg>';
    el.innerHTML = s;
  }

  /** 分类型数据：两组各类别比例 */
  function categoryBars(el, opt) {
    var table = opt.table, labels = opt.labels;
    var plotW = W - PAD.l - PAD.r;
    var totals = [table[0].reduce(function (a, b) { return a + b; }, 0),
      table[1].reduce(function (a, b) { return a + b; }, 0)];
    var groups = [];
    labels.forEach(function (lab, i) {
      groups.push({ label: lab, value: table[1][i] / totals[1], sub: 'B 组' });
    });
    var groupsA = labels.map(function (lab, i) {
      return { label: lab, value: table[0][i] / totals[0], sub: 'A 组' };
    });
    // 画两行小图：A 组与 B 组
    var s = svgOpen('aria-label="两组类别构成对比"');
    var rowH = (H - 40) / 2;
    [0, 1].forEach(function (g) {
      var vals = g === 0 ? groupsA : groups;
      var maxV = Math.max.apply(null, vals.map(function (v) { return v.value; }));
      var baseY = 18 + g * rowH;
      s += '<text x="' + PAD.l + '" y="' + (baseY + 10) + '" font-size="11" font-weight="600" fill="' +
        (g === 0 ? C.A : C.B) + '">' + (g === 0 ? 'A 组' : 'B 组') + ' (n=' + totals[g] + ')</text>';
      var barMaxW = plotW - 40;
      vals.forEach(function (v, i) {
        var y = baseY + 22 + i * 20;
        var w = Math.max(2, v.value / maxV * barMaxW);
        s += '<rect x="' + (PAD.l + 52) + '" y="' + y + '" width="' + w + '" height="12" rx="3" fill="' +
          (g === 0 ? C.A_FILL : C.B_FILL) + '" stroke="' + (g === 0 ? C.A : C.B) + '" stroke-width="0.9"' +
          tip((g === 0 ? 'A 组 ' : 'B 组 ') + v.label + '：' + (v.value * 100).toFixed(1) + '%') + '/>';
        s += '<text x="' + (PAD.l + 48) + '" y="' + (y + 9.5) + '" text-anchor="end" font-size="9.5" fill="' +
          C.ink3 + '">' + esc(v.label) + '</text>';
        s += '<text x="' + (PAD.l + 56 + w) + '" y="' + (y + 9.5) + '" font-size="9.5" fill="' + C.ink2 +
          '" font-family="ui-monospace,monospace">' + (v.value * 100).toFixed(1) + '%</text>';
      });
    });
    s += '</svg>';
    el.innerHTML = s;
  }

  function empty(msg) {
    return '<div class="chart-empty">' + esc(msg || '当前数据类型不适用此图表') + '</div>';
  }

  /* ============================================================
   * 7. 提示气泡绑定（全局一次）
   * ============================================================ */
  function bindTooltips() {
    var tipEl = document.getElementById('chartTooltip');
    if (!tipEl) return;
    document.addEventListener('mousemove', function (e) {
      var t = e.target;
      if (t && t.getAttribute && t.getAttribute('data-tip')) {
        tipEl.textContent = t.getAttribute('data-tip');
        tipEl.classList.add('show');
        tipEl.style.left = e.clientX + 'px';
        tipEl.style.top = (e.clientY - 8) + 'px';
      } else {
        tipEl.classList.remove('show');
      }
    });
    document.addEventListener('scroll', function () { tipEl.classList.remove('show'); }, true);
  }

  global.PValueJudgeCharts = {
    histogram: histogram,
    boxplot: boxplot,
    meanCI: meanCI,
    forest: forest,
    powerCurve: powerCurve,
    bars: bars,
    categoryBars: categoryBars,
    bindTooltips: bindTooltips,
    fmt: fmt
  };
})(typeof window !== 'undefined' ? window : globalThis);
