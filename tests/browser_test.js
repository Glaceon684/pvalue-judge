/**
 * browser_test.js — 真实浏览器功能测试与截图（零依赖，基于 CDP）
 *
 * 使用系统自带的 Microsoft Edge（Chromium 内核）以无头模式加载网页，
 * 通过 Chrome DevTools Protocol 执行真实交互、捕获控制台错误、
 * 并截取整页截图。不依赖 Playwright / Puppeteer 等需要下载的组件。
 *
 * 运行： node tests/browser_test.js
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'screenshots', 'test');
fs.mkdirSync(OUT, { recursive: true });
const PAGE_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');

if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

const userDataDir = path.join(os.tmpdir(), 'pvaluejudge-cdp-' + Date.now());
let browser = null;
let ws = null;
let msgId = 0;
const pending = new Map();
const consoleErrors = [];
const pageErrors = [];

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function connect() {
  // 等待调试端口就绪
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + PORT + '/json/list');
      const list = await r.json();
      const page = list.find(t => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch (e) { /* retry */ }
    await sleep(300);
  }
  throw new Error('无法连接到浏览器调试端口');
}

function send(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error('CDP 超时: ' + method));
      }
    }, 30000);
  });
}

async function evaluate(expr) {
  const res = await send('Runtime.evaluate', {
    expression: expr, returnByValue: true, awaitPromise: true, userGesture: true
  });
  if (res.exceptionDetails) {
    throw new Error('页面执行异常: ' + (res.exceptionDetails.exception
      ? res.exceptionDetails.exception.description : res.exceptionDetails.text));
  }
  return res.result.value;
}

async function shot(name, opts) {
  opts = opts || {};
  const params = { format: 'png', captureBeyondViewport: !!opts.full };
  if (opts.clip) params.clip = Object.assign({ scale: 1 }, opts.clip);
  const res = await send('Page.captureScreenshot', params);
  const file = path.join(OUT, name);
  fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
  return file;
}

async function setViewport(width, height, mobile) {
  await send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: mobile ? 2 : 1, mobile: !!mobile
  });
}

/* ---------------- 测试结果收集 ---------------- */
const checks = [];
function check(name, fn) {
  return Promise.resolve().then(fn).then(v => {
    checks.push({ name, pass: v === true || v === undefined, detail: v === true ? '' : String(v) });
    console.log('  ' + (v === true ? '✔' : '✘') + ' ' + name + (v === true ? '' : ' → ' + v));
  }).catch(e => {
    checks.push({ name, pass: false, detail: e.message });
    console.log('  ✘ ' + name + ' → ' + e.message);
  });
}

async function waitFor(expr, timeout) {
  const end = Date.now() + (timeout || 6000);
  while (Date.now() < end) {
    if (await evaluate(expr)) return true;
    await sleep(120);
  }
  return false;
}

(async function main() {
  browser = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-features=Translate,msSmartScreenProtection',
    '--hide-scrollbars', '--force-device-scale-factor=1',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + userDataDir,
    'about:blank'
  ], { stdio: 'ignore' });

  const wsUrl = await connect();
  ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = function (ev) {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map(a => a.value || a.description || '').join(' '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      pageErrors.push((d.exception && d.exception.description) || d.text);
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');

  console.log('页面地址：' + PAGE_URL);
  await setViewport(1440, 1000, false);
  await send('Page.navigate', { url: PAGE_URL });
  await sleep(1200);

  console.log('\n[1] 首屏与基础加载');
  await check('页面标题正确', async () => {
    const t = await evaluate('document.title');
    return t.indexOf('p 值判官') >= 0 ? true : t;
  });
  await check('统计模块加载成功', async () => {
    return await evaluate('typeof PValueJudgeStats === "object" && typeof PValueJudgeAnalysis === "object"');
  });
  await check('规则库 41 条规则全部载入', async () => {
    const n = await evaluate('PValueJudgeRules.count');
    return n === 41 ? true : '实际 ' + n;
  });
  await check('示例数据 8 组', async () => {
    const n = await evaluate('PValueJudgeExamples.length');
    return n === 8 ? true : '实际 ' + n;
  });
  await check('帮助条目渲染 10 条', async () => {
    const n = await evaluate('document.querySelectorAll(".help-item").length');
    return n === 10 ? true : '实际 ' + n;
  });
  await check('初始为空状态（无占位假数据）', async () => {
    return await evaluate('!document.getElementById("resultArea") || document.getElementById("resultArea").classList.contains("hidden")');
  });

  // 首屏截图（视口）
  await shot('t1_首页.png');

  console.log('\n[2] 载入示例：大样本微小效应');
  await evaluate('document.getElementById("heroDemoBtn").click()');
  await check('结果区展开', async () => waitFor('!document.getElementById("resultArea").classList.contains("hidden")'));
  await check('评审等级为"实际价值有限"', async () => {
    const txt = await evaluate('document.querySelector(".verdict-label").textContent');
    return txt.indexOf('实际价值有限') >= 0 ? true : txt;
  });
  await check('p 值卡已填充且小于 0.05', async () => {
    const v = await evaluate('document.querySelectorAll("#metricGrid .metric-value")[0].textContent.trim()');
    return parseFloat(v) < 0.05 ? true : v;
  });
  await check('6 张图表中 5 张可见、1 张按类型隐藏', async () => {
    const v = await evaluate('JSON.stringify(Array.from(document.querySelectorAll(".chart-box")).map(b=>!b.classList.contains("hidden")))');
    const arr = JSON.parse(v);
    const visible = arr.filter(Boolean).length;
    return visible === 5 && arr.filter(x => !x).length === 1 ? true : v;
  });
  await check('图表 SVG 已实际绘制', async () => {
    const n = await evaluate('document.querySelectorAll(".chart-canvas svg").length');
    return n >= 4 ? true : '实际 ' + n + ' 个';
  });
  await check('规则表已填充', async () => {
    const n = await evaluate('document.querySelectorAll("#ruleTable tbody tr").length');
    return n >= 3 ? true : '实际 ' + n + ' 行';
  });
  await check('报告预览已生成', async () => {
    const n = await evaluate('document.querySelector("#reportPreview h2") ? document.querySelector("#reportPreview h2").textContent : ""');
    return n.indexOf('分析报告') >= 0 ? true : n;
  });

  // 结果区截图（整页）
  await shot('t2_统计结果与智能评审.png', { full: true });

  console.log('\n[3] 切换示例：电商转化率（二元结果）');
  await evaluate(`document.querySelector('#sampleList .sample-item[data-id="ecom"]').click()`);
  await sleep(700);
  await check('自动切换为卡方检验', async () => {
    const t = await evaluate('document.querySelector(".method-name").textContent');
    return t.indexOf('卡方') >= 0 ? true : t;
  });
  await check('直方图/箱线图按类型隐藏', async () => {
    const v = await evaluate('JSON.stringify([document.getElementById("boxHist").classList.contains("hidden"), document.getElementById("boxBox").classList.contains("hidden"), document.getElementById("boxBar").classList.contains("hidden")])');
    return v === '[true,true,false]' ? true : v;
  });
  await check('转化率对比图已绘制', async () => {
    const n = await evaluate('document.querySelectorAll(\'[data-chart="bar"] svg rect\').length');
    return n >= 2 ? true : '实际 ' + n;
  });
  await check('MME 单位显示为"个百分点"', async () => {
    const t = await evaluate('document.getElementById("mmeUnit").textContent');
    return t === '个百分点' ? true : t;
  });
  await shot('t3_转化率案例.png', { full: true });

  console.log('\n[4] 手动输入测试');
  await evaluate(`(function(){
    var mc=document.getElementById('manualCounts'); if(mc.checked){mc.checked=false;mc.dispatchEvent(new Event('change'));}
    document.getElementById('inputA').value='12.1,12.4,11.8,13.2,12.6,12.9,11.5,13.8,12.2,12.7';
    document.getElementById('inputB').value='13.1 13.4 12.8 14.2 13.6\\n13.9 12.5 14.8 13.2 13.7';
    document.getElementById('inputA').dispatchEvent(new Event('input'));
    document.getElementById('inputB').dispatchEvent(new Event('input'));
  })()`);
  await sleep(400);
  await check('数值计数提示正确（各 10 个）', async () => {
    const a = await evaluate('document.getElementById("countA").textContent');
    const b = await evaluate('document.getElementById("countB").textContent');
    return (a.indexOf('10') === 0 && b.indexOf('10') === 0) ? true : a + ' | ' + b;
  });
  await check('多分隔符（逗号/空格/换行）均被识别', async () => {
    const t = await evaluate('document.getElementById("hintB").textContent');
    return t.indexOf('识别到分隔符') >= 0 ? true : t;
  });
  await evaluate('document.getElementById("btnAnalyze").click()');
  await sleep(600);
  await check('手动分析完成并输出结果', async () => {
    const t = await evaluate('document.querySelector(".method-name").textContent');
    return t.indexOf('t 检验') >= 0 || t.indexOf('Mann') >= 0 ? true : t;
  });

  console.log('\n[5] 修改显著性水平与阈值');
  await evaluate(`(function(){
    var s=document.getElementById('inpAlpha'); s.value='0.10'; s.dispatchEvent(new Event('change'));
  })()`);
  await sleep(600);
  await check('α = 0.10 生效（页面记录了 α）', async () => {
    const t = await evaluate('document.querySelector("#calcNotes, #metricGrid") ? document.getElementById("metricGrid").textContent : ""');
    return t.indexOf('0.1') >= 0 ? true : '未在指标卡中找到 α';
  });
  await evaluate(`(function(){
    var s=document.getElementById('inpAlpha'); s.value='0.05'; s.dispatchEvent(new Event('change'));
    var m=document.getElementById('inpMME'); m.value='50'; m.dispatchEvent(new Event('input'));
  })()`);
  await sleep(700);
  await check('把 MME 设为 50 后结论变为"价值有限"', async () => {
    const t = await evaluate('document.querySelector(".verdict-label").textContent');
    return t.indexOf('实际价值有限') >= 0 ? true : t;
  });
  await evaluate(`(function(){
    var m=document.getElementById('inpMME'); m.value='0.5'; m.dispatchEvent(new Event('input'));
  })()`);
  await sleep(600);

  console.log('\n[6] 实验设计核查');
  await evaluate(`(function(){
    var c=document.getElementById('designProvided'); c.checked=true; c.dispatchEvent(new Event('change'));
    var r=document.getElementById('dMulti'); r.value='yes_uncorrected'; r.dispatchEvent(new Event('change'));
  })()`);
  await sleep(600);
  await check('触发多重比较风险规则 DES-01', async () => {
    const t = await evaluate('document.getElementById("ruleTable").textContent');
    return t.indexOf('DES-01') >= 0 ? true : '未触发';
  });
  await check('结论升级为"存在明显分析风险"', async () => {
    const t = await evaluate('document.querySelector(".verdict-label").textContent');
    return t.indexOf('分析风险') >= 0 ? true : t;
  });
  await evaluate(`(function(){
    var c=document.getElementById('designProvided'); c.checked=false; c.dispatchEvent(new Event('change'));
  })()`);
  await sleep(500);

  console.log('\n[7] 错误处理');
  await evaluate(`
    document.getElementById('inputA').value='abc,def'; 
    document.getElementById('inputB').value='xyz';
    document.getElementById('manualCounts').checked=false;
  `);
  await evaluate('document.getElementById("btnAnalyze").click()');
  await sleep(400);
  await check('无有效数值时给出中文错误提示', async () => {
    const el = await evaluate('document.getElementById("inputAlert").classList.contains("hidden") ? "" : document.getElementById("inputAlert").textContent');
    return el.indexOf('未解析到数字') >= 0 || el.indexOf('有效') >= 0 ? true : (el || '未提示');
  });
  await check('清空按钮可恢复初始状态', async () => {
    await evaluate('document.getElementById("btnClear").click()');
    await sleep(300);
    const hidden = await evaluate('document.getElementById("resultArea").classList.contains("hidden")');
    const empty = await evaluate('!document.getElementById("emptyState").classList.contains("hidden")');
    return hidden && empty ? true : '状态未恢复';
  });

  console.log('\n[8] 报告导出');
  await evaluate(`document.querySelector('#sampleList .sample-item[data-id="teaching"]').click()`);
  await sleep(800);
  await evaluate(`(function(){
    var btn=document.getElementById('btnCopyReport');
    window.__reportLen = (document.getElementById('reportPreview').textContent||'').length;
  })()`);
  await check('报告包含关键章节', async () => {
    const t = await evaluate('document.getElementById("reportPreview").textContent');
    const need = ['实验基本信息', '数据概况', '核心统计指标', '智能可信度评审', '规则推理依据', '后续行动建议'];
    const miss = need.filter(k => t.indexOf(k) < 0);
    return miss.length === 0 ? true : '缺少：' + miss.join('、');
  });
  await check('Markdown 报告长度合理（> 3000 字符）', async () => {
    const len = await evaluate('window.__reportLen || 0');
    return len > 3000 ? true : '实际 ' + len;
  });

  console.log('\n[9] 移动端响应式（390×844）');
  await setViewport(390, 844, true);
  await sleep(600);
  await check('移动端无横向溢出', async () => {
    const v = await evaluate('document.documentElement.scrollWidth - window.innerWidth');
    return v <= 2 ? true : '横向溢出 ' + v + 'px';
  });
  await check('移动端导航折叠（隐藏横向菜单）', async () => {
    const v = await evaluate('getComputedStyle(document.querySelector(".nav-links")).display');
    return v === 'none' ? true : v;
  });
  await shot('t4_移动端.png');
  await setViewport(1440, 1000, false);
  await sleep(400);

  console.log('\n[10] 控制台错误检查');
  await check('无 JavaScript 运行时错误', async () => {
    if (pageErrors.length) return pageErrors.join(' | ');
    if (consoleErrors.length) return consoleErrors.join(' | ');
    return true;
  });

  /* ---------------- 生成测试报告 ---------------- */
  const result = {
    generatedAt: new Date().toISOString(),
    page: PAGE_URL,
    browser: 'Microsoft Edge (headless, CDP)',
    total: checks.length,
    pass: checks.filter(c => c.pass).length,
    fail: checks.filter(c => !c.pass).length,
    consoleErrors, pageErrors,
    checks
  };
  fs.writeFileSync(path.join(__dirname, 'browser_test_result.json'), JSON.stringify(result, null, 1), 'utf8');

  console.log('\n' + '='.repeat(56));
  console.log(`浏览器功能测试：${result.total} 项，通过 ${result.pass} 项，未通过 ${result.fail} 项`);
  if (result.fail) {
    checks.filter(c => !c.pass).forEach(c => console.log('  未通过：' + c.name + ' → ' + c.detail));
  }
  console.log('截图目录：' + OUT);

  try { ws.close(); } catch (e) { }
  try { browser.kill(); } catch (e) { }
  setTimeout(() => process.exit(result.fail ? 1 : 0), 500);
})().catch(async err => {
  console.error('测试执行失败：', err.message);
  try { ws && ws.close(); } catch (e) { }
  try { browser && browser.kill(); } catch (e) { }
  process.exit(2);
});
