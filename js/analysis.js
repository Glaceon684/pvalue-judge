/*!
 * analysis.js — 统计检验推荐与指标计算编排
 * ------------------------------------------------------------------
 * 职责：
 *  1) 根据数据类型、样本量、分布形态推荐检验方法，并给出依据、假设与局限；
 *  2) 调用 statistics.js 完成全部指标计算（统计量、p 值、效应量、
 *     置信区间、绝对/相对变化、功效、所需样本量）；
 *  3) 将结果整理为"事实库"（facts），供规则推理引擎使用。
 *
 * 设计原则：
 *  - 不依据正态性检验的 p 值机械地在 t 检验与非参数检验之间切换；
 *  - 不把事后功效作为可信度证据；
 *  - 无法可靠计算的指标明确标注原因，不填充虚假数值。
 * 许可证：MIT
 */
(function (global) {
  'use strict';

  var Stats = (typeof require === 'function' && typeof module !== 'undefined')
    ? require('./statistics.js') : global.PValueJudgeStats;

  var EFFECT_BENCHMARKS = {
    cohenD: [
      { limit: 0.2, label: '小于小效应基准（0.2）' },
      { limit: 0.5, label: '小到中等效应（0.2—0.5）' },
      { limit: 0.8, label: '中等到大效应（0.5—0.8）' },
      { limit: Infinity, label: '大于大效应基准（0.8）' }
    ],
    cramersV: [
      { limit: 0.1, label: '小于小效应基准（0.1）' },
      { limit: 0.3, label: '小到中等关联（0.1—0.3）' },
      { limit: 0.5, label: '中等到强关联（0.3—0.5）' },
      { limit: Infinity, label: '大于强关联基准（0.5）' }
    ],
    rankBiserial: [
      { limit: 0.1, label: '小于小效应基准（0.1）' },
      { limit: 0.3, label: '小到中等效应（0.1—0.3）' },
      { limit: 0.5, label: '中等到大效应（0.3—0.5）' },
      { limit: Infinity, label: '大于大效应基准（0.5）' }
    ]
  };

  function describeEffect(effect, kind) {
    var table = EFFECT_BENCHMARKS[kind] || EFFECT_BENCHMARKS.cohenD;
    var abs = Math.abs(effect);
    for (var i = 0; i < table.length; i++) {
      if (abs < table[i].limit) return table[i].label;
    }
    return table[table.length - 1].label;
  }

  /* ============================================================
   * 1. 方法推荐
   * ============================================================ */

  /**
   * 推荐统计检验方法
   * @param {object} dataset
   * @param {object} settings {alpha, confLevel, mme, mmeType, targetPower, methodOverride}
   */
  function recommendMethod(dataset, settings) {
    settings = settings || {};
    var alpha = settings.alpha || 0.05;
    var rec = {
      method: null,
      label: '',
      dataType: dataset.kind,
      rationale: [],
      assumptions: [],
      hypotheses: { h0: '', h1: '' },
      limitations: [],
      alternatives: [],
      confidence: '中等',
      normalityNote: ''
    };

    if (dataset.kind === 'continuous') {
      var A = dataset.groupA.values, B = dataset.groupB.values;
      var n1 = A.length, n2 = B.length;
      var d1 = Stats.describe(A), d2 = Stats.describe(B);
      var diagA = global.PValueJudgeData ? global.PValueJudgeData.distributionDiagnostics(A) : null;
      var diagB = global.PValueJudgeData ? global.PValueJudgeData.distributionDiagnostics(B) : null;
      var skewMax = Math.max(Math.abs(d1.skew || 0), Math.abs(d2.skew || 0));
      var varRatio = (d1.variance > 0 && d2.variance > 0) ? Math.max(d1.variance / d2.variance, d2.variance / d1.variance) : Infinity;

      rec.rationale.push('数据类型：连续型数值，两组相互独立，适合比较两组的中心位置。');
      rec.rationale.push('样本量：A 组 n = ' + n1 + '，B 组 n = ' + n2 + '。' +
        (n1 >= 30 && n2 >= 30 ? '两组均达到 30，依据中心极限定理，样本均值的抽样分布近似正态，t 检验对原始数据的偏态不敏感。'
          : '存在一组样本量小于 30，需结合分布形态判断。'));
      if (isFinite(varRatio) && varRatio >= 3) {
        rec.rationale.push('两组方差相差约 ' + varRatio.toFixed(1) + ' 倍，方差不齐，因此选择不假定方差相等的 Welch t 检验，而不是合并方差的 Student t 检验。');
      } else {
        rec.rationale.push('两组方差接近（比值约 ' + (isFinite(varRatio) ? varRatio.toFixed(2) : '—') + '），Welch t 检验在小样本下方差接近时与 Student t 检验几乎一致，因此仍采用更稳妥的 Welch 形式。');
      }
      if (skewMax > 1 || (diagA && diagA.flags.length) || (diagB && diagB.flags.length)) {
        var flagText = [];
        if (diagA && diagA.flags.length) flagText.push('A 组：' + diagA.flags.join('；'));
        if (diagB && diagB.flags.length) flagText.push('B 组：' + diagB.flags.join('；'));
        rec.rationale.push('分布形态提示：' + flagText.join('；') + '。');
      }

      // 决策：小样本 + 明显偏态/离群 → 推荐 MWU；否则 Welch
      var smallSample = Math.min(n1, n2) < 15;
      // 严重偏态（|偏度|>2）时，t 检验的稳健性需要较大样本（约 30 以上）才能依靠中心极限定理
      var heavySkew = skewMax > 2 && Math.min(n1, n2) < 30;
      var manyOutliers = (d1.outlierRatio + d2.outlierRatio) / 2 > 0.08;
      if (heavySkew || (smallSample && (skewMax > 1 || manyOutliers))) {
        rec.method = 'mwu';
        rec.label = 'Mann-Whitney U 检验';
        rec.confidence = '中等';
        rec.rationale.push('综合判断：' +
          (heavySkew ? '偏度绝对值超过 2 而最小一组样本量仅 ' + Math.min(n1, n2) + '，均值抽样分布难以依靠中心极限定理近似正态'
            : '样本量较小（最小一组 ' + Math.min(n1, n2) + '）且存在偏态或较多离群值') +
          '，因此推荐基于秩的 Mann-Whitney U 检验——它不依赖正态假设。');
        rec.normalityNote = '本推荐并未仅凭正态性检验的 p 值作判断，而是同时考虑了样本量、偏度、离群值比例与检验稳健性。';
      } else {
        rec.method = 'welch';
        rec.label = 'Welch 独立双样本 t 检验';
        rec.confidence = '较高';
        rec.rationale.push('综合判断：' + (smallSample ? '样本量较小但分布未出现严重偏态，t 检验在此情形下仍具可接受的稳健性。' : '样本量足以支撑均值近似正态，且方差不齐已被 Welch 校正吸收。') + '因此推荐 Welch 独立双样本 t 检验。');
        rec.normalityNote = '即使 Jarque-Bera 检验拒绝正态（p < ' + alpha + '），在大样本或轻度偏态下 t 检验对均值比较仍然稳健，故不据此自动改用非参数检验。';
      }

      rec.hypotheses.h0 = 'H₀：两组总体均值相等（μ_B − μ_A = 0）';
      rec.hypotheses.h1 = 'H₁：两组总体均值不相等（μ_B − μ_A ≠ 0，双侧）';
      rec.assumptions = [
        '两组观测相互独立（不同用户/样本之间不重复测量）',
        '每组数据来自同一总体，组内独立同分布',
        'Welch t 检验不要求两组方差相等，但要求各组均值近似服从正态分布（大样本下由中心极限定理保证）',
        '数据中不含因录入错误产生的极端值（离群值只提示、不自动删除）'
      ];
      rec.limitations = [
        '仅适用于两组独立样本；配对样本、重复测量设计需改用配对 t 检验或混合模型',
        '均值差异显著不代表差异具有实际业务价值，需结合效应量与最小有意义效应判断',
        '若分布极度偏态且样本量小，t 检验的 p 值可能不可靠'
      ];
      rec.alternatives = [
        { method: 'mwu', label: 'Mann-Whitney U 检验', when: '分布严重偏态、样本量小或存在离群值，且关注秩/分布位置差异时' },
        { method: 'welch', label: 'Welch t 检验', when: '关注均值差异，样本量较大或分布近似对称时' }
      ];
    } else if (dataset.kind === 'binary_counts' || dataset.kind === 'binary_rows') {
      var x1 = dataset.countsA[0], m1 = dataset.countsA[1];
      var x2 = dataset.countsB[0], m2 = dataset.countsB[1];
      var table = [[x1, m1 - x1], [x2, m2 - x2]];
      var rowSums = [m1, m2], colSums = [x1 + x2, (m1 - x1) + (m2 - x2)];
      var total = m1 + m2;
      var minExp = Infinity, below5 = 0;
      for (var i = 0; i < 2; i++) {
        for (var j = 0; j < 2; j++) {
          var e = rowSums[i] * colSums[j] / total;
          if (e < minExp) minExp = e;
          if (e < 5) below5++;
        }
      }
      rec.rationale.push('数据类型：二元结果（是否转化/是否点击），可整理为 2×2 列联表。');
      rec.rationale.push('A 组 ' + x1 + '/' + m1 + '（' + (100 * x1 / m1).toFixed(2) + '%），B 组 ' + x2 + '/' + m2 + '（' + (100 * x2 / m2).toFixed(2) + '%）。');
      rec.rationale.push('最小期望频数为 ' + minExp.toFixed(2) + '，' + (below5 > 0 ? '存在期望频数小于 5 的单元格，卡方近似可能失真。' : '全部单元格期望频数不小于 5，满足卡方检验的常规条件。'));

      if (minExp < 5) {
        rec.method = 'fisher';
        rec.label = 'Fisher 精确检验';
        rec.confidence = '较高';
        rec.rationale.push('由于期望频数不足（最小 ' + minExp.toFixed(2) + ' < 5），Pearson 卡方的 χ² 近似不再可靠，因此推荐 Fisher 精确检验，直接基于超几何分布计算精确概率。');
      } else {
        rec.method = 'chi2';
        rec.label = 'Pearson 卡方独立性检验（2×2，Yates 连续性校正）';
        rec.confidence = '较高';
        rec.rationale.push('期望频数条件满足，采用 Pearson 卡方独立性检验；2×2 表默认使用 Yates 连续性校正以降低离散分布带来的偏大风险。');
      }
      rec.hypotheses.h0 = 'H₀：两组转化率相等（p_A = p_B），即组别与结果相互独立';
      rec.hypotheses.h1 = 'H₁：两组转化率不相等（p_A ≠ p_B，双侧）';
      rec.assumptions = [
        '每个观测独立，同一用户只计入一次',
        '样本为随机分配或随机抽样得到',
        '卡方检验要求各单元格期望频数不小于 5（否则改用 Fisher 精确检验）',
        'Fisher 精确检验假定行合计与列合计固定'
      ];
      rec.limitations = [
        '仅能判断"是否存在关联"，不能直接给出差异大小，需结合率差、相对提升与 Cramér\'s V',
        '卡方检验对样本量敏感：大样本下极小差异也可能显著',
        '不能用于同一用户的重复测量（如前后对比）'
      ];
      rec.alternatives = [
        { method: 'chi2', label: 'Pearson 卡方检验', when: '期望频数均 ≥ 5，样本量较大' },
        { method: 'fisher', label: 'Fisher 精确检验', when: '期望频数 < 5、样本量小或比例极端' }
      ];
    } else if (dataset.kind === 'contingency') {
      var chi = Stats.chiSquareTest(dataset.table, false);
      rec.method = 'chi2';
      rec.label = 'Pearson 卡方独立性检验（2×' + dataset.table[0].length + '）';
      rec.rationale.push('数据类型：两组在多个类别上的计数（2×' + dataset.table[0].length + ' 列联表）。');
      rec.rationale.push('单元格最小期望频数为 ' + chi.minExpected.toFixed(2) + '。');
      if (chi.minExpected < 1) {
        rec.confidence = '较低';
        rec.rationale.push('存在期望频数小于 1 的单元格，卡方近似可能严重失真，结果仅作参考，建议合并类别后重新分析。');
      }
      rec.hypotheses.h0 = 'H₀：组别与类别分布相互独立（两组各类别比例相同）';
      rec.hypotheses.h1 = 'H₁：组别与类别分布不独立（两组类别构成不同）';
      rec.assumptions = ['观测相互独立', '各单元格期望频数不小于 5（至少不低于 1）'];
      rec.limitations = ['多类别情形下结论为"整体分布是否不同"，无法指出具体哪个类别造成差异', '该情形下功效分析暂不支持'];
      rec.alternatives = [{ method: 'chi2', label: 'Pearson 卡方检验', when: '期望频数条件基本满足' }];
    }

    if (settings.methodOverride && settings.methodOverride !== 'auto') {
      var map = {
        welch: 'Welch 独立双样本 t 检验',
        mwu: 'Mann-Whitney U 检验',
        chi2: 'Pearson 卡方独立性检验',
        fisher: 'Fisher 精确检验'
      };
      if (map[settings.methodOverride] && settings.methodOverride !== rec.method) {
        rec.autoMethod = rec.method;
        rec.autoLabel = rec.label;
        rec.method = settings.methodOverride;
        rec.label = map[settings.methodOverride];
        rec.overridden = true;
      }
    }
    return rec;
  }

  /* ============================================================
   * 2. 主分析流程
   * ============================================================ */

  /**
   * 执行完整分析
   * @param {object} dataset buildContinuousDataset 等构造的数据集
   * @param {object} settings
   * @returns {object} {recommend, test, metrics, power, facts, warnings}
   */
  function runAnalysis(dataset, settings) {
    settings = settings || {};
    var alpha = settings.alpha || 0.05;
    var conf = settings.confLevel || 0.95;
    var targetPower = settings.targetPower || 0.8;
    var rec = recommendMethod(dataset, settings);
    var method = rec.method;
    var result = {
      dataset: dataset,
      settings: { alpha: alpha, confLevel: conf, targetPower: targetPower, mme: settings.mme, mmeType: settings.mmeType || 'absolute' },
      recommend: rec,
      test: null,
      metrics: [],
      power: null,
      warnings: [],
      errors: []
    };

    var facts = {
      dataType: dataset.kind,
      method: method,
      methodLabel: rec.label,
      alpha: alpha,
      conf: conf,
      targetPower: targetPower,
      mme: settings.mme,
      mmeType: settings.mmeType || 'absolute',
      n1: dataset.quality.nA,
      n2: dataset.quality.nB,
      nMin: Math.min(dataset.quality.nA, dataset.quality.nB),
      nMax: Math.max(dataset.quality.nA, dataset.quality.nB),
      totalN: dataset.quality.totalN,
      imbalanceRatio: dataset.quality.imbalanceRatio,
      missingTotal: dataset.quality.missingTotal,
      invalidTotal: dataset.quality.invalidTotal,
      outliersTotal: dataset.quality.outliersTotal,
      outlierRatio: dataset.quality.outlierRatio,
      empty: dataset.quality.empty,
      constant: dataset.quality.constantA || dataset.quality.constantB,
      bothConstant: dataset.quality.bothConstant,
      isContinuous: dataset.kind === 'continuous',
      isBinary: dataset.kind === 'binary_counts' || dataset.kind === 'binary_rows',
      isContingency: dataset.kind === 'contingency',
      design: settings.design || {},
      designProvided: !!(settings.design && settings.design.provided)
    };

    try {
      if (dataset.kind === 'continuous') {
        analyzeContinuous(dataset, method, alpha, conf, settings, result, facts);
      } else if (dataset.kind === 'binary_counts' || dataset.kind === 'binary_rows') {
        analyzeBinary(dataset, method, alpha, conf, settings, result, facts);
      } else if (dataset.kind === 'contingency') {
        analyzeContingency(dataset, method, alpha, conf, settings, result, facts);
      }
    } catch (err) {
      result.errors.push(err.message || String(err));
      facts.error = err.message || String(err);
    }

    result.facts = facts;
    return result;
  }

  /* ---------- 连续型 ---------- */

  function analyzeContinuous(dataset, method, alpha, conf, settings, result, facts) {
    var A = dataset.groupA.values, B = dataset.groupB.values;
    var d1 = Stats.describe(A), d2 = Stats.describe(B);
    var diagA = global.PValueJudgeData ? global.PValueJudgeData.distributionDiagnostics(A) : { flags: [], jarqueBera: { p: NaN } };
    var diagB = global.PValueJudgeData ? global.PValueJudgeData.distributionDiagnostics(B) : { flags: [], jarqueBera: { p: NaN } };

    facts.mean1 = d1.mean; facts.mean2 = d2.mean;
    facts.sd1 = d1.sd; facts.sd2 = d2.sd;
    facts.median1 = d1.median; facts.median2 = d2.median;
    facts.skew1 = d1.skew; facts.skew2 = d2.skew;
    facts.kurt1 = d1.kurt; facts.kurt2 = d2.kurt;
    facts.jbP1 = diagA.jarqueBera ? diagA.jarqueBera.p : NaN;
    facts.jbP2 = diagB.jarqueBera ? diagB.jarqueBera.p : NaN;
    facts.outlierRatioA = d1.outlierRatio;
    facts.outlierRatioB = d2.outlierRatio;
    facts.distFlags = (diagA.flags || []).concat(diagB.flags || []);

    var pooledSD = Math.sqrt(((d1.n - 1) * d1.variance + (d2.n - 1) * d2.variance) / (d1.n + d2.n - 2));
    facts.pooledSD = pooledSD;

    // 最小有意义效应：绝对差值；若用户选择相对（%）则换算为绝对值
    var mmeAbs = settings.mme;
    if (settings.mmeType === 'relative' && isFinite(settings.mme)) {
      mmeAbs = Math.abs(d1.mean) * settings.mme;
      facts.mmeConverted = mmeAbs;
      facts.mmeRelative = settings.mme;
    }

    if (method === 'welch') {
      var w = Stats.welchTTest(A, B, conf);
      result.test = w;
      var g = Stats.hedgesG(A, B);
      var gci = Stats.hedgesGCI(A, B, conf);
      facts.p = w.p;
      facts.statName = 't';
      facts.stat = w.statistic;
      facts.df = w.df;
      facts.diff = w.meanDiff;
      facts.ciLow = w.ciLow;
      facts.ciHigh = w.ciHigh;
      facts.se = w.se;
      facts.effect = g;
      facts.effectName = "Hedges' g";
      facts.effectLow = gci.low;
      facts.effectHigh = gci.high;
      facts.cohenD = Stats.cohensD(A, B);
      facts.effectLabel = describeEffect(g, 'cohenD');
      facts.relativeChange = d1.mean !== 0 ? (d2.mean - d1.mean) / Math.abs(d1.mean) : NaN;

      result.metrics = [
        { key: 'n1', label: 'A 组样本量', value: d1.n, format: 'int' },
        { key: 'n2', label: 'B 组样本量', value: d2.n, format: 'int' },
        { key: 'mean1', label: 'A 组均值', value: d1.mean, format: 'num' },
        { key: 'mean2', label: 'B 组均值', value: d2.mean, format: 'num' },
        { key: 'sd1', label: 'A 组标准差', value: d1.sd, format: 'num' },
        { key: 'sd2', label: 'B 组标准差', value: d2.sd, format: 'num' },
        { key: 'diff', label: '均值差 (B − A)', value: w.meanDiff, format: 'num' },
        { key: 'ci', label: (conf * 100) + '% 置信区间', value: [w.ciLow, w.ciHigh], format: 'range' },
        { key: 't', label: 't 统计量', value: w.statistic, format: 'num' },
        { key: 'df', label: '自由度（Welch）', value: w.df, format: 'num' },
        { key: 'p', label: 'p 值', value: w.p, format: 'p' },
        { key: 'g', label: "Hedges' g", value: g, format: 'num' },
        { key: 'gci', label: "g 的 " + (conf * 100) + "% 近似区间", value: [gci.low, gci.high], format: 'range' },
        { key: 'd', label: "Cohen's d", value: facts.cohenD, format: 'num' },
        { key: 'rel', label: '相对变化（B 相对 A）', value: facts.relativeChange, format: 'pct' }
      ];
      result.warnings.push("Hedges' g 的置信区间采用大样本正态近似，小样本下区间可能偏窄。");
    } else {
      var mw = Stats.mannWhitney(A, B, conf);
      result.test = mw;
      facts.p = mw.p;
      facts.pExact = mw.pExact;
      facts.pApprox = mw.pApprox;
      facts.statName = 'U';
      facts.stat = mw.statistic;
      facts.U1 = mw.U1;
      facts.diff = mw.hlDiff;
      facts.ciLow = mw.ciLow;
      facts.ciHigh = mw.ciHigh;
      facts.effect = mw.effect;
      facts.effectName = '秩二列相关 r';
      facts.effectLabel = describeEffect(mw.effect, 'rankBiserial');
      facts.auc = mw.auc;
      facts.medianDiff = mw.medianDiff;
      facts.meanDiffRaw = d2.mean - d1.mean;
      facts.relativeChange = d1.median !== 0 ? (d2.median - d1.median) / Math.abs(d1.median) : NaN;
      facts.mwuMethod = mw.method;

      result.metrics = [
        { key: 'n1', label: 'A 组样本量', value: d1.n, format: 'int' },
        { key: 'n2', label: 'B 组样本量', value: d2.n, format: 'int' },
        { key: 'med1', label: 'A 组中位数', value: d1.median, format: 'num' },
        { key: 'med2', label: 'B 组中位数', value: d2.median, format: 'num' },
        { key: 'hl', label: 'Hodges–Lehmann 位置差', value: mw.hlDiff, format: 'num' },
        { key: 'ci', label: (conf * 100) + '% 置信区间（位置差）', value: [mw.ciLow, mw.ciHigh], format: 'range' },
        { key: 'u', label: 'U 统计量', value: mw.statistic, format: 'num' },
        { key: 'p', label: 'p 值', value: mw.p, format: 'p' },
        { key: 'pdetail', label: 'p 值计算方式', value: mw.method, format: 'text' },
        { key: 'r', label: '秩二列相关 r', value: mw.effect, format: 'num' },
        { key: 'auc', label: '优势概率 (AUC)', value: mw.auc, format: 'num' },
        { key: 'rel', label: '中位数相对变化', value: facts.relativeChange, format: 'pct' }
      ];
      result.warnings.push('Mann-Whitney U 检验度量的是两组观测的相对秩位置；只有在"两组分布形状相近、仅位置不同"时才能解释为中位数差异。');
      if (mw.pExact !== null) result.warnings.push('本次采用精确分布计算 p 值（无结点且样本量允许），' + '精确 p = ' + mw.pExact.toFixed(6) + '，正态近似 p = ' + (mw.pApprox || NaN).toFixed(6) + '。');
    }

    // 显著性与区间判断
    facts.significant = facts.p < alpha;
    facts.pValue = facts.p;
    facts.ciExcludesZero = !(facts.ciLow <= 0 && facts.ciHigh >= 0);
    facts.ciContainsZero = !facts.ciExcludesZero;
    facts.ciWidth = facts.ciHigh - facts.ciLow;
    facts.ciMid = (facts.ciHigh + facts.ciLow) / 2;

    // 最小有意义效应判断（区间法，比单纯比较点估计更稳健）
    var m = mmeAbs;
    facts.mmeAbs = m;
    if (isFinite(m) && m > 0) {
      facts.observedOverMME = Math.abs(facts.diff) / m;
      facts.effectOverMME = isFinite(facts.effect) ? Math.abs(facts.effect) / (m / pooledSD) : NaN;
      // 区间整体落在 (-m, m) 内 → 可认为差异小于最小有意义效应（等价性方向）
      facts.practicallyEquivalent = facts.ciLow > -m && facts.ciHigh < m;
      // 区间整体位于 m 之外（同侧）→ 可确认达到最小有意义效应
      facts.canConfirmMME = (facts.ciLow > m) || (facts.ciHigh < -m);
      // 区间跨越 m 或 -m，但不含 0 → 无法判断是否达到实际意义阈值
      facts.ciCrossesMME = !facts.practicallyEquivalent && !facts.canConfirmMME;
      facts.ciWidthOverMME = facts.ciWidth / m;
    } else {
      facts.practicallyEquivalent = false;
      facts.canConfirmMME = false;
      facts.ciCrossesMME = false;
      facts.ciWidthOverMME = NaN;
    }

    // ---- 功效分析：基于最小有意义效应（不是观测效应） ----
    var mmeD = (isFinite(m) && pooledSD > 0) ? m / pooledSD : NaN;
    facts.mmeD = mmeD;
    var powerValue = NaN, methodLabel = '', nNeeded = null;
    if (method === 'welch') {
      if (isFinite(mmeD) && mmeD > 0) {
        powerValue = Stats.powerTwoSampleT(mmeD, d1.n, d2.n, alpha);
        nNeeded = Stats.sampleSizeT(mmeD, alpha, settings.targetPower || 0.8, d2.n / d1.n);
        methodLabel = '非中心 t 分布精确计算（df = n₁+n₂−2，双侧）';
      }
    } else {
      if (isFinite(mmeD) && mmeD > 0) {
        var totalN = d1.n + d2.n;
        if (totalN <= 600) {
          powerValue = Stats.powerMWUSimulation(mmeD, d1.n, d2.n, alpha, 1500);
          methodLabel = '确定性种子蒙特卡洛模拟（正态位置移动假设，1500 次重抽样）';
        } else {
          // 大样本时用 t 检验功效 × 渐近相对效率 0.864 近似
          powerValue = Stats.powerTwoSampleT(mmeD * Math.sqrt(0.864), d1.n, d2.n, alpha);
          methodLabel = '基于渐近相对效率（ARE = 0.864）的近似计算';
        }
        var nT = Stats.sampleSizeT(mmeD, alpha, settings.targetPower || 0.8, d2.n / d1.n);
        if (nT && isFinite(nT.n1)) {
          nNeeded = { n1: Math.ceil(nT.n1 / 0.864), n2: Math.ceil(nT.n2 / 0.864), total: Math.ceil(nT.total / 0.864) };
        }
      }
    }
    // 事后功效（仅作参考，明确标注不可作为证据）
    var postHoc = NaN;
    if (method === 'welch' && isFinite(g)) {
      postHoc = Stats.powerTwoSampleT(Math.abs(g), d1.n, d2.n, alpha);
    } else if (method === 'mwu' && isFinite(facts.effect) && pooledSD > 0) {
      postHoc = (d1.n + d2.n <= 600)
        ? Stats.powerMWUSimulation(Math.abs(facts.diff) / pooledSD, d1.n, d2.n, alpha, 800)
        : Stats.powerTwoSampleT(Math.abs(facts.diff) / pooledSD * Math.sqrt(0.864), d1.n, d2.n, alpha);
    }

    result.power = {
      value: powerValue,
      method: methodLabel,
      nNeeded: nNeeded,
      target: settings.targetPower || 0.8,
      mmeAbs: m,
      mmeD: mmeD,
      postHoc: postHoc,
      basis: '按用户设定的最小有意义效应 ' + (isFinite(m) ? m.toPrecision(4) : '—') + '（对应标准化效应 ' + (isFinite(mmeD) ? mmeD.toFixed(3) : '—') + '）与现有样本量计算'
    };

    facts.power = powerValue;
    facts.powerMethod = methodLabel;
    facts.nNeededPerGroup = nNeeded ? nNeeded.n1 : NaN;
    facts.nNeededTotal = nNeeded ? nNeeded.total : NaN;
    facts.nNeededRatio = (nNeeded && nNeeded.n1 > 0) ? nNeeded.n1 / d1.n : NaN;
    facts.postHocPower = postHoc;
    facts.powerBasis = result.power.basis;

    // 功效曲线
    var maxN = Math.max(nNeeded && isFinite(nNeeded.n1) ? nNeeded.n1 * 1.3 : 0, d1.n * 3, 40);
    maxN = Math.min(maxN, 3000);
    var curve = [];
    var steps = 24;
    for (var k = 1; k <= steps; k++) {
      var nn = Math.max(2, Math.round(maxN * k / steps));
      var nnB = Math.max(2, Math.round(nn * d2.n / d1.n));
      var pw = isFinite(mmeD) ? Stats.powerTwoSampleT(mmeD, nn, nnB, alpha) : NaN;
      curve.push({ n: nn, power: pw });
    }
    result.powerCurve = curve;
  }

  /* ---------- 二元结果 ---------- */

  function analyzeBinary(dataset, method, alpha, conf, settings, result, facts) {
    var x1 = dataset.countsA[0], n1 = dataset.countsA[1];
    var x2 = dataset.countsB[0], n2 = dataset.countsB[1];
    var p1 = x1 / n1, p2 = x2 / n2;
    facts.p1 = p1; facts.p2 = p2;
    facts.x1 = x1; facts.x2 = x2;
    facts.n1 = n1; facts.n2 = n2;
    facts.nMin = Math.min(n1, n2); facts.nMax = Math.max(n1, n2);

    var rd = Stats.riskDiffCI(x1, n1, x2, n2, conf);
    var lift = Stats.relativeLiftCI(x1, n1, x2, n2, conf);
    var s1 = Stats.propSummary(x1, n1, conf);
    var s2 = Stats.propSummary(x2, n2, conf);

    var test, table = [[x1, n1 - x1], [x2, n2 - x2]];
    if (method === 'fisher') {
      test = Stats.fisherExact2x2(x1, n1 - x1, x2, n2 - x2);
      facts.statName = '—';
      facts.stat = NaN;
    } else {
      test = Stats.chiSquareTest(table, true);
      facts.statName = 'χ²';
      facts.stat = test.statistic;
      facts.df = test.df;
    }
    result.test = test;

    facts.p = test.p;
    facts.diff = p2 - p1;
    facts.ciLow = rd.low;
    facts.ciHigh = rd.high;
    facts.ciWidth = rd.high - rd.low;
    facts.relativeLift = lift.lift;
    facts.relativeLiftLow = lift.low;
    facts.relativeLiftHigh = lift.high;
    facts.effectName = "Cramér's V";
    facts.effect = test.cramerV !== undefined ? test.cramerV : Math.sqrt(
      Math.pow(p2 - p1, 2) / (0.5 * (p1 * (1 - p1) + p2 * (1 - p2))) / 1
    );
    if (!isFinite(facts.effect)) facts.effect = NaN;
    facts.effectLabel = describeEffect(facts.effect, 'cramersV');
    facts.minExpected = test.minExpected;
    facts.below5 = test.below5Count || 0;
    facts.expectedTable = test.expected;

    result.metrics = [
      { key: 'n1', label: 'A 组样本量', value: n1, format: 'int' },
      { key: 'n2', label: 'B 组样本量', value: n2, format: 'int' },
      { key: 'p1', label: 'A 组转化率', value: p1, format: 'pct1' },
      { key: 'p2', label: 'B 组转化率', value: p2, format: 'pct1' },
      { key: 'rd', label: '率差 (B − A)', value: p2 - p1, format: 'pct2' },
      { key: 'ci', label: (conf * 100) + '% 置信区间（率差）', value: [rd.low, rd.high], format: 'pctRange' },
      { key: 'lift', label: '相对提升率', value: lift.lift, format: 'pct1' },
      { key: 'liftci', label: '相对提升 ' + (conf * 100) + '% 区间', value: [lift.low, lift.high], format: 'pctRange' },
      { key: 'stat', label: method === 'fisher' ? 'Fisher 精确检验' : 'χ² 统计量（Yates 校正）', value: method === 'fisher' ? '精确概率' : test.statistic, format: method === 'fisher' ? 'text' : 'num' },
      { key: 'p', label: 'p 值', value: test.p, format: 'p' },
      { key: 'v', label: "Cramér's V", value: facts.effect, format: 'num' },
      { key: 'exp', label: '最小期望频数', value: test.minExpected, format: 'num' }
    ];

    facts.significant = facts.p < alpha;
    facts.ciExcludesZero = !(rd.low <= 0 && rd.high >= 0);
    facts.ciContainsZero = !facts.ciExcludesZero;

    // 最小有意义效应：默认绝对百分点差
    var m = settings.mme;
    if (settings.mmeType === 'relative' && isFinite(settings.mme)) {
      m = p1 * settings.mme;
      facts.mmeConverted = m;
      facts.mmeRelative = settings.mme;
    }
    facts.mmeAbs = m;
    if (isFinite(m) && m > 0) {
      facts.observedOverMME = Math.abs(facts.diff) / m;
      facts.practicallyEquivalent = rd.low > -m && rd.high < m;
      facts.canConfirmMME = (rd.low > m) || (rd.high < -m);
      facts.ciCrossesMME = !facts.practicallyEquivalent && !facts.canConfirmMME;
      facts.ciWidthOverMME = facts.ciWidth / m;
    }

    // 功效：以 A 组（对照）率为基准，B 组率 = p1 + m
    var powerValue = NaN, nNeeded = null;
    if (isFinite(m) && m > 0 && p1 > 0 && p1 < 1) {
      var p2t = Math.min(0.999, Math.max(0.001, p1 + m));
      powerValue = Stats.powerTwoProportions(p1, p2t, n1, n2, alpha);
      var nn = Stats.sampleSizeProportions(p1, p2t, alpha, settings.targetPower || 0.8);
      if (nn && isFinite(nn.n1)) nNeeded = nn;
    }
    var postHoc = (p1 > 0 && p1 < 1 && p2 > 0 && p2 < 1)
      ? Stats.powerTwoProportions(p1, p2, n1, n2, alpha) : NaN;

    result.power = {
      value: powerValue,
      method: '两比例 z 检验功效（正态近似，双侧）',
      nNeeded: nNeeded,
      target: settings.targetPower || 0.8,
      mmeAbs: m,
      postHoc: postHoc,
      basis: '以 A 组观测转化率 ' + (100 * p1).toFixed(2) + '% 为基准，B 组提升 ' + (isFinite(m) ? (100 * m).toFixed(2) : '—') + ' 个百分点计算'
    };
    facts.power = powerValue;
    facts.powerMethod = result.power.method;
    facts.nNeededPerGroup = nNeeded ? nNeeded.n1 : NaN;
    facts.nNeededTotal = nNeeded ? nNeeded.total : NaN;
    facts.nNeededRatio = nNeeded ? nNeeded.n1 / n1 : NaN;
    facts.postHocPower = postHoc;

    var curve = [];
    var maxN = Math.max(nNeeded && isFinite(nNeeded.n1) ? nNeeded.n1 * 1.4 : 0, n1 * 3, 100);
    maxN = Math.min(maxN, 5e6);
    for (var k = 1; k <= 24; k++) {
      var nn2 = Math.max(2, Math.round(maxN * k / 24));
      curve.push({
        n: nn2,
        power: isFinite(m) && m > 0 ? Stats.powerTwoProportions(p1, Math.min(0.999, p1 + m), nn2, nn2, alpha) : NaN
      });
    }
    result.powerCurve = curve;
    result.propSummaries = { a: s1, b: s2 };
  }

  /* ---------- 2×K 列联表 ---------- */

  function analyzeContingency(dataset, method, alpha, conf, settings, result, facts) {
    var test = Stats.chiSquareTest(dataset.table, false);
    result.test = test;
    facts.p = test.p;
    facts.statName = 'χ²';
    facts.stat = test.statistic;
    facts.df = test.df;
    facts.effect = test.cramerV;
    facts.effectName = "Cramér's V";
    facts.effectLabel = describeEffect(test.cramerV, 'cramersV');
    facts.minExpected = test.minExpected;
    facts.below5Ratio = test.below5Ratio;
    facts.below5 = test.below5Count;
    facts.significant = test.p < alpha;
    facts.ciExcludesZero = facts.significant;
    facts.ciContainsZero = !facts.significant;
    facts.ciWidth = NaN;
    facts.practicallyEquivalent = false;
    facts.canConfirmMME = false;
    facts.ciCrossesMME = false;
    facts.observedOverMME = isFinite(settings.mme) && settings.mme > 0 ? test.cramerV / settings.mme : NaN;

    result.metrics = [
      { key: 'chi2', label: 'χ² 统计量', value: test.statistic, format: 'num' },
      { key: 'df', label: '自由度', value: test.df, format: 'int' },
      { key: 'p', label: 'p 值', value: test.p, format: 'p' },
      { key: 'v', label: "Cramér's V", value: test.cramerV, format: 'num' },
      { key: 'minExp', label: '最小期望频数', value: test.minExpected, format: 'num' },
      { key: 'n', label: '总样本量', value: test.n, format: 'int' }
    ];
    result.power = {
      value: NaN, method: '暂不支持', nNeeded: null, target: settings.targetPower || 0.8,
      basis: '2×K 列联表的功效分析需要非中心卡方分布，本版本未实现，故明确标注为暂不支持。'
    };
    facts.power = NaN;
    facts.powerMethod = '暂不支持（2×K 列联表）';
    facts.nNeededPerGroup = NaN;
    result.warnings.push('2×K 列联表的统计功效本版本暂不支持计算，已如实标注，未使用近似值替代。');
  }

  global.PValueJudgeAnalysis = {
    recommendMethod: recommendMethod,
    runAnalysis: runAnalysis,
    describeEffect: describeEffect
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.PValueJudgeAnalysis;
})(typeof window !== 'undefined' ? window : globalThis);
