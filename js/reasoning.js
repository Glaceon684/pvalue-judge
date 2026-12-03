/*!
 * reasoning.js — 统计知识规则推理引擎（专家系统的推理层）
 * ------------------------------------------------------------------
 * 结构：
 *   事实库（facts）→ 规则匹配（前向推理）→ 优先级排序 → 冲突消解
 *   → 综合评审结论 → 自然语言解释（模板组合，非生成式模型）
 *
 * 冲突消解策略（显式、可解释）：
 *   1. 严重的数据质量 / 实验设计问题（SUM-01）优先于任何显著性结论；
 *   2. 同一类别内优先级高者进入主结论，低者作为补充说明；
 *   3. 显著性结论与实际价值结论方向不一致时，不做"平均"，
 *      而是分别陈述，并把"统计显著≠有实际价值"作为重点提示；
 *   4. 所有冲突与取舍过程写入 conflicts 数组，随报告一起展示。
 *
 * 许可证：MIT
 */
(function (global) {
  'use strict';

  var Rules = (typeof require === 'function' && typeof module !== 'undefined')
    ? require('./rules.js') : global.PValueJudgeRules;

  var numf = Rules.helpers.numf;
  var pf = Rules.helpers.pf;
  var pct = Rules.helpers.pct;
  var pp = Rules.helpers.pp;

  /* ============================================================
   * 1. 事实库组装
   * ============================================================ */

  /**
   * 由分析结果补充事实，形成完整事实库
   * @param {object} result analysis.runAnalysis 的返回值
   */
  function assembleFacts(result) {
    var f = {};
    var src = result.facts || {};
    for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) f[k] = src[k];

    // 数据质量细节（来自 dataset）
    var ds = result.dataset;
    if (ds && ds.kind === 'continuous') {
      f.duplicateValueCount = ds.groupA.quality.duplicateValueCount + ds.groupB.quality.duplicateValueCount;
      f.dupDistinctCount = Math.max(ds.groupA.quality.distinctCount, ds.groupB.quality.distinctCount);
      f.maxValueFreqRatio = Math.max(ds.groupA.quality.maxValueFreqRatio || 0, ds.groupB.quality.maxValueFreqRatio || 0);
      f.maxValueFreq = Math.max(ds.groupA.quality.maxValueFreq || 0, ds.groupB.quality.maxValueFreq || 0);
      f.invalidRatio = (ds.quality.missingTotal + ds.quality.invalidTotal) / Math.max(ds.quality.totalN, 1);
      f.invalidTokens = (ds.groupA.quality.invalidTokens || []).concat(ds.groupB.quality.invalidTokens || []);
    } else {
      f.duplicateValueCount = 0;
      f.dupDistinctCount = 0;
      f.maxValueFreqRatio = 0;
      f.maxValueFreq = 0;
      f.invalidRatio = 0;
      f.invalidTokens = [];
    }
    f.alpha = result.settings.alpha;
    f.targetPower = result.settings.targetPower;
    f.conf = result.settings.confLevel;
    return f;
  }

  /* ============================================================
   * 2. 前向推理
   * ============================================================ */

  function safeCall(fn, facts, fallback) {
    try {
      var v = fn(facts);
      return (v === undefined || v === null) ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  /**
   * 对事实库执行规则匹配
   * @returns {{fired:Array, byCategory:Object, verdict:Object, conflicts:Array}}
   */
  function evaluate(facts) {
    var fired = [];
    Rules.all.forEach(function (rule) {
      var hit = false;
      try { hit = rule.when(facts) === true; } catch (e) { hit = false; }
      if (!hit) return;
      fired.push({
        id: rule.id,
        category: rule.category,
        categoryLabel: Rules.categories[rule.category] || rule.category,
        title: rule.title,
        priority: rule.priority,
        level: rule.level,
        verdict: rule.verdict || null,
        basis: safeCall(rule.basis, facts, ''),
        text: safeCall(rule.text, facts, ''),
        action: safeCall(rule.action, facts, '')
      });
    });

    // 优先级排序（同优先级按编号）
    fired.sort(function (a, b) {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.id < b.id ? -1 : 1;
    });

    var byCategory = {};
    fired.forEach(function (r) {
      if (!byCategory[r.category]) byCategory[r.category] = [];
      byCategory[r.category].push(r);
    });

    // ---- 综合结论：在综合类规则中选优先级最高者 ----
    var summary = fired.filter(function (r) { return r.category === 'summary'; });
    var conflicts = [];

    // 冲突消解 1：严重风险优先
    var severe = Rules.hasSevereRisk(facts);
    var positive = summary.filter(function (r) { return r.verdict === 'V1' || r.verdict === 'V2'; });
    var riskSummary = summary.filter(function (r) { return r.verdict === 'V5'; });
    if (severe && positive.length) {
      conflicts.push({
        type: '风险优先于显著性',
        involved: [riskSummary.length ? riskSummary[0].id : 'SUM-01'].concat(positive.map(function (r) { return r.id; })),
        resolution: '按冲突消解规则 1，严重的数据质量或实验设计问题优先，采纳"存在明显分析风险"作为主结论，显著性结论降级为提示。'
      });
    }
    // 冲突消解 2：显著性与实际价值方向不一致（不是错误，需要并列陈述）
    var sigRule = byCategory.significance && byCategory.significance.length ? byCategory.significance[0] : null;
    var valLimited = fired.filter(function (r) { return r.id === 'VAL-02' || r.id === 'VAL-04'; });
    if (sigRule && sigRule.id === 'SIG-01' && valLimited.length) {
      conflicts.push({
        type: '统计显著与实际价值不一致',
        involved: [sigRule.id, valLimited[0].id],
        resolution: '两条规则并不矛盾：前者回答"是否存在统计信号"，后者回答"信号是否值得行动"。评审结论并列陈述，结论等级取"实际价值有限或尚不明确"，避免用统计显著性替代业务判断。'
      });
    }
    // 冲突消解 3：p 显著但功效不足（大效应小样本的另一面）
    if (facts.significant && (fired.some(function (r) { return r.id === 'PWR-01'; }))) {
      conflicts.push({
        type: '显著性结论与设计能力不匹配',
        involved: ['SIG-01', 'PWR-01'],
        resolution: '本次显著可能源于偶然的较大波动（"赢家诅咒"）。结论保留但降低确定性，建议重复实验验证。'
      });
    }

    // 若没有任何综合规则触发（极端兜底）
    var verdictRule = summary.length ? summary[0] : null;
    if (!verdictRule) {
      verdictRule = {
        id: 'SUM-00', category: 'summary', categoryLabel: '综合评审', title: '证据不足以形成结论',
        priority: 0, level: 'high', verdict: 'V3',
        basis: '现有指标不足以触发任何综合评审规则',
        text: '当前数据或计算结果不完整，无法形成可靠的综合判断。',
        action: '检查数据输入与设置后重新分析。'
      };
      fired.push(verdictRule);
      summary.push(verdictRule);
    }

    // 严重风险时，主结论固定为 V5，即使 SUM-01 不是最高优先级（逻辑一致性）
    var verdictKey = verdictRule.verdict;
    if (severe && verdictKey !== 'V5') verdictKey = 'V5';

    var mainRule = summary.filter(function (r) { return r.verdict === verdictKey; })[0] || verdictRule;

    return {
      fired: fired,
      byCategory: byCategory,
      summaryRules: summary,
      verdict: {
        key: verdictKey,
        label: Rules.verdicts[verdictKey] || '—',
        ruleId: mainRule.id,
        ruleTitle: mainRule.title
      },
      conflicts: conflicts,
      counts: {
        total: fired.length,
        high: fired.filter(function (r) { return r.level === 'high'; }).length,
        medium: fired.filter(function (r) { return r.level === 'medium'; }).length
      }
    };
  }

  /* ============================================================
   * 3. 自然语言评审报告（规则组合 + 动态模板）
   * ============================================================ */

  function pick(fired, id) {
    for (var i = 0; i < fired.length; i++) if (fired[i].id === id) return fired[i];
    return null;
  }
  function pickCategory(byCat, cat) {
    return (byCat[cat] || []).slice();
  }

  /**
   * 生成 9 部分评审报告
   */
  function buildNarrative(facts, inference, result) {
    var fired = inference.fired;
    var byCat = inference.byCategory;
    var f = facts;
    var isB = f.isBinary;

    var diffStr = isB ? pp(f.diff) : numf(f.diff);
    var mmeStr = isB ? pp(f.mmeAbs) : numf(f.mmeAbs);
    var ciStr = '[' + (isB ? pp(f.ciLow) + ', ' + pp(f.ciHigh) : numf(f.ciLow) + ', ' + numf(f.ciHigh)) + ']';

    /* --- 1. 一句话总结 --- */
    var oneLiner = (function () {
      switch (inference.verdict.key) {
        case 'V1':
          return '本次实验提供了较充分的统计证据：B 组相对 A 组的变化在统计上显著，且差异幅度达到事先设定的实际价值门槛（' + mmeStr + '），值得进入业务评估。' +
            '不过统计证据不等于商业决策，仍需核算实施成本。';
        case 'V2':
          return '本次实验确实检测到统计显著差异（p = ' + pf(f.p) + '），但差异幅度' +
            (f.canConfirmMME ? '' : '未确认超过') + '实际价值门槛（' + mmeStr + '），' +
            '建议表述为"有差异，但实际价值有限或尚不明确"，不宜直接全量上线。';
        case 'V3':
          return '本次实验未能提供足够证据支持"B 组更好"的结论（p = ' + pf(f.p) + '），' +
            (isNum(f.power) && f.power < 0.8 ? '且实验功效仅 ' + pct(f.power, 0) + '，' : '') +
            '当前更有信息量的结论是"证据不足"，建议继续收集数据，而不是宣布"两组没有区别"。';
        case 'V4':
          return '本次实验的方向性结果不稳定：置信区间较宽（' + ciStr + '），真实差异可能小到可忽略，也可能大到值得行动，' +
            '当前应把结论定位为"存在较大不确定性"。';
        case 'V5':
        default:
          return '本次分析存在需要优先处理的风险（数据质量或实验设计问题），在这些问题解决之前，' +
            'p = ' + pf(f.p) + ' 这一显著性判断不能作为有效证据，建议重新检查实验后再下结论。';
      }
    })();

    /* --- 2. 统计显著性分析 --- */
    var sigText = (function () {
      var base = '本次采用' + f.methodLabel + '，得到 ' + (isNum(f.stat) ? f.statName + ' = ' + numf(f.stat, 3) : '精确概率') +
        (isNum(f.df) ? '（df = ' + numf(f.df, 2) + '）' : '') + '，p = ' + pf(f.p) + '。';
      if (isNum(f.p) && f.p < f.alpha) {
        base += '在 α = ' + f.alpha + ' 的双侧检验标准下，p < α，因此可以拒绝"两组无差异"的原假设，认为存在统计显著差异。';
      } else {
        base += '在 α = ' + f.alpha + ' 的双侧检验标准下，p ≥ α，因此没有足够证据拒绝原假设，即未发现统计显著差异。';
      }
      base += 'p 值的准确含义是：如果两组实际上没有差异，出现当前或更极端结果的概率为 ' + pf(f.p) +
        '。它既不是"原假设为真的概率"，也不是"实验成功的概率"。';
      if (f.method === 'mwu') {
        base += '需要特别注意：Mann-Whitney U 检验比较的是两组观测在合并排序中的相对位置（秩），' +
          '不能无条件地解释为"中位数差异检验"；只有当两组分布形状相近、仅位置不同时才可如此解读。';
      }
      if (isB) {
        base += '两组的转化率分别为 ' + pct(f.p1) + ' 与 ' + pct(f.p2) + '，率差 ' + diffStr + '。';
      }
      return base;
    })();

    /* --- 3. 实际应用价值 --- */
    var valueText = (function () {
      var t = '效应量为 ' + f.effectName + ' = ' + numf(f.effect) + '，属于' + f.effectLabel + '。';
      if (isNum(f.mmeAbs) && f.mmeAbs > 0) {
        t += '按事先设定的最小有意义效应 ' + mmeStr + ' 衡量，观测差异约相当于该门槛的 ' +
          numf(f.observedOverMME * 100, 0) + '%。';
        if (f.canConfirmMME) {
          t += '置信区间整体位于该门槛之外，可以认为差异不仅显著，而且达到了实际可感知的幅度。';
        } else if (f.practicallyEquivalent) {
          t += f.significant
            ? '置信区间完全落在门槛之内：差异虽然能被统计检验检测到，但幅度低于事先认定的实际价值门槛，属于"统计显著、实际可忽略"的典型情形。'
            : '置信区间完全落在门槛之内，说明不仅没有发现显著差异，还可以合理排除达到实际价值门槛的可能（这是"实际可视为等价"，不是"两组完全相同"）。';
        } else if (f.ciCrossesMME) {
          t += '置信区间跨越了该门槛：既包含"有实际价值"的取值，也包含"无实际价值"的取值，因此无法仅凭本次数据判断差异是否值得落地。';
        }
      } else {
        t += '本次未设定最小有意义效应，因此只能给出效应量的相对大小，无法判断是否达到业务上值得行动的门槛。建议在分析设置中补充该阈值。';
      }
      if (isNum(f.relativeLift)) {
        t += '相对提升率为 ' + pct(f.relativeLift) + '（' + pct(f.relativeLiftLow) + ' 至 ' + pct(f.relativeLiftHigh) + '）。';
      }
      t += '统计显著只说明信号可能真实存在，是否值得投入资源取决于差异幅度与实施成本的比较。';
      return t;
    })();

    /* --- 4. 结果不确定性 --- */
    var uncText = (function () {
      var t = '差异的 ' + (f.conf * 100) + '% 置信区间为 ' + ciStr + '，宽度为 ' +
        (isB ? pp(f.ciWidth) : numf(f.ciWidth)) + '。';
      if (f.ciContainsZero) {
        t += '区间包含 0，与"未发现显著差异"一致，说明"没有差异"这一取值与数据相容，但区间内的其他取值同样相容。';
      } else {
        t += '区间不包含 0，与显著性的判断一致。';
      }
      if (isNum(f.ciWidthOverMME)) {
        t += '区间宽度是最小有意义效应的 ' + numf(f.ciWidthOverMME, 2) + ' 倍，' +
          (f.ciWidthOverMME <= 1 ? '估计较为精确。' : (f.ciWidthOverMME <= 2 ? '精度中等，仍可改进。' : '估计精度明显不足，说明样本提供的信息量有限。'));
      }
      if (f.method === 'mwu') {
        t += '该区间基于 Hodges–Lehmann 位置差估计，采用基于秩和分布的正态近似序位法构造，属于近似区间。';
      } else if (f.method === 'welch') {
        t += '均值差的区间基于 Welch 校正的 t 分布精确构造。';
      } else if (isB) {
        t += '率差区间采用 Newcombe 混合评分法构造，在小样本与极端比例下表现优于简单正态近似。';
      }
      return t;
    })();

    /* --- 5. 样本量与统计功效 --- */
    var powerText = (function () {
      if (!isNum(f.power)) {
        return '本情形下的统计功效暂不支持可靠计算（' + (f.powerMethod || '—') + '），因此不对实验的检出能力下判断，避免用近似值误导决策。';
      }
      var t = '按"最小有意义效应 ' + mmeStr + '"与现有样本量（A 组 ' + f.n1 + '，B 组 ' + f.n2 + '）计算，' +
        '达到统计显著（α = ' + f.alpha + '）的预期功效为 ' + pct(f.power, 1) + '，计算方式为' + (f.powerMethod || '') + '。';
      if (isNum(f.nNeededPerGroup) && f.power < f.targetPower) {
        t += '若要把功效提升到 ' + pct(f.targetPower, 0) + '，每组约需 ' + Math.ceil(f.nNeededPerGroup) + ' 个样本' +
          (isNum(f.nNeededTotal) ? '（两组合计约 ' + Math.ceil(f.nNeededTotal) + '）' : '') + '。';
      } else if (isNum(f.nNeededPerGroup)) {
        t += '实际上每组只需约 ' + Math.ceil(f.nNeededPerGroup) + ' 个样本即可达到 ' + pct(f.targetPower, 0) +
          ' 的功效，当前样本量已超出该需求。';
      }
      if (f.power < 0.5) {
        t += '当前设计几乎无法可靠检出目标效应：即使差异真实存在，也有一半以上概率被判为不显著。';
      } else if (f.power < 0.8) {
        t += '当前设计的检出能力偏低，若结果为"不显著"，有较大可能是样本不足导致的假阴性。';
      } else {
        t += '当前设计对目标效应具备足够的检出能力（≥ ' + pct(f.targetPower, 0) + '）。';
        if (!f.significant) {
          t += '因此"未发现显著差异"更可能是真实的阴性结果，而不是样本不足。';
        } else {
          t += '本次也确实检出了显著差异，两者在方向上一致。';
        }
      }
      t += '注意：此处使用的是事前设定的效应假设，而不是用观测效应反算的事后功效。事后功效与 p 值高度相关，不能作为结论可信度的证据。';
      return t;
    })();

    /* --- 6. 数据与实验风险 --- */
    var riskItems = [];
    pickCategory(byCat, 'dataquality').forEach(function (r) { riskItems.push({ level: r.level, rule: r.id, text: r.title + '：' + r.basis }); });
    pickCategory(byCat, 'design').forEach(function (r) { riskItems.push({ level: r.level, rule: r.id, text: r.title + '：' + r.basis }); });
    var riskText = (function () {
      if (!riskItems.length) return '未检测到明显的数据质量问题，且已提供的实验设计信息中未发现风险项。';
      var byLevel = { high: [], medium: [], low: [], info: [] };
      riskItems.forEach(function (r) { (byLevel[r.level] || byLevel.info).push(r); });
      var realRisk = byLevel.high.length + byLevel.medium.length + byLevel.low.length;
      var t = realRisk === 0
        ? '未检测到需要处理的数据质量或设计风险。'
        : '共触发 ' + realRisk + ' 项需要关注的风险：';
      if (byLevel.high.length) t += '严重问题 ' + byLevel.high.length + ' 项（' + byLevel.high.map(function (r) { return r.rule; }).join('、') + '）；';
      if (byLevel.medium.length) t += '中等问题 ' + byLevel.medium.length + ' 项（' + byLevel.medium.map(function (r) { return r.rule; }).join('、') + '）；';
      if (byLevel.low.length) t += '轻微提示 ' + byLevel.low.length + ' 项（' + byLevel.low.map(function (r) { return r.rule; }).join('、') + '）；';
      if (byLevel.info.length) t += '另有信息性说明 ' + byLevel.info.length + ' 项（' + byLevel.info.map(function (r) { return r.rule; }).join('、') + '）。';
      if (!f.designProvided) {
        t += '此外，本次未填写实验设计核查信息，因此无法判断分组随机性、多重比较与提前停止等设计风险——这是"无法判断"，不等于"没有风险"。';
      }
      return t;
    })();

    /* --- 7. 综合评审结论 --- */
    var conclusionText = (function () {
      var t = '综合评审结论：' + inference.verdict.label + '。';
      t += '该判定由规则 ' + inference.verdict.ruleId + '（' + inference.verdict.ruleTitle + '）给出，' +
        '本次共匹配 ' + inference.counts.total + ' 条规则，其中高风险 ' + inference.counts.high + ' 条、中风险 ' + inference.counts.medium + ' 条。';
      if (inference.conflicts.length) {
        t += '规则之间存在 ' + inference.conflicts.length + ' 处取舍，已按显式冲突消解策略处理（见"推理依据"）。';
      }
      t += '评审等级只表示"统计证据的充分程度"，不是一个概率值，也不表示实验结论为真的可能性。';
      return t;
    })();

    /* --- 8. 行动建议 --- */
    var actionSet = [];
    function pushAction(text, fromRule) {
      if (!text) return;
      for (var i = 0; i < actionSet.length; i++) if (actionSet[i].text === text) return;
      actionSet.push({ text: text, rule: fromRule });
    }
    var priorityOrder = ['summary', 'value', 'uncertainty', 'power', 'dataquality', 'design', 'significance'];
    priorityOrder.forEach(function (cat) {
      (byCat[cat] || []).forEach(function (r) { pushAction(r.action, r.id); });
    });
    var actionsText = actionSet.slice(0, 6).map(function (a, i) { return (i + 1) + '. ' + a.text; }).join('\n');

    /* --- 9. 推理依据说明 --- */
    var reasoningText = '本次评审由 ' + Rules.count + ' 条统计知识规则中的 ' + inference.counts.total + ' 条被触发，' +
      '按优先级降序排列如下（"依据"列给出触发时的具体数值）。系统不使用大语言模型，全部解释文本由规则模板与实测数值组合生成。';

    return {
      oneLiner: oneLiner,
      significance: sigText,
      practicalValue: valueText,
      uncertainty: uncText,
      power: powerText,
      risks: riskText,
      riskItems: riskItems,
      conclusion: conclusionText,
      actions: actionsText,
      actionsList: actionSet,
      reasoning: reasoningText
    };
  }

  function isNum(x) { return typeof x === 'number' && isFinite(x); }

  /* ============================================================
   * 4. 对外接口
   * ============================================================ */

  function review(result) {
    var facts = assembleFacts(result);
    var inference = evaluate(facts);
    var narrative = buildNarrative(facts, inference, result);
    return { facts: facts, inference: inference, narrative: narrative };
  }

  global.PValueJudgeReasoning = {
    assembleFacts: assembleFacts,
    evaluate: evaluate,
    review: review,
    buildNarrative: buildNarrative
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.PValueJudgeReasoning;
})(typeof window !== 'undefined' ? window : globalThis);
