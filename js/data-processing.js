/*!
 * data-processing.js — 数据解析、类型识别与质量检测
 * ------------------------------------------------------------------
 * 支持：
 *  1) 手动粘贴文本（逗号 / 空格 / 换行 / 制表符 / 分号 / 中文逗号）
 *  2) CSV 文件解析（自动分隔符、引号转义、BOM、长格式 / 宽格式 / 汇总计数）
 *  3) 内置示例数据
 * 检测：样本量、数据类型、缺失值、非法值、重复数值、异常值（IQR）、
 *       分布特征、样本量平衡性、常量数据等。
 *
 * 重要原则：任何情况下都不自动删除异常值或"重复值"，只提示。
 * 许可证：MIT
 */
(function (global) {
  'use strict';

  var Stats = (typeof require === 'function' && typeof module !== 'undefined')
    ? require('./statistics.js')
    : global.PValueJudgeStats;

  var MISSING_TOKENS = ['', 'na', 'n/a', 'nan', 'null', 'none', '-', '—', '－', '缺失', '空', '无', '?'];

  /* ============================================================
   * 1. 数值序列解析
   * ============================================================ */

  /**
   * 将文本解析为数值序列
   * @param {string} text
   * @returns {{values:number[], invalid:string[], missingCount:number, rawCount:number, separators:string[]}}
   */
  function parseNumberList(text) {
    var invalid = [], values = [], missingCount = 0;
    if (text === null || text === undefined) {
      return { values: [], invalid: [], missingCount: 0, rawCount: 0, separators: [] };
    }
    var separators = [];
    var sepCandidates = [
      { name: '逗号', re: /,/ },
      { name: '中文逗号', re: /，/ },
      { name: '制表符', re: /\t/ },
      { name: '分号', re: /;/ },
      { name: '空格', re: / / },
      { name: '换行', re: /\n/ }
    ];
    sepCandidates.forEach(function (s) { if (s.re.test(text)) separators.push(s.name); });

    var tokens = text
      .replace(/[，、；]/g, ',')      // 中文标点统一
      .split(/[\s,;|]+/);

    var rawCount = 0;
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i].trim();
      if (t === '') continue;
      rawCount++;
      var lower = t.toLowerCase();
      if (MISSING_TOKENS.indexOf(lower) >= 0) { missingCount++; continue; }
      // 去掉千分位逗号与百分号以外的修饰
      var cleaned = t.replace(/^["']|["']$/g, '').replace(/,/g, '');
      if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?%?$/.test(cleaned)) {
        var isPct = /%$/.test(cleaned);
        var num = parseFloat(cleaned.replace('%', ''));
        if (isFinite(num)) { values.push(num); continue; }
      }
      invalid.push(t);
    }
    return {
      values: values, invalid: invalid, missingCount: missingCount,
      rawCount: rawCount, separators: separators
    };
  }

  /* ============================================================
   * 2. CSV 解析
   * ============================================================ */

  /** 猜测分隔符 */
  function detectDelimiter(text) {
    var firstLine = text.split(/\r?\n/).filter(function (l) { return l.trim() !== ''; })[0] || '';
    var cands = [',', '\t', ';', '|'];
    var best = ',', bestCount = 0;
    cands.forEach(function (d) {
      // 忽略引号内的分隔符
      var inQuote = false, count = 0;
      for (var i = 0; i < firstLine.length; i++) {
        var ch = firstLine[i];
        if (ch === '"') inQuote = !inQuote;
        else if (ch === d && !inQuote) count++;
      }
      if (count > bestCount) { bestCount = count; best = d; }
    });
    return best;
  }

  /**
   * 解析 CSV 文本
   * @returns {{header:string[], rows:string[][], delimiter:string, warnings:string[]}}
   */
  function parseCSV(text) {
    var warnings = [];
    if (!text) return { header: [], rows: [], delimiter: ',', warnings: ['文件内容为空'] };
    // 去除 BOM
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var delimiter = detectDelimiter(text);
    var rows = [], row = [], field = '', inQuote = false, i = 0;
    var len = text.length;
    while (i < len) {
      var ch = text[i];
      if (inQuote) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuote = false; i++; continue;
        }
        field += ch; i++; continue;
      }
      if (ch === '"') { inQuote = true; i++; continue; }
      if (ch === delimiter) { row.push(field); field = ''; i++; continue; }
      if (ch === '\r') { i++; continue; }
      if (ch === '\n') {
        row.push(field); rows.push(row); row = []; field = ''; i++; continue;
      }
      field += ch; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    // 过滤全空行
    rows = rows.filter(function (r) {
      return r.some(function (c) { return String(c).trim() !== ''; });
    });
    if (!rows.length) return { header: [], rows: [], delimiter: delimiter, warnings: ['未解析到任何数据行'] };

    var header = rows[0].map(function (h) { return String(h).trim(); });
    var body = rows.slice(1);
    // 判断首行是否真的是表头：若首行大部分可解析为数字，则视为无表头
    var numericFirst = header.filter(function (h) {
      return h !== '' && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(h);
    }).length;
    if (header.length > 0 && numericFirst > header.length / 2) {
      header = header.map(function (_, idx) { return '列' + (idx + 1); });
      body = rows;
      warnings.push('未检测到表头行，已按"列1、列2……"命名');
    }
    // 列数对齐
    var width = header.length;
    body = body.map(function (r) {
      if (r.length < width) {
        var nr = r.slice();
        while (nr.length < width) nr.push('');
        return nr;
      }
      return r.slice(0, width);
    });
    var ragged = rows.slice(1).filter(function (r) { return r.length !== width; }).length;
    if (ragged > 0) warnings.push('检测到 ' + ragged + ' 行列数与表头不一致，已自动补齐/截断');
    return { header: header, rows: body, delimiter: delimiter, warnings: warnings };
  }

  /* ============================================================
   * 3. 列类型识别
   * ============================================================ */

  /** 判断单列类型 */
  function inferColumnType(column) {
    var numeric = [], textCount = 0, missCount = 0, distinct = {};
    column.forEach(function (v) {
      var s = String(v).trim();
      if (s === '') { missCount++; return; }
      distinct[s] = (distinct[s] || 0) + 1;
      var low = s.toLowerCase();
      if (MISSING_TOKENS.indexOf(low) >= 0) { missCount++; return; }
      if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s.replace(/,/g, ''))) {
        numeric.push(parseFloat(s.replace(/,/g, '')));
      } else {
        textCount++;
      }
    });
    var nonEmpty = column.length - missCount;
    var numRatio = nonEmpty > 0 ? numeric.length / nonEmpty : 0;
    var uniq = Object.keys(distinct);
    var type = 'text';
    if (numRatio >= 0.85) {
      var allBinary = numeric.every(function (x) { return x === 0 || x === 1; });
      if (allBinary && uniq.length <= 2) type = 'binary';
      else if (uniq.length <= 12 && numeric.every(function (x) { return Math.abs(x - Math.round(x)) < 1e-9; })) type = 'ordinal';
      else type = 'continuous';
    } else if (uniq.length <= 30) {
      type = 'categorical';
    }
    return {
      type: type,
      numericCount: numeric.length,
      textCount: textCount,
      missingCount: missCount,
      uniqueCount: uniq.length,
      numericRatio: numRatio,
      uniqueValues: uniq.slice(0, 30),
      values: numeric
    };
  }

  /** 识别可能的"分组列" */
  function guessGroupColumn(header, columns) {
    var keywords = /^(group|group_id|组|组别|分组|实验组|變體|变体|variant|bucket|arm|版本|版本组|treatment|处理|处理组)$/i;
    var best = -1, bestScore = 0;
    header.forEach(function (h, i) {
      var col = columns[i];
      if (!col) return;
      var score = 0;
      if (keywords.test(h.trim())) score += 10;
      if (/group|组|variant|bucket|arm|版本/i.test(h)) score += 5;
      if (col.type === 'categorical' || col.type === 'binary' || col.type === 'ordinal') {
        if (col.uniqueCount === 2) score += 8;
        else if (col.uniqueCount <= 6) score += 3;
      }
      if (score > bestScore) { bestScore = score; best = i; }
    });
    return bestScore >= 6 ? best : -1;
  }

  /** 识别可能的"指标列" */
  function guessMetricColumn(header, columns, excludeIdx) {
    var best = -1, bestScore = -1;
    header.forEach(function (h, i) {
      if (i === excludeIdx) return;
      var col = columns[i];
      if (!col) return;
      var score = 0;
      if (col.type === 'continuous') score += 6;
      else if (col.type === 'binary') score += 5;
      else if (col.type === 'ordinal') score += 4;
      else if (col.type === 'categorical') score += 2;
      if (/converted|conversion|转化|点击|click|purchase|购买|revenue|金额|收入|成绩|得分|时长|time|amount|value|指标|结果/i.test(h)) score += 4;
      if (/^(id|编号|序号|index|time_stamp|时间)$/i.test(h.trim())) score -= 8;
      if (score > bestScore) { bestScore = score; best = i; }
    });
    return best;
  }

  /* ============================================================
   * 4. 质量检测
   * ============================================================ */

  /**
   * 对一组"原始数值 + 解析信息"做质量检测
   */
  function qualityOfGroup(rawValues, invalidTokens, missingCount) {
    var n = rawValues.length;
    var uniqMap = {}, dupValueCount = 0;
    rawValues.forEach(function (v) {
      uniqMap[v] = (uniqMap[v] || 0) + 1;
    });
    Object.keys(uniqMap).forEach(function (k) {
      if (uniqMap[k] > 1) dupValueCount += uniqMap[k] - 1;
    });
    var desc = Stats.describe(rawValues);
    var constant = n > 0 && desc.sd === 0;
    var maxFreq = 0;
    Object.keys(uniqMap).forEach(function (k) { if (uniqMap[k] > maxFreq) maxFreq = uniqMap[k]; });
    return {
      n: n,
      invalidCount: invalidTokens ? invalidTokens.length : 0,
      invalidTokens: (invalidTokens || []).slice(0, 20),
      missingCount: missingCount || 0,
      duplicateValueCount: dupValueCount,
      maxValueFreq: maxFreq,
      maxValueFreqRatio: n > 0 ? maxFreq / n : 0,
      distinctCount: Object.keys(uniqMap).length,
      outlierCount: desc.outlierCount,
      outlierRatio: desc.outlierRatio,
      outliers: desc.outliers,
      constant: constant,
      desc: desc
    };
  }

  /**
   * 组装连续型双样本数据集
   * @param {string} textA 原始文本
   * @param {string} textB 原始文本
   */
  function buildContinuousDataset(textA, textB) {
    var pa = parseNumberList(textA);
    var pb = parseNumberList(textB);
    var qa = qualityOfGroup(pa.values, pa.invalid, pa.missingCount);
    var qb = qualityOfGroup(pb.values, pb.invalid, pb.missingCount);
    var nMin = Math.min(qa.n, qb.n), nMax = Math.max(qa.n, qb.n);
    return {
      kind: 'continuous',
      groupA: { values: pa.values, quality: qa, rawCount: pa.rawCount },
      groupB: { values: pb.values, quality: qb, rawCount: pb.rawCount },
      quality: {
        nA: qa.n, nB: qb.n,
        minN: nMin,
        imbalanceRatio: nMin > 0 ? nMax / nMin : Infinity,
        imbalance: nMin > 0 ? nMax / nMin >= 2 : true,
        missingTotal: qa.missingCount + qb.missingCount,
        invalidTotal: qa.invalidCount + qb.invalidCount,
        outliersTotal: qa.outlierCount + qb.outlierCount,
        outlierRatio: (qa.n + qb.n) > 0 ? (qa.outlierCount + qb.outlierCount) / (qa.n + qb.n) : 0,
        constantA: qa.constant,
        constantB: qb.constant,
        bothConstant: qa.constant && qb.constant,
        empty: qa.n === 0 || qb.n === 0,
        totalN: qa.n + qb.n
      }
    };
  }

  /**
   * 汇总计数（转化数 / 样本量）数据集
   */
  function buildCountsDataset(x1, n1, x2, n2) {
    var errors = [];
    if (!(n1 > 0) || !(n2 > 0)) errors.push('样本量必须为正整数');
    if (x1 < 0 || x2 < 0) errors.push('转化数不能为负数');
    if (x1 > n1) errors.push('A 组转化数不能大于样本量');
    if (x2 > n2) errors.push('B 组转化数不能大于样本量');
    var table = [[x1, Math.max(n1 - x1, 0)], [x2, Math.max(n2 - x2, 0)]];
    return {
      kind: 'binary_counts',
      countsA: [x1, n1], countsB: [x2, n2],
      table: table,
      errors: errors,
      quality: {
        nA: n1, nB: n2, minN: Math.min(n1, n2),
        imbalanceRatio: Math.min(n1, n2) > 0 ? Math.max(n1, n2) / Math.min(n1, n2) : Infinity,
        imbalance: Math.min(n1, n2) > 0 ? Math.max(n1, n2) / Math.min(n1, n2) >= 2 : true,
        missingTotal: 0, invalidTotal: 0, outliersTotal: 0, outlierRatio: 0,
        constantA: false, constantB: false, bothConstant: false,
        empty: false, totalN: n1 + n2
      }
    };
  }

  /**
   * 由 0/1 原始行构造二元数据集
   */
  function buildBinaryRowsDataset(valuesA, valuesB) {
    var x1 = 0, x2 = 0;
    valuesA.forEach(function (v) { if (v === 1) x1++; });
    valuesB.forEach(function (v) { if (v === 1) x2++; });
    var ds = buildCountsDataset(x1, valuesA.length, x2, valuesB.length);
    ds.kind = 'binary_rows';
    ds.raw = { a: valuesA, b: valuesB };
    return ds;
  }

  /**
   * 2×K 列联表数据集
   */
  function buildContingencyDataset(table, labels) {
    var n1 = table[0].reduce(function (a, b) { return a + b; }, 0);
    var n2 = table[1].reduce(function (a, b) { return a + b; }, 0);
    return {
      kind: 'contingency',
      table: table,
      labels: labels || table[0].map(function (_, i) { return '类别' + (i + 1); }),
      quality: {
        nA: n1, nB: n2, minN: Math.min(n1, n2),
        imbalanceRatio: Math.min(n1, n2) > 0 ? Math.max(n1, n2) / Math.min(n1, n2) : Infinity,
        imbalance: Math.min(n1, n2) > 0 ? Math.max(n1, n2) / Math.min(n1, n2) >= 2 : true,
        missingTotal: 0, invalidTotal: 0, outliersTotal: 0, outlierRatio: 0,
        constantA: false, constantB: false, bothConstant: false,
        empty: false, totalN: n1 + n2
      }
    };
  }

  /* ============================================================
   * 5. 数据类型自动识别（连续 / 二元）
   * ============================================================ */

  /**
   * 根据两组数值判断数据类型
   * @returns {{type:string, reason:string}}
   */
  function detectDataType(valuesA, valuesB) {
    var all = valuesA.concat(valuesB);
    if (!all.length) return { type: 'unknown', reason: '没有有效数据' };
    var allBinary = all.every(function (v) { return v === 0 || v === 1; });
    var distinct = {};
    all.forEach(function (v) { distinct[v] = 1; });
    var uniq = Object.keys(distinct).length;
    if (allBinary && uniq <= 2) {
      return { type: 'binary', reason: '两组数据全部为 0/1，判定为二元结果（转化/点击等是否发生）' };
    }
    if (uniq <= 5 && all.every(function (v) { return Math.abs(v - Math.round(v)) < 1e-9; })) {
      return {
        type: 'ordinal', reason: '取值仅为 ' + uniq + ' 个不同整数（如 1—5 级量表），属等级/离散型数据'
      };
    }
    return { type: 'continuous', reason: '数据取值连续且不同取值较多，按连续型数值处理' };
  }

  /* ============================================================
   * 6. 分布形态诊断（用于方法推荐，不机械决定）
   * ============================================================ */

  function distributionDiagnostics(values) {
    var d = Stats.describe(values);
    var jb = Stats.jarqueBera(values);
    var flags = [];
    if (isFinite(d.skew) && Math.abs(d.skew) > 1) flags.push('明显偏态（偏度 ' + d.skew.toFixed(2) + '）');
    else if (isFinite(d.skew) && Math.abs(d.skew) > 0.5) flags.push('轻度偏态（偏度 ' + d.skew.toFixed(2) + '）');
    if (isFinite(d.kurt) && d.kurt > 3) flags.push('尖峰厚尾（超额峰度 ' + d.kurt.toFixed(2) + '）');
    if (jb.p !== undefined && isFinite(jb.p) && jb.p < 0.05) flags.push('Jarque-Bera 检验提示偏离正态（p = ' + jb.p.toFixed(4) + '）');
    return { desc: d, jarqueBera: jb, flags: flags };
  }

  /* ============================================================
   * 7. 长格式 / 宽格式拆分
   * ============================================================ */

  /**
   * 按分组列拆分数值指标
   * @param {string[][]} rows
   * @param {number} groupIdx
   * @param {number} metricIdx
   */
  function splitByGroup(rows, groupIdx, metricIdx) {
    var groups = {}, order = [];
    rows.forEach(function (r) {
      var g = String(r[groupIdx]).trim();
      if (g === '') return;
      var cell = String(r[metricIdx]).trim();
      if (cell === '' || MISSING_TOKENS.indexOf(cell.toLowerCase()) >= 0) {
        if (!groups[g]) { groups[g] = { values: [], missing: 0, invalid: [] }; order.push(g); }
        groups[g].missing++;
        return;
      }
      if (!groups[g]) { groups[g] = { values: [], missing: 0, invalid: [] }; order.push(g); }
      var num = parseFloat(cell.replace(/,/g, ''));
      if (isFinite(num) && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(cell.replace(/,/g, ''))) {
        groups[g].values.push(num);
      } else {
        groups[g].invalid.push(cell);
      }
    });
    return { groups: groups, order: order };
  }

  var DataProcessing = {
    parseNumberList: parseNumberList,
    parseCSV: parseCSV,
    detectDelimiter: detectDelimiter,
    inferColumnType: inferColumnType,
    guessGroupColumn: guessGroupColumn,
    guessMetricColumn: guessMetricColumn,
    buildContinuousDataset: buildContinuousDataset,
    buildCountsDataset: buildCountsDataset,
    buildBinaryRowsDataset: buildBinaryRowsDataset,
    buildContingencyDataset: buildContingencyDataset,
    detectDataType: detectDataType,
    distributionDiagnostics: distributionDiagnostics,
    splitByGroup: splitByGroup,
    MISSING_TOKENS: MISSING_TOKENS
  };

  global.PValueJudgeData = DataProcessing;
  if (typeof module !== 'undefined' && module.exports) module.exports = DataProcessing;
})(typeof window !== 'undefined' ? window : globalThis);
