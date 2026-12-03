/**
 * run_examples.js — 批量运行内置示例，输出各案例的统计结果与评审结论
 * 用于开发自检、示例数据核对，以及为实验报告提供客观结果依据。
 *
 * 运行： node tests/run_examples.js
 */
'use strict';
const path = require('path');
const Stats = require('../js/statistics.js');
const DP = require('../js/data-processing.js');
const Analysis = require('../js/analysis.js');
const Reasoning = require('../js/reasoning.js');
const EXAMPLES = require('../js/examples-data.js');

function buildDataset(ex) {
  if (ex.kind === 'binary_counts') {
    return DP.buildCountsDataset(ex.countsA[0], ex.countsA[1], ex.countsB[0], ex.countsB[1]);
  }
  const pa = DP.parseNumberList(ex.groupA.join('\n'));
  const pb = DP.parseNumberList(ex.groupB.join('\n'));
  const ds = DP.buildContinuousDataset(ex.groupA.join('\n'), ex.groupB.join('\n'));
  return ds;
}

const out = [];
EXAMPLES.forEach(ex => {
  const ds = buildDataset(ex);
  const settings = {
    alpha: 0.05, confLevel: 0.95, targetPower: 0.8,
    mme: ex.settings.mme, mmeType: ex.settings.mmeType,
    methodOverride: 'auto', design: { provided: false }
  };
  let result, review;
  try {
    result = Analysis.runAnalysis(ds, settings);
    review = Reasoning.review(result);
  } catch (e) {
    console.log(ex.id, 'ERROR', e.stack);
    return;
  }
  const f = review.facts;
  const rec = {
    id: ex.id, name: ex.name, method: result.recommend.label,
    n1: f.n1, n2: f.n2,
    p: f.p, stat: f.stat, effect: f.effect, effectName: f.effectName,
    diff: f.diff, ci: [f.ciLow, f.ciHigh], mme: f.mmeAbs,
    power: f.power, nNeeded: f.nNeededPerGroup,
    verdict: review.inference.verdict,
    rules: review.inference.fired.map(r => r.id),
    severe: Reasoning.evaluate(f).fired.filter(r => r.level === 'high').map(r => r.id),
    oneLiner: review.narrative.oneLiner
  };
  out.push(rec);
  console.log('='.repeat(78));
  console.log(`${ex.name}  [${ex.id}]  推荐方法：${rec.method}`);
  console.log(`  n = ${rec.n1} / ${rec.n2}   p = ${fmt(rec.p)}   ${rec.effectName} = ${fmt(rec.effect)}`);
  console.log(`  差异 = ${fmt(rec.diff)}   CI = [${fmt(rec.ci[0])}, ${fmt(rec.ci[1])}]   MME = ${fmt(rec.mme)}`);
  console.log(`  功效 = ${rec.power === null ? '—' : (rec.power * 100).toFixed(1) + '%'}   每组需要 = ${rec.nNeeded ? Math.ceil(rec.nNeeded) : '—'}`);
  console.log(`  ▶ 结论：${rec.verdict.label}  (${rec.verdict.ruleId} ${rec.verdict.ruleTitle})`);
  console.log(`  触发规则：${rec.rules.join(', ')}`);
  console.log(`  一句话：${rec.oneLiner.slice(0, 120)}…`);
});

function fmt(x) {
  if (x === null || x === undefined || (typeof x === 'number' && !isFinite(x))) return '—';
  if (typeof x !== 'number') return String(x);
  if (Math.abs(x) < 0.0001 && x !== 0) return x.toExponential(2);
  return Number(x.toFixed(4)).toString();
}

require('fs').writeFileSync(path.join(__dirname, 'examples_run_result.json'),
  JSON.stringify(out, null, 1), 'utf8');
console.log('\n已写入 tests/examples_run_result.json');
