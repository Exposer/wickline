// notify(): worker and page bounds, when a chart emits, and the app's named, rate-limited toasts.
// Real worker, sanitizer, ChartView methods and limiter; only the engine reply and DOM are stand-ins.
import assert from 'node:assert/strict';
import { sanitizeResult } from '../public/js/script-sanitize.js';
import { collectScriptNotices, createNoticeLimiter, noticeMessage, NOTICE_RATE } from '../public/js/script-notices.js';
import { t } from '../public/js/i18n.js';

let count = 0;
const ok = (name, fn) => { fn(); count++; console.log('  ok ' + name); };
let reply;
globalThis.self = { postMessage: (m) => { reply = m; } };
await import('../public/js/script-worker.js');
function run(code, ctx = {}) {
  const data = Object.fromEntries(['time', 'open', 'high', 'low', 'close', 'volume'].map((k) => [k, Float64Array.from([0, 1, 2, 3].map((i) => k === 'time' ? 1700000000 + i * 300 : 100 + i))]));
  self.onmessage({ data: { id: 1, code, data, inputs: {}, ctx: { tfSec: 300, ...ctx } } });
  if (reply.ok) reply.result = sanitizeResult(reply.result, { bars: 4 });
  return reply;
}

ok('notify() reaches the page as plain bounded strings', () => {
  const r = run(`indicator('N',{overlay:true}); notify('test','A local message');`);
  assert.equal(r.ok, true, r.error); assert.deepEqual(r.result.notices, [{ key: 'test', text: 'A local message' }]);
});
ok('worker and page independently bound notice counts and plain strings', () => {
  const r = run(`for(let i=0;i<20;i++)notify('k'.repeat(100),'t'.repeat(300));`);
  assert.equal(r.ok, true); assert.equal(r.result.notices.length, 20);
  assert.equal(r.result.notices[0].key.length, 80); assert.equal(r.result.notices[0].text.length, 200);
  const over = run(`for(let i=0;i<21;i++)notify('k','text');`);
  assert.equal(over.ok, true, 'extra notices are dropped, the script keeps running'); assert.equal(over.result.notices.length, 20);
  const clean = sanitizeResult({ notices: Array(30).fill({ key: 'x'.repeat(100), text: 'y'.repeat(300), extra: {} }) }, { bars: 4 });
  assert.equal(clean.notices.length, 20); assert.deepEqual(clean.notices[0], { key: 'x'.repeat(80), text: 'y'.repeat(200) });
  assert.deepEqual(sanitizeResult({ notices: [{ key: '', text: 'x' }, { key: 'k', text: 1 }, null] }, { bars: 4 }).notices, []);
});
ok('a date-range backtest (noPlots) sends no notices', () => {
  const r = run(`strategy('S'); for(let i=0;i<1000;i++) notify('x','y');`, { noPlots: true });
  assert.equal(r.ok, true, r.error); assert.deepEqual(r.result.notices, []);
});
ok('initial notices and same-bar reruns are suppressed; next live break emits once', () => {
  let state = collectScriptNotices(null, 'A', 1, [{ key: 'initial', text: 'Past' }]); assert.equal(state.pending.length, 0);
  state = collectScriptNotices(state, 'A', 1, [{ key: 'initial', text: 'Past' }, { key: 'new', text: 'Live' }]); assert.equal(state.pending.length, 1);
  state = collectScriptNotices(state, 'A', 1, [{ key: 'new', text: 'Live' }]); assert.equal(state.pending.length, 0);
  state = collectScriptNotices(state, 'A', 2, [{ key: 'new', text: 'New bar' }]); assert.equal(state.pending.length, 1);
});
ok('symbol/TF/settings/source/history/restart scopes and hidden/replay do not replay notices', () => {
  let state = collectScriptNotices(null, 'A', 1, []);
  state = collectScriptNotices(state, 'A', 1, [{ key: 'hidden', text: 'Hidden' }], true); assert.equal(state.pending.length, 0);
  state = collectScriptNotices(state, 'A', 1, [{ key: 'hidden', text: 'Hidden' }]); assert.equal(state.pending.length, 0);
  state = collectScriptNotices(state, 'B', 1, [{ key: 'new', text: 'New scope' }]); assert.equal(state.pending.length, 0);
});
ok('dedupe memory is bounded', () => {
  let state = collectScriptNotices(null, 'A', 1, []);
  for (let i = 0; i < 500; i++) state = collectScriptNotices(state, 'A', i, [{ key: 'x'.repeat(100), text: 'y'.repeat(500) }]);
  assert.equal(state.seen.size, 256); assert.equal(state.pending[0].key.length, 80); assert.equal(state.pending[0].text.length, 200);
});

// --- the toast: named and rate limited -----------------------------------------------------------
ok('the toast names the script and the symbol', () => {
  assert.equal(noticeMessage(t, { script: 'ICT Pro', ticker: 'AAPL', text: 'Asia high broken', more: 0 }), 'ICT Pro · AAPL: Asia high broken');
  assert.equal(noticeMessage(t, { script: 'ICT Pro', ticker: 'AAPL', text: 'Asia high broken', more: 2 }), 'ICT Pro · AAPL: Asia high broken (+2 more)');
});
ok(`one script gets at most ${NOTICE_RATE.perWindow} toasts a minute; held-back notices are counted on the next`, () => {
  let now = 0; const allow = createNoticeLimiter(NOTICE_RATE, () => now);
  const shown = [];
  for (let i = 0; i < 50; i++) { const r = allow('flood'); if (r.show) shown.push(r); now += 100; }
  assert.equal(shown.length, NOTICE_RATE.perWindow);
  assert.ok(shown.every((r) => r.more === 0));
  now = NOTICE_RATE.windowMs + 300; // a minute after those toasts
  assert.deepEqual(allow('flood'), { show: true, more: 50 - NOTICE_RATE.perWindow }); // this one plus 47 held back
  assert.deepEqual(allow('flood'), { show: true, more: 0 });
});
ok('several notices from one run are one toast; other scripts keep their own budget', () => {
  let now = 0; const allow = createNoticeLimiter(NOTICE_RATE, () => now);
  assert.deepEqual(allow('a', 20), { show: true, more: 19 });
  for (let i = 1; i < NOTICE_RATE.perWindow; i++) assert.equal(allow('a').show, true);
  assert.equal(allow('a').show, false);
  assert.deepEqual(allow('b'), { show: true, more: 0 });
});
ok('the limiter remembers a bounded number of scripts', () => {
  let now = 0; const allow = createNoticeLimiter({ perWindow: 1, windowMs: 1000 }, () => now);
  for (let i = 0; i < 1000; i++) allow(`s${i}`);
  assert.equal(allow('s999').show, false); // recent ones are still limited
  assert.equal(allow('s0').show, true); // the oldest were forgotten, not kept forever
});

// --- the chart: one hook call per run, with the entry ---------------------------------------------
globalThis.window = new EventTarget();
const { ChartView } = await import('../public/js/chart-view.js');
const { engine, scriptStore } = await import('../public/js/scripts.js');
const runner = engine(), previousRun = runner.run, previousGet = scriptStore.get;
const main = { attachPrimitive(p) { p.attached({ chart: { timeScale: () => ({}) }, series: {}, requestUpdate() {} }); }, detachPrimitive(p) { p.detached(); }, setData() {} };
const settle = () => new Promise((resolve) => setImmediate(resolve)); // drain then/catch/finally, not a timing sleep
try {
  const v = Object.create(ChartView.prototype), emitted = [];
  const e = { inst: { id: 'legacy', scriptId: 'local', params: {} }, series: [] };
  v.live = new Map([['legacy', e]]); v.state = { symbol: 'SAMPLE', tf: '1h' }; v.meta = { tzOffset: 0 };
  v.bars = [{ time: 1700000000, open: 1, high: 2, low: 0, close: 1, volume: 1 }];
  v.chart = { panes: () => [] }; v.main = main; v.hooks = { onScriptNotices: (view, entry, notices) => emitted.push([view, entry, notices]) };
  v.buildLegend = () => {}; v.updateLegend = () => {};
  const { notices, ...legacy } = sanitizeResult({ meta: { name: 'Legacy', overlay: true } }, { bars: 1 });
  let output = legacy;
  runner.run = () => Promise.resolve(output);
  scriptStore.get = () => ({ code: "indicator('Legacy',{overlay:true});", name: 'Legacy' });
  const rerun = async () => { v.runScript(e, true); await settle(); assert.equal(e.running, false); assert.equal(e.error, null); };
  await rerun(); assert.equal(e.noticeState, null); assert.deepEqual(emitted, []);
  output = { ...legacy, notices: [] }; await rerun(); assert.deepEqual(e.noticeState.pending, []);
  output = { ...legacy, notices: [{ key: 'a', text: 'First' }, { key: 'b', text: 'Second' }] };
  await rerun();
  assert.equal(emitted.length, 1, 'one call for the whole run');
  assert.equal(emitted[0][0], v); assert.equal(emitted[0][1], e); assert.equal(e.name, 'Legacy');
  assert.deepEqual(emitted[0][2], [{ key: 'a', text: 'First' }, { key: 'b', text: 'Second' }]);
  await rerun(); assert.equal(emitted.length, 1);
  output = { ...legacy, notices: 'not an extension' }; await rerun(); assert.equal(e.noticeState, null);
  count++; console.log('  ok real ChartView.runScript keeps notices opt-in, deduped and one call per run');
} finally {
  runner.run = previousRun; scriptStore.get = previousGet;
}
ok('removal and resets forget what was already shown', () => {
  const v = Object.create(ChartView.prototype);
  const e = { def: { overlay: true }, inst: {}, series: [], noticeState: { scope: 'x', seen: new Set(['x']), pending: [] } };
  v.main = main; v.removeEntrySeries(e); assert.equal(e.noticeState, null);
});
// A pending pre-replay worker reply must not emit a stale toast.
try {
  const v = Object.create(ChartView.prototype), emitted = [], pending = [];
  const e = { script: true, inst: { id: 'replay', scriptId: 'local', params: {} }, series: [] };
  v.live = new Map([['replay', e]]); v.state = { symbol: 'SAMPLE', tf: '1h', chartType: 'candles' };
  v.meta = { tzOffset: 0 }; v.dataGen = 1;
  v.bars = [10, 20].map((time) => ({ time, open: 1, high: 2, low: 0, close: 1, volume: 1 }));
  v.chart = { panes: () => [], applyOptions: () => {} }; v.main = main;
  v.compareEntries = new Map(); v.drawings = { setBars: () => {} };
  v.hooks = { onScriptNotices: (_, __, notices) => emitted.push(notices) };
  for (const method of ['buildLegend', 'updateLegend', 'applyPaperMarkers', 'updateQuickTrade', 'updateToLatest']) v[method] = () => {};
  v.resetView = () => assert.fail('replay must retain the current view');
  runner.run = () => new Promise((resolve) => pending.push(resolve));
  scriptStore.get = () => ({ code: "indicator('Replay',{overlay:true});", name: 'Replay' });
  const output = (label) => sanitizeResult({ meta: { name: 'Replay', overlay: true }, notices: [{ key: label, text: label }] }, { bars: 1 });
  v.applyScriptResult(e, output('initial'), [10, 20]);
  e.noticeState = { scope: 'old', seen: new Set(), pending: [] };
  v.runScript(e, true); assert.equal(pending.length, 1);
  v.replay = { idx: 0 }; v.bars = v.bars.slice(0, 1);
  v.renderAll(false, true);
  assert.equal(e.noticeState, null);
  e.lastRun = -Infinity; // allow the coalesced rerun immediately
  pending[0](output('stale')); await settle();
  assert.equal(pending.length, 2); assert.equal(e.noticeState, null);
  pending[1](output('current')); await settle();
  assert.deepEqual(emitted, []); assert.deepEqual(e.noticeState.pending, []);
  count++; console.log('  ok real replay generation drops a pending old run without a toast');
} finally {
  runner.run = previousRun; scriptStore.get = previousGet;
}
console.log(`\n${count} script notice checks passed`);
