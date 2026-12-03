/*!
 * app.js — 界面交互与流程编排
 * ------------------------------------------------------------------
 * 职责：读取输入 → 构造数据集 → 调用分析 → 渲染结果/图表/评审/报告。
 * 所有计算委托给 statistics.js / analysis.js / reasoning.js，
 * 本文件只负责界面状态与呈现。
 *
 * 许可证：MIT
 */
(function () {
  'use strict';

  var Stats = window.PValueJudgeStats;
  var DP = window.PValueJudgeData;
  var Analysis = window.PValueJudgeAnalysis;
  var Reasoning = window.PValueJudgeReasoning;
  var Charts = window.PValueJudgeCharts;
  var Report = window.PValueJudgeReport;
  var EXAMPLES = window.PValueJudgeExamples || [];

  var state = {
    dataset: null,
    datasetName: '',
    result: null,
    review: null,
    report: null,
    csv: null,
    csvFileName: '',
    lastExample: null,
    mmeTouched: false,
    settings: {
      alpha: 0.05, confLevel: 0.95, targetPower: 0.8,
      mme: null, mmeType: 'absolute', methodOverride: 'auto',
      design: { provided: false }
    }
  };

  var $ = function (id) { return document.getElementById(id); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  /* ============================================================
   * 通用工具
   * ============================================================ */
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  function alertBox(msg, type) {
    var el = $('inputAlert');
    if (!msg) { el.classList.add('hidden'); return; }
    el.className = 'alert ' + (type || 'info');
    el.innerHTML = msg;
  }

  function fnum(x, d) {
    if (typeof x !== 'number' || !isFinite(x)) return '—';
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
  function fp(p) {
    if (typeof p !== 'number' || !isFinite(p)) return '—';
    if (p < 0.0001) return p.toExponential(2);
    return p.toFixed(4);
  }
  function fpct(x, d) {
    if (typeof x !== 'number' || !isFinite(x)) return '—';
    return (x * 100).toFixed(d === undefined ? 2 : d) + '%';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function debounce(fn, ms) {
    var t;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  /* ============================================================
   * 初始化
   * ============================================================ */
  function init() {
    renderSampleList();
    renderHelp();
    bindTabs();
    bindManual();
    bindCsv();
    bindSettings();
    bindDesign();
    bindReport();
    bindNav();
    Charts.bindTooltips();

    // 手动输入实时计数
    ['inputA', 'inputB'].forEach(function (id) {
      var el = $(id);
      el.addEventListener('input', debounce(function () {
        updateCountHint(id);
        syncMMESuggestion();
      }, 220));
      el.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          doAnalyze('manual');
        }
      });
    });

    $('heroDemoBtn').addEventListener('click', function () { loadExample('tiny'); });
    $('emptyDemoBtn').addEventListener('click', function () { loadExample('tiny'); });
  }

  /* ============================================================
   * 标签页
   * ============================================================ */
  function bindTabs() {
    $$('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        $$('.tab').forEach(function (t) {
          t.classList.remove('is-active');
          t.setAttribute('aria-selected', 'false');
        });
        tab.classList.add('is-active');
        tab.setAttribute('aria-selected', 'true');
        $$('.pane').forEach(function (p) { p.classList.remove('is-active'); });
        $('pane-' + tab.dataset.tab).classList.add('is-active');
        alertBox('');
      });
    });
  }

  /* ============================================================
   * 示例数据
   * ============================================================ */
  function renderSampleList() {
    var box = $('sampleList');
    box.innerHTML = EXAMPLES.map(function (ex, i) {
      return '<button class="sample-item" type="button" data-id="' + ex.id + '">' +
        '<span class="sample-icon">' + String(i + 1).padStart(2, '0') + '</span>' +
        '<span class="sample-body">' +
        '<strong>' + esc(ex.name) + '</strong>' +
        '<span>' + esc(ex.desc) + '</span>' +
        '<span class="sample-tag">' + esc(ex.tag) + '</span>' +
        '</span></button>';
    }).join('');
    $$('#sampleList .sample-item').forEach(function (btn) {
      btn.addEventListener('click', function () { loadExample(btn.dataset.id); });
    });
  }

  function loadExample(id) {
    var ex = EXAMPLES.filter(function (e) { return e.id === id; })[0];
    if (!ex) return;

    // 清空其它输入，避免混淆
    $('inputA').value = '';
    $('inputB').value = '';
    $('manualCounts').checked = false;
    $('manualRaw').classList.remove('hidden');
    $('manualCountsBox').classList.add('hidden');
    updateCountHint('inputA');
    updateCountHint('inputB');

    state.datasetName = ex.name;
    state.lastExample = ex;
    state.mmeTouched = false;

    if (ex.kind === 'binary_counts') {
      state.dataset = DP.buildCountsDataset(ex.countsA[0], ex.countsA[1], ex.countsB[0], ex.countsB[1]);
    } else {
      state.dataset = DP.buildContinuousDataset(ex.groupA.join('\n'), ex.groupB.join('\n'));
    }
    // 把数据回填到手动输入框，便于用户看到数据来源
    if (ex.kind === 'binary_counts') {
      $('manualCounts').checked = true;
      $('manualRaw').classList.add('hidden');
      $('manualCountsBox').classList.remove('hidden');
      $('cntAx').value = ex.countsA[0];
      $('cntAn').value = ex.countsA[1];
      $('cntBx').value = ex.countsB[0];
      $('cntBn').value = ex.countsB[1];
    } else {
      $('inputA').value = ex.groupA.join(', ');
      $('inputB').value = ex.groupB.join(', ');
      updateCountHint('inputA');
      updateCountHint('inputB');
    }

    // 阈值与单位：示例里二元结果存的是比例（0.01），界面按"百分点"输入（1），此处换算
    var exMme = ex.settings.mme;
    if ((ex.kind === 'binary_counts' || ex.kind === 'binary_rows') && isFinite(exMme)) {
      exMme = Number((exMme * 100).toPrecision(6));
    }
    applySuggestedMME(exMme);
    runPipeline();
    toast('已载入示例：' + ex.name);
    document.getElementById('workspace').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ============================================================
   * 手动输入
   * ============================================================ */
  function bindManual() {
    $('manualCounts').addEventListener('change', function () {
      var on = this.checked;
      $('manualRaw').classList.toggle('hidden', on);
      $('manualCountsBox').classList.toggle('hidden', !on);
      if (!on) { $('cntAx').value = $('cntAn').value = $('cntBx').value = $('cntBn').value = ''; }
      syncMMESuggestion();
    });
    $('btnAnalyze').addEventListener('click', function () { doAnalyze('manual'); });
    $('btnClear').addEventListener('click', clearAll);
    $('btnDownloadSample').addEventListener('click', function () {
      var ex = state.lastExample || EXAMPLES[0];
      downloadExampleCsv(ex);
    });
  }

  function updateCountHint(id) {
    var el = $(id);
    var parsed = DP.parseNumberList(el.value);
    var hintId = id === 'inputA' ? 'countA' : 'countB';
    var label = parsed.values.length + ' 个数值';
    if (parsed.missingCount) label += ' · ' + parsed.missingCount + ' 缺失';
    if (parsed.invalid.length) label += ' · ' + parsed.invalid.length + ' 非法';
    $(hintId).textContent = label;
    var hint = $(hintId === 'countA' ? 'hintA' : 'hintB');
    hint.textContent = parsed.separators.length
      ? '识别到分隔符：' + parsed.separators.join(' / ')
      : '自动识别分隔符';
  }

  /** 根据当前输入的数据给出最小有意义效应建议值（用户手动修改后不再覆盖） */
  function syncMMESuggestion() {
    if (state.mmeTouched) return;
    var tA = $('inputA').value, tB = $('inputB').value;
    if (!tA.trim() || !tB.trim()) return;
    var A = DP.parseNumberList(tA).values, B = DP.parseNumberList(tB).values;
    if (A.length < 2 || B.length < 2) return;
    var sd = Math.sqrt(((A.length - 1) * Stats.variance(A) + (B.length - 1) * Stats.variance(B)) /
      Math.max(1, A.length + B.length - 2));
    if (!isFinite(sd) || sd <= 0) return;
    var val = Number((0.2 * sd).toPrecision(2));
    var cur = $('inpMME').value;
    if (cur === '' || Math.abs(Number(cur) - val) > 1e-9) {
      $('inpMME').value = val;
      state.settings.mme = val;
      updateMMEUnit();
    }
  }

  function parseFraction(text) {
    var m = String(text || '').match(/(\d+)\s*[\/／]\s*(\d+)/);
    if (!m) return null;
    return [parseInt(m[1], 10), parseInt(m[2], 10)];
  }

  function doAnalyze(source) {
    alertBox('');
    var dataset = null, name = '手动输入数据';

    if (!source || source === 'manual') {
      if ($('manualCounts').checked) {
        var ax = $('cntAx').value, an = $('cntAn').value, bx = $('cntBx').value, bn = $('cntBn').value;
        if ((ax === '' || an === '') && parseFraction($('inputA').value)) {
          var fa = parseFraction($('inputA').value); ax = fa[0]; an = fa[1];
        }
        if ((bx === '' || bn === '') && parseFraction($('inputB').value)) {
          var fb = parseFraction($('inputB').value); bx = fb[0]; bn = fb[1];
        }
        if (ax === '' || an === '' || bx === '' || bn === '') {
          alertBox('请填写完整的"转化数 / 样本量"，或直接粘贴 120/1000 形式的汇总数据。', 'error');
          return;
        }
        dataset = DP.buildCountsDataset(Number(ax), Number(an), Number(bx), Number(bn));
        if (dataset.errors && dataset.errors.length) {
          alertBox('数据存在问题：' + dataset.errors.join('；'), 'error');
          return;
        }
        name = '汇总计数数据';
      } else {
        var tA = $('inputA').value, tB = $('inputB').value;
        if (!tA.trim() || !tB.trim()) {
          alertBox('请分别填写 A 组与 B 组数据，或在"示例数据"中加载一个案例。', 'error');
          return;
        }
        dataset = DP.buildContinuousDataset(tA, tB);
        var q = dataset.quality;
        if (q.nA === 0 || q.nB === 0) {
          alertBox('至少有一组没有任何有效数值。请检查输入：' +
            (q.nA === 0 ? 'A 组 ' : '') + (q.nB === 0 ? 'B 组' : '') + ' 未解析到数字。', 'error');
          return;
        }
        if (q.bothConstant) {
          alertBox('两组数据均为同一常数（方差为 0），无法进行统计检验。请检查数据是否导出错误。', 'error');
          return;
        }
        name = '手动输入数据';
      }
      state.dataset = dataset;
      state.datasetName = name;
      state.lastExample = null;
      if (!state.mmeTouched) applySuggestedMME(null);
    }

    runPipeline();
    document.getElementById('resultArea').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function clearAll() {
    $('inputA').value = '';
    $('inputB').value = '';
    $('cntAx').value = $('cntAn').value = $('cntBx').value = $('cntBn').value = '';
    updateCountHint('inputA');
    updateCountHint('inputB');
    $('fileInput').value = '';
    $('csvPreview').classList.add('hidden');
    $('csvConfig').classList.add('hidden');
    state.dataset = null; state.result = null; state.review = null; state.report = null;
    state.lastExample = null; state.mmeTouched = false;
    $('resultArea').classList.add('hidden');
    $('emptyState').classList.remove('hidden');
    $('reportPreview').innerHTML = '<p class="muted">完成一次分析后，这里会显示可导出的完整报告。</p>';
    alertBox('');
    toast('已清空，可重新输入');
  }

  /* ============================================================
   * CSV
   * ============================================================ */
  function bindCsv() {
    var dz = $('dropzone');
    dz.addEventListener('click', function () { $('fileInput').click(); });
    dz.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('fileInput').click(); }
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('is-over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('is-over'); });
    });
    dz.addEventListener('drop', function (e) {
      var file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) readCsvFile(file);
    });
    $('fileInput').addEventListener('change', function () {
      if (this.files && this.files[0]) readCsvFile(this.files[0]);
    });
    $('csvFormat').addEventListener('change', function () {
      renderCsvFields();
    });
    $('btnLoadCsv').addEventListener('click', loadCsvDataset);
    $('btnResetCsv').addEventListener('click', function () {
      $('fileInput').value = '';
      $('csvPreview').classList.add('hidden');
      $('csvConfig').classList.add('hidden');
      state.csv = null;
    });
  }

  function readCsvFile(file) {
    if (file.size > 12 * 1024 * 1024) {
      alertBox('文件超过 12 MB，浏览器端处理可能变慢。建议先裁剪数据或改用较小样本。', 'error');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var text = String(reader.result || '');
      var parsed = DP.parseCSV(text);
      if (!parsed.rows.length) {
        alertBox('未能从该文件中解析出数据行。请确认文件是标准 CSV（可用 Excel 另存为 CSV UTF-8）。', 'error');
        return;
      }
      state.csv = parsed;
      state.csvFileName = file.name;
      renderCsvPreview(parsed, file.name);
      guessCsvFormat(parsed);
      $('csvConfig').classList.remove('hidden');
      $('csvPreview').classList.remove('hidden');
      alertBox('');
    };
    reader.onerror = function () { alertBox('文件读取失败，请重试或更换浏览器。', 'error'); };
    reader.readAsText(file, 'UTF-8');
  }

  function renderCsvPreview(parsed, fileName) {
    var cols = parsed.header;
    var typeInfo = cols.map(function (h, i) {
      var col = parsed.rows.map(function (r) { return r[i]; });
      return DP.inferColumnType(col);
    });
    var typeName = { continuous: '连续', binary: '0/1', ordinal: '等级', categorical: '分类', text: '文本' };
    var head = '<tr><th>#</th>' + cols.map(function (h, i) {
      return '<th>' + esc(h) + '<br><span style="color:#A6B2C6;font-weight:400">' +
        (typeName[typeInfo[i].type] || '') + '</span></th>';
    }).join('') + '</tr>';
    var body = parsed.rows.slice(0, 8).map(function (r, i) {
      return '<tr><td style="color:#A6B2C6">' + (i + 1) + '</td>' +
        r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>';
    }).join('');
    $('csvPreview').innerHTML =
      '<div class="preview-meta">' +
      '<span>文件：<b>' + esc(fileName) + '</b></span>' +
      '<span>行数：<b>' + parsed.rows.length + '</b></span>' +
      '<span>列数：<b>' + cols.length + '</b></span>' +
      '<span>分隔符：<b>' + (parsed.delimiter === '\t' ? '制表符' : parsed.delimiter) + '</b></span>' +
      '</div>' +
      (parsed.warnings.length ? '<div class="alert info" style="margin:0 0 8px">' + parsed.warnings.join('；') + '</div>' : '') +
      '<div class="preview-table"><table><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
      (parsed.rows.length > 8 ? '<p class="small muted" style="margin-top:6px">仅预览前 8 行，共 ' + parsed.rows.length + ' 行。</p>' : '');
  }

  function guessCsvFormat(parsed) {
    var cols = parsed.header;
    var types = cols.map(function (h, i) {
      return DP.inferColumnType(parsed.rows.map(function (r) { return r[i]; }));
    });
    var groupIdx = DP.guessGroupColumn(cols, types);
    var numericCols = types.filter(function (t) { return t.type === 'continuous' || t.type === 'binary' || t.type === 'ordinal'; }).length;
    var fmt = 'long';
    if (groupIdx >= 0) fmt = 'long';
    else if (numericCols >= 2) fmt = 'wide';
    if (cols.length === 3 && /转化|converted|success|点击/i.test(cols.join('')) &&
      /样本|total|曝光|impression|n$/i.test(cols.join(''))) {
      fmt = 'counts';
    }
    $('csvFormat').value = fmt;
    populateCsvSelects(parsed, types, groupIdx);
    renderCsvFields();
  }

  function populateCsvSelects(parsed, types, groupIdx) {
    var cols = parsed.header;
    var opts = cols.map(function (h, i) {
      return '<option value="' + i + '">' + esc(h) + '</option>';
    }).join('');
    ['csvGroupCol', 'csvMetricCol', 'csvColA', 'csvColB', 'csvCountsX', 'csvCountsN'].forEach(function (id) {
      $(id).innerHTML = opts;
    });
    if (groupIdx >= 0) $('csvGroupCol').value = groupIdx;
    var metricIdx = DP.guessMetricColumn(cols, types, groupIdx);
    if (metricIdx >= 0) $('csvMetricCol').value = metricIdx;

    // 宽格式：前两个数值列
    var numericIdx = [];
    types.forEach(function (t, i) { if (t.type !== 'text' && t.type !== 'categorical') numericIdx.push(i); });
    if (numericIdx.length >= 2) {
      $('csvColA').value = numericIdx[0];
      $('csvColB').value = numericIdx[1];
      $('csvCountsX').value = numericIdx[0];
      $('csvCountsN').value = numericIdx[1];
    }
  }

  function renderCsvFields() {
    var fmt = $('csvFormat').value;
    $('csvLongFields').classList.toggle('hidden', fmt !== 'long');
    $('csvWideFields').classList.toggle('hidden', fmt !== 'wide');
    $('csvCountsFields').classList.toggle('hidden', fmt !== 'counts');
  }

  function columnValues(parsed, idx) {
    return parsed.rows.map(function (r) { return r[idx]; });
  }

  function loadCsvDataset() {
    var parsed = state.csv;
    if (!parsed) { alertBox('请先选择 CSV 文件。', 'error'); return; }
    var fmt = $('csvFormat').value;
    var dataset = null, name = state.csvFileName.replace(/\.csv$/i, '');

    try {
      if (fmt === 'long') {
        var gi = Number($('csvGroupCol').value);
        var mi = Number($('csvMetricCol').value);
        if (gi === mi) { alertBox('分组列与指标列不能是同一列。', 'error'); return; }
        var split = DP.splitByGroup(parsed.rows, gi, mi);
        var order = split.order;
        if (order.length < 2) {
          alertBox('分组列中只识别到 1 个组（' + (order[0] || '空') + '）。长格式需要至少两个组别，例如 A组 / B组。', 'error');
          return;
        }
        if (order.length > 2) {
          alertBox('分组列中有 ' + order.length + ' 个组（' + order.join('、') +
            '），当前版本仅支持两组比较。已取前两组：' + order[0] + ' 与 ' + order[1] + '。', 'info');
        }
        var g1 = split.groups[order[0]], g2 = split.groups[order[1]];
        if (!g1.values.length || !g2.values.length) {
          alertBox('其中一组没有可解析的数值，请检查指标列是否选对。', 'error');
          return;
        }
        var allVals = g1.values.concat(g2.values);
        var allBinary = allVals.every(function (v) { return v === 0 || v === 1; });
        if (allBinary) {
          dataset = DP.buildBinaryRowsDataset(g1.values, g2.values);
          name += '（二元结果：' + order[0] + ' vs ' + order[1] + '）';
        } else {
          dataset = DP.buildContinuousDataset(g1.values.join('\n'), g2.values.join('\n'));
          name += '（' + order[0] + ' vs ' + order[1] + '）';
          // 记录原始解析中的缺失/非法（splitByGroup 已单独统计）
          dataset.groupA.quality.missingCount += g1.missing;
          dataset.groupB.quality.missingCount += g2.missing;
          dataset.groupA.quality.invalidCount += g1.invalid.length;
          dataset.groupB.quality.invalidCount += g2.invalid.length;
          dataset.quality.missingTotal = dataset.groupA.quality.missingCount + dataset.groupB.quality.missingCount;
          dataset.quality.invalidTotal = dataset.groupA.quality.invalidCount + dataset.groupB.quality.invalidCount;
        }
      } else if (fmt === 'wide') {
        var ia = Number($('csvColA').value), ib = Number($('csvColB').value);
        if (ia === ib) { alertBox('A 组列与 B 组列不能相同。', 'error'); return; }
        dataset = DP.buildContinuousDataset(columnValues(parsed, ia).join('\n'), columnValues(parsed, ib).join('\n'));
        name += '（' + parsed.header[ia] + ' vs ' + parsed.header[ib] + '）';
        if (dataset.quality.nA === 0 || dataset.quality.nB === 0) {
          alertBox('所选列没有足够的数值，请检查列选择。', 'error');
          return;
        }
      } else {
        var ix = Number($('csvCountsX').value), inn = Number($('csvCountsN').value);
        var xs = columnValues(parsed, ix), ns = columnValues(parsed, inn);
        if (parsed.rows.length < 2) { alertBox('汇总计数格式需要至少两行（A 组、B 组）。', 'error'); return; }
        var x1 = Number(String(xs[0]).replace(/[^\d.]/g, ''));
        var n1 = Number(String(ns[0]).replace(/[^\d.]/g, ''));
        var x2 = Number(String(xs[1]).replace(/[^\d.]/g, ''));
        var n2 = Number(String(ns[1]).replace(/[^\d.]/g, ''));
        dataset = DP.buildCountsDataset(x1, n1, x2, n2);
        if (dataset.errors.length) { alertBox('数据存在问题：' + dataset.errors.join('；'), 'error'); return; }
        name += '（汇总计数）';
      }
    } catch (err) {
      alertBox('解析失败：' + err.message, 'error');
      return;
    }

    state.dataset = dataset;
    state.datasetName = name;
    state.lastExample = null;
    state.mmeTouched = false;
    applySuggestedMME(null);
    runPipeline();
    toast('已载入 CSV：' + state.csvFileName);
    document.getElementById('resultArea').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ============================================================
   * 分析设置
   * ============================================================ */
  function bindSettings() {
    var rerun = debounce(function () { if (state.dataset) runPipeline(); }, 260);
    $('selMethod').addEventListener('change', function () {
      state.settings.methodOverride = this.value;
      rerun();
    });
    $('inpAlpha').addEventListener('change', function () {
      state.settings.alpha = Number(this.value); rerun();
    });
    $('inpConf').addEventListener('change', function () {
      state.settings.confLevel = Number(this.value); rerun();
    });
    $('inpPower').addEventListener('change', function () {
      state.settings.targetPower = Number(this.value); rerun();
    });
    $('inpMMEType').addEventListener('change', function () {
      var t = this.value;
      var cur = Number($('inpMME').value);
      // 口径切换时按当前基线换算，避免阈值含义突变
      if (isFinite(cur) && cur !== 0) {
        if (t === 'relative' && state.settings.mmeType === 'absolute') {
          var base = baselineValue();
          if (base && isFinite(base)) $('inpMME').value = Number((cur / base).toPrecision(3));
        } else if (t === 'absolute' && state.settings.mmeType === 'relative') {
          var base2 = baselineValue();
          if (base2 && isFinite(base2)) $('inpMME').value = Number((cur * base2).toPrecision(3));
        }
      }
      state.settings.mmeType = t;
      updateMMEUnit();
      rerun();
    });
    $('inpMME').addEventListener('input', function () {
      state.mmeTouched = true;
      rerun();
    });
    $('btnReanalyze').addEventListener('click', function () {
      if (!state.dataset) { alertBox('请先输入数据或载入示例。', 'error'); return; }
      runPipeline();
      toast('已按当前设置重新分析');
    });
  }

  function baselineValue() {
    if (!state.dataset) return null;
    if (state.dataset.kind === 'binary_counts' || state.dataset.kind === 'binary_rows') {
      return state.dataset.countsA[0] / state.dataset.countsA[1];
    }
    if (state.dataset.kind === 'continuous') {
      return Math.abs(Stats.mean(state.dataset.groupA.values)) || 1;
    }
    return null;
  }

  function updateMMEUnit() {
    var kind = state.dataset ? state.dataset.kind : null;
    var unitEl = $('mmeUnit');
    var hint = $('mmeHint');
    if (kind === 'binary_counts' || kind === 'binary_rows') {
      unitEl.textContent = '个百分点';
      hint.textContent = '例如填 1 表示"转化率提高 1 个百分点"。低于该幅度的差异即使显著，也不建议上线。';
    } else if (kind === 'contingency') {
      unitEl.textContent = 'Cramér\'s V';
      hint.textContent = '多类别表的效应量阈值，0.1 为常用的小效应基准。';
    } else {
      unitEl.textContent = state.settings.mmeType === 'relative' ? '% 基线' : '单位同指标';
      hint.textContent = state.settings.mmeType === 'relative'
        ? '按 A 组均值的百分比解释，例如填 0.05 表示 5%。'
        : '达到多大差异才值得落地？填 0 或留空表示未设定阈值。';
    }
  }

  function applySuggestedMME(explicit) {
    var kind = state.dataset.kind;
    var val = explicit;
    if (val === null || val === undefined) {
      if (kind === 'continuous') {
        var A = state.dataset.groupA.values, B = state.dataset.groupB.values;
        var sd = Math.sqrt(((A.length - 1) * Stats.variance(A) + (B.length - 1) * Stats.variance(B)) /
          Math.max(1, A.length + B.length - 2));
        val = Number((0.2 * sd).toPrecision(2));
      } else if (kind === 'binary_counts' || kind === 'binary_rows') {
        val = 1; // 1 个百分点
      } else {
        val = 0.1;
      }
    }
    // 二元结果：界面以"百分点"为单位，内部换算为比例
    if (kind === 'binary_counts' || kind === 'binary_rows') {
      $('inpMME').value = val;
      state.settings.mme = val / 100;
    } else {
      $('inpMME').value = val;
      state.settings.mme = val;
    }
    updateMMEUnit();
  }

  function readSettingsFromUI() {
    state.settings.alpha = Number($('inpAlpha').value);
    state.settings.confLevel = Number($('inpConf').value);
    state.settings.targetPower = Number($('inpPower').value);
    state.settings.mmeType = $('inpMMEType').value;
    state.settings.methodOverride = $('selMethod').value;
    var raw = $('inpMME').value;
    var v = raw === '' ? NaN : Number(raw);
    var kind = state.dataset ? state.dataset.kind : null;
    if (isFinite(v)) {
      state.settings.mme = (kind === 'binary_counts' || kind === 'binary_rows') ? v / 100 : v;
    } else {
      state.settings.mme = NaN;
    }
  }

  function updateMethodOptions() {
    var kind = state.dataset ? state.dataset.kind : null;
    var sel = $('selMethod');
    var allowed = {
      continuous: ['auto', 'welch', 'mwu'],
      binary_counts: ['auto', 'chi2', 'fisher'],
      binary_rows: ['auto', 'chi2', 'fisher'],
      contingency: ['auto', 'chi2']
    }[kind] || ['auto'];
    Array.prototype.forEach.call(sel.options, function (op) {
      var ok = allowed.indexOf(op.value) >= 0;
      op.disabled = !ok;
      op.hidden = !ok;
    });
    if (allowed.indexOf(sel.value) < 0) {
      sel.value = 'auto';
      state.settings.methodOverride = 'auto';
    }
    $('methodHint').textContent = kind === 'continuous'
      ? '连续型数据可选 Welch t 检验或 Mann-Whitney U 检验。'
      : (kind === 'contingency' ? '多类别列联表仅支持卡方检验。' : '二元结果可选卡方检验或 Fisher 精确检验。');
  }

  /* ============================================================
   * 实验设计
   * ============================================================ */
  function bindDesign() {
    $('designProvided').addEventListener('change', function () {
      $('designFields').classList.toggle('hidden', !this.checked);
      collectDesign();
      if (state.dataset) runPipeline();
    });
    ['dRandom', 'dMulti', 'dPeek', 'dDuration', 'dSelection', 'dCausal'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        collectDesign();
        if (state.dataset) runPipeline();
      });
    });
  }

  function collectDesign() {
    var on = $('designProvided').checked;
    state.settings.design = {
      provided: on,
      randomization: $('dRandom').value,
      multiTesting: $('dMulti').value,
      peeking: $('dPeek').value,
      duration: $('dDuration').value,
      selectionBias: $('dSelection').value,
      causalClaim: $('dCausal').value
    };
  }

  /* ============================================================
   * 主流程
   * ============================================================ */
  function runPipeline() {
    if (!state.dataset) return;
    readSettingsFromUI();
    updateMethodOptions();

    var q = state.dataset.quality;
    if (q.empty || q.nA === 0 || q.nB === 0) {
      alertBox('至少有一组没有有效观测值，无法分析。', 'error');
      return;
    }

    var result, review;
    try {
      result = Analysis.runAnalysis(state.dataset, state.settings);
      if (result.errors && result.errors.length) {
        alertBox('无法完成分析：' + result.errors.join('；') +
          '<br>建议：检查是否有一组数据全部相同（零方差），或改用其他检验方法。', 'error');
        return;
      }
      review = Reasoning.review(result);
    } catch (err) {
      alertBox('分析过程中出现错误：' + err.message, 'error');
      return;
    }

    state.result = result;
    state.review = review;

    // 报告
    var meta = {
      datasetName: state.datasetName,
      createdAt: formatNow(),
      unit: ''
    };
    state.report = Report.build(result, review, meta);

    renderMethod(result);
    renderMetrics(result);
    renderCharts(result);
    renderReview(review);
    renderRules(review);
    renderReport(state.report);

    $('emptyState').classList.add('hidden');
    $('resultArea').classList.remove('hidden');
    alertBox('');
  }

  function formatNow() {
    var d = new Date();
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* ============================================================
   * 渲染：方法卡
   * ============================================================ */
  function renderMethod(result) {
    var rec = result.recommend;
    var f = result.facts;
    var confTag = rec.confidence === '较高'
      ? '<span class="tag ok">推荐置信度较高</span>'
      : (rec.confidence === '中等' ? '<span class="tag warn">推荐置信度中等</span>'
        : '<span class="tag bad">推荐置信度较低</span>');

    var html = '<div class="method-top">' +
      '<div><div class="method-name">' + esc(rec.label) + '</div>' +
      '<div class="method-sub">' + (rec.overridden
        ? '（已手动指定；系统自动推荐为：' + esc(rec.autoLabel || '') + '）'
        : '（由系统自动推荐）') + '</div></div>' +
      '<div class="method-conf">' + confTag + '</div></div>';

    html += '<ul class="rationale">' + rec.rationale.map(function (t) {
      return '<li>' + esc(t) + '</li>';
    }).join('') + '</ul>';

    html += '<dl class="hypo">' +
      '<dt>H₀</dt><dd>' + esc(rec.hypotheses.h0) + '</dd>' +
      '<dt>H₁</dt><dd>' + esc(rec.hypotheses.h1) + '</dd>' +
      '</dl>';

    html += '<div class="method-cols"><div class="mini-panel"><h4>适用条件</h4><ul>' +
      rec.assumptions.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') +
      '</ul></div><div class="mini-panel"><h4>方法局限</h4><ul>' +
      rec.limitations.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') +
      '</ul></div></div>';

    if (rec.normalityNote) {
      html += '<div class="notice">' + esc(rec.normalityNote) + '</div>';
    }
    if (rec.alternatives && rec.alternatives.length) {
      html += '<div class="notice"><strong>其他可选方法：</strong><ul>' +
        rec.alternatives.map(function (a) {
          return '<li>' + esc(a.label) + ' —— 适用情形：' + esc(a.when) + '</li>';
        }).join('') + '</ul></div>';
    }
    $('methodCard').innerHTML = html;
  }

  /* ============================================================
   * 渲染：指标卡与明细表
   * ============================================================ */
  function renderMetrics(result) {
    var f = result.facts;
    var isB = f.isBinary;
    var cards = [];

    function card(label, value, sub, cls, small) {
      return '<div class="metric-card ' + (cls || '') + '">' +
        '<div class="metric-label">' + label + '</div>' +
        '<div class="metric-value' + (small ? ' sm' : '') + '">' + value + '</div>' +
        (sub ? '<div class="metric-sub">' + sub + '</div>' : '') + '</div>';
    }

    cards.push(card('p 值',
      fp(f.p),
      f.significant ? 'p &lt; α = ' + f.alpha + '，统计显著' : 'p ≥ α = ' + f.alpha + '，未达显著',
      f.significant ? 'is-key is-ok' : 'is-key'));

    cards.push(card('效应量 ' + esc(f.effectName),
      fnum(f.effect),
      esc(f.effectLabel),
      f.canConfirmMME ? 'is-ok' : (f.practicallyEquivalent ? 'is-warn' : '')));

    cards.push(card('差异（B − A）',
      isB ? fpct(f.diff) : fnum(f.diff),
      isB ? '率差，' + (f.diff > 0 ? 'B 更高' : (f.diff < 0 ? 'B 更低' : '两组相同')) : '均值差',
      f.canConfirmMME ? 'is-ok' : 'is-warn'));

    cards.push(card((f.conf * 100) + '% 置信区间',
      '[' + (isB ? fpct(f.ciLow) : fnum(f.ciLow)) + ', ' + (isB ? fpct(f.ciHigh) : fnum(f.ciHigh)) + ']',
      f.ciContainsZero ? '包含 0，与"无差异"相容' : '不包含 0',
      f.ciContainsZero ? 'is-warn' : 'is-ok', true));

    cards.push(card('预期统计功效',
      typeof f.power === 'number' && isFinite(f.power) ? fpct(f.power, 1) : '暂不支持',
      isFinite(f.power) ? '按 MME 计算，目标 ' + (f.targetPower * 100) + '%' : esc(f.powerMethod || ''),
      !isFinite(f.power) ? '' : (f.power >= 0.8 ? 'is-ok' : (f.power >= 0.5 ? 'is-warn' : 'is-bad'))));

    cards.push(card('样本量',
      f.n1 + ' / ' + f.n2,
      'A 组 / B 组，合计 ' + (f.n1 + f.n2),
      f.nMin < 10 ? 'is-bad' : (f.imbalanceRatio >= 3 ? 'is-warn' : '')));

    cards.push(card('最小有意义效应',
      isFinite(f.mmeAbs) ? (isB ? (f.mmeAbs * 100).toFixed(2) + ' pp' : fnum(f.mmeAbs)) : '未设定',
      isFinite(f.observedOverMME) ? '观测差异为其 ' + fnum(f.observedOverMME * 100, 0) + '%' : '未设定阈值',
      ''));

    cards.push(card('达到目标功效所需样本',
      isFinite(f.nNeededPerGroup) ? Math.ceil(f.nNeededPerGroup) + ' / 组' : '—',
      isFinite(f.nNeededTotal) ? '合计约 ' + Math.ceil(f.nNeededTotal) : '暂不支持',
      ''));

    $('metricGrid').innerHTML = cards.join('');
    $('metricsHint').textContent = '全部数值由浏览器本地实时计算';

    // 明细表
    var tbody = result.metrics.map(function (m) {
      var v, note = '';
      if (m.format === 'range') {
        v = '[' + fnum(m.value[0]) + ', ' + fnum(m.value[1]) + ']';
      } else if (m.format === 'pctRange') {
        v = '[' + fpct(m.value[0]) + ', ' + fpct(m.value[1]) + ']';
        note = '相对提升区间基于对数风险比正态近似';
      } else if (m.format === 'p') {
        v = fp(m.value);
        note = m.value < f.alpha ? '小于 α' : '不小于 α';
      } else if (m.format === 'pct') {
        v = fpct(m.value);
      } else if (m.format === 'pct1') {
        v = fpct(m.value, 2);
      } else if (m.format === 'pct2') {
        v = fpct(m.value, 3);
      } else if (m.format === 'int') {
        v = String(Math.round(m.value));
      } else if (m.format === 'text') {
        v = m.value;
      } else {
        v = fnum(m.value);
      }
      return '<tr><td>' + esc(m.label) + '</td><td class="num">' + esc(v) +
        '</td><td class="note">' + esc(note) + '</td></tr>';
    }).join('');
    $('metricTable').querySelector('tbody').innerHTML = tbody;

    // 计算说明
    var notes = [];
    notes.push('<strong>计算方法说明</strong><ul>');
    notes.push('<li>p 值：' + esc(f.methodLabel) + '，双侧检验；' +
      (f.method === 'mwu' ? esc(f.powerMethod || '') : '基于 t / χ² 分布的精确尾概率') + '</li>');
    if (result.power && result.power.basis) notes.push('<li>功效分析：' + esc(result.power.basis) + '</li>');
    if (result.power && result.power.method) notes.push('<li>功效算法：' + esc(result.power.method) + '</li>');
    (result.warnings || []).forEach(function (w) { notes.push('<li>' + esc(w) + '</li>'); });
    notes.push('<li>事后功效（按观测效应反算）为 ' +
      (isFinite(f.postHocPower) ? fpct(f.postHocPower, 1) : '—') +
      '，与 p 值高度相关，<strong>不作为</strong>本系统评审结论的依据。</li>');
    notes.push('</ul>');
    $('calcNotes').innerHTML = notes.join('');
  }

  /* ============================================================
   * 渲染：图表
   * ============================================================ */
  function renderCharts(result) {
    var f = result.facts;
    var kind = result.dataset.kind;
    var isB = (kind === 'binary_counts' || kind === 'binary_rows');

    function setVisible(boxId, visible) {
      $(boxId).classList.toggle('hidden', !visible);
    }
    function canvas(name) {
      return document.querySelector('.chart-canvas[data-chart="' + name + '"]');
    }

    if (kind === 'continuous') {
      setVisible('boxHist', true);
      setVisible('boxBox', true);
      setVisible('boxCI', true);
      setVisible('boxForest', true);
      setVisible('boxPower', true);
      setVisible('boxBar', false);

      Charts.histogram(canvas('hist'), {
        A: result.dataset.groupA.values,
        B: result.dataset.groupB.values,
        xLabel: '指标取值'
      });
      Charts.boxplot(canvas('box'), {
        statA: result.dataset.groupA.quality.desc,
        statB: result.dataset.groupB.quality.desc,
        unit: '取值'
      });
      Charts.meanCI(canvas('ci'), {
        labels: ['A 组均值', 'B 组均值'],
        values: [f.mean1, f.mean2],
        lows: [f.mean1 - 1.96 * (f.sd1 / Math.sqrt(f.n1)), f.mean2 - 1.96 * (f.sd2 / Math.sqrt(f.n2))],
        highs: [f.mean1 + 1.96 * (f.sd1 / Math.sqrt(f.n1)), f.mean2 + 1.96 * (f.sd2 / Math.sqrt(f.n2))],
        ns: [f.n1, f.n2],
        conf: Math.round(f.conf * 100),
        yLabel: '取值'
      });
    } else if (isB) {
      setVisible('boxHist', false);
      setVisible('boxBox', false);
      setVisible('boxCI', true);
      setVisible('boxForest', true);
      setVisible('boxPower', true);
      setVisible('boxBar', true);

      var s1 = Stats.propSummary(f.x1, f.n1, f.conf);
      var s2 = Stats.propSummary(f.x2, f.n2, f.conf);
      Charts.bars(canvas('bar'), {
        isBinary: true,
        groups: [
          { label: 'A 组', value: s1.p, low: s1.low, high: s1.high, sub: f.x1 + '/' + f.n1 },
          { label: 'B 组', value: s2.p, low: s2.low, high: s2.high, sub: f.x2 + '/' + f.n2 }
        ]
      });
      Charts.meanCI(canvas('ci'), {
        labels: ['A 组转化率', 'B 组转化率'],
        values: [s1.p, s2.p],
        lows: [s1.low, s2.low],
        highs: [s1.high, s2.high],
        ns: [f.n1, f.n2],
        conf: Math.round(f.conf * 100),
        isBinary: true,
        yLabel: '转化率'
      });
    } else {
      setVisible('boxHist', false);
      setVisible('boxBox', false);
      setVisible('boxCI', false);
      setVisible('boxForest', false);
      setVisible('boxPower', false);
      setVisible('boxBar', true);
      Charts.categoryBars(canvas('bar'), {
        table: result.dataset.table,
        labels: result.dataset.labels
      });
    }

    if (kind !== 'contingency') {
      Charts.forest(canvas('forest'), {
        diff: f.diff, low: f.ciLow, high: f.ciHigh,
        mme: f.mmeAbs
      });
      var pts = (result.powerCurve || []).map(function (p) { return { n: p.n, power: p.power }; });
      Charts.powerCurve(canvas('power'), {
        points: pts, currentN: f.n1, targetPower: f.targetPower
      });
    }
  }

  /* ============================================================
   * 渲染：智能评审
   * ============================================================ */
  function renderReview(review) {
    var nar = review.narrative, inf = review.inference, f = review.facts;
    var vk = inf.verdict.key;
    var colorMap = {
      V1: { bg: 'rgba(14,159,110,.18)', bd: 'rgba(14,159,110,.36)', fg: '#8FF0C8', dot: 'ok', icon: '✓' },
      V2: { bg: 'rgba(199,122,10,.18)', bd: 'rgba(199,122,10,.38)', fg: '#FFD79A', dot: 'bad', icon: '!' },
      V4: { bg: 'rgba(199,122,10,.16)', bd: 'rgba(199,122,10,.34)', fg: '#FFD79A', dot: 'bad', icon: '?' },
      V3: { bg: 'rgba(47,125,246,.16)', bd: 'rgba(47,125,246,.34)', fg: '#BFD9FF', dot: 'ok', icon: '→' },
      V5: { bg: 'rgba(211,58,58,.18)', bd: 'rgba(211,58,58,.4)', fg: '#FFC2C2', dot: 'bad', icon: '×' }
    };
    var cm = colorMap[vk] || colorMap.V3;

    $('verdictBanner').innerHTML =
      '<div class="verdict-icon" style="background:' + cm.bg + ';color:' + cm.fg + '">' + cm.icon + '</div>' +
      '<div class="verdict-main">' +
      '<div class="verdict-label">' + esc(inf.verdict.label) + '</div>' +
      '<div class="verdict-meta">判定规则 ' + esc(inf.verdict.ruleId) + ' · ' + esc(inf.verdict.ruleTitle) +
      ' · 共触发 ' + inf.counts.total + ' 条规则（高风险 ' + inf.counts.high + ' 条）</div>' +
      '</div>' +
      '<span class="tag " style="background:' + cm.bg + ';color:' + cm.fg + '">证据等级 ' + vk + '</span>';

    function block(title, num, content, wide, cls) {
      return '<div class="review-block' + (wide ? ' wide' : '') + (cls ? ' ' + cls : '') + '">' +
        '<h3>' + (num ? '<span class="n">' + num + '</span>' : '') + esc(title) + '</h3>' +
        content + '</div>';
    }

    var html = '';
    html += block('一句话总结', '', '<p>' + esc(nar.oneLiner) + '</p>', true, 'one-liner');
    html += block('统计显著性分析', '01', '<p>' + esc(nar.significance) + '</p>');
    html += block('实际应用价值', '02', '<p>' + esc(nar.practicalValue) + '</p>');
    html += block('结果不确定性', '03', '<p>' + esc(nar.uncertainty) + '</p>');
    html += block('样本量与统计功效', '04', '<p>' + esc(nar.power) + '</p>');
    html += block('数据与实验风险', '05', '<p>' + esc(nar.risks) + '</p>', false);
    html += block('综合评审结论', '06', '<p>' + esc(nar.conclusion) + '</p>', true);
    html += block('行动建议', '07', '<ul>' + nar.actionsList.slice(0, 6).map(function (a) {
      return '<li>' + esc(a.text) + ' <span style="color:#7C97BE">（' + esc(a.rule) + '）</span></li>';
    }).join('') + '</ul>', true);
    html += block('推理依据', '08', '<p>' + esc(nar.reasoning) + '</p>' +
      '<p style="margin-top:8px;font-size:12px;color:#8FA8C8">触发的规则编号与判断依据见下方"推理依据"表格；' +
      '本功能属于基于统计知识规则的智能推理，不属于生成式大语言模型。</p>', true);

    $('reviewGrid').innerHTML = html;
  }

  /* ============================================================
   * 渲染：规则表
   * ============================================================ */
  function renderRules(review) {
    var inf = review.inference;
    var levelTag = {
      high: '<span class="tag bad">高风险</span>',
      medium: '<span class="tag warn">中等</span>',
      low: '<span class="tag info">轻微</span>',
      info: '<span class="tag gray">信息</span>'
    };
    var rows = inf.fired.map(function (r) {
      return '<tr><td class="prio">' + r.priority + '</td>' +
        '<td><span class="rid">' + esc(r.id) + '</span> ' + esc(r.title) + '</td>' +
        '<td class="note">' + esc(r.categoryLabel) + '</td>' +
        '<td class="note">' + esc(r.basis) + '</td>' +
        '<td>' + (levelTag[r.level] || '') + '</td></tr>';
    }).join('');
    $('ruleTable').querySelector('tbody').innerHTML = rows;
    $('ruleHint').textContent = inf.fired.length + ' / ' + window.PValueJudgeRules.count + ' 条规则被触发，按优先级降序';

    var conflicts = inf.conflicts.length
      ? inf.conflicts.map(function (c) {
        return '<div class="conflict"><strong>冲突消解 · ' + esc(c.type) + '</strong>（涉及 ' +
          c.involved.map(esc).join(' / ') + '）<br>' + esc(c.resolution) + '</div>';
      }).join('')
      : '<div class="notice">本次未出现需要消解的规则冲突：各条规则的判断方向一致。</div>';
    $('conflictBox').innerHTML = conflicts;

    $('ruleDetailList').innerHTML = inf.fired.map(function (r) {
      return '<div class="rd-item"><h4><span class="rid">' + esc(r.id) + '</span>' + esc(r.title) +
        ' ' + (levelTag[r.level] || '') + '<span class="prio" style="color:#A6B2C6;font-size:11.5px">优先级 ' +
        r.priority + '</span></h4>' +
        '<p><strong>判断依据：</strong>' + esc(r.basis) + '</p>' +
        '<p style="margin-top:6px">' + esc(r.text) + '</p>' +
        (r.action ? '<div class="act"><strong>行动建议：</strong>' + esc(r.action) + '</div>' : '') +
        '</div>';
    }).join('');
  }

  /* ============================================================
   * 渲染：报告
   * ============================================================ */
  function renderReport(report) {
    $('reportPreview').innerHTML = report.html;
  }

  function bindReport() {
    $('btnCopyReport').addEventListener('click', function () {
      if (!state.report) { toast('请先完成一次分析'); return; }
      copyText(state.report.markdown).then(function () {
        toast('报告已复制到剪贴板（Markdown 格式）');
      }).catch(function () {
        toast('复制失败，请在预览区手动选择文本');
      });
    });
    $('btnDownloadMd').addEventListener('click', function () {
      if (!state.report) { toast('请先完成一次分析'); return; }
      downloadFile('AB测试分析报告_' + fileStamp() + '.md', state.report.markdown, 'text/markdown');
    });
    $('btnDownloadTxt').addEventListener('click', function () {
      if (!state.report) { toast('请先完成一次分析'); return; }
      downloadFile('AB测试分析报告_' + fileStamp() + '.txt', state.report.text, 'text/plain');
    });
    $('btnPrint').addEventListener('click', function () {
      if (!state.report) { toast('请先完成一次分析'); return; }
      printReport();
    });
  }

  function printReport() {
    var old = document.getElementById('printSheet');
    if (old) old.remove();
    var sheet = document.createElement('div');
    sheet.id = 'printSheet';
    // 报告 HTML 自带一个 <h2> 标题，打印时替换为文档级 <h1>，避免标题重复
    var body = String(state.report.html).replace(/^\s*<h2>A\/B 测试分析报告<\/h2>\s*/, '');
    sheet.innerHTML = '<h1>A/B 测试分析报告</h1>' + body;
    document.body.appendChild(sheet);
    window.setTimeout(function () {
      window.print();
      window.setTimeout(function () {
        var s = document.getElementById('printSheet');
        if (s) s.remove();
      }, 800);
    }, 120);
  }

  function fileStamp() {
    var d = new Date();
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
  }

  function downloadFile(name, content, mime) {
    var blob = new Blob([content], { type: mime + ';charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 300);
    toast('已开始下载：' + name);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        resolve();
      } catch (e) {
        reject(e);
      }
      ta.remove();
    });
  }

  /* ============================================================
   * 示例 CSV 下载（客户端实时生成，与内置数据一致）
   * ============================================================ */
  function downloadExampleCsv(ex) {
    var lines = [];
    if (ex.kind === 'binary_counts') {
      lines.push('组别,转化数,样本量');
      lines.push('A组,' + ex.countsA[0] + ',' + ex.countsA[1]);
      lines.push('B组,' + ex.countsB[0] + ',' + ex.countsB[1]);
    } else {
      lines.push('组别,指标值');
      ex.groupA.forEach(function (v) { lines.push('A组,' + v); });
      ex.groupB.forEach(function (v) { lines.push('B组,' + v); });
    }
    downloadFile(ex.csv || ('示例_' + ex.id + '.csv'), '\ufeff' + lines.join('\n'), 'text/csv');
  }

  /* ============================================================
   * 导航高亮
   * ============================================================ */
  function bindNav() {
    var links = $$('.nav-links a');
    var targets = links.map(function (a) {
      return document.querySelector(a.getAttribute('href'));
    });
    if (!('IntersectionObserver' in window)) return;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var i = targets.indexOf(en.target);
        if (i < 0) return;
        links.forEach(function (l) { l.style.background = ''; l.style.color = ''; });
        links[i].style.background = '#EEF5FF';
        links[i].style.color = '#1F5FD0';
      });
    }, { rootMargin: '-30% 0px -60% 0px' });
    targets.forEach(function (t) { if (t) io.observe(t); });
  }

  /* ============================================================
   * 统计知识
   * ============================================================ */
  var HELP = [
    {
      q: '什么是 A/B 测试？',
      a: '把用户随机分成两组，只改变一个因素（比如按钮颜色、页面布局、推荐算法），然后比较两组的指标差异。' +
        'A 组（对照组）保持原样，B 组（实验组）使用新方案。因为分组是随机的，两组的用户构成应当相近，' +
        '这样观察到的差异才更可能来自"改动"本身。',
      eg: '例：电商把 2000 名访客随机分成两组，各 1000 人，A 组看旧详情页、B 组看新详情页，比较下单率。'
    },
    {
      q: '什么是 p 值？',
      a: 'p 值回答的是："假如两组其实没有差异，那么出现当前这么大的差异（或更极端）的可能性有多大？"' +
        'p 值小，说明"纯属巧合"很难解释眼前的数据。注意：p 值不是"原假设为真的概率"，' +
        '也不是"实验成功的概率"，它只是数据与原假设的兼容程度。',
      eg: 'p = 0.03 的意思是：若两组实际毫无差异，仍有 3% 的概率观察到当前或更大的差异。'
    },
    {
      q: '什么是统计显著性？',
      a: '事先定一个门槛 α（常用 0.05），当 p < α 时，我们说差异"统计显著"，即可以在该水平下拒绝"无差异"的原假设。' +
        '显著只是"有信号"，它不衡量信号大小，也不保证结论可复现。',
      eg: 'α = 0.05 时 p = 0.03 → 显著；p = 0.08 → 不显著（但也不代表两组相同）。'
    },
    {
      q: '什么是效应量？',
      a: '效应量衡量差异"有多大"，与样本量无关。连续数据常用 Cohen\'s d / Hedges\' g（差值除以标准差），' +
        '二元数据常用率差、相对提升或 Cramér\'s V，非参数检验常用秩二列相关。' +
        '经验基准：d ≈ 0.2 小、0.5 中、0.8 大，但这些基准必须结合业务判断。',
      eg: '两组均值差 1 分、标准差 10 → d = 0.1，即使 p 很小，效应也属于"几乎看不出"。'
    },
    {
      q: '什么是置信区间？',
      a: '置信区间给出参数的一个范围估计。95% 区间表示：如果重复做很多次同样的实验，约 95% 的区间会覆盖真实值。' +
        '它同时告诉你"差异多大"和"估计有多准"——区间越窄，估计越精确。区间包含 0 通常与"不显著"一致。',
      eg: '差异 4.2 个百分点，95% 区间 [1.2, 7.3] → 不仅显著，而且很可能真的存在 1 个百分点以上的提升。'
    },
    {
      q: '什么是统计功效？',
      a: '功效是"如果差异真的存在（达到你设定的最小有意义效应），实验能检出它的概率"。常用目标 80%。' +
        '功效不足时，p 值不显著很可能只是样本不够，而不是真的没效果。功效由样本量、效应大小、α 共同决定。',
      eg: '要稳定检出 1 个百分点的转化率提升，每组可能需要上万样本；只测 1000 人几乎注定"不显著"。'
    },
    {
      q: '什么时候用 t 检验？',
      a: '比较两组连续数据的平均值，且两组样本相互独立。推荐使用不假定方差相等的 Welch t 检验。' +
        '当每组样本量较大（约 30 以上）时，即使数据轻度偏态，t 检验对均值比较依然稳健。',
      eg: '两个班的考试成绩、两种方案的客单价、两版页面的停留时长。'
    },
    {
      q: '什么时候用 Mann-Whitney U 检验？',
      a: '同样比较两组独立样本，但数据明显偏态、存在较多离群值或样本量很小，均值的正态近似不可靠时使用。' +
        '它比较的是两组在合并排序中的相对位置（秩）。只有在"两组分布形状相近、仅位置不同"时，' +
        '才能把它解释为中位数差异。',
      eg: '响应耗时、收入金额这类强右偏指标，且样本量只有十几条时。'
    },
    {
      q: '什么时候用卡方检验？',
      a: '比较两组在分类结果上的比例是否相同，例如转化率、点击率、选择偏好。数据整理成列联表后使用。' +
        '要求各单元格期望频数不小于 5；若期望频数过小（小样本或比例极端），应改用 Fisher 精确检验。',
      eg: 'A 组 1000 人转化 120 人、B 组 1000 人转化 162 人 → 2×2 列联表卡方检验。'
    },
    {
      q: '为什么 p 值小于 0.05 不代表实验一定成功？',
      a: '三个原因：① p 小只说明"有信号"，不说明信号多大——大样本下 0.1% 的提升也能显著；' +
        '② p 小可能来自数据质量问题、多重比较、提前停止实验等偏差；' +
        '③ 显著不等于有价值——若实现成本高于收益，上线仍是亏的。所以要看效应量、置信区间、功效与实验设计。',
      eg: '3 万人样本下评分提升 0.95 分（p = 0.007），但业务认为少于 3 分不值得改版 → 不应上线。'
    }
  ];

  function renderHelp() {
    $('helpGrid').innerHTML = HELP.map(function (h, i) {
      return '<details class="help-item">' +
        '<summary><span class="q-index">Q' + (i + 1) + '</span>' + esc(h.q) + '</summary>' +
        '<div class="a">' + esc(h.a) + '<span class="eg">' + esc(h.eg) + '</span></div>' +
        '</details>';
    }).join('');
  }

  /* ============================================================
   * 启动
   * ============================================================ */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
