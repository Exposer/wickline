// Future dates right of the last candle (issue #31) in the real app, offline: the empty time points,
// a drawing placed there with real mouse clicks, live bars moving the points along, replays and the
// setting. Run: node test/future-area.e2e.mjs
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
  const profile = mkdtempSync(path.join(os.tmpdir(), 'wickline-future-area-'));
  const { server, port } = await startServer({ port: 0, host: '127.0.0.1' });
  try {
    const env = { ...process.env, WICKLINE_FUTURE_PROFILE: profile, WICKLINE_FUTURE_ORIGIN: `http://127.0.0.1:${port}` };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const code = await new Promise((resolve, reject) => {
      const child = spawn(electron, [file], { windowsHide: true, stdio: 'inherit', env });
      const timer = setTimeout(() => { child.kill(); reject(new Error('Future area UI checks timed out')); }, 90000);
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('exit', (code) => { clearTimeout(timer); resolve(code); });
    });
    assert.equal(code, 0, 'Future area UI checks failed');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    server.closeAllConnections();
    server.close();
  }
} else {
  const { app, BrowserWindow, session } = await import('electron');
  app.setPath('userData', process.env.WICKLINE_FUTURE_PROFILE);
  app.commandLine.appendSwitch('lang', 'en-US');
  app.on('window-all-closed', () => {});
  app.whenReady().then(async () => {
    const origin = process.env.WICKLINE_FUTURE_ORIGIN;
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const u = new URL(details.url);
      callback({ cancel: u.origin !== origin || (u.pathname.startsWith('/api/') && u.pathname !== '/api/health') });
    });
    const win = new BrowserWindow({ width: 1400, height: 850, show: false,
      webPreferences: { backgroundThrottling: false, offscreen: true } });
    const run = (code) => win.webContents.executeJavaScript(code);
    const errors = [];
    win.webContents.on('console-message', (e) => {
      if (e.level === 'error' && !/Failed to load resource|ERR_ABORTED/.test(e.message)) errors.push(e.message);
    });
    let passed = 0;
    const check = (name, ok) => { assert.equal(ok, true, name); console.log(`  ok ${name}`); passed++; };
    const mouse = (type, x, y) => win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y),
      button: 'left', clickCount: 1, modifiers: type === 'mouseDown' ? ['leftButtonDown'] : [] });
    const shot = async (name) => {
      if (!process.env.WICKLINE_FUTURE_SHOTS) return;
      mkdirSync(process.env.WICKLINE_FUTURE_SHOTS, { recursive: true });
      await wait(150);
      writeFileSync(path.join(process.env.WICKLINE_FUTURE_SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    };
    // 200 weekday candles (a stock: no Saturdays or Sundays), the last on Friday 20 Nov 2026.
    const fixture = `(() => {
      const DAY = 86400, end = Date.UTC(2026, 10, 20) / 1000, days = [];
      for (let t = end; days.length < 200; t -= DAY) { const wd = new Date(t * 1000).getUTCDay(); if (wd !== 0 && wd !== 6) days.unshift(t); }
      for (const v of window.__wickline.views()) {
        v.loadGen++; v.feed?.close(); v.feed = {close(){},canLoadMore:false};
        v.load = () => {}; // the replay below must not go online
        v.bars = days.map((time, i) => { const o = 100 + i * 0.3 + Math.sin(i) * 3, c = 100 + i * 0.3 + Math.cos(i) * 3;
          return {time,open:+o.toFixed(2),high:+(Math.max(o,c)+2).toFixed(2),low:+(Math.min(o,c)-2).toFixed(2),close:+c.toFixed(2),volume:1000}; });
        v.meta = {precision:2,tzOffset:0}; v.drawings.setContext(v.state.symbol,v.tf.sec);
        v.renderAll(true); v.showError(null); v.q('.overlay.loading').hidden = true;
      }
      window.v = window.__wickline.views()[0];
      window.calls = { setData: 0, update: 0 };
      const s = v.futureSeries, sd = s.setData.bind(s), up = s.update.bind(s);
      s.setData = (d) => { calls.setData++; return sd(d); };
      s.update = (d) => { calls.update++; return up(d); };
    })()`;
    const state = () => run(`(() => {
      const ts = v.chart.timeScale(), n = v.bars.length, r = ts.getVisibleLogicalRange();
      const timeAt = (l) => ts.coordinateToTime(ts.logicalToCoordinate(l));
      const wd = (t) => new Date(t * 1000).getUTCDay();
      return { n, future: v.future.slice(), mainLen: v.main.data().length,
        // no time point past the future ones (a series' data() leaves empty points out, so read the axis)
        futureLen: v.future.length && timeAt(n + v.future.length) !== null ? -1 : v.future.length,
        futureValues: v.futureSeries.data().some((p) => 'value' in p), lastTime: v.bars[n - 1]?.time,
        axis: Array.from({ length: v.future.length }, (_, k) => timeAt(n + k)), weekend: v.future.some((t) => wd(t) === 0 || wd(t) === 6),
        to: r.to, indicatorsWithin: [...v.live.values()].every((e) => e.series.every(({ api }) => api.data().length <= n)),
        drawings: v.drawings.items.map((d) => ({ type: d.type, time: d.p1.time })), calls: { ...calls } };
    })()`);
    const clientAt = (l) => run(`(() => {
      const r = v.chartEl.getBoundingClientRect(), pane = v.chart.panes()[0].getHTMLElement().getBoundingClientRect();
      return { x: r.left + v.chart.priceScale('left').width() + v.chart.timeScale().logicalToCoordinate(${l}), y: pane.top + pane.height * 0.4 };
    })()`);
    const ready = async () => {
      for (let i = 0; i < 100 && !await run(`!!window.__wickline?.views().length`); i++) await wait(30);
      await run(fixture);
      await wait(300);
    };
    try {
      await win.loadURL(`${origin}/?e2e#s=YAHOO:AAPL&tf=1D`);
      await ready();
      let s = await state();
      check('10 empty future points by default, the bars untouched', s.n === 200 && s.mainLen === 200 && s.future.length === 10 && s.futureLen === 10);
      check('the future points carry no prices', !s.futureValues);
      check('the time axis has those dates right of the last candle', JSON.stringify(s.axis) === JSON.stringify(s.future));
      check('daily stock future skips weekends (Fri 20 Nov → Mon 23 Nov)', !s.weekend && s.future[0] === Date.UTC(2026, 10, 23) / 1000);
      check('the chart opens with the 10 empty bars in view', Math.abs(s.to - (s.n + 10)) < 0.5);
      check('indicators get only the real bars', s.indicatorsWithin);
      await shot('default');

      // A horizontal ray placed with the mouse on the 3rd empty point.
      await run(`v.drawings.setTool('hray')`);
      const p = await clientAt(s.n + 2);
      mouse('mouseMove', p.x, p.y); await wait(60);
      mouse('mouseDown', p.x, p.y); await wait(40);
      mouse('mouseUp', p.x, p.y); await wait(200);
      await run(`v.drawings.setTool('cursor')`);
      s = await state();
      const placed = s.drawings.at(-1);
      check('a drawing clicked in the future area stores that point\'s exact time', placed?.type === 'hray' && placed.time === s.future[2]);
      await shot('drawn');

      // A tick inside the last candle: nothing happens to the future points.
      const before = s.calls;
      await run(`v.applyTick({ time: v.lastBar.time + 3600, price: v.lastBar.close + 0.5 }); v.flush()`);
      s = await state();
      check('a tick inside the last candle leaves the future points alone', s.calls.setData === before.setData && s.calls.update === before.update && s.future.length === 10);

      // The next candle arrives on the first future point: one point appended, no full reset.
      const old = s.future;
      await run(`v.applyTick({ time: ${old[0]} + 60, price: v.lastBar.close + 1 }); v.flush()`);
      s = await state();
      check('a new candle moves the future along by one bar', s.n === 201 && s.lastTime === old[0] && s.future.length === 10
        && JSON.stringify(s.future.slice(0, 9)) === JSON.stringify(old.slice(1)));
      check('…with one appended point and no setData', s.calls.setData === before.setData && s.calls.update === before.update + 1);
      check('the time axis still labels the new future', JSON.stringify(s.axis) === JSON.stringify(s.future));
      check('the drawing keeps its time and its place', await run(`(() => {
        const d = v.drawings.items.at(-1); return d.p1.time === ${placed.time} && v.drawings.logicalFromTime(d.p1.time) === v.bars.length - 1 + 2;
      })()`));

      // Replay: no future points while replaying, back afterwards.
      await run(`window.all = v.bars.slice(); v.startReplay(150)`);
      s = await state();
      check('a replay shows no future points past its cursor', s.n === 151 && s.future.length === 0 && s.futureLen === 0
        && s.axis.length === 0 && await run(`v.chart.timeScale().coordinateToTime(v.chart.timeScale().logicalToCoordinate(153)) === null`));
      await run(`v.replayStep(); v.flush()`);
      s = await state();
      check('a replay step still adds no future points', s.n === 152 && s.futureLen === 0);
      await run(`v.endReplay(); v.bars = all; v.renderAll(false, true)`);
      s = await state();
      check('after the replay the future points come back', s.n === 201 && s.future.length === 10 && s.futureLen === 10);

      // Setting 0 turns it off.
      await run(`v.futureBars = 0; v.renderAll(false, true)`);
      s = await state();
      check('0 empty bars: no future points', s.future.length === 0 && s.futureLen === 0);
      await run(`v.futureBars = 10; v.renderAll(false, true)`);

      // The settings dialog has the field with its translated label.
      await run(`document.querySelector('#settings-btn').click()`);
      await wait(100);
      check('the settings dialog shows the setting (10)', await run(`(() => {
        const i = document.querySelector('#set-future-bars');
        return !!i && i.value === '10' && i.closest('label').textContent.includes('Future bars') && !document.querySelector('#settings-modal').hidden;
      })()`));
      await run(`document.querySelector('#settings-modal .close').click()`);

      // Reload with 25: the fixture's bars end on Fri 20 Nov again, the drawing comes back on its time.
      await run(`localStorage.setItem('wickline.futureBars', '25')`);
      const loaded = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
      win.webContents.reload();
      await loaded;
      await ready();
      s = await state();
      check('after a reload with 25: 25 future points, 25 bars of margin', s.future.length === 25 && s.futureLen === 25 && Math.abs(s.to - (s.n + 25)) < 0.5);
      check('after a reload the drawing is still on its time and its point', await run(`(() => {
        const d = v.drawings.items.find((x) => x.type === 'hray'); return !!d && d.p1.time === ${placed.time}
          && v.drawings.logicalFromTime(d.p1.time) === v.bars.length - 1 + 3 && v.future[2] === d.p1.time;
      })()`));
      await shot('reloaded');

      assert.deepEqual(errors, [], 'no application console errors');
      console.log(`future area UI: ${passed} checks passed`);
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
