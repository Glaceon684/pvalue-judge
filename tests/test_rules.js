/**
 * test_rules.js — 规则推理专项测试
 *
 * 覆盖课程要求重点验证的 10 类情形，断言"应触发的规则"与"最终评审等级"。
 * 运行： node tests/test_rules.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const DP = require('../js/data-processing.js');
const Analysis = require('../js/analysis.js');
const Reasoning = require('../js/reasoning.js');
const Rules = require('../js/rules.js');

/* 固定种子正态随机数，保证测试可复现 */
function makeRng(seed) {
  let s = seed;
  return function () {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}
function normalSample(n, mu, sigma, seed) {
  const rnd = makeRng(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    const u1 = Math.max(rnd(), 1e-12), u2 = rnd();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    out.push(Number((mu + sigma * z).toFixed(3)));
  }
  return out;
}

function run(a, b, settings) {
  const ds = DP.buildContinuousDataset(a.join('\n'), b.join('\n'));
  const res = Analysis.runAnalysis(ds, Object.assign({
    alpha: 0.05, confLevel: 0.95, targetPower: 0.8,
    mme: 1, mmeType: 'absolute', methodOverride: 'auto',
    design: { provided: false }
  }, settings));
  const rev = Reasoning.review(res);
  return { res, rev, ids: rev.inference.fired.map(r => r.id), verdict: rev.inference.verdict };
}

const cases = [];
function test(name, fn, expectIds, expectVerdict, note) {
  let out, error = null;
  try { out = fn(); } catch (e) { error = e; }
  const ids = out ? out.ids : [];
  const verdict = out ? out.verdict.key : '—';
  const missing = expectIds.filter(id => ids.indexOf(id) < 0);
  const verdictOk = !expectVerdict || verdict === expectVerdict;
  const pass = !error && missing.length === 0 && verdictOk;
  cases.push({
    name, expectRules: expectIds.join(', '), firedRules: ids.join(', '),
    expectVerdict: expectVerdict || '—', actualVerdict: verdict,
    missing: missing.join(', ') || '—', pass: pass ? '通过' : '未通过',
    note: error ? ('执行异常：' + error.message) : (note || '')
  });
  return pass;
}

/* 1. p 值较小且具有实际意义 */
test('p 值较小且达到实际价值门槛', () => {
  return run(normalSample(60, 10, 3, 11), normalSample(60, 14, 3, 12), { mme: 2.5 });
}, ['SIG-01', 'VAL-01', 'SUM-02'], 'V1', '均值差约 3.96，阈值 2.5，区间 [2.89, 5.03] 整体超过阈值');

/* 2. p 值较小但效应量很小 */
test('p 值较小但效应量远小于阈值', () => {
  return run(normalSample(2000, 50, 5, 21), normalSample(2000, 50.2, 5, 22), { mme: 2 });
}, ['SIG-01', 'SUM-03'], 'V2', '大样本使 p 很小，但 0.2 的差异远低于阈值 2');

/* 3. p 值较大且功效不足 */
test('p 值较大且统计功效严重不足', () => {
  return run(normalSample(12, 20, 5, 31), normalSample(12, 21.5, 5, 32), { mme: 3 });
}, ['SIG-02', 'PWR-01', 'SUM-04'], 'V3', '样本量 12，阈值效应下功效不足');

/* 4. p 值较大但置信区间较窄 */
test('p 值较大但置信区间很窄（可视为实际等价）', () => {
  return run(normalSample(600, 30, 4, 41), normalSample(600, 30.02, 4, 42), { mme: 5 });
}, ['SIG-02', 'VAL-03', 'SUM-06'], 'V3', '区间宽度远小于阈值，支持"未达到实际意义"');

/* 5. 置信区间较宽 */
test('置信区间过宽导致不确定性大', () => {
  const a = normalSample(15, 100, 25, 51), b = normalSample(15, 110, 25, 52);
  return run(a, b, { mme: 5 });
}, ['UNC-02'], null, '大波动小样本，区间宽度显著超过阈值');

/* 6. 数据质量存在明显问题 */
test('常数数据（零方差）触发高风险', () => {
  return run([5, 5, 5, 5, 5, 5, 5, 5], [5, 5, 5, 5, 5, 5, 5, 5].map(v => v), { mme: 1 });
}, ['DQ-05', 'SUM-01'], 'V5', '两组均为常数，检验无法计算');

test('样本量过小触发高风险', () => {
  return run(normalSample(6, 10, 2, 61), normalSample(7, 13, 2, 62), { mme: 1 });
}, ['DQ-03', 'SUM-01'], 'V5', '最小一组 n=6');

/* 7. 实验设计信息不足 vs 明确风险 */
test('未填写实验设计信息（应提示无法判断）', () => {
  return run(normalSample(60, 10, 3, 71), normalSample(60, 13, 3, 72), { mme: 1.5, design: { provided: false } });
}, ['DES-07'], 'V1', '未提供设计信息时不编造结论，仅提示无法判断');

test('分组非随机触发设计风险', () => {
  return run(normalSample(60, 10, 3, 81), normalSample(60, 13, 3, 82), {
    mme: 2, design: { provided: true, randomization: 'no', multiTesting: 'no', peeking: 'no', duration: 'adequate', selectionBias: 'no', causalClaim: 'no' }
  });
}, ['DES-03', 'SUM-01'], 'V5', '非随机分组使因果解释不可靠');

test('多重比较未校正触发设计风险', () => {
  return run(normalSample(60, 10, 3, 91), normalSample(60, 13, 3, 92), {
    mme: 2, design: { provided: true, randomization: 'yes', multiTesting: 'yes_uncorrected', peeking: 'no', duration: 'adequate', selectionBias: 'no', causalClaim: 'no' }
  });
}, ['DES-01', 'SUM-01'], 'V5', '10 个指标同时检验时假阳性风险升高');

/* 8. 多条规则同时触发 */
test('多条规则同时触发（离群值 + 区间过宽 + 不显著）', () => {
  const a = normalSample(20, 10, 6, 101);
  a.push(180, 190, 200, 210); // 人为加入 4 个极端值（占 4/24 ≈ 17%）
  const b = normalSample(20, 25, 6, 102);
  return run(a, b, { mme: 2 });
}, ['SIG-02', 'DQ-02', 'UNC-02'], null, '离群值抬高方差，区间过宽导致无法判定差异');

/* 9. 规则冲突与消解 */
test('显著结论与严重数据问题冲突时以风险优先', () => {
  const a = normalSample(8, 10, 2, 111);
  const b = normalSample(9, 14, 2, 112);
  const out = run(a, b, { mme: 1 });
  const conflictOk = out.rev.inference.conflicts.length > 0 ||
    out.rev.inference.verdict.key === 'V5';
  if (!conflictOk) throw new Error('未按风险优先策略处理冲突');
  return out;
}, ['SUM-01', 'DQ-03', 'SIG-01'], 'V5', 'p 显著但样本量过小，结论降级为"分析风险"');

/* 10. 用户修改显著性水平 / 最小有意义效应 */
test('显著性水平从 0.05 改为 0.01 后结论改变', () => {
  const a = normalSample(40, 10, 4, 121), b = normalSample(40, 11.25, 4, 122);
  const at05 = run(a, b, { mme: 1.5, alpha: 0.05 });
  const at01 = run(a, b, { mme: 1.5, alpha: 0.01 });
  const changed = at05.verdict.key !== at01.verdict.key ||
    (at05.ids.indexOf('SIG-01') >= 0) !== (at01.ids.indexOf('SIG-01') >= 0);
  if (!changed) throw new Error('改变 α 后结论未发生变化，可能存在硬编码');
  return at01;
}, ['SIG-02'], null, 'α=0.01 时 p 不再显著（同一批数据）');

test('最小有意义效应从 1 改为 8 后结论由 V1 变为 V2', () => {
  const a = normalSample(60, 10, 3, 131), b = normalSample(60, 13, 3, 132);
  const s1 = run(a, b, { mme: 1.4 });
  const s2 = run(a, b, { mme: 8 });
  if (s1.verdict.key !== 'V1') throw new Error('阈值 1.4 时应为 V1，实际 ' + s1.verdict.key);
  if (s2.verdict.key !== 'V2') throw new Error('阈值 8 时应为 V2，实际 ' + s2.verdict.key);
  return s2;
}, ['VAL-02', 'SUM-03'], 'V2', '同一数据在更严格阈值下不再具备实际价值');

/* ---------- 输出 ---------- */
const header = ['测试情形', '应触发规则', '实际触发规则', '期望等级', '实际等级', '缺失', '结果'];
const rows = cases.map(c => [c.name, c.expectRules, c.firedRules, c.expectVerdict, c.actualVerdict, c.missing, c.pass]);
const fsOut = {
  generatedAt: new Date().toISOString(),
  ruleCount: Rules.count,
  total: cases.length,
  pass: cases.filter(c => c.pass === '通过').length,
  fail: cases.filter(c => c.pass !== '通过').length,
  cases
};
fs.writeFileSync(path.join(__dirname, 'rules_test_result.json'), JSON.stringify(fsOut, null, 1), 'utf8');

cases.forEach((c, i) => {
  console.log(`${String(i + 1).padStart(2)}. ${c.pass === '通过' ? '✔' : '✘'} ${c.name}`);
  console.log(`    期望规则: ${c.expectRules}`);
  console.log(`    实际规则: ${c.firedRules}`);
  console.log(`    等级: 期望 ${c.expectVerdict} / 实际 ${c.actualVerdict}${c.missing !== '—' ? '   缺失规则: ' + c.missing : ''}`);
  if (c.note) console.log(`    说明: ${c.note}`);
});
console.log(`\n规则库共 ${Rules.count} 条；测试 ${fsOut.total} 项，通过 ${fsOut.pass} 项，未通过 ${fsOut.fail} 项。`);
if (fsOut.fail > 0) process.exitCode = 1;
