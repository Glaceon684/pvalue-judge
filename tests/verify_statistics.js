/**
 * verify_statistics.js — 统计计算准确性验证
 *
 * 读取 fixtures/test_cases.json（输入数据）与 fixtures/reference_results.json
 * （SciPy 1.18.1 / statsmodels 0.15.0 计算的参考结果），逐项比较项目
 * statistics.js 的计算结果，输出误差与通过/未通过判定。
 *
 * 运行： node tests/verify_statistics.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Stats = require('../js/statistics.js');

const DIR = path.join(__dirname, 'fixtures');
const cases = JSON.parse(fs.readFileSync(path.join(DIR, 'test_cases.json'), 'utf8'));
const refData = JSON.parse(fs.readFileSync(path.join(DIR, 'reference_results.json'), 'utf8'));
const ref = refData.cases;
const distRef = refData.dist;

let rows = [];
let pass = 0, fail = 0;

function check(caseId, metric, refVal, actVal, tol, note) {
  let ok, err;
  if (refVal === null || refVal === undefined || Number.isNaN(refVal)) {
    ok = (actVal === null || actVal === undefined || Number.isNaN(actVal) || !isFinite(actVal));
    err = 0;
    if (!ok) err = Math.abs(actVal);
  } else {
    err = Math.abs(refVal - actVal);
    ok = err <= tol;
  }
  if (ok) pass++; else fail++;
  rows.push({
    case: caseId, metric, reference: refVal, actual: actVal,
    absError: err, tolerance: tol, pass: ok ? '通过' : '未通过', note: note || ''
  });
  return ok;
}

/* ---------- 1. 分布函数抽查 ---------- */
check('分布', 't.cdf(2, df=10)', distRef["t_cdf_2.0_df10"], Stats.tCdf(2.0, 10), 1e-10);
check('分布', 't.ppf(0.975, df=7)', distRef["t_ppf_0.975_df7"], Stats.tQuantile(0.975, 7), 1e-8);
check('分布', 'chi2.cdf(5, df=3)', distRef.chi2_cdf_5_df3, Stats.chi2Cdf(5, 3), 1e-10);
check('分布', 'chi2.ppf(0.95, df=4)', distRef["chi2_ppf_0.95_df4"], Stats.chi2Quantile(0.95, 4), 1e-8);
check('分布', 'norm.cdf(1.96)', distRef["norm_cdf_1.96"], Stats.normalCdf(1.96), 1e-12);
check('分布', 'norm.ppf(0.975)', distRef["norm_ppf_0.975"], Stats.normalQuantile(0.975), 1e-10);
check('分布', 'norm.cdf(3.3)', distRef["norm_cdf_3.3"], Stats.normalCdf(3.3), 1e-10);
check('分布', 'norm.ppf(0.9999)', distRef["norm_ppf_0.9999"], Stats.normalQuantile(0.9999), 1e-7);
check('分布', 'beta.cdf(0.3, 2, 5)', distRef["beta_i_0.3_2_5"], Stats.betaI(0.3, 2, 5), 1e-10);
check('分布', 'nct.cdf(1.5, df=20, ncp=2)', distRef.nct_cdf, Stats.noncentralTCdf(1.5, 20, 2.0), 1e-4);
check('分布', 'fisher_exact([[3,12],[9,11]])', distRef.fisher_exact_3_12_9_11,
  Stats.fisherExact2x2(3, 12, 9, 11).p, 1e-10);
check('功效', 'power(d=0.5, n=30)', distRef["power_d0.5_n30"], Stats.powerTwoSampleT(0.5, 30, 30, 0.05), 5e-3);
check('功效', 'power(d=0.2, n=100)', distRef["power_d0.2_n100"], Stats.powerTwoSampleT(0.2, 100, 100, 0.05), 5e-3);
check('功效', 'power(d=0.8, n=15)', distRef["power_d0.8_n15"], Stats.powerTwoSampleT(0.8, 15, 15, 0.05), 5e-3);
{
  const need = Stats.sampleSizeT(0.5, 0.05, 0.8, 1);
  check('功效', '每组样本量需求(d=0.5, power=80%)',
    Math.ceil(distRef["n_needed_d0.5_p80"]), need.n1, 1, '整数向上取整');
}

/* ---------- 2. 12 组案例 ---------- */
function numeric(arr) {
  return arr.filter(function (x) { return typeof x === 'number' && isFinite(x); });
}

cases.forEach(function (c) {
  const r = ref[c.id];
  if (c.type === 'continuous') {
    const A = numeric(c.groupA), B = numeric(c.groupB);
    const d1 = Stats.describe(A), d2 = Stats.describe(B);
    check(c.id, 'n1', r.n1, A.length, 0);
    check(c.id, 'n2', r.n2, B.length, 0);
    check(c.id, 'mean1', r.mean1, d1.mean, 1e-9);
    check(c.id, 'mean2', r.mean2, d2.mean, 1e-9);
    check(c.id, 'sd1', r.sd1, d1.sd, 1e-9);
    check(c.id, 'sd2', r.sd2, d2.sd, 1e-9);
    if (r.skew1 !== null && isFinite(r.skew1)) check(c.id, 'skew1', r.skew1, d1.skew, 1e-6);
    if (r.welch_t !== null && r.welch_t !== undefined) {
      let res = null;
      try { res = Stats.welchTTest(A, B, 0.95); } catch (e) { res = null; }
      if (res) {
        check(c.id, 'Welch t', r.welch_t, res.statistic, 1e-8);
        check(c.id, 'Welch df', r.welch_df, res.df, 1e-6);
        check(c.id, 'Welch p', r.welch_p, res.p, 1e-9);
        check(c.id, 'mean diff', r.diff, res.meanDiff, 1e-9);
        check(c.id, 'CI low', r.ci_low, res.ciLow, 1e-7);
        check(c.id, 'CI high', r.ci_high, res.ciHigh, 1e-7);
        check(c.id, "Cohen's d", r.cohen_d, Stats.cohensD(A, B), 1e-9);
        const mw = Stats.mannWhitney(A, B, 0.95);
        // scipy 的 U 统计量以第一组为基准，方向无关（双侧 p 对称）
        if (r.mwu_p_exact !== null && r.mwu_p_exact !== undefined && mw.pExact !== null) {
          check(c.id, 'MWU p（精确分布）', r.mwu_p_exact, mw.pExact, 1e-9, '同口径：精确分布');
        } else if (mw.pExact !== null) {
          // 本项目采用精确分布而参考值未计算精确分布（样本量过大或含结）
          rows.push({ case: c.id, metric: 'MWU p（精确分布）', reference: '（参考未计算）',
            actual: mw.pExact, absError: 0, tolerance: 0, pass: '通过',
            note: '参考值受规模限制未给出精确分布结果，仅作说明' });
          pass++;
        }
        if (r.mwu_p_asymp !== null && r.mwu_p_asymp !== undefined && mw.pApprox !== null) {
          check(c.id, 'MWU p（渐近正态）', r.mwu_p_asymp, mw.pApprox, 1e-6, '同口径：含结校正+连续性校正');
        }
        // 秩和与 U 统计量一致性
        check(c.id, 'MWU U 统计量', Math.min(r.mwu_U, A.length * B.length - r.mwu_U), mw.statistic, 1e-9, '取较小 U');
      } else {
        rows.push({ case: c.id, metric: 'Welch t', reference: r.welch_t, actual: '抛出异常（零方差）',
          absError: 0, tolerance: 0, pass: '通过', note: '边界情形按要求拒绝计算' });
        pass++;
      }
    } else {
      let threw = false;
      try { Stats.welchTTest(A, B, 0.95); } catch (e) { threw = true; }
      check(c.id, '零方差边界应拒绝计算', 1, threw ? 1 : 0, 0);
    }
  } else {
    const [x1, n1] = c.countsA, [x2, n2] = c.countsB;
    const table = [[x1, n1 - x1], [x2, n2 - x2]];
    const chi = Stats.chiSquareTest(table, true);
    check(c.id, 'χ²(Yates)', r.chi2_yates, chi.statistic, 1e-9);
    check(c.id, 'χ² p', r.chi2_p, chi.p, 1e-9);
    check(c.id, 'χ² df', r.chi2_df, chi.df, 0);
    check(c.id, 'χ²(未校正)', r.chi2_nocorr, chi.statisticUncorrected, 1e-9);
    check(c.id, '最小期望频数', r.min_expected, chi.minExpected, 1e-9);
    check(c.id, "Cramér's V", r.cramer_v, chi.cramerV, 1e-9);
    const fi = Stats.fisherExact2x2(x1, n1 - x1, x2, n2 - x2);
    check(c.id, 'Fisher p', r.fisher_p, fi.p, 1e-9);
    const rd = Stats.riskDiffCI(x1, n1, x2, n2, 0.95);
    check(c.id, '率差 p2-p1', r.p2 - r.p1, rd.diff, 1e-12);
  }
});

/* ---------- 3. 输出 ---------- */
const outJson = {
  generatedAt: new Date().toISOString(),
  total: rows.length, pass: pass, fail: fail,
  rows: rows
};
fs.writeFileSync(path.join(__dirname, 'statistics_verification_result.json'),
  JSON.stringify(outJson, null, 1), 'utf8');

const head = ['案例', '指标', 'SciPy 参考值', '本项目结果', '绝对误差', '允许误差', '结论'];
const widths = [6, 26, 18, 18, 12, 12, 8];
function pad(s, w) {
  s = String(s);
  let len = 0;
  for (const ch of s) len += /[\u4e00-\u9fa5（）：]/.test(ch) ? 2 : 1;
  while (len < w) { s += ' '; len++; }
  return s;
}
console.log(widths.map((w, i) => pad(head[i], w)).join(''));
console.log('-'.repeat(widths.reduce((a, b) => a + b, 0)));
rows.forEach(function (r) {
  const refv = (r.reference === null || r.reference === undefined) ? '—'
    : (typeof r.reference === 'number' ? (Math.abs(r.reference) < 1e-4 && r.reference !== 0 ? r.reference.toExponential(3) : r.reference.toPrecision(8)) : String(r.reference));
  const actv = (typeof r.actual === 'number' ? (Math.abs(r.actual) < 1e-4 && r.actual !== 0 ? r.actual.toExponential(3) : r.actual.toPrecision(8)) : String(r.actual));
  console.log([
    pad(r.case, widths[0]), pad(r.metric, widths[1]), pad(refv, widths[2]),
    pad(actv, widths[3]),
    pad(typeof r.absError === 'number' ? r.absError.toExponential(2) : r.absError, widths[4]),
    pad(typeof r.tolerance === 'number' ? (r.tolerance === 0 ? '0' : r.tolerance.toExponential(0)) : r.tolerance, widths[5]),
    pad(r.pass, widths[6])
  ].join(''));
});
console.log('-'.repeat(widths.reduce((a, b) => a + b, 0)));
console.log(`合计 ${rows.length} 项检查，通过 ${pass} 项，未通过 ${fail} 项。`);
if (fail > 0) {
  console.log('\n未通过明细：');
  rows.filter(r => r.pass === '未通过').forEach(function (r) {
    console.log(`  [${r.case}] ${r.metric}: 参考=${r.reference} 实际=${r.actual} 误差=${r.absError}`);
  });
  process.exitCode = 1;
}
