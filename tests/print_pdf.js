/**
 * print_pdf.js — 验证"打印 / 存为 PDF"功能并生成 PDF 样本
 *
 * 思路：
 *  1. 载入示例并完成分析；
 *  2. 把 window.print 替换为空函数（无头环境下对话框不可交互）；
 *  3. 真实点击 #btnPrint，走与用户完全一致的 printReport() 代码路径；
 *  4. 切换到 print 媒体，用 Page.printToPDF 输出 PDF；
 *  5. 检查页数、页面尺寸，并把打印用 DOM 结构回读校验。
 *
 * 运行： node tests/print_pdf.js
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9336;
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'screenshots');
const PAGE_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');

const userDataDir = path.join(os.tmpdir(), 'pvj-pdf-' + Date.now());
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
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('超时 ' + method)); } }, 40000);
  });
}
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
  return r.result.value;
}

(async function main() {
  browser = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--remote-debugging-port=' + PORT, '--user-data-dir=' + userDataDir, 'about:blank'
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
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: PAGE_URL });
  await sleep(1500);

  // 载入"电商转化率"示例，走完整分析链路
  await evaluate(`(function(){ var el=document.querySelector('#sampleList .sample-item[data-id="ecom"]'); el.click(); })()`);
  await sleep(1500);

  // 屏蔽打印对话框
  await evaluate(`(function(){ window.print = function(){}; window.__printHits = 0; })()`);

  await evaluate(`document.getElementById('btnPrint').click()`);
  await sleep(600);

  const sheetInfo = await evaluate(`(function(){
    var s=document.getElementById('printSheet');
    if(!s) return {exists:false};
    return {
      exists: true,
      h1: s.querySelector('h1') ? s.querySelector('h1').textContent : '',
      h2Count: s.querySelectorAll('h2,h3').length,
      tableCount: s.querySelectorAll('table').length,
      textLen: s.textContent.length,
      h2List: Array.prototype.map.call(s.querySelectorAll('h2,h3'), function(x){return x.textContent;})
    };
  })()`);
  console.log('打印容器：' + (sheetInfo.exists ? '已生成' : '未生成'));
  console.log('  标题：' + sheetInfo.h1);
  console.log('  二级标题 ' + sheetInfo.h2Count + ' 个，表格 ' + sheetInfo.tableCount + ' 个，正文 ' + sheetInfo.textLen + ' 字符');
  console.log('  章节：' + (sheetInfo.h2List || []).join(' | '));

  // 切到打印媒体
  await send('Emulation.setEmulatedMedia', { media: 'print' });
  await sleep(300);

  const pdf = await send('Page.printToPDF', {
    printBackground: true,
    paperWidth: 8.27,   // A4
    paperHeight: 11.69,
    marginTop: 0.63, marginBottom: 0.63, marginLeft: 0.71, marginRight: 0.71,
    displayHeaderFooter: true,
    headerTemplate: '<div style="font-size:8px;color:#888;width:100%;text-align:center;">p 值判官 · A/B 测试分析报告</div>',
    footerTemplate: '<div style="font-size:8px;color:#888;width:100%;text-align:center;">第 <span class="pageNumber"></span> / <span class="totalPages"></span> 页</div>'
  });

  const buf = Buffer.from(pdf.data, 'base64');
  const outFile = path.join(OUT, '11_打印PDF样本.pdf');
  fs.writeFileSync(outFile, buf);

  // 解析 PDF 页数（数 /Type /Page）
  const txt = buf.toString('latin1');
  const pageCount = (txt.match(/\/Type\s*\/Page[^s]/g) || []).length;
  console.log('PDF 已生成：' + path.basename(outFile) + '  ' + Math.round(buf.length / 1024) + ' KB');
  console.log('  A4 纵向，页数约 ' + pageCount + ' 页');

  const result = {
    generatedAt: new Date().toISOString(),
    engine: 'Microsoft Edge headless + CDP Page.printToPDF',
    printSheet: sheetInfo,
    pdf: { file: path.basename(outFile), bytes: buf.length, pages: pageCount, paper: 'A4 portrait' },
    pass: sheetInfo.exists && sheetInfo.h2Count >= 6 && pageCount >= 2
  };
  fs.writeFileSync(path.join(__dirname, 'print_pdf_result.json'), JSON.stringify(result, null, 2), 'utf8');
  console.log(result.pass ? '结果：通过' : '结果：未通过');

  try { ws.close(); } catch (e) { }
  try { browser.kill(); } catch (e) { }
  process.exit(result.pass ? 0 : 1);
})().catch(err => {
  console.error('失败：' + err.message);
  try { browser.kill(); } catch (e) { }
  process.exit(1);
});
