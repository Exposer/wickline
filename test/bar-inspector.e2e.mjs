// Press-and-hold candle readout with real Electron mouse input, offline. Run: node test/bar-inspector.e2e.mjs.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(import.meta.url);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (!process.versions.electron) {
  const { createRequire } = await import('node:module');
  const { spawn } = await import('node:child_process');
  const { startServer } = await import('../server.mjs');
  const electron = process.env.WICKLINE_TEST_ELECTRON || createRequire(import.meta.url)('electron');
  const profile = mkdtempSync(path.join(os.tmpdir(), 'wickline-bar-inspector-'));
  const { server, port } = await startServer({ port: 0, host: '127.0.0.1' });
  try {
    const env = { ...process.env, WICKLINE_INSPECT_PROFILE: profile, WICKLINE_INSPECT_ORIGIN: `http://127.0.0.1:${port}` };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const code = await new Promise((resolve, reject) => {
      const child = spawn(electron, [file], { windowsHide: true, stdio: 'inherit', env });
      const timer = setTimeout(() => { child.kill(); reject(new Error('Bar inspector UI checks timed out')); }, 90000);
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('exit', (code) => { clearTimeout(timer); resolve(code); });
    });
    assert.equal(code, 0, 'Bar inspector UI checks failed');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    server.closeAllConnections();
    server.close();
  }
} else {
  const { app, BrowserWindow, session } = await import('electron');
  app.setPath('userData', process.env.WICKLINE_INSPECT_PROFILE);
  app.commandLine.appendSwitch('lang', 'en-US');
  app.on('window-all-closed', () => {});
  app.whenReady().then(async () => {
    const origin = process.env.WICKLINE_INSPECT_ORIGIN;
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const u = new URL(details.url);
      callback({ cancel: u.origin !== origin || (u.pathname.startsWith('/api/') && u.pathname !== '/api/health') });
    });
    const win = new BrowserWindow({ width: 1600, height: 900, show: false,
      webPreferences: { backgroundThrottling: false, offscreen: true } });
    const run = (code) => win.webContents.executeJavaScript(code);
    const errors = [];
    win.webContents.on('console-message', (e) => {
      if (e.level === 'error' && !/Failed to load resource|ERR_ABORTED/.test(e.message)) errors.push(e.message);
    });
    let passed = 0;
    const check = (name, ok) => { assert.equal(ok, true, name); console.log(`  ok ${name}`); passed++; };
    const mouse = (type, x, y, held) => win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y),
      button: 'left', clickCount: 1, modifiers: held ? ['leftButtonDown'] : [] });
    const key = async (keyCode) => {
      for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode });
      await wait(80);
    };
    const shot = async (name) => {
      if (!process.env.WICKLINE_INSPECT_SHOTS) return;
      mkdirSync(process.env.WICKLINE_INSPECT_SHOTS, { recursive: true });
      await wait(150);
      writeFileSync(path.join(process.env.WICKLINE_INSPECT_SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    };
    const fixture = `(() => {
      for (const v of window.__wickline.views()) {
        v.loadGen++; v.feed?.close(); v.feed = {close(){},canLoadMore:false};
        v.bars = Array.from({length:200}, (_,i) => { const o = 100 + i + Math.sin(i) * 3, c = 100 + i + Math.cos(i) * 3;
          return {time:1700000000+i*86400,open:+o.toFixed(2),high:+(Math.max(o,c)+2).toFixed(2),low:+(Math.min(o,c)-2).toFixed(2),close:+c.toFixed(2),volume:1000}; });
        v.meta = {precision:2,tzOffset:0}; v.drawings.setContext(v.state.symbol,v.tf.sec);
        v.renderAll(true); v.showError(null); v.q('.overlay.loading').hidden = true;
      }
      window.v = window.__wickline.views()[0];
    })()`;
    // What the page shows, and the candle under a client x computed independently from the bars.
    const probe = () => run(`(() => {
      const box = v.el.querySelector('.bar-inspect'), r = v.chartEl.getBoundingClientRect(), range = v.chart.timeScale().getVisibleLogicalRange();
      const pane = v.chart.panes()[0].getHTMLElement().getBoundingClientRect();
      return { visible: !!(box && !box.hidden), values: box && !box.hidden ? [...box.querySelectorAll('b')].map(b => b.textContent) : null,
        labels: box ? [...box.querySelectorAll('span')].map(s => s.textContent) : null,
        box: box && !box.hidden ? box.getBoundingClientRect().toJSON() : null, from: range.from, to: range.to,
        chart: { left: r.left + v.chart.priceScale('left').width(), top: pane.top, width: v.chart.timeScale().width(), height: pane.height },
        inspecting: v.chartEl.classList.contains('bar-inspecting'), selected: v.drawings.selected?.id ?? null };
    })()`);
    const expected = (clientX) => run(`(() => {
      const x = ${clientX} - v.chartEl.getBoundingClientRect().left - v.chart.priceScale('left').width();
      const i = Math.max(0, Math.min(v.bars.length - 1, Math.round(v.chart.timeScale().coordinateToLogical(x))));
      const b = v.bars[i], f = (n) => v.formatPrice(n), d = b.close - b.open, s = d >= 0 ? '+' : '';
      return { i, values: [f(b.open), f(b.high), f(b.low), f(b.close), s + f(d) + ' (' + s + (d / b.open * 100).toFixed(2) + '%)'] };
    })()`);
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    try {
      await win.loadURL(`${origin}/?e2e#s=YAHOO:AAPL&tf=1D`);
      for (let i = 0; i < 100 && !await run(`!!window.__wickline?.views().length`); i++) await wait(30);
      await run(fixture);
      await wait(300);
      let p = await probe();
      const x0 = p.chart.left + p.chart.width * 0.45, y0 = p.chart.top + p.chart.height * 0.55;

      mouse('mouseMove', x0, y0); await wait(60);
      const start = await probe();
      mouse('mouseDown', x0, y0, true);
      for (let k = 1; k <= 6; k++) { mouse('mouseMove', x0 + k * 25, y0, true); await wait(16); }
      await wait(700);
      p = await probe();
      mouse('mouseUp', x0 + 150, y0); await wait(150);
      check('a quick drag still pans and shows no readout', !p.visible && Math.abs(p.from - start.from) > 1);

      await run(`v.drawings.setTool('hline'); v.drawings.handleClick({point:{x:120,y:40}}); v.drawings.setTool('cursor'); v.drawings.select(v.drawings.items[0].id)`);
      const selected = (await probe()).selected;
      mouse('mouseMove', x0, y0); await wait(80);
      const held = await probe();
      mouse('mouseDown', x0, y0, true);
      await wait(250);
      check('nothing appears before the hold time', !(await probe()).visible);
      await wait(450);
      p = await probe();
      const e0 = await expected(x0);
      check('holding still shows the candle under the pointer', p.visible && p.inspecting && same(p.values, e0.values));
      check('labels are the translated price names', same(p.labels, ['Open', 'High', 'Low', 'Close', 'Change']));
      await shot('hold');

      const x1 = x0 + 160, y1 = y0 - 60;
      for (let k = 1; k <= 8; k++) { mouse('mouseMove', x0 + (x1 - x0) * k / 8, y0 + (y1 - y0) * k / 8, true); await wait(20); }
      await wait(120);
      p = await probe();
      const e1 = await expected(x1);
      check('moving while held reads another candle', p.visible && e1.i !== e0.i && same(p.values, e1.values));
      check('the chart does not pan while held', Math.abs(p.from - held.from) < 1e-6 && Math.abs(p.to - held.to) < 1e-6);
      await shot('move');

      const x2 = p.chart.left + p.chart.width - 10;
      mouse('mouseMove', x2, y1, true); await wait(150);
      p = await probe();
      check('near the right edge the box flips and stays inside the chart', p.visible
        && p.box.right <= p.chart.left + p.chart.width + 1 && p.box.left >= p.chart.left && p.box.right < x2);

      mouse('mouseUp', x2, y1); await wait(200);
      p = await probe();
      check('release hides it without panning', !p.visible && !p.inspecting && Math.abs(p.from - held.from) < 1e-6);

      // Released where it was pressed, a long press must still not act as a click on empty chart space.
      mouse('mouseMove', x0, y0); await wait(60);
      mouse('mouseDown', x0, y0, true); await wait(700);
      const stationary = (await probe()).visible;
      mouse('mouseUp', x0, y0); await wait(200);
      p = await probe();
      check('a stationary release is not a click: the selected drawing stays selected',
        stationary && !p.visible && selected !== null && p.selected === selected);

      mouse('mouseMove', x0, y0); await wait(60);
      mouse('mouseDown', x0, y0, true); await wait(700);
      const shown = (await probe()).visible;
      await key('Escape');
      check('Escape ends the readout while the button is held', shown && !(await probe()).visible);
      mouse('mouseUp', x0, y0); await wait(150);

      await run(`v.drawings.setTool('trend')`);
      mouse('mouseMove', x0, y0); await wait(60);
      mouse('mouseDown', x0, y0, true); await wait(700);
      check('a drawing tool keeps the press for drawing', !(await probe()).visible);
      mouse('mouseUp', x0, y0); await wait(100);
      await run(`v.drawings.cancel(); v.drawings.setTool('cursor')`);

      assert.deepEqual(errors, [], 'no application console errors');
      console.log(`bar inspector UI: ${passed} checks passed`);
      win.destroy();
      app.exit(0);
    } catch (e) {
      console.error(e);
      await shot('failure');
      win.destroy();
      app.exit(1);
    }
  }).catch((error) => { console.error(error); app.exit(1); });
}
