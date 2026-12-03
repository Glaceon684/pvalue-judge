/*!
 * statistics.js — 「p 值判官」统计计算核心
 * ------------------------------------------------------------------
 * 纯 JavaScript 实现，不依赖任何第三方库，浏览器与 Node.js 均可运行。
 * 所有分布函数、检验统计量、效应量、置信区间与功效分析均在本文件中
 * 由算法实际计算得出，不使用任何查表近似或固定数值。
 *
 * 许可证：MIT（见项目根目录 LICENSE）
 */
(function (global) {
  'use strict';

  /* ============================================================
   * 0. 基础工具
   * ============================================================ */

  var Z_MAX = 1e7;

  function isFiniteNumber(x) {
    return typeof x === 'number' && isFinite(x);
  }

  function sum(arr) {
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += arr[i];
    return s;
  }

  function mean(arr) {
    return arr.length ? sum(arr) / arr.length : NaN;
  }

  /** 样本方差（n-1 分母） */
  function variance(arr) {
    var n = arr.length;
    if (n < 2) return NaN;
    var m = mean(arr), s = 0, v;
    for (var i = 0; i < n; i++) {
      v = arr[i] - m;
      s += v * v;
    }
    return s / (n - 1);
  }

  function sd(arr) {
    return Math.sqrt(variance(arr));
  }

  /** 排序并返回新数组 */
  function sorted(arr) {
    return arr.slice().sort(function (a, b) { return a - b; });
  }

  /**
   * 分位数（线性插值，与 R 的 type = 7 / numpy 默认一致）
   * @param {number[]} sortedArr 已升序排序的数组
   */
  function quantileSorted(sortedArr, p) {
    var n = sortedArr.length;
    if (n === 0) return NaN;
    if (n === 1) return sortedArr[0];
    var h = (n - 1) * p;
    var lo = Math.floor(h);
    var hi = Math.ceil(h);
    if (lo === hi) return sortedArr[lo];
    return sortedArr[lo] + (h - lo) * (sortedArr[hi] - sortedArr[lo]);
  }

  function median(arr) {
    return quantileSorted(sorted(arr), 0.5);
  }

  /** 三阶中心矩偏度（与 scipy.stats.skew(bias=True) 一致） */
  function skewness(arr) {
    var n = arr.length, m = mean(arr), s2 = 0, s3 = 0, v;
    if (n < 2) return NaN;
    for (var i = 0; i < n; i++) {
      v = arr[i] - m;
      s2 += v * v;
      s3 += v * v * v;
    }
    var m2 = s2 / n;
    if (m2 === 0) return 0;
    return (s3 / n) / Math.pow(m2, 1.5);
  }

  /** 超额峰度（与 scipy.stats.kurtosis(fisher=True, bias=True) 一致） */
  function kurtosis(arr) {
    var n = arr.length, m = mean(arr), s2 = 0, s4 = 0, v;
    if (n < 2) return NaN;
    for (var i = 0; i < n; i++) {
      v = arr[i] - m;
      s2 += v * v;
      s4 += v * v * v * v;
    }
    var m2 = s2 / n;
    if (m2 === 0) return 0;
    return (s4 / n) / (m2 * m2) - 3;
  }

  /* ============================================================
   * 1. 特殊函数：对数伽马、不完全伽马、不完全贝塔
   * ============================================================ */

  var LANCZOS = [
    676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012,
    9.9843695780195716e-6, 1.5056327351493116e-7
  ];

  function logGamma(x) {
    if (x < 0.5) {
      // 反射公式
      return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
    }
    x -= 1;
    var a = 0.99999999999980993;
    var t = x + 7.5;
    for (var i = 0; i < 8; i++) a += LANCZOS[i] / (x + i + 1);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }

  function gammaFn(x) {
    return Math.exp(logGamma(x));
  }

  /** 正则化下不完全伽马 P(a, x)，级数展开 + 连分式 */
  function gammaP(a, x) {
    if (x < 0 || a <= 0) return NaN;
    if (x === 0) return 0;
    if (x < a + 1) {
      // 级数
      var ap = a, sumv = 1 / a, del = sumv;
      for (var n = 0; n < 1000; n++) {
        ap += 1;
        del *= x / ap;
        sumv += del;
        if (Math.abs(del) < Math.abs(sumv) * 1e-16) break;
      }
      return sumv * Math.exp(-x + a * Math.log(x) - logGamma(a));
    }
    // 连分式（Lentz）
    var FPMIN = 1e-300;
    var b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
    for (var i = 1; i <= 1000; i++) {
      var an = -i * (i - a);
      b += 2;
      d = an * d + b;
      if (Math.abs(d) < FPMIN) d = FPMIN;
      c = b + an / c;
      if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var delt = d * c;
      h *= delt;
      if (Math.abs(delt - 1) < 1e-16) break;
    }
    var q = Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
    return 1 - q;
  }

  /** 正则化上不完全伽马 Q(a, x) */
  function gammaQ(a, x) {
    return 1 - gammaP(a, x);
  }

  /** 不完全贝塔函数 I_x(a, b) — 连分式（Numerical Recipes betacf） */
  function betaI(x, a, b) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var lbeta = logGamma(a + b) - logGamma(a) - logGamma(b);
    var front = Math.exp(lbeta + a * Math.log(x) + b * Math.log(1 - x));
    if (x < (a + 1) / (a + b + 2)) {
      return front * betaCF(x, a, b) / a;
    }
    return 1 - front * betaCF(1 - x, b, a) / b;
  }

  function betaCF(x, a, b) {
    var FPMIN = 1e-300, EPS = 1e-16;
    var qab = a + b, qap = a + 1, qam = a - 1;
    var c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    var h = d;
    for (var m = 1; m <= 1000; m++) {
      var m2 = 2 * m;
      var aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d;
      if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c;
      if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d;
      if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c;
      if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var del = d * c;
      h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }

  /* ============================================================
   * 2. 分布函数
   * ============================================================ */

  function normalPdf(z) {
    return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
  }

  /**
   * 标准正态 CDF
   * 由恒等式 Φ(z) = (1 + erf(z/√2)) / 2 及 erf(x) = P(1/2, x²) 计算，
   * 复用高精度正则化不完全伽马函数，误差约 1e-15。
   */
  function normalCdf(z) {
    if (!isFinite(z)) return z > 0 ? 1 : 0;
    if (z === 0) return 0.5;
    var erf = gammaP(0.5, z * z / 2);
    var cdf = 0.5 * (1 + (z > 0 ? erf : -erf));
    return Math.min(1, Math.max(0, cdf));
  }

  /** 标准正态分位数 — Acklam 算法 + 一步 Halley 精修 */
  function normalQuantile(p) {
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
      1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
      6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
      -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00,
      3.754408661907416e+00];
    var pl = 0.02425, q, r, x;
    if (p < pl) {
      q = Math.sqrt(-2 * Math.log(p));
      x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    } else if (p <= 1 - pl) {
      q = p - 0.5; r = q * q;
      x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
        (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
    } else {
      q = Math.sqrt(-2 * Math.log(1 - p));
      x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    // Halley 精修
    var e = normalCdf(x) - p;
    var u = e * Math.sqrt(2 * Math.PI) * Math.exp(x * x / 2);
    x = x - u / (1 + x * u / 2);
    return x;
  }

  /** t 分布 CDF */
  function tCdf(t, df) {
    if (!isFinite(t)) return t > 0 ? 1 : 0;
    if (!(df > 0)) return NaN;
    var x = df / (df + t * t);
    var p = 0.5 * betaI(x, df / 2, 0.5);
    return t > 0 ? 1 - p : p;
  }

  function tPdf(t, df) {
    return Math.exp(logGamma((df + 1) / 2) - logGamma(df / 2)) /
      Math.sqrt(df * Math.PI) * Math.pow(1 + t * t / df, -(df + 1) / 2);
  }

  /** t 分布分位数（二分法） */
  function tQuantile(p, df) {
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    var lo = -1e4, hi = 1e4;
    for (var i = 0; i < 200; i++) {
      var mid = (lo + hi) / 2;
      if (tCdf(mid, df) < p) lo = mid; else hi = mid;
      if (hi - lo < 1e-12) break;
    }
    return (lo + hi) / 2;
  }

  /** 卡方分布 CDF */
  function chi2Cdf(x, df) {
    if (x <= 0) return 0;
    return gammaP(df / 2, x / 2);
  }

  function chi2Quantile(p, df) {
    if (p <= 0) return 0;
    if (p >= 1) return Infinity;
    var lo = 0, hi = Math.max(1000, df * 10);
    while (chi2Cdf(hi, df) < p) hi *= 2;
    for (var i = 0; i < 200; i++) {
      var mid = (lo + hi) / 2;
      if (chi2Cdf(mid, df) < p) lo = mid; else hi = mid;
      if (hi - lo < 1e-12) break;
    }
    return (lo + hi) / 2;
  }

  function chi2Pdf(x, df) {
    if (x <= 0) return 0;
    return Math.exp((df / 2 - 1) * Math.log(x) - x / 2 - (df / 2) * Math.LN2 - logGamma(df / 2));
  }

  /**
   * 非中心 t 分布 CDF：P(T <= t | df, ncp)
   * 由恒等式 P(T<=t) = E[ Φ(t*sqrt(V/df) - ncp) ] 数值积分得到（V~χ²_df）
   */
  function noncentralTCdf(t, df, ncp) {
    if (!isFinite(t)) return t > 0 ? 1 : 0;
    if (ncp === 0) return tCdf(t, df);
    var upperU = Math.sqrt(chi2Quantile(1 - 1e-11, df) / df);
    var N = 1200;
    var h = upperU / N;
    var total = 0;
    for (var i = 0; i <= N; i++) {
      var u = i * h;
      var x = df * u * u;
      // 变换后的密度 g(u) = f_chi2(df*u^2) * 2*df*u
      var g;
      if (x <= 0) {
        g = 0;
      } else {
        g = Math.exp((df / 2 - 1) * Math.log(x) - x / 2 - (df / 2) * Math.LN2 - logGamma(df / 2)) * 2 * df * u;
      }
      var w = (i === 0 || i === N) ? 1 : (i % 2 === 1 ? 4 : 2);
      total += w * g * normalCdf(t * u - ncp);
    }
    total *= h / 3;
    return Math.min(1, Math.max(0, total));
  }

  /* ============================================================
   * 3. 描述统计
   * ============================================================ */

  /**
   * 完整描述统计
   * @param {number[]} arr
   */
  function describe(arr) {
    var s = sorted(arr);
    var n = s.length;
    if (n === 0) {
      return { n: 0, mean: NaN, sd: NaN, variance: NaN, median: NaN, q1: NaN, q3: NaN, iqr: NaN, min: NaN, max: NaN, skew: NaN, kurt: NaN, se: NaN, outlierCount: 0, outlierRatio: 0, outliers: [] };
    }
    var q1 = quantileSorted(s, 0.25);
    var q3 = quantileSorted(s, 0.75);
    var iqr = q3 - q1;
    var loFence = q1 - 1.5 * iqr;
    var hiFence = q3 + 1.5 * iqr;
    var outliers = [];
    for (var i = 0; i < n; i++) {
      if (s[i] < loFence || s[i] > hiFence) outliers.push(s[i]);
    }
    return {
      n: n,
      mean: mean(s),
      sd: n > 1 ? sd(s) : NaN,
      variance: n > 1 ? variance(s) : NaN,
      median: quantileSorted(s, 0.5),
      q1: q1,
      q3: q3,
      iqr: iqr,
      min: s[0],
      max: s[n - 1],
      skew: n > 2 ? skewness(s) : NaN,
      kurt: n > 3 ? kurtosis(s) : NaN,
      se: n > 1 ? sd(s) / Math.sqrt(n) : NaN,
      outlierCount: outliers.length,
      outlierRatio: outliers.length / n,
      outliers: outliers.slice(0, 200),
      loFence: loFence,
      hiFence: hiFence
    };
  }

  /** Jarque-Bera 正态性检验（χ², df=2） */
  function jarqueBera(arr) {
    var n = arr.length;
    if (n < 8) return { statistic: NaN, p: NaN, df: 2, note: '样本量过小（n<8），不进行 Jarque-Bera 检验' };
    var S = skewness(arr), K = kurtosis(arr);
    var jb = n / 6 * (S * S + K * K / 4);
    return { statistic: jb, p: 1 - chi2Cdf(jb, 2), df: 2, skew: S, kurt: K };
  }

  /* ============================================================
   * 4. Welch 独立双样本 t 检验
   * ============================================================ */

  function welchTTest(a, b, confLevel) {
    var conf = confLevel || 0.95;
    var n1 = a.length, n2 = b.length;
    if (n1 < 2 || n2 < 2) throw new Error('每组至少需要 2 个有效观测值才能进行 t 检验');
    var m1 = mean(a), m2 = mean(b);
    var v1 = variance(a), v2 = variance(b);
    var se = Math.sqrt(v1 / n1 + v2 / n2);
    if (!(se > 0)) throw new Error('两组数据的方差均为 0，Welch t 检验无法计算（统计量为 0/0）');
    var diff = m2 - m1;
    var t = diff / se;
    // Welch–Satterthwaite 自由度
    var dfNum = Math.pow(v1 / n1 + v2 / n2, 2);
    var dfDen = Math.pow(v1 / n1, 2) / (n1 - 1) + Math.pow(v2 / n2, 2) / (n2 - 1);
    var df = dfNum / dfDen;
    var p = 2 * (1 - tCdf(Math.abs(t), df));
    var tcrit = tQuantile(1 - (1 - conf) / 2, df);
    return {
      test: 'Welch 独立双样本 t 检验',
      statisticName: 't',
      statistic: t,
      df: df,
      p: Math.min(1, p),
      mean1: m1, mean2: m2,
      sd1: Math.sqrt(v1), sd2: Math.sqrt(v2),
      variance1: v1, variance2: v2,
      n1: n1, n2: n2,
      meanDiff: diff,
      se: se,
      ciLow: diff - tcrit * se,
      ciHigh: diff + tcrit * se,
      ciLevel: conf,
      tCritical: tcrit
    };
  }

  /** Cohen's d（合并标准差，以 A 组为基准方向：d > 0 表示 B 组更大） */
  function cohensD(a, b) {
    var n1 = a.length, n2 = b.length;
    var v1 = variance(a), v2 = variance(b);
    var sp2 = ((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2);
    var sp = Math.sqrt(sp2);
    if (!(sp > 0)) return NaN;
    return (mean(b) - mean(a)) / sp;
  }

  /** Hedges' g（小样本偏差校正） */
  function hedgesG(a, b) {
    var d = cohensD(a, b);
    var n1 = a.length, n2 = b.length;
    var df = n1 + n2 - 2;
    if (!isFinite(d)) return NaN;
    var J = 1 - 3 / (4 * df - 1);
    return d * J;
  }

  /**
   * Hedges' g 的近似置信区间（大样本正态近似）
   * SE(g) ≈ sqrt((n1+n2)/(n1*n2) + g²/(2*(n1+n2)))
   * 说明：小样本下该区间偏窄，属于近似方法。
   */
  function hedgesGCI(a, b, confLevel) {
    var conf = confLevel || 0.95;
    var g = hedgesG(a, b);
    var n1 = a.length, n2 = b.length;
    if (!isFinite(g)) return { g: NaN, low: NaN, high: NaN, se: NaN, method: '无法计算' };
    var se = Math.sqrt((n1 + n2) / (n1 * n2) + g * g / (2 * (n1 + n2)));
    var z = normalQuantile(1 - (1 - conf) / 2);
    return { g: g, se: se, low: g - z * se, high: g + z * se, method: '大样本正态近似' };
  }

  /** Glass's Δ（仅用 A 组标准差作分母） */
  function glassDelta(a, b) {
    var s1 = sd(a);
    if (!(s1 > 0)) return NaN;
    return (mean(b) - mean(a)) / s1;
  }

  /* ============================================================
   * 5. Mann-Whitney U 检验
   * ============================================================ */

  /** 平均秩（处理结） */
  function ranksOf(values) {
    var n = values.length;
    var idx = [];
    for (var i = 0; i < n; i++) idx.push(i);
    idx.sort(function (x, y) { return values[x] - values[y]; });
    var ranks = new Array(n);
    var i2 = 0;
    while (i2 < n) {
      var j = i2;
      while (j + 1 < n && values[idx[j + 1]] === values[idx[i2]]) j++;
      var avg = (i2 + j + 2) / 2; // 秩从 1 开始：(i2+1 + j+1)/2
      for (var k = i2; k <= j; k++) ranks[idx[k]] = avg;
      i2 = j + 1;
    }
    return ranks;
  }

  /** 精确 Mann-Whitney 零分布（无结时），返回 P(U <= u) 的计数分布 */
  function mwuExactCounts(m, n) {
    // 动态规划：f[i][j][u] 计数，用滚动数组按 U 维度累积
    // 递推：N(m,n,u) = N(m-1,n,u-n) + N(m,n-1,u)
    var maxU = m * n;
    var prev = [], cur = [];
    var i, j, u;
    // 初始化 m=0 或 n=0 时只有 U=0 一种排列
    for (i = 0; i <= m; i++) {
      prev[i] = new Float64Array(maxU + 1);
    }
    // 逐行计算
    var table = [];
    for (i = 0; i <= m; i++) table[i] = new Float64Array(maxU + 1);
    for (i = 0; i <= m; i++) table[i][0] = 1;
    for (j = 0; j <= n; j++) table[0][j] = 0;
    table[0][0] = 1;
    for (i = 1; i <= m; i++) {
      for (j = 1; j <= n; j++) {
        for (u = 0; u <= i * j; u++) {
          var v1 = (u - j >= 0 && u - j <= (i - 1) * j) ? table[i - 1][u - j] : 0;
          var v2 = (u <= i * (j - 1)) ? table[i][u] : 0; // 上一行同 u 值
          table[i][u] = v1 + v2;
        }
      }
    }
    return table[m];
  }

  function logChoose(n, k) {
    return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
  }

  function mannWhitney(a, b, confLevel) {
    var conf = confLevel || 0.95;
    var n1 = a.length, n2 = b.length;
    if (n1 < 1 || n2 < 1) throw new Error('Mann-Whitney U 检验需要两组均至少有 1 个观测值');
    var combined = a.concat(b);
    var ranks = ranksOf(combined);
    var R1 = 0;
    for (var i = 0; i < n1; i++) R1 += ranks[i];
    var U1 = R1 - n1 * (n1 + 1) / 2;
    var U2 = n1 * n2 - U1;
    var U = Math.min(U1, U2);
    var N = n1 + n2;
    var meanU = n1 * n2 / 2;

    // 结校正
    var sortedAll = sorted(combined);
    var tieGroups = [], c = 1;
    for (var t = 1; t < N; t++) {
      if (sortedAll[t] === sortedAll[t - 1]) c++;
      else { if (c > 1) tieGroups.push(c); c = 1; }
    }
    if (c > 1) tieGroups.push(c);
    var tieSum = 0;
    for (var g = 0; g < tieGroups.length; g++) tieSum += Math.pow(tieGroups[g], 3) - tieGroups[g];
    var hasTies = tieGroups.length > 0;
    var varU = n1 * n2 / 12 * ((N + 1) - tieSum / (N * (N - 1)));

    var pExact = null, method = '正态近似（含结校正与连续性校正）';
    if (!hasTies && n1 <= 30 && n2 <= 30) {
      // 精确分布
      var counts = mwuExactCounts(n1, n2);
      var total = 0, cum = 0;
      // total = C(N, n1)
      total = Math.exp(logChoose(N, n1));
      for (var u = 0; u <= U; u++) cum += counts[u];
      var pLower = cum / total;
      pExact = Math.min(1, 2 * pLower);
      method = '精确分布（无结点，样本量允许）';
    }
    // 正态近似（用于效应量 CI 及大样本）
    var z = 0, pApprox = NaN;
    if (varU > 0) {
      z = (Math.abs(U - meanU) - 0.5) / Math.sqrt(varU);
      if (z < 0) z = 0;
      pApprox = 2 * (1 - normalCdf(z));
    }
    var p = (pExact !== null) ? pExact : pApprox;

    // 秩二列相关 r = 1 - 2U/(n1*n2)  —— 方向取 U1
    var rRB = 1 - 2 * U1 / (n1 * n2); // >0 表示 B 组整体偏大
    // AUC（优势概率）= U1/(n1*n2)
    var auc = U1 / (n1 * n2);

    // Hodges–Lehmann 中位数差估计 + 近似置信区间
    var diffs = [];
    for (var p1 = 0; p1 < n2; p1++) for (var p2 = 0; p2 < n1; p2++) diffs.push(b[p1] - a[p2]);
    diffs.sort(function (x, y) { return x - y; });
    var hl = diffs.length ? quantileSorted(diffs, 0.5) : NaN;
    var zc = normalQuantile(1 - (1 - conf) / 2);
    var sdU = Math.sqrt(Math.max(varU, 0));
    var kOff = Math.round(zc * sdU);
    var loIdx = Math.max(0, Math.round(meanU - kOff));
    var hiIdx = Math.min(diffs.length - 1, Math.round(meanU + kOff));
    // 索引映射：第 k 小的差值对应 U 序位
    var ciLow = diffs.length ? diffs[Math.min(loIdx, diffs.length - 1)] : NaN;
    var ciHigh = diffs.length ? diffs[Math.max(0, hiIdx)] : NaN;

    return {
      test: 'Mann-Whitney U 检验',
      statisticName: 'U',
      statistic: U,
      U1: U1, U2: U2,
      n1: n1, n2: n2,
      p: p,
      pExact: pExact,
      pApprox: pApprox,
      z: z,
      method: method,
      hasTies: hasTies,
      tieGroups: tieGroups.length,
      varU: varU,
      rankSum1: R1,
      rankSum2: N * (N + 1) / 2 - R1,
      effectName: '秩二列相关 r',
      effect: rRB,
      auc: auc,
      hlDiff: hl,
      ciLow: conf ? ciLow : NaN,
      ciHigh: conf ? ciHigh : NaN,
      ciLevel: conf,
      ciMethod: 'Hodges–Lehmann 估计 + 正态近似序位区间',
      medianDiff: quantileSorted(sorted(b), 0.5) - quantileSorted(sorted(a), 0.5)
    };
  }

  /* ============================================================
   * 6. 卡方检验 / Fisher 精确检验
   * ============================================================ */

  /**
   * 2×K 列联表卡方独立性检验
   * @param {number[][]} table 行=组别(A,B)，列=类别
   * @param {boolean} yates 是否对 2×2 使用 Yates 连续性校正（scipy 默认 True）
   */
  function chiSquareTest(table, yates) {
    var rows = table.length, cols = table[0].length;
    var rowSums = [], colSums = new Array(cols).fill(0), total = 0;
    var i, j;
    for (i = 0; i < rows; i++) {
      rowSums[i] = 0;
      for (j = 0; j < cols; j++) {
        rowSums[i] += table[i][j];
        colSums[j] += table[i][j];
        total += table[i][j];
      }
    }
    if (total === 0) throw new Error('列联表总频数为 0，无法进行卡方检验');
    var expected = [], chi2 = 0, minExp = Infinity, below5 = 0, cellCount = rows * cols;
    for (i = 0; i < rows; i++) {
      expected[i] = [];
      for (j = 0; j < cols; j++) {
        var e = rowSums[i] * colSums[j] / total;
        expected[i][j] = e;
        if (e < minExp) minExp = e;
        if (e < 5) below5++;
        if (e > 0) chi2 += Math.pow(table[i][j] - e, 2) / e;
      }
    }
    var df = (rows - 1) * (cols - 1);
    var useYates = (yates !== false) && rows === 2 && cols === 2;
    var chi2Used = chi2;
    if (useYates) {
      // Yates 校正：仅对 2×2
      chi2Used = 0;
      for (i = 0; i < 2; i++) {
        for (j = 0; j < 2; j++) {
          var e2 = expected[i][j];
          var d = Math.abs(table[i][j] - e2) - 0.5;
          if (d < 0) d = 0;
          chi2Used += d * d / e2;
        }
      }
    }
    var p = 1 - chi2Cdf(chi2Used, df);
    var n = total;
    var cramerV = Math.sqrt(chi2 / (n * (Math.min(rows, cols) - 1)));
    return {
      test: useYates ? 'Pearson 卡方独立性检验（Yates 连续性校正）' : 'Pearson 卡方独立性检验',
      statisticName: 'χ²',
      statistic: chi2Used,
      statisticUncorrected: chi2,
      df: df,
      p: p,
      n: n,
      expected: expected,
      minExpected: minExp,
      below5Count: below5,
      cellCount: cellCount,
      below5Ratio: below5 / cellCount,
      yates: useYates,
      cramerV: cramerV,
      effectName: "Cramér's V",
      effect: cramerV
    };
  }

  function logFactorial(n) {
    return logGamma(n + 1);
  }

  /** Fisher 精确检验（2×2），双侧 p = 所有概率不大于观测表概率的表格概率之和 */
  function fisherExact2x2(a, b, c, d) {
    var r1 = a + b, r2 = c + d, c1 = a + c, c2 = b + d, n = a + b + c + d;
    if (n === 0) throw new Error('列联表为空，无法进行 Fisher 精确检验');
    function prob(x) {
      // 超几何概率
      return Math.exp(logChoose(r1, x) + logChoose(r2, c1 - x) - logChoose(n, c1));
    }
    var lo = Math.max(0, c1 - r2), hi = Math.min(r1, c1);
    var pObs = prob(a);
    var pTwo = 0, pLess = 0, pGreater = 0, eps = 1e-7;
    for (var x = lo; x <= hi; x++) {
      var px = prob(x);
      if (px <= pObs * (1 + eps)) pTwo += px;
      if (x <= a) pLess += px;
      if (x >= a) pGreater += px;
    }
    pTwo = Math.min(1, pTwo);
    return {
      test: 'Fisher 精确检验',
      statisticName: '—',
      statistic: NaN,
      p: pTwo,
      pLess: Math.min(1, pLess),
      pGreater: Math.min(1, pGreater),
      n: n,
      oddsRatio: (b * c === 0) ? (a * d === 0 ? NaN : Infinity) : (a * d) / (b * c)
    };
  }

  /* ============================================================
   * 7. 比例类指标
   * ============================================================ */

  /** Newcombe 混合评分法：风险差（p2-p1）的置信区间 */
  function riskDiffCI(x1, n1, x2, n2, conf) {
    var p1 = x1 / n1, p2 = x2 / n2;
    var diff = p2 - p1;
    var z = normalQuantile(1 - (1 - conf) / 2);
    function wilson(x, n) {
      var p = x / n;
      var denom = 1 + z * z / n;
      var centre = (p + z * z / (2 * n)) / denom;
      var half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom;
      return [Math.max(0, centre - half), Math.min(1, centre + half)];
    }
    var w1 = wilson(x1, n1), w2 = wilson(x2, n2);
    var low = diff - Math.sqrt(Math.pow(p2 - w2[0], 2) + Math.pow(w1[1] - p1, 2));
    var high = diff + Math.sqrt(Math.pow(w2[1] - p2, 2) + Math.pow(p1 - w1[0], 2));
    return { diff: diff, low: low, high: high, p1: p1, p2: p2, method: 'Newcombe 混合评分法' };
  }

  /** 相对提升率 (p2-p1)/p1 及基于对数比的近似区间 */
  function relativeLiftCI(x1, n1, x2, n2, conf) {
    var p1 = x1 / n1, p2 = x2 / n2;
    if (p1 <= 0 || p2 <= 0) return { lift: p2 / p1 - 1, low: NaN, high: NaN };
    var z = normalQuantile(1 - (1 - conf) / 2);
    var logRR = Math.log(p2 / p1);
    var seLogRR = Math.sqrt(1 / x2 - 1 / n2 + 1 / x1 - 1 / n1);
    return {
      lift: p2 / p1 - 1,
      low: Math.exp(logRR - z * seLogRR) - 1,
      high: Math.exp(logRR + z * seLogRR) - 1,
      method: '对数风险比正态近似'
    };
  }

  /* ============================================================
   * 8. 统计功效与样本量
   * ============================================================ */

  /** 双样本 t 检验功效（非中心 t，双侧） */
  function powerTwoSampleT(effectSize, n1, n2, alpha) {
    if (!(n1 > 1) || !(n2 > 1) || !isFinite(effectSize)) return NaN;
    var df = n1 + n2 - 2;
    var ncp = effectSize / Math.sqrt(1 / n1 + 1 / n2);
    var tcrit = tQuantile(1 - alpha / 2, df);
    // 功效 = P(T' > tcrit) + P(T' < -tcrit)
    var upper = 1 - noncentralTCdf(tcrit, df, ncp);
    var lower = noncentralTCdf(-tcrit, df, ncp);
    return Math.min(1, Math.max(0, upper + lower));
  }

  /** 双样本 t 检验所需样本量（每组，二分搜索；等样本量设计） */
  function sampleSizeT(effectSize, alpha, targetPower, ratio) {
    ratio = ratio || 1;
    if (!(effectSize > 0)) return NaN;
    var lo = 2, hi = 2;
    var n2 = 2;
    for (var iter = 0; iter < 200; iter++) {
      n2 = Math.max(2, Math.round(lo * ratio));
      if (powerTwoSampleT(effectSize, lo, n2, alpha) >= targetPower) break;
      lo = Math.ceil(lo * 1.15) + 1;
      if (lo > 5e6) return Infinity;
    }
    // 在 [lo/1.15, lo] 内二次细化（保持整数）
    var lowN = Math.max(2, Math.floor(lo / 1.15));
    for (var n = lowN; n <= lo + 2; n++) {
      var nB = Math.max(2, Math.round(n * ratio));
      if (powerTwoSampleT(effectSize, n, nB, alpha) >= targetPower) {
        return { n1: n, n2: nB, total: n + nB };
      }
    }
    return { n1: lo, n2: Math.max(2, Math.round(lo * ratio)), total: lo + Math.max(2, Math.round(lo * ratio)) };
  }

  /** 两比例 z 检验功效（双侧，pooled 为零假设方差，非中心为正态近似） */
  function powerTwoProportions(p1, p2, n1, n2, alpha) {
    if (!(p1 > 0 && p1 < 1 && p2 > 0 && p2 < 1)) return NaN;
    var pBar = (p1 * n1 + p2 * n2) / (n1 + n2);
    var se0 = Math.sqrt(pBar * (1 - pBar) * (1 / n1 + 1 / n2));
    var se1 = Math.sqrt(p1 * (1 - p1) / n1 + p2 * (1 - p2) / n2);
    var zc = normalQuantile(1 - alpha / 2);
    var delta = Math.abs(p2 - p1);
    if (!(se1 > 0)) return NaN;
    var zBeta = (delta - zc * se0) / se1;
    return Math.min(1, Math.max(0, normalCdf(zBeta)));
  }

  function sampleSizeProportions(p1, p2, alpha, targetPower) {
    if (!(p1 > 0 && p1 < 1 && p2 > 0 && p2 < 1) || p1 === p2) return NaN;
    var n = 10;
    for (var i = 0; i < 5000; i++) {
      if (powerTwoProportions(p1, p2, n, n, alpha) >= targetPower) {
        return { n1: n, n2: n, total: 2 * n };
      }
      n += Math.max(1, Math.round(n * 0.02));
      if (n > 2e7) return Infinity;
    }
    return Infinity;
  }

  /**
   * Mann-Whitney U 检验功效 — 确定性种子蒙特卡洛模拟
   * 假设：两组数据来自标准差为 1、位置差为 delta 的正态分布（在给定 sd 下换算）
   */
  function powerMWUSimulation(delta, n1, n2, alpha, reps) {
    reps = reps || 1500;
    if (!(delta > 0) || n1 < 2 || n2 < 2) return NaN;
    var seed = 20261207;
    function rand() {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    }
    function randn() {
      var u1 = Math.max(rand(), 1e-12), u2 = rand();
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    }
    var reject = 0;
    for (var r = 0; r < reps; r++) {
      var A = new Array(n1), B = new Array(n2), i;
      for (i = 0; i < n1; i++) A[i] = randn();
      for (i = 0; i < n2; i++) B[i] = randn() + delta;
      var res = mannWhitneyFast(A, B);
      if (res < alpha) reject++;
    }
    return reject / reps;
  }

  /** 快速 MWU p 值（正态近似，供模拟内部使用） */
  function mannWhitneyFast(a, b) {
    var combined = a.concat(b);
    var ranks = ranksOf(combined);
    var n1 = a.length, n2 = b.length, N = n1 + n2;
    var R1 = 0;
    for (var i = 0; i < n1; i++) R1 += ranks[i];
    var U1 = R1 - n1 * (n1 + 1) / 2;
    var U = Math.min(U1, n1 * n2 - U1);
    var varU = n1 * n2 * (N + 1) / 12;
    var z = (Math.abs(U - n1 * n2 / 2) - 0.5) / Math.sqrt(varU);
    if (z < 0) z = 0;
    return 2 * (1 - normalCdf(z));
  }

  /* ============================================================
   * 9. 多元回归以外的一致性工具：转化率汇总
   * ============================================================ */

  function propSummary(x, n, conf) {
    var p = x / n;
    var z = normalQuantile(1 - (1 - conf) / 2);
    var denom = 1 + z * z / n;
    var centre = (p + z * z / (2 * n)) / denom;
    var half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom;
    return {
      p: p, x: x, n: n,
      low: Math.max(0, centre - half),
      high: Math.min(1, centre + half),
      method: 'Wilson 得分区间'
    };
  }

  /* ============================================================
   * 导出
   * ============================================================ */

  var Stats = {
    // 基础
    sum: sum, mean: mean, variance: variance, sd: sd, median: median,
    quantileSorted: quantileSorted, sorted: sorted,
    skewness: skewness, kurtosis: kurtosis,
    // 特殊函数与分布
    logGamma: logGamma, gammaFn: gammaFn, gammaP: gammaP, gammaQ: gammaQ,
    betaI: betaI, normalPdf: normalPdf, normalCdf: normalCdf, normalQuantile: normalQuantile,
    tCdf: tCdf, tPdf: tPdf, tQuantile: tQuantile,
    chi2Cdf: chi2Cdf, chi2Pdf: chi2Pdf, chi2Quantile: chi2Quantile,
    noncentralTCdf: noncentralTCdf,
    // 描述与检验
    describe: describe, jarqueBera: jarqueBera,
    welchTTest: welchTTest, cohensD: cohensD, hedgesG: hedgesG, hedgesGCI: hedgesGCI, glassDelta: glassDelta,
    mannWhitney: mannWhitney, ranksOf: ranksOf,
    chiSquareTest: chiSquareTest, fisherExact2x2: fisherExact2x2,
    riskDiffCI: riskDiffCI, relativeLiftCI: relativeLiftCI, propSummary: propSummary,
    // 功效
    powerTwoSampleT: powerTwoSampleT, sampleSizeT: sampleSizeT,
    powerTwoProportions: powerTwoProportions, sampleSizeProportions: sampleSizeProportions,
    powerMWUSimulation: powerMWUSimulation
  };

  global.PValueJudgeStats = Stats;
  if (typeof module !== 'undefined' && module.exports) module.exports = Stats;
})(typeof window !== 'undefined' ? window : globalThis);
