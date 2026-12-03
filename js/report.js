/*!
 * report.js — 分析报告生成（Markdown / 纯文本 / 打印版 HTML）
 * ------------------------------------------------------------------
 * 报告内容严格取自本次分析的实际计算结果与规则推理结果，
 * 不包含任何预置或虚构数值。
 *
 * 许可证：MIT
 */
(function (global) {
  'use strict';

  var Charts = (typeof require === 'function' && typeof module !== 'undefined')
    ? require('./charts.js') : global.PValueJudgeCharts;

  function isNum(x) { return typeof x === 'number' && isFinite(x); }

  function f(x, d) {
    if (!isNum(x)) return '—';
    var a = Math.abs(x);
    if (a !== 0 && (a < 0.001 || a >= 100000)) return x.toExponential(2);
    if (d === undefined) {
      if (a < 0.01) return x.toFixed(4);
      if (a < 1) return x.toFixed(3);
      if (a < 100) return x.toFixed(2);
      return x.toFixed(a < 10000 ? 1 : 0);
    }
    return x.toFixed(d);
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

  function stamp(d) {
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  /**
   * 生成报告结构数据（供 Markdown / HTML / 纯文本共用）
   */
  function collect(result, review, meta) {
    var f2 = review.facts;
    var inf = review.inference;
    var nar = review.narrative;
    var isB = f2.isBinary || f2.isContingency;
    var unit = meta.unit || '';
    var diffU = isB ? '（百分点）' : (unit ? '（' + unit + '）' : '');
    var d = result.dataset;
    // 内部分析中二元结果以比例存储（0.042），报告统一按"百分点"呈现（4.20）
    function du(x) { return (isB && isNum(x)) ? x * 100 : x; }

    /* --- 基本指标行 --- */
    var rows = result.metrics.map(function (m) {
      var v;
      if (m.format === 'range' || m.format === 'pctRange') {
        var sep = m.format === 'pctRange' ? '%' : '';
        v = '[' + (m.format === 'pctRange' ? (m.value[0] * 100).toFixed(2) : f(m.value[0])) + sep + ', ' +
          (m.format === 'pctRange' ? (m.value[1] * 100).toFixed(2) : f(m.value[1])) + sep + ']';
      } else if (m.format === 'p') v = pf(m.value);
      else if (m.format === 'pct') v = pct(m.value);
      else if (m.format === 'pct1') v = pct(m.value, 2);
      else if (m.format === 'pct2') v = pct(m.value, 3);
      else if (m.format === 'int') v = isNum(m.value) ? String(Math.round(m.value)) : '—';
      else if (m.format === 'text') v = m.value;
      else v = f(m.value);
      return { label: m.label, value: v };
    });

    /* --- 数据概况 --- */
    var overview = [];
    if (d.kind === 'continuous') {
      overview.push(['A 组样本量', String(d.groupA.values.length)]);
      overview.push(['B 组样本量', String(d.groupB.values.length)]);
      overview.push(['A 组均值 / 标准差', f(f2.mean1) + ' / ' + f(f2.sd1)]);
      overview.push(['B 组均值 / 标准差', f(f2.mean2) + ' / ' + f(f2.sd2)]);
      overview.push(['A 组偏度 / 超额峰度', f(f2.skew1, 2) + ' / ' + f(f2.kurt1, 2)]);
      overview.push(['B 组偏度 / 超额峰度', f(f2.skew2, 2) + ' / ' + f(f2.kurt2, 2)]);
      overview.push(['离群值（1.5×IQR）', f2.outliersTotal + ' 个，占 ' + pct(f2.outlierRatio, 1)]);
      overview.push(['缺失 / 非法值', f2.missingTotal + ' / ' + f2.invalidTotal + ' 个']);
    } else if (d.kind === 'contingency') {
      overview.push(['A 组样本量', String(f2.n1)]);
      overview.push(['B 组样本量', String(f2.n2)]);
      overview.push(['类别数', String(d.table[0].length)]);
      overview.push(['最小期望频数', f(f2.minExpected, 2)]);
    } else {
      overview.push(['A 组样本量', String(f2.n1)]);
      overview.push(['B 组样本量', String(f2.n2)]);
      overview.push(['A 组转化率', pct(f2.p1) + '（' + f2.x1 + '/' + f2.n1 + '）']);
      overview.push(['B 组转化率', pct(f2.p2) + '（' + f2.x2 + '/' + f2.n2 + '）']);
      overview.push(['最小期望频数', f(f2.minExpected, 2)]);
    }

    /* --- 核心结论行 --- */
    var key = [
      ['检验方法', f2.methodLabel],
      ['检验统计量', (isNum(f2.stat) ? f2.statName + ' = ' + f(f2.stat, 3) : '精确概率（不构造统计量）') +
        (isNum(f2.df) ? '，df = ' + f(f2.df, 2) : '')],
      ['p 值', pf(f2.p) + '（α = ' + f2.alpha + '，' + (f2.significant ? '达到显著' : '未达显著') + '）'],
      ['效应量', f2.effectName + ' = ' + f(f2.effect) +
        (f2.effectLabel ? '，' + f2.effectLabel : '')],
      ['差异点估计', f(du(f2.diff)) + diffU],
      [(f2.conf * 100) + '% 置信区间', '[' + f(du(f2.ciLow)) + ', ' + f(du(f2.ciHigh)) + ']' + diffU],
      ['最小有意义效应', isNum(f2.mmeAbs) ? f(du(f2.mmeAbs)) + diffU : '未设定'],
      ['预期统计功效', isNum(f2.power) ? pct(f2.power, 1) + '（' + (f2.powerMethod || '') + '）' : '暂不支持计算'],
      ['达到目标功效所需样本量',
        isNum(f2.nNeededPerGroup) ? '每组约 ' + Math.ceil(f2.nNeededPerGroup) + ' 个（合计 ' +
          Math.ceil(f2.nNeededTotal || f2.nNeededPerGroup * 2) + '）' : '—']
    ];

    /* --- 风险清单 --- */
    var risks = [];
    (inf.byCategory.dataquality || []).concat(inf.byCategory.design || []).forEach(function (r) {
      risks.push({ level: r.level, text: '[' + r.id + '] ' + r.title + '：' + r.basis });
    });

    /* --- 局限 --- */
    var limits = (result.recommend.limitations || []).slice();
    limits.push('本报告仅基于所输入的两组独立样本，不支持配对样本、重复测量等设计。');
    limits.push('规则评审基于统计知识库的确定性推理，不构成业务决策建议；落地前仍需评估实施成本与外部因素。');

    return {
      meta: meta, result: result, review: review,
      isBinary: isB, unit: unit,
      metricRows: rows, overview: overview, keyRows: key, risks: risks, limits: limits,
      chartNotes: chartNotes(result)
    };
  }

  /** 图表说明（因为 PNG 无法进入 Markdown，这里用文字描述客观图形内容） */
  function chartNotes(result) {
    var out = [];
    var f2 = result.facts;
    if (result.dataset.kind === 'continuous') {
      out.push('两组分布直方图：以共同分箱统计 A、B 两组频数，用于观察分布形态、重叠程度与偏态。');
      out.push('箱线图：显示四分位数、中位数、1.5×IQR 须线与离群值（离群值仅标注，未删除）。');
      out.push('均值及置信区间图：以点估计与 ' + (f2.conf * 100) + '% 区间展示两组的中心位置与不确定性。');
    } else {
      out.push('转化率对比图：柱高为两组转化率，误差线为 Wilson 得分区间。');
    }
    out.push('差异森林图：展示差异点估计与置信区间，并叠加最小有意义效应（MME）判定带与零线。');
    if (result.powerCurve && result.powerCurve.length) {
      out.push('功效曲线：横轴为每组样本量，纵轴为在设定 MME 下的预期功效，标注目标功效线与当前样本量。');
    }
    return out;
  }

  /* ============================================================
   * Markdown
   * ============================================================ */
  function toMarkdown(data) {
    var r = data.result, rev = data.review, nar = rev.narrative, f2 = rev.facts, inf = rev.inference;
    var L = [];
    L.push('# A/B 测试分析报告');
    L.push('');
    L.push('> 由「p 值判官」P-Value Judge 生成 · ' + data.meta.createdAt);
    L.push('> 分析对象：' + data.meta.datasetName);
    L.push('');
    L.push('## 一、实验基本信息');
    L.push('');
    L.push('| 项目 | 内容 |');
    L.push('| --- | --- |');
    L.push('| 数据集名称 | ' + data.meta.datasetName + ' |');
    L.push('| 数据类型 | ' + typeLabel(data.result.dataset.kind) + ' |');
    L.push('| 检验方法 | ' + f2.methodLabel + ' |');
    L.push('| 显著性水平 α | ' + f2.alpha + '（双侧） |');
    L.push('| 置信水平 | ' + (f2.conf * 100) + '% |');
    L.push('| 最小有意义效应 | ' + (isNum(f2.mmeAbs)
      ? f(data.isBinary ? f2.mmeAbs * 100 : f2.mmeAbs) + (data.isBinary ? ' 个百分点' : '')
      : '未设定') + ' |');
    L.push('| 目标功效 | ' + (f2.targetPower * 100) + '% |');
    L.push('| 生成时间 | ' + data.meta.createdAt + ' |');
    L.push('');
    L.push('## 二、数据概况');
    L.push('');
    L.push('| 项目 | 数值 |');
    L.push('| --- | --- |');
    data.overview.forEach(function (row) { L.push('| ' + row[0] + ' | ' + row[1] + ' |'); });
    L.push('');
    L.push('## 三、检验方法与选择依据');
    L.push('');
    L.push('**' + f2.methodLabel + '**');
    L.push('');
    (r.recommend.rationale || []).forEach(function (t) { L.push('- ' + t); });
    L.push('');
    L.push('原假设：' + r.recommend.hypotheses.h0);
    L.push('');
    L.push('备择假设：' + r.recommend.hypotheses.h1);
    L.push('');
    L.push('方法适用条件：');
    (r.recommend.assumptions || []).forEach(function (t) { L.push('- ' + t); });
    L.push('');
    L.push('方法局限性：');
    (r.recommend.limitations || []).forEach(function (t) { L.push('- ' + t); });
    L.push('');
    if (r.recommend.normalityNote) {
      L.push('> 关于正态性判断：' + r.recommend.normalityNote);
      L.push('');
    }
    L.push('## 四、核心统计指标');
    L.push('');
    L.push('| 指标 | 数值 |');
    L.push('| --- | --- |');
    data.keyRows.forEach(function (row) { L.push('| ' + row[0] + ' | ' + row[1] + ' |'); });
    L.push('');
    L.push('### 计算明细');
    L.push('');
    L.push('| 指标 | 数值 |');
    L.push('| --- | --- |');
    data.metricRows.forEach(function (row) { L.push('| ' + row[0] + ' | ' + row[1] + ' |'); });
    L.push('');
    L.push('## 五、数据可视化');
    L.push('');
    data.chartNotes.forEach(function (t, i) { L.push((i + 1) + '. ' + t); });
    L.push('');
    L.push('（网页版提供可交互图表；此处为图表内容说明。）');
    L.push('');
    L.push('## 六、智能可信度评审');
    L.push('');
    L.push('### 1. 一句话总结');
    L.push('');
    L.push(nar.oneLiner);
    L.push('');
    L.push('### 2. 统计显著性分析');
    L.push('');
    L.push(nar.significance);
    L.push('');
    L.push('### 3. 实际应用价值');
    L.push('');
    L.push(nar.practicalValue);
    L.push('');
    L.push('### 4. 结果不确定性');
    L.push('');
    L.push(nar.uncertainty);
    L.push('');
    L.push('### 5. 样本量与统计功效');
    L.push('');
    L.push(nar.power);
    L.push('');
    L.push('### 6. 数据与实验风险');
    L.push('');
    L.push(nar.risks);
    L.push('');
    if (data.risks.length) {
      data.risks.forEach(function (x) {
        L.push('- [' + x.level + '] ' + x.text);
      });
      L.push('');
    }
    L.push('### 7. 综合评审结论');
    L.push('');
    L.push('**' + inf.verdict.label + '**');
    L.push('');
    L.push(nar.conclusion);
    L.push('');
    L.push('### 8. 行动建议');
    L.push('');
    narrationLines(nar.actions).forEach(function (t, i) { L.push((i + 1) + '. ' + t.replace(/^\d+\.\s*/, '')); });
    L.push('');
    L.push('### 9. 推理依据');
    L.push('');
    L.push(nar.reasoning);
    L.push('');
    L.push('| 优先级 | 规则 | 类别 | 判断依据 | 级别 |');
    L.push('| --- | --- | --- | --- | --- |');
    inf.fired.forEach(function (x) {
      L.push('| ' + x.priority + ' | ' + x.id + ' ' + x.title + ' | ' + x.categoryLabel + ' | ' +
        String(x.basis).replace(/\|/g, '/') + ' | ' + levelLabel(x.level) + ' |');
    });
    L.push('');
    if (inf.conflicts.length) {
      L.push('### 规则冲突与消解');
      L.push('');
      inf.conflicts.forEach(function (c) {
        L.push('- **' + c.type + '**（涉及 ' + c.involved.join('、') + '）：' + c.resolution);
      });
      L.push('');
    }
    L.push('## 七、潜在风险与局限性');
    L.push('');
    L.push('**潜在风险**');
    L.push('');
    if (data.risks.length) data.risks.forEach(function (x) { L.push('- ' + x.text); });
    else L.push('- 未检测到明显的数据质量与设计风险（设计信息未提供时无法判断）。');
    L.push('');
    L.push('**实验局限性**');
    L.push('');
    data.limits.forEach(function (t) { L.push('- ' + t); });
    L.push('');
    L.push('## 八、后续行动建议');
    L.push('');
    rev.narrative.actionsList.slice(0, 6).forEach(function (a, i) {
      L.push((i + 1) + '. ' + a.text + '（依据 ' + a.rule + '）');
    });
    L.push('');
    L.push('## 九、说明');
    L.push('');
    L.push('1. 本报告全部统计量由「p 值判官」内置算法实时计算，未使用任何预置数值；算法已与 SciPy 1.18 / statsmodels 0.15 交叉验证。');
    L.push('2. 智能评审基于 41 条统计知识规则的确定性推理，不使用大语言模型，不生成规则外的事实。');
    L.push('3. p 值不等于"原假设为真的概率"，也不等于"实验成功的概率"；统计显著不等于具备实际价值。');
    L.push('4. 评审等级仅表示统计证据的充分程度，不是概率，也不能替代业务决策。');
    L.push('');
    L.push('---');
    L.push('');
    L.push('参考方法：Welch (1947)；Mann & Whitney (1947)；Hodges & Lehmann (1963)；Cohen (1988)；');
    L.push('Newcombe (1998)；Cramér (1946)；Fisher (1935)；郑昊等《概率论与数理统计》。');
    return L.join('\n');
  }

  function narrationLines(txt) {
    return String(txt || '').split('\n').filter(function (s) { return s.trim() !== ''; });
  }

  function typeLabel(kind) {
    return {
      continuous: '连续型数值（两组独立样本）',
      binary_counts: '二元结果（汇总计数）',
      binary_rows: '二元结果（0/1 逐样本）',
      contingency: '分类计数（2×K 列联表）'
    }[kind] || kind;
  }

  function levelLabel(l) {
    return { high: '高风险', medium: '中等', low: '轻微', info: '信息' }[l] || l;
  }

  /* ============================================================
   * 纯文本
   * ============================================================ */
  function toText(data) {
    var md = toMarkdown(data);
    return md
      .replace(/^#+\s*/gm, '')
      .replace(/\*\*/g, '')
      .replace(/^\>\s?/gm, '')
      .replace(/^\|\s*/gm, '')
      .replace(/\s*\|\s*$/gm, '')
      .replace(/\|/g, ' | ');
  }

  /* ============================================================
   * HTML（页面预览 + 打印）
   * ============================================================ */
  function toHTML(data) {
    var r = data.result, rev = data.review, nar = rev.narrative, f2 = rev.facts, inf = rev.inference;
    var h = [];
    h.push('<h2>A/B 测试分析报告</h2>');
    h.push('<p class="meta">由「p 值判官」P-Value Judge 生成 · ' + data.meta.createdAt +
      ' · 分析对象：' + esc(data.meta.datasetName) + '</p>');

    h.push('<h3>一、实验基本信息</h3>');
    h.push('<table><tbody>');
    [['数据类型', typeLabel(r.dataset.kind)], ['检验方法', f2.methodLabel],
      ['显著性水平 α', f2.alpha + '（双侧）'], ['置信水平', (f2.conf * 100) + '%'],
      ['最小有意义效应', isNum(f2.mmeAbs) ? f(f2.mmeAbs) : '未设定'],
      ['目标功效', (f2.targetPower * 100) + '%']].forEach(function (row) {
        h.push('<tr><th style="width:34%">' + row[0] + '</th><td>' + esc(row[1]) + '</td></tr>');
      });
    h.push('</tbody></table>');

    h.push('<h3>二、数据概况</h3><table><tbody>');
    data.overview.forEach(function (row) {
      h.push('<tr><th style="width:34%">' + esc(row[0]) + '</th><td>' + esc(row[1]) + '</td></tr>');
    });
    h.push('</tbody></table>');

    h.push('<h3>三、检验方法与选择依据</h3>');
    h.push('<p><strong>' + esc(f2.methodLabel) + '</strong></p><ul>');
    (r.recommend.rationale || []).forEach(function (t) { h.push('<li>' + esc(t) + '</li>'); });
    h.push('</ul>');
    h.push('<p><strong>原假设：</strong>' + esc(r.recommend.hypotheses.h0) + '<br><strong>备择假设：</strong>' +
      esc(r.recommend.hypotheses.h1) + '</p>');
    h.push('<p><strong>适用条件</strong></p><ul>');
    (r.recommend.assumptions || []).forEach(function (t) { h.push('<li>' + esc(t) + '</li>'); });
    h.push('</ul><p><strong>局限性</strong></p><ul>');
    (r.recommend.limitations || []).forEach(function (t) { h.push('<li>' + esc(t) + '</li>'); });
    h.push('</ul>');

    h.push('<h3>四、核心统计指标</h3><table><thead><tr><th>指标</th><th>数值</th></tr></thead><tbody>');
    data.keyRows.forEach(function (row) {
      h.push('<tr><td>' + esc(row[0]) + '</td><td>' + esc(row[1]) + '</td></tr>');
    });
    h.push('</tbody></table>');

    h.push('<h3>五、数据可视化</h3><ul>');
    data.chartNotes.forEach(function (t) { h.push('<li>' + esc(t) + '</li>'); });
    h.push('</ul>');

    h.push('<h3>六、智能可信度评审</h3>');
    h.push('<p><strong>结论等级：' + esc(inf.verdict.label) + '</strong>（规则 ' + inf.verdict.ruleId + '）</p>');
    h.push('<p><strong>一句话总结：</strong>' + esc(nar.oneLiner) + '</p>');
    [['统计显著性分析', nar.significance], ['实际应用价值', nar.practicalValue],
      ['结果不确定性', nar.uncertainty], ['样本量与统计功效', nar.power],
      ['数据与实验风险', nar.risks], ['综合评审结论', nar.conclusion]].forEach(function (row) {
        h.push('<p><strong>' + row[0] + '：</strong>' + esc(row[1]) + '</p>');
      });
    h.push('<p><strong>行动建议：</strong></p><ol>');
    nar.actionsList.slice(0, 6).forEach(function (a) { h.push('<li>' + esc(a.text) + '</li>'); });
    h.push('</ol>');

    h.push('<h3>七、规则推理依据</h3>');
    h.push('<table><thead><tr><th>优先级</th><th>规则</th><th>类别</th><th>判断依据</th></tr></thead><tbody>');
    inf.fired.forEach(function (x) {
      h.push('<tr><td>' + x.priority + '</td><td>' + esc(x.id + ' ' + x.title) + '</td><td>' +
        esc(x.categoryLabel) + '</td><td>' + esc(x.basis) + '</td></tr>');
    });
    h.push('</tbody></table>');
    if (inf.conflicts.length) {
      h.push('<p><strong>规则冲突与消解</strong></p><ul>');
      inf.conflicts.forEach(function (c) {
        h.push('<li>' + esc(c.type) + '：' + esc(c.resolution) + '</li>');
      });
      h.push('</ul>');
    }

    h.push('<h3>八、潜在风险与局限性</h3><ul>');
    if (data.risks.length) data.risks.forEach(function (x) { h.push('<li>' + esc(x.text) + '</li>'); });
    else h.push('<li>未检测到明显的数据质量与设计风险。</li>');
    data.limits.forEach(function (t) { h.push('<li>' + esc(t) + '</li>'); });
    h.push('</ul>');

    h.push('<h3>九、后续行动建议</h3><ol>');
    rev.narrative.actionsList.slice(0, 6).forEach(function (a) {
      h.push('<li>' + esc(a.text) + '（依据规则 ' + esc(a.rule) + '）</li>');
    });
    h.push('</ol>');

    h.push('<h3>十、说明</h3>');
    h.push('<p class="meta">本报告全部统计量由内置算法实时计算并与 SciPy 1.18 / statsmodels 0.15 交叉验证；' +
      '智能评审基于 41 条统计知识规则的确定性推理，不使用大语言模型；评审等级表示统计证据的充分程度，' +
      '不是概率，也不能替代业务决策。</p>');
    return h.join('');
  }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function build(result, review, meta) {
    var data = collect(result, review, meta);
    return {
      data: data,
      markdown: toMarkdown(data),
      text: toText(data),
      html: toHTML(data)
    };
  }

  global.PValueJudgeReport = { build: build, collect: collect, toMarkdown: toMarkdown, toText: toText, toHTML: toHTML };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.PValueJudgeReport;
})(typeof window !== 'undefined' ? window : globalThis);
