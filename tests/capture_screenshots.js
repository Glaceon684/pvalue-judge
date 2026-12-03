/**
 * capture_screenshots.js — 分区块高清截图（用于实验报告）
 *
 * 使用无头 Edge + CDP：
 *  - 通过 DOM.setFileInputFiles 真实触发 CSV 上传流程（不是伪造预览）
 *  - 按区域截取整块元素，输出 1.5 倍像素密度，适合插入 Word 报告
 *
 * 运行： node tests/capture_screenshots.js
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9334;
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'screenshots');
const CSV = path.join(ROOT, 'data', '教学方法成绩对比.csv');
const COUNT_CSV = path.join(ROOT, 'data', '电商转化率A_B测试.csv');
const PAGE_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');

fs.mkdirSync(OUT, { recursive: true });
const userDataDir = path.join(os.tmpdir(), 'pvj-shot-' + Date.now());
let browser, ws, msgId = 0;
const pending = new Map();

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + PORT + '/json/list');
      const l = await r.json();
      const p = l.find(t => t.type === 'page');
      if (p) return p.webSocketDebuggerUrl;
    } catch (e) { }
    await sleep(300);
  }
  throw new Error('调试端口未就绪');
}
function send(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error('超时 ' + method)); }
    }, 40000);
  });
}
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception
    ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
  return r.result.value;
}

/** 截取某个元素（含外边距留白） */
async function shotElement(selector, file, pad) {
  pad = pad === undefined ? 16 : pad;
  const rect = await evaluate(`(function(){
    var el=document.querySelector(${JSON.stringify(selector)});
    if(!el) return null;
    var r=el.getBoundingClientRect();
    return {x:r.left+window.scrollX, y:r.top+window.scrollY, w:r.width, h:r.height};
  })()`);
  if (!rect) throw new Error('未找到元素 ' + selector);
  const clip = {
    x: Math.max(0, Math.round(rect.x - pad)),
    y: Math.max(0, Math.round(rect.y - pad)),
    width: Math.min(1440, Math.round(rect.w + pad * 2)),
    height: Math.round(rect.h + pad * 2),
    scale: 1.5
  };
  const res = await send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(res.data, 'base64'));
  console.log('  ✓ ' + file + '  (' + clip.width + '×' + clip.height + ' @1.5x)');
}

(async function main() {
  browser = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--force-device-scale-factor=1',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + userDataDir, 'about:blank'
  ], { stdio: 'ignore' });

  const wsUrl = await connect();
  ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: PAGE_URL });
  await sleep(1400);

  // 让吸顶导航不干扰整页截图
  await evaluate(`(function(){ var n=document.getElementById('topNav'); if(n) n.style.position='static'; })()`);

  console.log('截取首屏与输入区：');
  await shotElement('#hero', '01_项目首页.png', 0);
  await shotElement('#inputCard', '02_数据输入区.png');

  // 载入示例并截取方法推荐 / 指标 / 图表 / 评审 / 规则
  await evaluate(`document.querySelector('#sampleList .sample-item[data-id="tiny"]').click()`);
  await sleep(1000);
  console.log('截取分析结果：');
  await shotElement('#methodCard', '04_统计检验自动推荐.png');
  await shotElement('#metricsCard', '05_核心统计结果.png');
  await shotElement('#chartSection', '06_数据可视化.png');
  await shotElement('#reviewArea', '07_智能可信度评审.png', 10);
  await shotElement('#ruleSection', '08_规则推理依据.png');

  // 报告区（展开预览高度）
  await evaluate(`(function(){
    var p=document.querySelector('.report-preview'); if(p){p.style.maxHeight='none';p.style.overflow='visible';}
  })()`);
  await sleep(300);
  await shotElement('#reportSection', '09_报告导出.png', 0);

  // CSV 上传：真实设置文件输入
  console.log('CSV 上传流程（真实文件输入）：');
  await evaluate(`document.querySelector('.tab[data-tab="csv"]').click()`);
  await sleep(300);
  const doc = await send('DOM.getDocument', { depth: -1 });
  const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#fileInput' });
  await send('DOM.setFileInputFiles', { files: [COUNT_CSV], nodeId: node.nodeId });
  await sleep(1200);
  const hasPreview = await evaluate('!document.getElementById("csvPreview").classList.contains("hidden")');
  console.log('  CSV 预览已生成：' + hasPreview);
  await shotElement('#pane-csv', '03_CSV上传与预览.png');

  // 真实点击"载入并分析"，验证 CSV 数据能跑通
  await evaluate(`document.getElementById('btnLoadCsv').click()`);
  await sleep(1200);
  const csvVerdict = await evaluate(`document.querySelector('.verdict-label') ? document.querySelector('.verdict-label').textContent : ''`);
  const csvMethod = await evaluate(`document.querySelector('.method-name') ? document.querySelector('.method-name').textContent : ''`);
  console.log('  CSV 分析结果：' + csvMethod + ' / ' + csvVerdict);

  // 移动端
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(900);
  for (let i = 0; i < 3; i++) {
    await evaluate(`window.scrollBy(0,300)`);
    await sleep(120);
  }
  await evaluate(`window.scrollTo(0,0)`);
  await sleep(400);
  const m = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, '10_移动端适配.png'), Buffer.from(m.data, 'base64'));
  console.log('  ✓ 10_移动端适配.png');

  const summary = { csvPreview: hasPreview, csvMethod, csvVerdict, at: new Date().toISOString() };
  fs.writeFileSync(path.join(__dirname, 'screenshot_meta.json'), JSON.stringify(summary, null, 1), 'utf8');

  try { ws.close(); } catch (e) { }
  try { browser.kill(); } catch (e) { }
  setTimeout(() => process.exit(0), 500);
})().catch(e => {
  console.error('截图失败：', e.message);
  try { ws && ws.close(); } catch (er) { }
  try { browser && browser.kill(); } catch (er) { }
  process.exit(1);
});
