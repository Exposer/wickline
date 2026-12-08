// Formula charts (issue #69) in the real app, offline: typing GC=F/SI=F in the search, the chart of
// the computed candles, a live trade of one symbol moving the last candle, the watchlist, an alert,
// indicators, drawings, a replay, a backtest, editing the formula from the title, bad input, a reload.
// Yahoo is answered by a stub server in front of the app's own. Run: npm run test:e2e:formula
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(import.meta.url);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const DAY = 86400;

// 300 weekday candles ending Fri 20 Nov 2026; silver has no candle on one of the days.
const DAYS = (() => {
  const end = Date.UTC(2026, 10, 20) / 1000, out = [];
  for (let t = end; out.length < 300; t -= DAY) { const wd = new Date(t * 1000).getUTCDay(); if (wd !== 0 && wd !== 6) out.unshift(t); }
  return out;
})();
const MISSING = DAYS[150];
const PRICE = {
  'GC=F': (i) => 2000 + i + Math.sin(i) * 20,
  'SI=F': (i) => 25 + Math.cos(i) * 2,
};
function candles(symbol) {
  const f = PRICE[symbol];
  return DAYS.map((time, i) => {
    if (symbol === 'SI=F' && time === MISSING) return null;
    const o = +f(i - 0.5).toFixed(3), c = +f(i).toFixed(3);
    const pad = symbol === 'SI=F' ? 0.4 : 15;
    return { time, utcTime: time + 14.5 * 3600, open: o, high: +(Math.max(o, c) + pad).toFixed(3), low: +(Math.min(o, c) - pad).toFixed(3), close: c, volume: 1000 };
  }).filter(Boolean);
}

if (!process.versions.electron) {
  const http = await import('node:http');
  const { createRequire } = await import('node:module');
  const { spawn } = await import('node:child_process');
  const { startServer } = await import('../server.mjs');
  const electron = process.env.WICKLINE_TEST_ELECTRON || createRequire(import.meta.url)('electron');
  const profile = mkdtempSync(path.join(os.tmpdir(), 'wickline-formula-'));
  const { server, port } = await startServer({ port: 0, host: '127.0.0.1' });
  // The stub: Yahoo's chart, quotes, search and live stream; everything else goes to the app's server.
  const streams = new Set();
  const json = (res, body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const stub = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const p = u.searchParams;
    if (u.pathname === '/api/health') return json(res, { app: 'wickline', version: '0.0.0', features: ['yahoo', 'stream'] });
    if (u.pathname === '/api/yahoo/chart') {
      const sym = p.get('symbol');
      if (!PRICE[sym] || p.get('tf') !== '1D') return json(res, { error: 'No data' }, 404);
      const bars = candles(sym);
      const meta = { symbol: sym, name: sym === 'GC=F' ? 'Gold Dec 26' : 'Silver Dec 26', exchange: 'CMX', currency: 'USD', tzOffset: -5 * 3600, precision: 2 };
      return json(res, { meta, bars: p.get('live') ? bars.slice(-3) : bars });
    }
    if (u.pathname === '/api/yahoo/quotes') {
      const rows = (p.get('symbols') || '').split(',').filter((s) => PRICE[s]).map((s) => {
        const price = +PRICE[s](299).toFixed(3), prevClose = +PRICE[s](298).toFixed(3);
        return { symbol: s, name: s, price, prevClose, change: ((price - prevClose) / prevClose) * 100, precision: 3 };
      });
      return json(res, rows);
    }
    if (u.pathname === '/api/yahoo/search') return json(res, []);
    if (u.pathname === '/api/yahoo/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(':ok\n\n');
      const s = { res, symbols: (p.get('symbols') || '').split(',') };
      streams.add(s);
      req.on('close', () => streams.delete(s));
      return;
    }
    if (u.pathname === '/__tick') {
      const t = { s: p.get('s'), p: Number(p.get('p')), t: Number(p.get('t')), m: 1 };
      let sent = 0;
      for (const s of streams) if (s.symbols.includes(t.s)) { s.res.write(`data: ${JSON.stringify(t)}\n\n`); sent++; }
      return json(res, { sent });
    }
    if (u.pathname.startsWith('/api/')) return json(res, { error: 'offline test' }, 404);
    const fwd = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    fwd.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(fwd);
  });
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  try {
    const env = { ...process.env, WICKLINE_FORMULA_PROFILE: profile, WICKLINE_FORMULA_ORIGIN: `http://127.0.0.1:${stub.address().port}` };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const code = await new Promise((resolve, reject) => {
      const child = spawn(electron, [file], { windowsHide: true, stdio: 'inherit', env });
      const timer = setTimeout(() => { child.kill(); reject(new Error('Formula UI checks timed out')); }, 120000);
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('exit', (code) => { clearTimeout(timer); resolve(code); });
    });
    assert.equal(code, 0, 'Formula UI checks failed');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    for (const s of streams) s.res.end();
    stub.closeAllConnections();
    stub.close();
    server.closeAllConnections();
    server.close();
  }
} else {
  const { app, BrowserWindow, session } = await import('electron');
  app.setPath('userData', process.env.WICKLINE_FORMULA_PROFILE);
  app.commandLine.appendSwitch('lang', 'en-US');
  app.on('window-all-closed', () => {});
  app.whenReady().then(async () => {
    const origin = process.env.WICKLINE_FORMULA_ORIGIN;
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: new URL(details.url).origin !== origin });
    });
    const win = new BrowserWindow({ width: 1400, height: 850, show: false, webPreferences: { backgroundThrottling: false } });
    const run = (code) => win.webContents.executeJavaScript(code);
    const errors = [];
    win.webContents.on('console-message', (e) => {
      if (e.level === 'error' && !/Failed to load resource|ERR_ABORTED|ERR_BLOCKED/.test(e.message)) errors.push(e.message);
    });
    let passed = 0;
    const check = (name, ok, detail = '') => { assert.equal(ok, true, `${name}${detail ? ` - ${detail}` : ''}`); console.log(`  ok ${name}`); passed++; };
    const until = async (code, ms = 5000) => {
      for (let t = 0; t < ms; t += 40) { if (await run(code)) return true; await wait(40); }
      return false;
    };
    const mouse = (type, x, y) => win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y),
      button: 'left', clickCount: 1, modifiers: type === 'mouseDown' ? ['leftButtonDown'] : [] });
    const click = async (selector) => {
      const p = await run(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + Math.min(r.width / 2, 30), y: r.y + r.height / 2 }; })()`);
      win.webContents.focus();
      mouse('mouseDown', p.x, p.y); mouse('mouseUp', p.x, p.y);
      await wait(100);
    };
    const key = async (keyCode) => {
      win.webContents.focus();
      for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode });
      await wait(100);
    };
    const type = async (text) => {
      await run(`(() => { const i = document.querySelector('#search-input'); i.focus(); i.select(); })()`);
      win.webContents.insertText(text);
      await wait(250);
    };
    const tick = (s, p, t) => fetch(`${origin}/__tick?s=${encodeURIComponent(s)}&p=${p}&t=${t}`).then((r) => r.json());
    const shot = async (name) => {
      if (!process.env.WICKLINE_FORMULA_SHOTS) return;
      mkdirSync(process.env.WICKLINE_FORMULA_SHOTS, { recursive: true });
      await wait(150);
      writeFileSync(path.join(process.env.WICKLINE_FORMULA_SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    };
    const FULL = 'FORMULA:GC=F/SI=F';
    const gold = candles('GC=F'), silver = new Map(candles('SI=F').map((b) => [b.time, b]));
    const NATIVE = `window.__native = 0; window.alert = window.confirm = window.prompt = () => { window.__native++; }; 0`;
    const view = `window.__wickline.views()[0]`;
    const loaded = (n) => until(`(() => { const v = ${view}; return v.state.symbol === ${JSON.stringify(FULL)} && v.bars.length === ${n} && v.q('.overlay.loading').hidden; })()`, 8000);
    try {
      await win.loadURL(`${origin}/?e2e#s=YAHOO:GC=F&tf=1D`);
      if (!await until(`!!window.__wickline?.views().length`, 8000)) throw new Error('The app did not start');
      await run(NATIVE);
      await until(`${view}.bars.length === 300`, 8000);

      // 1. The search offers the formula on top; Enter charts it.
      await click('#symbol-btn');
      await until(`!document.querySelector('#search-modal').hidden`);
      check('the search footer explains formulas', await run(`!!document.querySelector('.search-foot-formula')?.textContent.includes('GC=F/SI=F')`));
      await type('GC=F/SI=F');
      check('"Chart formula" is the top search result', await until(`(() => {
        const r = document.querySelector('#search-results .sr-row');
        return !!r && r.classList.contains('sr-formula') && r.textContent.includes('Chart formula') && r.textContent.includes('GC=F/SI=F') && r.textContent.includes('2 symbols');
      })()`));
      await key('Enter');
      check('picking it opens the formula chart', await loaded(299), JSON.stringify(await run(`[${view}.state.symbol, ${view}.bars.length]`)));
      check('the search closes', await run(`document.querySelector('#search-modal').hidden`));

      // 2. The title and legend show the formula; the candles are the formula's, valid, no volume.
      check('the title and legend show the formula', await run(`(() => {
        const v = ${view};
        return v.q('.lg-name').textContent === 'GC=F/SI=F' && v.q('.lg-meta').textContent.includes('Formula')
          && document.querySelector('#symbol-btn').textContent.includes('GC=F/SI=F');
      })()`), await run(`[${view}.q('.lg-name').textContent, ${view}.q('.lg-meta').textContent, document.querySelector('#symbol-btn').textContent]`));
      const bars = await run(`${view}.bars.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume || 0])`);
      const want = gold.filter((b) => silver.has(b.time));
      check('bars are the inner join of both symbols (the day silver misses is left out)', bars.length === want.length && !bars.some((b) => b[0] === MISSING));
      check('open and close are gold / silver', bars.every((b, i) => Math.abs(b[1] - want[i].open / silver.get(want[i].time).open) < 1e-9
        && Math.abs(b[4] - want[i].close / silver.get(want[i].time).close) < 1e-9));
      check('high and low hold every combination: gold high / silver low and gold low / silver high', bars.every((b, i) => {
        const g = want[i], s = silver.get(g.time);
        return Math.abs(b[2] - g.high / s.low) < 1e-9 && Math.abs(b[3] - g.low / s.high) < 1e-9 && b[2] >= Math.max(b[1], b[4]) && b[3] <= Math.min(b[1], b[4]);
      }));
      check('no volume', bars.every((b) => b[5] === 0));
      check('the source line names the formula', await run(`document.querySelector('#source')?.textContent.includes('Formula')`));
      await shot('formula');

      // 3. Live: a gold trade through the stream moves the last candle; a polled silver bar too.
      const last = bars.at(-1);
      const lastSilver = silver.get(last[0]);
      const t = (last[0] + 5 * 3600 + 15 * 3600) * 1000; // 15:00 New York on the last day
      for (let i = 0; i < 50 && (await tick('GC=F', 2300, t)).sent === 0; i++) await wait(100);
      check('a gold trade recomputes the last candle', await until(`Math.abs(${view}.lastBar.close - ${2300 / lastSilver.close}) < 1e-9 && ${view}.bars.length === 299`),
        JSON.stringify(await run(`${view}.lastBar`)));
      check('…and its high takes the trade', await run(`${view}.lastBar.high >= ${2300 / lastSilver.low} - 1e-9`));
      await run(`${view}.feed.onLegBars(1, [{ ...${JSON.stringify(lastSilver)}, close: 20, low: 19.5 }]); ${view}.flush?.()`);
      check('a polled silver bar recomputes it too', await until(`Math.abs(${view}.lastBar.close - 115) < 1e-9`));
      await tick('GC=F', 2310, t + DAY * 3 * 1000); // Monday: silver has no bar yet
      await wait(300);
      check('a new day on one symbol only waits for the other', await run(`${view}.bars.length === 299`));

      // 4. Indicators and drawings on the formula.
      await run(`${view}.addIndicator('sma')`);
      check('an indicator runs on the formula\'s candles', await until(`(() => {
        const e = [...${view}.live.values()].find((x) => x.inst.type === 'sma');
        return !!e && e.series.some(({ api }) => api.data().filter((p) => Number.isFinite(p.value)).length > 200);
      })()`));
      await run(`${view}.drawings.setTool('hray')`);
      const p = await run(`(() => {
        const v = ${view}, r = v.chartEl.getBoundingClientRect(), pane = v.chart.panes()[0].getHTMLElement().getBoundingClientRect();
        return { x: r.left + v.chart.priceScale('left').width() + v.chart.timeScale().logicalToCoordinate(v.bars.length - 20), y: pane.top + pane.height * 0.4 };
      })()`);
      mouse('mouseMove', p.x, p.y); await wait(60);
      mouse('mouseDown', p.x, p.y); await wait(40);
      mouse('mouseUp', p.x, p.y); await wait(200);
      await run(`${view}.drawings.setTool('cursor')`);
      check('a drawing is placed on the formula chart', await run(`${view}.drawings.items.some((d) => d.type === 'hray')`));

      // 5. Watchlist: added through the search like any symbol, priced from both symbols' quotes.
      await run(`document.querySelector('#wl-add').click()`);
      await until(`!document.querySelector('#search-modal').hidden`);
      await type('GC=F/SI=F');
      await until(`document.querySelector('#search-results .sr-row')?.classList.contains('sr-formula')`);
      await key('Enter');
      // gold: its quote, or the last streamed trade (a newer price than the poll's); silver: its quote
      const siQuote = +PRICE['SI=F'](299).toFixed(3), goldNow = [+PRICE['GC=F'](299).toFixed(3), 2300, 2310];
      check('the watchlist row shows the formula and its price', await until(`(() => {
        const r = document.querySelector('#wl-rows .wl-row[data-sym="${FULL}"]');
        return !!r && r.querySelector('.wl-sym b').textContent === 'GC=F/SI=F' && r.querySelector('.wl-price').textContent !== '—';
      })()`, 6000), await run(`JSON.stringify({ row: document.querySelector('#wl-rows .wl-row[data-sym="${FULL}"]')?.outerHTML || 'no row', toast: document.querySelector('#toast')?.textContent, open: !document.querySelector('#search-modal').hidden, title: document.querySelector('.search-title')?.textContent, val: document.querySelector('#search-input').value, res: document.querySelector('#search-results').innerText.slice(0, 300), wl: localStorage.getItem('wickline.watchlist')?.slice(-200) })`));
      check('…computed from the legs', await run(`(() => {
        const s = document.querySelector('#wl-rows .wl-row[data-sym="${FULL}"] .wl-price').textContent.replace(/[^0-9.]/g, '');
        return ${JSON.stringify(goldNow.map((g) => g / siQuote))}.some((x) => Math.abs(Number(s) - x) < 0.01);
      })()`), await run(`document.querySelector('#wl-rows .wl-row[data-sym="${FULL}"] .wl-price').textContent`));

      // 6. An alert on the formula fires from the legs' live prices.
      await click('#alert-btn');
      await until(`!document.querySelector('#alert-modal').hidden`);
      check('the alert dialog names the formula', await run(`document.querySelector('#al-symbol').textContent === 'GC=F/SI=F'`));
      await run(`document.querySelector('#al-cond').value = 'up'; document.querySelector('#al-price').value = '200'; document.querySelector('#alert-form').requestSubmit()`);
      check('the alert is saved for the formula', await until(`JSON.parse(localStorage.getItem('wickline.alerts') || '[]').some((a) => a.symbol === '${FULL}' && a.active)`));
      await wait(500);
      for (let i = 0; i < 20; i++) {
        await tick('SI=F', 20, t + 7200 * 1000);
        await tick('GC=F', 4100 + i, t + 7200 * 1000 + i);
        if (await run(`JSON.parse(localStorage.getItem('wickline.alerts') || '[]').some((a) => a.symbol === '${FULL}' && !a.active)`)) break;
        await wait(200);
      }
      check('it triggers when the formula crosses (4100/20 > 200)', await run(`JSON.parse(localStorage.getItem('wickline.alerts') || '[]').some((a) => a.symbol === '${FULL}' && !a.active)`)
        && await run(`!!document.querySelector('#alert-toasts .alert-toast')?.textContent.includes('GC=F/SI=F')`));

      // 7. Replay and a backtest run on the computed candles.
      await run(`${view}.startReplay(150)`);
      check('a replay starts on the formula', await until(`${view}.bars.length === 151 && !!${view}.replay`));
      await run(`${view}.replayStep(); ${view}.flush?.()`);
      check('a replay steps', await run(`${view}.bars.length === 152`));
      await run(`${view}.stopReplay()`);
      check('the replay ends with every candle back', await until(`!${view}.replay && ${view}.bars.length >= 299`));
      await run(`(async () => {
        const { scriptStore, TEMPLATES } = await import('/js/scripts.js');
        ${view}.addScript(scriptStore.save({ name: 'Formula strategy', code: TEMPLATES.find((x) => x.code.includes("strategy('")).code }));
      })()`);
      check('a strategy backtests on the formula candles', await until(`(() => {
        const e = [...${view}.live.values()].find((x) => x.report);
        return !!e && Array.isArray(e.report.trades) && e.report.trades.length > 0;
      })()`, 10000), JSON.stringify(await run(`[...${view}.live.values()].map((e) => [e.inst.type || e.inst.scriptId, !!e.report, e.report?.trades?.length])`)));
      const rangeBars = await run(`(async () => {
        const { loadRangeBars } = await import('/js/range-test.js');
        const v = ${view};
        const b = await loadRangeBars(v.state.symbol, v.tf, v.bars[100].time, v.bars[200].time);
        return b.length;
      })()`);
      check('a date-range backtest gets the formula\'s candles', rangeBars === 101, String(rangeBars));

      // 8. Editing: the title opens the search with the formula; bad input is refused in the app.
      await click('#symbol-btn');
      check('clicking the title opens the search with the formula to edit', await until(`!document.querySelector('#search-modal').hidden && document.querySelector('#search-input').value === 'YAHOO:GC=F/YAHOO:SI=F'`),
        await run(`document.querySelector('#search-input').value`));
      await type('GC=F/(SI=F');
      check('bad input shows an in-app error row', await until(`(() => {
        const r = document.querySelector('#search-results .sr-row');
        return !!r && r.classList.contains('sr-formula-error') && r.getAttribute('role') === 'alert' && /bracket/i.test(r.textContent);
      })()`), await run(`document.querySelector('#search-results')?.innerText`));
      await key('Enter');
      check('Enter on it changes nothing', await run(`${view}.state.symbol === '${FULL}' && !document.querySelector('#search-modal').hidden`));
      await type('(GC=F + SI=F)/2');
      await until(`document.querySelector('#search-results .sr-row')?.classList.contains('sr-formula')`);
      await key('Enter');
      check('an edited formula charts', await until(`${view}.state.symbol === 'FORMULA:(GC=F+SI=F)/2' && ${view}.bars.length === 299 && ${view}.q('.lg-name').textContent === '(GC=F + SI=F)/2'`, 8000),
        JSON.stringify(await run(`[${view}.state.symbol, ${view}.bars.length, ${view}.q('.lg-name').textContent]`)));
      await click('#symbol-btn');
      await until(`!document.querySelector('#search-modal').hidden`);
      await type('GC=F/SI=F');
      await until(`document.querySelector('#search-results .sr-row')?.classList.contains('sr-formula')`);
      await key('Enter');
      await loaded(299);
      check('plain symbols still search as symbols', await (async () => {
        await click('#symbol-btn');
        await type('GC=F');
        const r = await until(`!!document.querySelector('#search-results') && !document.querySelector('#search-results .sr-formula')`);
        await key('Escape');
        return r;
      })());

      // 9. A reload restores the formula chart, its indicator and its drawing.
      const loadedAgain = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
      win.webContents.reload();
      await loadedAgain;
      await until(`!!window.__wickline?.views().length`, 8000);
      await run(NATIVE);
      check('a reload restores the formula chart', await loaded(299), JSON.stringify(await run(`[${view}.state.symbol, ${view}.bars.length]`)));
      check('…with its indicator and drawing', await until(`${view}.state.indicators.some((i) => i.type === 'sma') && ${view}.drawings.items.some((d) => d.type === 'hray')`));
      check('…and the watchlist entry', await until(`!!document.querySelector('#wl-rows .wl-row[data-sym="${FULL}"]')`));
      await shot('reloaded');

      check('no native dialogs', await run(`window.__native === 0`));
      assert.deepEqual(errors, [], 'no application console errors');
      console.log(`formula UI: ${passed} checks passed`);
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
