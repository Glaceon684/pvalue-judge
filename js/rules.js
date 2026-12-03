/*!
 * rules.js — 统计知识规则库（专家系统的知识表示层）
 * ------------------------------------------------------------------
 * 每条规则的结构：
 *   id        规则编号（分类前缀 - 序号）
 *   category  规则类别（significance / value / uncertainty / power /
 *             dataquality / design / summary）
 *   title     规则名称
 *   priority  优先级（数值越大越优先，用于冲突消解）
 *   level     info / low / medium / high —— 提示强度与风险等级
 *   when(f)   触发条件（对事实库 f 的纯函数判断）
 *   basis(f)  判断依据（引用具体统计量与阈值，保证可解释）
 *   text(f)   自然语言解释（动态文本模板，非生成式模型）
 *   action(f) 行动建议
 *   verdict   仅综合类规则使用，给出文字等级
 *
 * 设计约束（对应课程作业的统计学要求）：
 *  1. 不把 p 值解释为"原假设成立的概率"；
 *  2. 不把 p < α 等同于"实验成功"；
 *  3. 不把 p ≥ α 等同于"两组完全相同"；
 *  4. 不把统计显著性等同于实际价值；
 *  5. 不用观测效应计算的事后功效作为可信度证据；
 *  6. 对未提供的实验设计信息只提示"无法判断"，不编造结论。
 *
 * 许可证：MIT
 */
(function (global) {
  'use strict';

  /* ---------------- 格式化工具 ---------------- */
  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function numf(x, d) {
    if (!isNum(x)) return '—';
    d = d === undefined ? 3 : d;
    var a = Math.abs(x);
    if (a !== 0 && (a < 0.001 || a >= 100000)) return x.toExponential(2);
    return Number(x.toFixed(d)).toString();
  }
  function pf(p) {
    if (!isNum(p)) return '—';
    if (p < 0.0001) return p.toExponential(2);
    return p.toFixed(4);
  }
  function pct(x, d) {
    if (!isNum(x)) return '—';
    d = d === undefined ? 2 : d;
    return (x * 100).toFixed(d) + '%';
  }
  function pp(x, d) { // 百分点
    if (!isNum(x)) return '—';
    d = d === undefined ? 2 : d;
    return (x * 100).toFixed(d) + ' 个百分点';
  }

  var CATEGORY_LABELS = {
    significance: '统计显著性',
    value: '实际应用价值',
    uncertainty: '置信区间与不确定性',
    power: '样本量与统计功效',
    dataquality: '数据质量',
    design: '实验设计风险',
    summary: '综合评审'
  };

  /* ============================================================
   * 第一类：统计显著性规则
   * ============================================================ */

  var significanceRules = [
    {
      id: 'SIG-01',
      category: 'significance',
      title: 'p 值小于显著性水平',
      priority: 40,
      level: 'info',
      when: function (f) { return isNum(f.p) && f.p < f.alpha; },
      basis: function (f) { return 'p = ' + pf(f.p) + ' < α = ' + f.alpha + '（双侧检验）'; },
      text: function (f) {
        return '在 α = ' + f.alpha + ' 的判定标准下，p = ' + pf(f.p) +
          ' 小于 α，说明"两组无差异"这一原假设与当前数据的兼容性较低，可以在该显著性水平下拒绝原假设。' +
          '需要强调：这并不表示原假设为真的概率是 ' + pf(f.p) + '，也不表示实验"一定成功"，它只是说明如果两组实际没有差异，出现当前或更极端结果的概率很小。';
      },
      action: function () { return '把 p 值作为"是否存在统计信号"的初步筛子，进一步查看效应量、置信区间与实验设计风险后再决定是否落地。'; }
    },
    {
      id: 'SIG-02',
      category: 'significance',
      title: 'p 值未小于显著性水平',
      priority: 40,
      level: 'info',
      when: function (f) { return isNum(f.p) && f.p >= f.alpha; },
      basis: function (f) { return 'p = ' + pf(f.p) + ' ≥ α = ' + f.alpha; },
      text: function (f) {
        return 'p = ' + pf(f.p) + ' 未小于 α = ' + f.alpha + '，当前数据不足以在该显著性水平下拒绝原假设。' +
          '这不等于"两组完全相同"或"差异为零"：它只说明现有证据不足以排除随机波动，真实差异可能仍然存在，只是本实验没有把它与噪声区分开。';
      },
      action: function () { return '不要据此宣布"两组一样"。请结合置信区间判断：若区间很宽，说明实验信息量不足；若区间很窄且紧贴 0，才更支持"差异很小"。'; }
    },
    {
      id: 'SIG-03',
      category: 'significance',
      title: 'p 值处于临界区间（结论脆弱）',
      priority: 46,
      level: 'low',
      when: function (f) { return isNum(f.p) && f.p >= 0.01 && f.p < f.alpha; },
      basis: function (f) { return '0.01 ≤ p = ' + pf(f.p) + ' < α = ' + f.alpha; },
      text: function () {
        return '本次 p 值处于 0.01 与显著性水平之间的临界区间，这类结论对样本波动、模型假设与统计方法的选择较敏感：' +
          '增删少量观测或改用另一种检验方法，结论就可能翻转。因此"显著"在这里的证据强度是有限的。';
      },
      action: function () { return '把该结论视为"初步信号"而非定论，扩大样本或在新一轮实验中重复验证后再做决策。'; }
    },
    {
      id: 'SIG-04',
      category: 'significance',
      title: 'p 值远小于显著性水平',
      priority: 30,
      level: 'info',
      when: function (f) { return isNum(f.p) && f.p < 0.001; },
      basis: function (f) { return 'p = ' + pf(f.p) + ' < 0.001'; },
      text: function () {
        return 'p 值远小于 0.001，说明在"两组无差异"的假设下几乎不可能观察到当前结果，统计信号本身非常清晰。' +
          '但大样本下极小的差异也可能产生极小的 p 值，因此仍需结合效应量判断差异是否值得落地。';
      },
      action: function () { return '重点转向"差异有多大"与"是否具备实际价值"，而不是继续争论是否显著。'; }
    }
  ];

  /* ============================================================
   * 第二类：实际应用价值规则
   * ============================================================ */

  var valueRules = [
    {
      id: 'VAL-01',
      category: 'value',
      title: '差异同时达到统计显著与最小有意义效应',
      priority: 78,
      level: 'info',
      when: function (f) {
        return f.significant && isNum(f.mmeAbs) && f.mmeAbs > 0 && f.canConfirmMME === true;
      },
      basis: function (f) {
        return '点估计差异 ' + (f.isBinary ? pp(f.diff) : numf(f.diff)) +
          '，最小有意义效应 ' + (f.isBinary ? pp(f.mmeAbs) : numf(f.mmeAbs)) +
          '，点估计/阈值为 ' + numf(f.observedOverMME, 2) + ' 倍；' +
          '区间 ' + (f.isBinary ? '[' + pp(f.ciLow) + ', ' + pp(f.ciHigh) + ']' : '[' + numf(f.ciLow) + ', ' + numf(f.ciHigh) + ']') +
          (f.canConfirmMME ? '，整个区间位于最小有意义效应之外' : '，且区间不包含 0');
      },
      text: function (f) {
        return '效应量 ' + f.effectName + ' = ' + numf(f.effect) + '（' + f.effectLabel + '），' +
          '观测差异约达到用户设定的最小有意义效应的 ' + numf(f.observedOverMME, 1) + ' 倍。' +
          '这意味着差异不仅不太可能由随机波动单独造成，而且幅度达到了业务上事先认定的"值得关注"的门槛。';
      },
      action: function () { return '进入业务评估环节：核算实现成本、维护成本与预期收益，并设计小流量灰度或分阶段放量验证。'; }
    },
    {
      id: 'VAL-02',
      category: 'value',
      title: '统计显著但效应量小于最小有意义效应',
      priority: 82,
      level: 'high',
      when: function (f) {
        return f.significant && isNum(f.mmeAbs) && f.mmeAbs > 0 && !f.canConfirmMME &&
          isNum(f.observedOverMME) && f.observedOverMME < 1;
      },
      basis: function (f) {
        return 'p = ' + pf(f.p) + ' < α，但观测差异 ' + (f.isBinary ? pp(Math.abs(f.diff)) : numf(Math.abs(f.diff))) +
          ' 小于最小有意义效应 ' + (f.isBinary ? pp(f.mmeAbs) : numf(f.mmeAbs)) +
          '（仅为其 ' + numf(f.observedOverMME * 100, 0) + '%），' +
          '效应量 ' + f.effectName + ' = ' + numf(f.effect) + '（' + f.effectLabel + '）';
      },
      text: function (f) {
        return '这是本项目最想提醒的情形：结果在统计上显著，但差异幅度没有达到事先设定的实际价值门槛。' +
          '统计显著只回答"是否存在信号"，不回答"信号是否值得行动"。当样本量较大时，' +
          '即使是 ' + numf(f.observedOverMME * 100, 0) + '% 个最小有意义效应的微小差异，也可能得到很小的 p 值。' +
          '如果据此上线改动，可能付出改版与维护成本，却换来看不出来的收益变化。';
      },
      action: function () { return '优先评估"投入产出比"：若实现与维护成本明显高于该幅度差异带来的收益，建议不上线；若差异方向一致且成本极低，可考虑小范围试验而非全量发布。'; }
    },
    {
      id: 'VAL-03',
      category: 'value',
      title: '置信区间完全落在最小有意义效应之内（可视为实际等价）',
      priority: 76,
      level: 'info',
      when: function (f) { return f.practicallyEquivalent === true && !f.significant; },
      basis: function (f) {
        return '置信区间 [' + (f.isBinary ? pp(f.ciLow) + ', ' + pp(f.ciHigh) : numf(f.ciLow) + ', ' + numf(f.ciHigh)) +
          '] 完整落在 ±' + (f.isBinary ? pp(f.mmeAbs) : numf(f.mmeAbs)) + ' 之内';
      },
      text: function () {
        return '整个置信区间都落在"最小有意义效应"的范围内，这是比"p 值不显著"更强的阴性证据：' +
          '不仅没有发现显著差异，而且可以合理排除达到实际价值门槛的差异。' +
          '因此更稳妥的表述是"两组在实践中可视为等价"，而不是"两组完全相同"。';
      },
      action: function () { return '若目标就是验证"新方案不劣于旧方案"，此结果可作为等效性证据；此时应把结论写成"未发现达到阈值的差异"，避免绝对化表述。'; }
    },
    {
      id: 'VAL-04',
      category: 'value',
      title: '置信区间跨越最小有意义效应阈值',
      priority: 62,
      level: 'medium',
      when: function (f) { return f.ciCrossesMME === true && isNum(f.mmeAbs) && f.mmeAbs > 0; },
      basis: function (f) {
        return '区间 [' + (f.isBinary ? pp(f.ciLow) + ', ' + pp(f.ciHigh) : numf(f.ciLow) + ', ' + numf(f.ciHigh)) +
          '] 跨越 ±' + (f.isBinary ? pp(f.mmeAbs) : numf(f.mmeAbs)) + '，既不能确认达到、也不能排除达到该阈值';
      },
      text: function () {
        return '置信区间既包含"没有实际价值"的区域，也包含"有实际价值"的区域，因此当前数据无法回答"差异是否值得落地"这一关键问题。' +
          '这种情况下，仅看 p 值是否小于 0.05 会给出过度自信的印象。';
      },
      action: function () { return '把结论限定为"方向性提示"，并计算把区间收窄到阈值以内所需的样本量；在样本补足前不要据此做全量决策。'; }
    },
    {
      id: 'VAL-05',
      category: 'value',
      title: '相对提升率很高但绝对差异很小',
      priority: 50,
      level: 'low',
      when: function (f) {
        return f.isBinary && isNum(f.relativeLift) && f.relativeLift > 0.15 &&
          isNum(f.mmeAbs) && f.mmeAbs > 0 && Math.abs(f.diff) < f.mmeAbs;
      },
      basis: function (f) {
        return '相对提升 ' + pct(f.relativeLift, 1) + '，但绝对率差仅 ' + pp(f.diff) + '，小于阈值 ' + pp(f.mmeAbs);
      },
      text: function (f) {
        return '相对提升率看起来很有吸引力（' + pct(f.relativeLift, 1) + '），但因为基线转化率只有 ' + pct(f.p1) +
          '，绝对差异其实只有 ' + pp(f.diff) + '。相对指标会放大低基数下的变化，容易被误读为"效果显著"。';
      },
      action: function () { return '在汇报中使用绝对差异与相对提升并列呈现，并按业务量级换算成实际增量（例如每月多转化多少单）再评估价值。'; }
    }
  ];

  /* ============================================================
   * 第三类：置信区间与不确定性规则
   * ============================================================ */

  var uncertaintyRules = [
    {
      id: 'UNC-01',
      category: 'uncertainty',
      title: '置信区间包含零效应',
      priority: 42,
      level: 'info',
      when: function (f) { return f.ciContainsZero === true && isNum(f.ciLow); },
      basis: function (f) {
        return '区间 [' + (f.isBinary ? pp(f.ciLow) + ', ' + pp(f.ciHigh) : numf(f.ciLow) + ', ' + numf(f.ciHigh)) + '] 包含 0';
      },
      text: function () {
        return '置信区间包含 0，意味着"没有差异"这一取值与数据并不矛盾，这与 p 值未小于显著性水平的结论一致。' +
          '但区间内的其他取值同样与数据兼容，因此不能推断"差异为零"。';
      },
      action: function () { return '关注区间宽度：区间越窄，说明越能排除较大的差异；若区间很宽，应优先增加样本而不是反复解释 p 值。'; }
    },
    {
      id: 'UNC-02',
      category: 'uncertainty',
      title: '置信区间过宽，估计精度不足',
      priority: 68,
      level: 'high',
      when: function (f) {
        return isNum(f.ciWidthOverMME) && f.ciWidthOverMME > 2 && f.canConfirmMME !== true;
      },
      basis: function (f) {
        return '区间宽度 ' + (f.isBinary ? pp(f.ciWidth) : numf(f.ciWidth)) + '，是最小有意义效应的 ' + numf(f.ciWidthOverMME, 1) + ' 倍';
      },
      text: function (f) {
        return '置信区间的宽度是最小有意义效应的 ' + numf(f.ciWidthOverMME, 1) + ' 倍，说明估计非常不精确：' +
          '真实差异可能小到可以忽略，也可能大到值得立即行动，而当前数据无法区分这两种情况。' +
          '这种"信息量不足"比"结论为阴性"更接近事实。';
      },
      action: function () { return '优先扩大样本量或降低测量噪声；在区间收窄之前，任何"有效/无效"的定性结论都缺乏依据。'; }
    },
    {
      id: 'UNC-03',
      category: 'uncertainty',
      title: '区间较窄且贴合零，阴性结论相对可靠',
      priority: 58,
      level: 'info',
      when: function (f) {
        return f.ciContainsZero === true && isNum(f.ciWidthOverMME) && f.ciWidthOverMME <= 1 &&
          isNum(f.power) && f.power >= 0.8;
      },
      basis: function (f) {
        return '区间宽度仅为最小有意义效应的 ' + numf(f.ciWidthOverMME, 2) + ' 倍，且预设效应下的功效为 ' + pct(f.power, 0);
      },
      text: function () {
        return '虽然未发现显著差异，但区间较窄且实验具备足够的检出能力，因此"差异不太可能达到实际价值门槛"这一判断相对可靠。' +
          '这是有信息量的阴性结果，而不是"实验失败"。';
      },
      action: function () { return '可以把结论写为"未观察到达到阈值的差异"，并保留该实验作为后续决策的参考证据。'; }
    },
    {
      id: 'UNC-04',
      category: 'uncertainty',
      title: '区间宽度远大于点估计本身',
      priority: 52,
      level: 'medium',
      when: function (f) {
        return isNum(f.ciWidth) && isNum(f.diff) && Math.abs(f.diff) > 0 && f.ciWidth > 2.5 * Math.abs(f.diff);
      },
      basis: function (f) {
        return '区间宽度 ' + (f.isBinary ? pp(f.ciWidth) : numf(f.ciWidth)) + ' 约为点估计 ' +
          (f.isBinary ? pp(Math.abs(f.diff)) : numf(Math.abs(f.diff))) + ' 的 ' + numf(f.ciWidth / Math.abs(f.diff), 1) + ' 倍';
      },
      text: function () {
        return '区间宽度远大于点估计本身，说明点估计的数值很大程度上由抽样波动决定，' +
          '不宜把"B 组比 A 组高多少"当作稳定结论对外表述。';
      },
      action: function () { return '对外沟通时报告区间而不是单点数值，或先扩大样本再给出量化结论。'; }
    }
  ];

  /* ============================================================
   * 第四类：样本量与统计功效规则
   * ============================================================ */

  var powerRules = [
    {
      id: 'PWR-01',
      category: 'power',
      title: '统计功效严重不足（< 50%）',
      priority: 74,
      level: 'high',
      when: function (f) { return isNum(f.power) && f.power < 0.5 && !(f.significant && f.canConfirmMME); },
      basis: function (f) { return '按最小有意义效应计算的功效为 ' + pct(f.power, 1) + '，低于 50%'; },
      text: function (f) {
        return '以当前样本量和事先设定的最小有意义效应计算，实验只有 ' + pct(f.power, 1) +
          ' 的概率发现该幅度的真实差异，也就是说即使差异真实存在，也有一半以上的概率被判定为"不显著"。' +
          '在这种设计下得到 p ≥ α，几乎不能作为"没有效果"的证据。';
      },
      action: function (f) {
        return '若需检出该效应，每组约需 ' + (isNum(f.nNeededPerGroup) ? Math.ceil(f.nNeededPerGroup) + ' 个样本' : '更多样本') +
          '（目标功效 ' + pct(f.targetPower, 0) + '），当前每组 ' + f.n1 + ' / ' + f.n2 + '。建议延长实验周期或提高流量分配比例。';
      }
    },
    {
      id: 'PWR-02',
      category: 'power',
      title: '统计功效偏低（50%—80%）',
      priority: 60,
      level: 'medium',
      when: function (f) { return isNum(f.power) && f.power >= 0.5 && f.power < 0.8 && !(f.significant && f.canConfirmMME); },
      basis: function (f) { return '功效 ' + pct(f.power, 1) + '，低于常用目标 ' + pct(f.targetPower, 0); },
      text: function (f) {
        return '实验具备一定的检出能力，但功效只有 ' + pct(f.power, 1) + '，仍低于常用的 ' + pct(f.targetPower, 0) +
          ' 目标。这意味着"不显著"的结果有较大可能只是样本不足造成的假阴性。';
      },
      action: function (f) {
        return '若实验已显示不显著，建议补足到每组约 ' + (isNum(f.nNeededPerGroup) ? Math.ceil(f.nNeededPerGroup) : '更多') + ' 个样本后再下结论。';
      }
    },
    {
      id: 'PWR-03',
      category: 'power',
      title: '统计功效达到目标',
      priority: 44,
      level: 'info',
      when: function (f) { return isNum(f.power) && f.power >= 0.8; },
      basis: function (f) { return '功效 ' + pct(f.power, 1) + ' ≥ 目标 ' + pct(f.targetPower, 0); },
      text: function () {
        return '在设定的最小有意义效应下，当前样本量有足够概率检出该幅度的差异，实验设计具备基本的检验能力。' +
          '因此"未发现显著差异"更可能是真实的阴性结果，而非样本不足。';
      },
      action: function () { return '可以在此基础上结合置信区间给出阴性或阳性结论，并进入业务判断。'; }
    },
    {
      id: 'PWR-04',
      category: 'power',
      title: '达到目标功效所需样本量明显高于现有样本',
      priority: 56,
      level: 'medium',
      when: function (f) { return isNum(f.nNeededRatio) && f.nNeededRatio > 2 && isNum(f.power) && f.power < 0.8 && !(f.significant && f.canConfirmMME); },
      basis: function (f) {
        return '所需每组样本量约 ' + Math.ceil(f.nNeededPerGroup) + '，为现有每组样本的 ' + numf(f.nNeededRatio, 1) + ' 倍';
      },
      text: function (f) {
        return '按最小有意义效应估算，每组需要约 ' + Math.ceil(f.nNeededPerGroup) + ' 个样本才能达到 ' + pct(f.targetPower, 0) +
          ' 的功效，是当前样本量的 ' + numf(f.nNeededRatio, 1) + ' 倍。说明本次实验的规模与目标效应不匹配。';
      },
      action: function () { return '两条路径：一是扩大样本或延长实验周期；二是调高最小有意义效应（只关心更大的差异），并明确记录这一事前决策。'; }
    },
    {
      id: 'PWR-06',
      category: 'power',
      title: '已检出超过阈值的效应，但设计对该阈值本身功效有限',
      priority: 47,
      level: 'low',
      when: function (f) {
        return f.significant && f.canConfirmMME && isNum(f.power) && f.power < 0.8;
      },
      basis: function (f) {
        return '按阈值 ' + (f.isBinary ? pp(f.mmeAbs) : numf(f.mmeAbs)) + ' 计算的功效仅 ' + pct(f.power, 1) +
          '，但实际检出的差异已达到该阈值的 ' + numf(f.observedOverMME, 1) + ' 倍';
      },
      text: function (f) {
        return '本次实验在"最小有意义效应"这一较小幅度上的检出能力其实不足（功效 ' + pct(f.power, 1) + '），' +
          '之所以仍然得到显著结果，是因为观测到的差异（约为阈值的 ' + numf(f.observedOverMME, 1) + ' 倍）远大于阈值。' +
          '这不否定本次结论，但说明效应的精确估计仍依赖较大的样本量。';
      },
      action: function () { return '若要精确估计效应大小（而不仅是判断有无），建议按阈值功效重新规划样本量；复制实验时把样本量提高可显著收窄置信区间。'; }
    },
    {
      id: 'PWR-05',
      category: 'power',
      title: '事后功效不可作为可信度证据',
      priority: 18,
      level: 'info',
      when: function (f) { return isNum(f.postHocPower); },
      basis: function (f) {
        return '基于观测效应的参考功效为 ' + pct(f.postHocPower, 1) + '（仅作说明，不参与评审结论）';
      },
      text: function (f) {
        return '页面同时给出了"基于观测效应的事后功效"（约 ' + pct(f.postHocPower, 0) + '），但它由同一批数据算出，' +
          '与 p 值高度相关，不能作为实验可信度或结论正确性的独立证据。本系统的评审结论只使用' +
          '"按最小有意义效应计算的预期功效"与置信区间，不使用事后功效。';
      },
      action: function () { return '在报告中如需引用功效，请引用事前设计阶段的功效计算结果，并注明所依据的效应假设。'; }
    }
  ];

  /* ============================================================
   * 第五类：数据质量规则
   * ============================================================ */

  var dataQualityRules = [
    {
      id: 'DQ-01',
      category: 'dataquality',
      title: '缺失值或非法数据比例较高',
      priority: 88,
      level: 'high',
      when: function (f) {
        return (f.missingTotal > 0 || f.invalidTotal > 0) &&
          (!isNum(f.invalidRatio) || f.invalidRatio > 0.02);
      },
      basis: function (f) {
        return '缺失值 ' + f.missingTotal + ' 个，无法解析的非法值 ' + f.invalidTotal + ' 个（已从计算中剔除）';
      },
      text: function (f) {
        return '数据中存在 ' + f.missingTotal + ' 个缺失值与 ' + f.invalidTotal + ' 个非法值，这些观测已被排除在计算之外。' +
          '如果缺失并非完全随机（例如高价值用户更少填写），剩余样本可能产生偏差，从而影响检验结果的代表性。';
      },
      action: function () { return '回到原始数据核查缺失原因与数量占比；若缺失比例较高，应补充数据或改用能处理缺失的方法，并在报告中说明处理方式。'; }
    },
    {
      id: 'DQ-02',
      category: 'dataquality',
      title: '离群值比例较高',
      priority: 58,
      level: 'medium',
      when: function (f) { return isNum(f.outlierRatio) && f.outlierRatio > 0.05; },
      basis: function (f) { return '按 1.5×IQR 规则识别出 ' + f.outliersTotal + ' 个离群值，占全部观测的 ' + pct(f.outlierRatio, 1); },
      text: function (f) {
        return '按四分位距（IQR）规则，约 ' + pct(f.outlierRatio, 1) + ' 的观测落在 [Q1−1.5IQR, Q3+1.5IQR] 之外。' +
          '离群值可能来自真实的极端用户（例如大额订单），也可能是录入错误。系统未自动删除任何观测，因为删除会改变数据分布并影响结论。';
      },
      action: function () { return '逐条核查这些极端值的来源。若确属录入错误应修正；若为真实极端值，应保留并在报告中说明，必要时补充稳健性分析（如截尾均值）。'; }
    },
    {
      id: 'DQ-03',
      category: 'dataquality',
      title: '样本量过小',
      priority: 90,
      level: 'high',
      when: function (f) { return isNum(f.nMin) && f.nMin < 10; },
      basis: function (f) { return '最小一组样本量 n = ' + f.nMin; },
      text: function (f) {
        return '最小一组只有 ' + f.nMin + ' 个有效观测，远低于统计检验可靠运行所需的规模。' +
          '此时 p 值与置信区间都极不稳定，个别观测的增减就可能改变结论，非参数检验的精确性同样受限。';
      },
      action: function () { return '把结果视为探索性观察，不要据此做决策；优先补足样本到至少每组 30 个以上（并按功效分析确定具体规模）。'; }
    },
    {
      id: 'DQ-04',
      category: 'dataquality',
      title: '两组样本量明显不平衡',
      priority: 54,
      level: 'medium',
      when: function (f) { return isNum(f.imbalanceRatio) && f.imbalanceRatio >= 3; },
      basis: function (f) { return '两组样本量之比为 ' + numf(f.imbalanceRatio, 1) + ':1（' + f.n1 + ' vs ' + f.n2 + '）'; },
      text: function (f) {
        return '两组样本量相差 ' + numf(f.imbalanceRatio, 1) + ' 倍。样本量不平衡会降低检验功效，' +
          '并使方差不齐时 Welch 校正的自由度明显下降；若分组比例与随机分配机制不一致，还可能暗示分流环节存在问题。';
      },
      action: function () { return '核查分流逻辑是否按预期比例随机分配；在报告功效时按实际两组样本量计算，而不要假定等样本量。'; }
    },
    {
      id: 'DQ-05',
      category: 'dataquality',
      title: '数据为常数（零方差）',
      priority: 96,
      level: 'high',
      when: function (f) { return f.bothConstant === true || (f.constant === true && f.isContinuous); },
      basis: function (f) { return (f.bothConstant ? '两组' : '其中一组') + '数据所有取值相同，方差为 0'; },
      text: function () {
        return '数据中存在方差为 0 的分组（所有观测取值相同），检验统计量会出现除以 0 的情形，' +
          '统计结论无从谈起。这通常意味着数据导出错误、指标未正确记录，或该组未真正接收到实验处理。';
      },
      action: function () { return '先确认数据导出与指标埋点是否正确，再重新进行实验。'; }
    },
    {
      id: 'DQ-06',
      category: 'dataquality',
      title: '列联表期望频数不足',
      priority: 86,
      level: 'high',
      when: function (f) { return (f.isBinary || f.isContingency) && isNum(f.minExpected) && f.minExpected < 5; },
      basis: function (f) { return '最小期望频数为 ' + numf(f.minExpected, 2) + '，低于 5'; },
      text: function () {
        return '列联表中存在期望频数小于 5 的单元格，此时 Pearson 卡方的 χ² 近似分布不再可靠，p 值可能明显偏离真实值。';
      },
      action: function () { return '改用 Fisher 精确检验，或扩大样本量；若为多类别表，可合并频数过低的类别后重算。'; }
    },
    {
      id: 'DQ-07',
      category: 'dataquality',
      title: '偏态分布下使用均值类检验',
      priority: 63,
      level: 'medium',
      when: function (f) {
        return f.method === 'welch' && isNum(f.skew1) && isNum(f.skew2) &&
          Math.max(Math.abs(f.skew1), Math.abs(f.skew2)) > 1.5 && f.nMin < 30;
      },
      basis: function (f) {
        return '偏度 A = ' + numf(f.skew1, 2) + '、B = ' + numf(f.skew2, 2) + '，最小一组样本量 ' + f.nMin;
      },
      text: function () {
        return '数据明显偏态而样本量偏小，t 检验依赖的"均值近似正态"条件较弱，p 值可能不可靠。' +
          '这种情况下改用 Mann-Whitney U 检验，或报告中位数与自助法区间，会更稳健。';
      },
      action: function () { return '在设置中手动切换为 Mann-Whitney U 检验，并对比两种方法结论是否一致；若结论不同，应在报告中如实说明。'; }
    },
    {
      id: 'DQ-09',
      category: 'dataquality',
      title: '已剔除少量缺失值或非法值',
      priority: 44,
      level: 'low',
      when: function (f) {
        return (f.missingTotal > 0 || f.invalidTotal > 0) && isNum(f.invalidRatio) && f.invalidRatio <= 0.02;
      },
      basis: function (f) {
        return '剔除缺失/非法值 ' + (f.missingTotal + f.invalidTotal) + ' 个，占原始数据的 ' + pct(f.invalidRatio, 2);
      },
      text: function (f) {
        return '原始数据中有 ' + (f.missingTotal + f.invalidTotal) + ' 个无法参与计算的值（缺失或非法字符），占比 ' +
          pct(f.invalidRatio, 2) + '，已从分析中剔除。该比例较小，对结论的影响有限，但剔除原因仍应记录在报告中。';
      },
      action: function () { return '在报告"数据概况"中说明剔除了多少个观测及原因，保持分析过程可复现。'; }
    },
    {
      id: 'DQ-08',
      category: 'dataquality',
      title: '单一取值占比过高，疑似占位填充',
      priority: 40,
      level: 'low',
      when: function (f) {
        return f.isContinuous && isNum(f.maxValueFreqRatio) && f.maxValueFreqRatio > 0.2 &&
          isNum(f.totalN) && f.totalN >= 20;
      },
      basis: function (f) {
        return '单一取值出现 ' + f.maxValueFreq + ' 次，占全部观测的 ' + pct(f.maxValueFreqRatio, 1) +
          '（不同取值共 ' + f.dupDistinctCount + ' 个）';
      },
      text: function () {
        return '数据中相同数值大量出现。若指标本身是离散的（评分、次数、件数），重复属于正常现象；' +
          '但若指标本应连续，重复过多可能意味着复制粘贴、默认值填充或数据导出重复。系统未删除任何记录，因为重复数值不等于重复样本。';
      },
      action: function () { return '核对数据来源与导出逻辑，确认是否存在重复行或占位值；确认无误后可正常分析。'; }
    }
  ];

  /* ============================================================
   * 第六类：实验设计风险规则
   * ============================================================ */

  var designRules = [
    {
      id: 'DES-01',
      category: 'design',
      title: '存在多重比较但未做校正',
      priority: 66,
      level: 'high',
      when: function (f) { return f.designProvided && f.design.multiTesting === 'yes_uncorrected'; },
      basis: function () { return '用户确认本次同时比较了多个指标或多个分组，且未进行多重比较校正'; },
      text: function () {
        return '同时检验多个假设时，即使所有组别实际上都没有差异，出现至少一个 p < 0.05 的概率也会随检验次数上升（例如 10 次独立检验约为 40%）。' +
          '未经校正的"显著"结果很可能是假阳性。';
      },
      action: function () { return '采用 Bonferroni（α/检验次数）或 Benjamini-Hochberg 方法控制错误率，或预先指定唯一的主要指标。'; }
    },
    {
      id: 'DES-02',
      category: 'design',
      title: '存在提前查看结果并停止实验的行为',
      priority: 68,
      level: 'high',
      when: function (f) { return f.designProvided && f.design.peeking === 'yes'; },
      basis: function () { return '用户确认在实验过程中多次查看结果并按显著性决定是否停止'; },
      text: function () {
        return '反复查看 p 值并在"显著"时停止，会显著抬高假阳性率（即所谓的"偷看问题"）。' +
          '此时 p 值的名义含义已不成立，实际第一类错误率可能远高于 5%。';
      },
      action: function () { return '改用序贯检验或 Alpha Spending 方法，或固定样本量、事先确定实验周期并严格执行。'; }
    },
    {
      id: 'DES-03',
      category: 'design',
      title: '分组随机性无法保证',
      priority: 70,
      level: 'high',
      when: function (f) { return f.designProvided && (f.design.randomization === 'no' || f.design.randomization === 'unknown'); },
      basis: function () {
        return '用户表示分组' + (f.design.randomization === 'no' ? '不是随机分配' : '随机性无法确认');
      },
      text: function () {
        return '若两组并非随机分配，两组之间的差异可能来自用户构成、时间、渠道等混杂因素，而不是实验处理本身。' +
          '此时检验结果只能说明"两组不同"，不能说明"处理导致了不同"。';
      },
      action: function () { return '检查分流机制是否随机且两组特征分布均衡；若不随机，应改用准实验方法（如倾向得分匹配、双重差分）或明确降低结论强度。'; }
    },
    {
      id: 'DES-04',
      category: 'design',
      title: '可能存在样本选择偏差',
      priority: 64,
      level: 'medium',
      when: function (f) { return f.designProvided && f.design.selectionBias === 'yes'; },
      basis: function () { return '用户确认样本来源与目标人群不一致，或存在自选择进入'; },
      text: function () {
        return '样本并非来自目标人群的随机抽样，结论的外推范围会受限：即使实验内部对比有效，也未必能推广到全部用户。';
      },
      action: function () { return '在报告中明确结论的适用人群边界；必要时对目标人群重新抽样验证。'; }
    },
    {
      id: 'DES-05',
      category: 'design',
      title: '因果关系解释风险',
      priority: 60,
      level: 'medium',
      when: function (f) { return f.designProvided && f.design.causalClaim === 'yes'; },
      basis: function () { return '用户希望把结果解释为"处理导致结果变化"的因果结论'; },
      text: function () {
        return '统计检验只能说明变量间存在关联。要把结果解释为因果，需要随机分配、对照组可比、无同期干扰等条件同时成立。' +
          '本系统无法从数据本身验证这些条件，只能提示风险。';
      },
      action: function () { return '确认随机化与对照条件；若为观察性数据，请在结论中使用"相关/关联"表述，避免"导致/带来"等因果措辞。'; }
    },
    {
      id: 'DES-06',
      category: 'design',
      title: '实验周期偏短，可能存在新奇效应',
      priority: 48,
      level: 'low',
      when: function (f) { return f.designProvided && f.design.duration === 'short'; },
      basis: function () { return '用户确认实验仅运行了很短时间（不足一个完整业务周期）'; },
      text: function () {
        return '实验周期不足一个完整业务周期时，结果容易受新奇效应、促销活动、周期性波动影响，短期提升可能在长期回落。';
      },
      action: function () { return '延长观察窗口至覆盖完整业务周期，或进行长期跟踪以验证效果的持续性。'; }
    },
    {
      id: 'DES-07',
      category: 'design',
      title: '实验设计信息未提供，无法判断',
      priority: 34,
      level: 'info',
      when: function (f) { return !f.designProvided; },
      basis: function () { return '未填写随机分组、多重比较、提前停止等实验设计信息'; },
      text: function () {
        return '本系统无法从数据本身判断分组是否随机、是否做过多次比较、是否提前停止，因此对实验设计风险不作结论。' +
          '这属于"信息不足"，而不是"没有风险"。';
      },
      action: function () { return '在"实验设计核查"中补充这些信息，评审报告会据此给出更准确的判断。'; }
    }
  ];

  /* ============================================================
   * 第七类：综合评审规则
   * ============================================================ */

  var VERDICTS = {
    V1: '统计证据较充分，值得进一步评估',
    V2: '存在统计差异，但实际价值有限或尚不明确',
    V3: '当前证据不足，建议继续收集数据',
    V4: '结果存在较大不确定性',
    V5: '存在明显分析风险，建议重新检查实验'
  };

  function hasSevereRisk(f) {
    return (isNum(f.nMin) && f.nMin < 10) ||
      f.bothConstant === true ||
      ((f.missingTotal + f.invalidTotal) > 0 && (!isNum(f.invalidRatio) || f.invalidRatio > 0.02)) ||
      (f.isBinary && isNum(f.minExpected) && f.minExpected < 5) ||
      (f.designProvided && (f.design.multiTesting === 'yes_uncorrected' || f.design.peeking === 'yes' ||
        f.design.randomization === 'no'));
  }

  var summaryRules = [
    {
      id: 'SUM-01',
      category: 'summary',
      title: '存在明显分析风险，优先于显著性结论',
      priority: 100,
      level: 'high',
      verdict: 'V5',
      when: function (f) { return hasSevereRisk(f); },
      basis: function (f) {
        var items = [];
        if (isNum(f.nMin) && f.nMin < 10) items.push('样本量过小（n = ' + f.nMin + '）');
        if (f.bothConstant) items.push('数据零方差');
        if (f.missingTotal + f.invalidTotal > 0) items.push('缺失/非法值达 ' + (f.missingTotal + f.invalidTotal) + ' 个（' + pct(f.invalidRatio || 0, 1) + '）');
        if (f.isBinary && isNum(f.minExpected) && f.minExpected < 5) items.push('期望频数不足（最小 ' + numf(f.minExpected, 1) + '）');
        if (f.designProvided && f.design.multiTesting === 'yes_uncorrected') items.push('多重比较未校正');
        if (f.designProvided && f.design.peeking === 'yes') items.push('提前查看并停止实验');
        if (f.designProvided && f.design.randomization === 'no') items.push('分组非随机');
        return items.join('；');
      },
      text: function () {
        return '在给出"是否显著"的结论之前，必须先处理上述分析风险。这些问题的严重程度高于 p 值本身：' +
          '它们可能使统计结果系统性偏离真实情况，此时即使 p < 0.05 也不能作为有效证据。' +
          '因此本系统的冲突消解规则规定：严重的数据质量或设计问题优先于显著性结论。';
      },
      action: function () { return '先修复数据与设计问题（补数据、核查分组、校正多重比较、改用精确检验），再重新分析；本轮结论仅作排查线索。'; }
    },
    {
      id: 'SUM-02',
      category: 'summary',
      title: '显著且达到实际价值门槛',
      priority: 92,
      level: 'info',
      verdict: 'V1',
      when: function (f) {
        return f.significant && isNum(f.mmeAbs) && f.mmeAbs > 0 && f.canConfirmMME && !hasSevereRisk(f);
      },
      basis: function (f) {
        return 'p = ' + pf(f.p) + ' < α；区间整体位于最小有意义效应之外；预设功效 ' +
          (isNum(f.power) ? pct(f.power, 0) : '—') + '；未发现严重数据或设计风险';
      },
      text: function () {
        return '核心条件同时满足：差异在统计上显著、置信区间整体超过事先设定的实际价值门槛，且未检测到严重的数据质量或设计问题。' +
          '因此结论可以表述为"有较充分证据表明 B 组优于 A 组，且差异具备实际意义"。' +
          '仍需注意：这是统计与规则层面的判断，是否落地还要结合成本与业务约束。';
      },
      action: function () { return '进入业务决策：评估实施成本与收益，设计灰度发布与效果监控，并在一段时间后复核长期效果。'; }
    },
    {
      id: 'SUM-03',
      category: 'summary',
      title: '统计显著但实际价值有限或不确定',
      priority: 88,
      level: 'high',
      verdict: 'V2',
      when: function (f) {
        return f.significant && !hasSevereRisk(f) && !f.canConfirmMME &&
          (!isNum(f.ciWidthOverMME) || f.ciWidthOverMME <= 1.5);
      },
      basis: function (f) {
        return 'p = ' + pf(f.p) + ' < α，但差异 ' +
          (f.isBinary ? pp(Math.abs(f.diff)) : numf(Math.abs(f.diff))) +
          ' 未超过最小有意义效应 ' + (isNum(f.mmeAbs) ? (f.isBinary ? pp(f.mmeAbs) : numf(f.mmeAbs)) : '（未设定）') +
          '，区间' + (f.ciCrossesMME ? '跨越阈值' : '未整体超过阈值');
      },
      text: function () {
        return '结果通过了显著性判定，但没有达到"值得行动"的门槛：要么效应量小于事先设定的最小有意义效应，' +
          '要么置信区间仍跨越该阈值而无法确认。统计显著与实际价值在这里出现了分离——这正是仅看 p 值的分析最容易出错的地方。';
      },
      action: function () { return '把结论表述为"存在可检测的差异，但实际价值有限或尚不明确"；结合实施成本决定是否落地，或扩大样本以收窄区间后再评估。'; }
    },
    {
      id: 'SUM-04',
      category: 'summary',
      title: '功效不足或区间过宽，证据不足',
      priority: 86,
      level: 'high',
      verdict: 'V3',
      when: function (f) {
        return !f.significant && !hasSevereRisk(f) &&
          ((isNum(f.power) && f.power < 0.8) || (isNum(f.ciWidthOverMME) && f.ciWidthOverMME > 2));
      },
      basis: function (f) {
        return 'p = ' + pf(f.p) + ' ≥ α；预设功效 ' + (isNum(f.power) ? pct(f.power, 0) : '—') +
          '；区间宽度为阈值的 ' + (isNum(f.ciWidthOverMME) ? numf(f.ciWidthOverMME, 1) + ' 倍' : '—');
      },
      text: function () {
        return '当前数据未发现显著差异，但实验也没有足够能力去发现它：功效偏低或置信区间过宽，' +
          '使得"无差异"与"有意义的差异"都仍在可能的范围内。因此正确结论是"证据不足"，而不是"没有效果"。';
      },
      action: function () { return '继续收集数据至目标样本量，或调整实验设计（提高流量比例、降低指标噪声、延长周期）。'; }
    },
    {
      id: 'SUM-05',
      category: 'summary',
      title: '显著但区间过宽，无法判断实际价值',
      priority: 86,
      level: 'medium',
      verdict: 'V4',
      when: function (f) {
        return f.significant && !hasSevereRisk(f) && !f.canConfirmMME &&
          isNum(f.ciWidthOverMME) && f.ciWidthOverMME > 1.5;
      },
      basis: function (f) {
        return 'p = ' + pf(f.p) + ' < α，但区间宽度是最小有意义效应的 ' + numf(f.ciWidthOverMME, 1) + ' 倍，且未整体超过该阈值';
      },
      text: function () {
        return '本次结果在统计上显著，但置信区间过宽（是最小有意义效应的 ' + numf(f.ciWidthOverMME, 1) + ' 倍），' +
          '真实差异可能小到可以忽略，也可能大到值得立即行动。此时"显著"只是排除了 0 这一个点，' +
          '并不能给出可据以决策的幅度信息。这种结果最准确的表述是"存在较大不确定性"。';
      },
      action: function () { return '报告区间而非单点值；扩大样本以收窄区间，或检查是否存在异质性来源（如分渠道、分用户群差异）后再下结论。'; }
    },
    {
      id: 'SUM-06',
      category: 'summary',
      title: '未发现显著差异且区间较窄',
      priority: 78,
      level: 'info',
      verdict: 'V3',
      when: function (f) {
        return !f.significant && !hasSevereRisk(f) && isNum(f.ciWidthOverMME) && f.ciWidthOverMME <= 1.5;
      },
      basis: function (f) {
        return 'p = ' + pf(f.p) + ' ≥ α，区间宽度仅为阈值的 ' + numf(f.ciWidthOverMME, 1) + ' 倍';
      },
      text: function () {
        return '未发现统计显著差异，且置信区间较窄，说明较大幅度的差异基本可以被排除。' +
          '不过区间若仍包含最小有意义效应，就不能断言"差异一定没有实际价值"。';
      },
      action: function () { return '可给出"未观察到达到阈值的差异"的结论；若业务目标是验证不劣于旧方案，可补充等效性检验。'; }
    }
  ];

  var ALL_RULES = [].concat(
    significanceRules, valueRules, uncertaintyRules, powerRules,
    dataQualityRules, designRules, summaryRules
  );

  var Rules = {
    all: ALL_RULES,
    categories: CATEGORY_LABELS,
    verdicts: VERDICTS,
    summaryRules: summaryRules,
    helpers: { numf: numf, pf: pf, pct: pct, pp: pp },
    hasSevereRisk: hasSevereRisk,
    count: ALL_RULES.length
  };

  global.PValueJudgeRules = Rules;
  if (typeof module !== 'undefined' && module.exports) module.exports = Rules;
})(typeof window !== 'undefined' ? window : globalThis);
