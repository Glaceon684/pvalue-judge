/**
 * render_svgs.js — 把 docs/ 下的 SVG 渲染为 PNG 预览，用于人工检查排版
 * 运行： node tests/render_svgs.js
 * 注意：仅用于开发期自查，PNG 输出到 docs/_preview/，不进入交付物。
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9342;
const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const OUT = path.join(DOCS, '_preview');
fs.mkdirSync(OUT, { recursive: true });

const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : fs.readdirSync(DOCS).filter(f => f.endsWith('.svg'));

const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const userDataDir = path.join(os.tmpdir(), 'pvj-svg-' + Date.now());
  const browser = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + userDataDir, 'about:blank'
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 60; i++) {
    try {
      const l = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
      const p = l.find(t => t.type === 'page');
      if (p) { wsUrl = p.webSocketDebuggerUrl; break; }
    } catch (e) { }
    await sleep(300);
  }
  if (!wsUrl) throw new Error('调试端口未就绪');

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map();
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) {
      const p = pend.get(m.id); pend.delete(m.id);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
    }
  };
  const send = (method, params) => new Promise((res, rej) => {
    const i = ++id; pend.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params: params || {} }));
    setTimeout(() => { if (pend.has(i)) { pend.delete(i); rej(new Error('超时 ' + method)); } }, 20000);
  });

  await send('Page.enable');
  for (const f of files) {
    const full = path.join(DOCS, f);
    const svg = fs.readFileSync(full, 'utf8');
    const m = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
    const w = m ? Number(m[1]) : 960;
    const h = m ? Number(m[2]) : 700;
    await send('Emulation.setDeviceMetricsOverride', {
      width: w, height: h, deviceScaleFactor: 1.5, mobile: false
    });
    await send('Page.navigate', { url: 'file:///' + full.replace(/\\/g, '/') });
    await sleep(700);
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const out = path.join(OUT, f.replace(/\.svg$/, '.png'));
    fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
    console.log('  ✓ ' + path.basename(out) + '  (' + w + '×' + h + ')');
  }
  try { ws.close(); } catch (e) { }
  try { browser.kill(); } catch (e) { }
  process.exit(0);
})().catch(e => { console.error('失败：' + e.message); process.exit(1); });
