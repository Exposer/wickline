// Community draw-only acceptance, using the real permission-model runner, worker, page sanitizer
// and ChartView mounting method. No browser, native app, network or third-party packages.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { sandboxRun } from '../scripts/community.mjs';
import { cleanRunResult, readRunResult, checkVerdict, validateSubmission, fileHeader, versionGuard } from '../lib/community.mjs';
import { sanitizeResult } from '../public/js/script-sanitize.js';
import { DRAW_LIMITS } from '../public/js/script-drawings-data.js';
import { API_VERSIONS, neededVersion } from '../public/js/script-version.js';

let count = 0;
const test = (name, fn) => { fn(); count++; console.log(`  ok ${name}`); };
const form = validateSubmission({ name: 'Drawing study', description: 'A local drawing boundary fixture.',
  code: "indicator('Drawing study', {overlay:true});", license: '[x]' });
const verdict = (run) => checkVerdict(form, cleanRunResult(run));
const legacy = { ok: true, kind: 'indicator', plots: 0, markers: 0, trades: null };
const extended = { ...legacy, drawings: 1, overlay: true };

test('old plot/marker JSON shapes and verdict summaries are unchanged', () => {
  for (const raw of [legacy, { ...legacy, plots: 2 }, { ...legacy, markers: 3 },
    { ...legacy, kind: 'strategy', trades: 0 }]) assert.deepEqual(cleanRunResult(raw), raw);
  assert.deepEqual(cleanRunResult({ ok: true, kind: 'indicator', plots: 1, markers: 0 }), { ...legacy, plots: 1 });
  assert.equal(verdict({ ...legacy, plots: 2 }).summary, '2 plots');
  assert.equal(verdict({ ...legacy, markers: 3 }).summary, '0 plots, 3 markers');
  assert.equal(verdict({ ...legacy, kind: 'strategy', trades: 0 }).ok, true);
  assert.equal(verdict(legacy).ok, false);
});
test('drawing extension is a bounded count plus strictly boolean mounting metadata', () => {
  for (const drawings of [0, 1, DRAW_LIMITS.objects]) {
    const raw = { ...extended, drawings }; assert.deepEqual(cleanRunResult(raw), raw);
  }
  for (const drawings of [null, undefined, '1', true, -1, 0.5, NaN, Infinity, DRAW_LIMITS.objects + 1, 1e6]) {
    assert.equal(cleanRunResult({ ...extended, drawings }).crashed, true, String(drawings));
  }
  for (const overlay of [null, undefined, 0, 1, 'true', 'false', {}, []]) {
    assert.equal(cleanRunResult({ ...extended, overlay }).crashed, true, String(overlay));
  }
  for (const raw of [{ ...legacy, drawings: 1 }, { ...legacy, overlay: true }]) {
    assert.equal(cleanRunResult(raw).crashed, true);
  }
  assert.deepEqual(cleanRunResult({ ...extended, name: '<b>x</b>', labels: 99, summary: '@all', extra: {} }), extended);
  assert.deepEqual(readRunResult(JSON.stringify(extended)), extended);
  assert.equal(readRunResult(JSON.stringify(extended) + '\n{}').crashed, true);
});
test('extension must be own metadata, not inherited or partial fields', () => {
  assert.deepEqual(cleanRunResult(Object.assign(Object.create({ drawings: 512, overlay: true }), legacy)), legacy);
  assert.equal(cleanRunResult(Object.assign(Object.create({ overlay: true }), legacy, { drawings: 1 })).crashed, true);
  assert.equal(cleanRunResult(Object.assign(Object.create({ drawings: 1 }), legacy, { overlay: true })).crashed, true);
});
test('only mountable drawings contribute to acceptance and summary', () => {
  assert.equal(verdict(extended).ok, true);
  assert.equal(verdict(extended).summary, '0 plots, 1 drawing');
  assert.equal(verdict({ ...extended, drawings: 2 }).summary, '0 plots, 2 drawings');
  const noPane = verdict({ ...extended, overlay: false });
  assert.equal(noPane.ok, false); assert.match(noPane.error, /overlay: true.*plot\(\)/);
  assert.equal(verdict({ ...extended, overlay: false, plots: 1 }).summary, '1 plot, 1 drawing');
  assert.equal(verdict({ ...extended, overlay: false, kind: 'strategy', trades: 0 }).summary, '0 plots, 0 trades on the test data');
  assert.equal(verdict({ ...extended, drawings: 0 }).ok, false);
});

const allDraws = `draw.box(0,high[0],2,low[2]); draw.line(0,close[0],2,close[2]);
  draw.text(2,close[2],{text:'Session.H'}); draw.vline(1,{text:'Open'});
  draw.table([['Session','Range'],['UTC','3']]);`;
test('real permission-model sandbox carries all five draw types through the verdict', () => {
  const run = sandboxRun(`indicator('Draw-only',{overlay:true}); ${allDraws}`);
  assert.equal(run.ok, true, JSON.stringify(run));
  assert.deepEqual(run, { ...extended, drawings: 5 });
  assert.equal(verdict(run).summary, '0 plots, 5 drawings');
});
test('each draw type alone is valid overlay output, including table-only', () => {
  for (const source of ['draw.line(0,1,1,2);', 'draw.box(0,2,1,1);',
    "draw.text(0,1,{text:'Label'});", 'draw.vline(0);', "draw.table([['Cell']]);"]) {
    const run = sandboxRun(`indicator('Single',{overlay:true}); ${source}`);
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.equal(run.drawings, 1, source); assert.equal(verdict(run).ok, true);
  }
});
test('non-overlay draw-only is rejected, a real subplot permits the same drawings', () => {
  for (const overlay of [false, undefined]) {
    const run = sandboxRun(`indicator('No pane',${JSON.stringify({ overlay })}); ${allDraws}`);
    assert.equal(run.drawings, 5); assert.equal(run.overlay, false); assert.equal(verdict(run).ok, false);
  }
  const run = sandboxRun(`indicator('Pane',{overlay:false}); plot(close); ${allDraws}`);
  assert.equal(run.plots, 1); assert.equal(verdict(run).ok, true);
  assert.equal(verdict(run).summary, '1 plot, 5 drawings');
});
test('no output, logs and notices do not masquerade as chart output', () => {
  for (const source of ['', "log('Not a drawing');", "notify('local','Not a drawing');"]) {
    const run = sandboxRun(`indicator('Empty',{overlay:true}); ${source}`);
    assert.equal(run.ok, true, JSON.stringify(run)); assert.equal(run.drawings, 0);
    assert.equal(verdict(run).ok, false);
  }
});
test('zero-row/zero-column tables are not output; a real empty cell still renders a table', () => {
  for (const rows of [[], [[]], [[], []]]) {
    const run = sandboxRun(`indicator('Empty table',{overlay:true}); draw.table(${JSON.stringify(rows)});`);
    assert.equal(run.ok, true, JSON.stringify(run)); assert.equal(run.drawings, 0);
    assert.equal(verdict(run).ok, false);
    assert.equal(sanitizeResult({ meta: { overlay: true }, drawings: [{ type: 'table', rows }] }, { bars: 600 }).drawings.length, 0);
  }
  const rows = [['']];
  const run = sandboxRun(`indicator('Empty cell',{overlay:true}); draw.table(${JSON.stringify(rows)});`);
  assert.equal(run.ok, true, JSON.stringify(run)); assert.equal(run.drawings, 1);
  assert.equal(verdict(run).ok, true);
  assert.equal(sanitizeResult({ drawings: [{ type: 'table', rows }] }, { bars: 600 }).drawings.length, 1);
});
test('invalid/unknown/out-of-range geometry cannot make an empty run pass', () => {
  const run = sandboxRun(`indicator('Bad',{overlay:true});
    draw.line(-1,1,1,2); draw.line(0,NaN,1,2); draw.line(0,1,n,2);
    draw.box(2,1,1,2); draw.text(0,1,{text:''}); draw.text(0.5,1,{text:'x'});
    draw.text(n,1,{text:'x'}); draw.vline(n);`);
  assert.equal(run.ok, true); assert.equal(run.drawings, 0); assert.equal(verdict(run).ok, false);
  const bad = sanitizeResult({ meta: { overlay: true }, drawings: [null, {}, { type: 'html', i1: 0 },
    { type: 'text', i1: 0, p1: Infinity, text: 'x' }, { type: 'table', rows: [Array(9).fill('x')] }] }, { bars: 600 });
  assert.equal(bad.drawings.length, 0);
});
test('sandbox applies page sanitation, not just raw worker array lengths', () => {
  // Local adversarial fixture: corrupt an item after draw's validation but before worker transfer.
  // The public worker returns a raw item; only the runner's sanitizeResult removes it.
  const run = sandboxRun(`indicator('Corrupt',{overlay:true});
    const push=Array.prototype.push;
    Array.prototype.push=function(...xs){for(const x of xs)if(x && x.type==='line')x.i1=n;return push.apply(this,xs);};
    try { draw.line(0,1,1,2); } finally { Array.prototype.push=push; }`);
  assert.equal(run.ok, true, JSON.stringify(run)); assert.equal(run.drawings, 0);
  assert.equal(verdict(run).ok, false);
});
test('malformed worker per-bar output fails closed at the sandbox sanitizer', () => {
  const run = sandboxRun(`indicator('Corrupt plot',{overlay:true});
    const push=Array.prototype.push;
    Array.prototype.push=function(...xs){for(const x of xs)if(x && x.key==='p0')x.values=Float64Array.of(1);return push.apply(this,xs);};
    try { plot(close); } finally { Array.prototype.push=push; }`);
  assert.equal(run.ok, false, JSON.stringify(run)); assert.match(run.error, /Invalid script result:.*600 bars/);
  assert.equal(verdict(run).ok, false);
});
test('worker object and table budgets remain enforced inside the permission-model runner', () => {
  const max = sandboxRun(`indicator('Limit',{overlay:true}); for(let i=0;i<512;i++)draw.vline(0);`);
  assert.equal(max.drawings, 512); assert.equal(verdict(max).ok, true);
  for (const source of ['for(let i=0;i<513;i++)draw.vline(0);',
    "draw.table([['a']]);draw.table([['b']]);", "draw.table(Array.from({length:25},()=>['x']));"]) {
    const run = sandboxRun(`indicator('Limit',{overlay:true}); ${source}`);
    assert.equal(run.ok, false); assert.equal(verdict(run).ok, false);
  }
});
test('sandbox keeps legacy plots, markers and empty strategies working', () => {
  const plot = sandboxRun("indicator('Plot'); plot(close);");
  assert.equal(plot.plots, 1); assert.equal(verdict(plot).summary, '1 plot');
  const marker = sandboxRun("indicator('Marker',{overlay:true}); marker(i=>i===0);");
  assert.equal(marker.markers, 1); assert.equal(verdict(marker).summary, '0 plots, 1 markers');
  const strategy = sandboxRun("strategy('No orders');");
  assert.equal(strategy.kind, 'strategy'); assert.equal(strategy.trades, 0); assert.equal(verdict(strategy).ok, true);
});
test('default sandbox retains its existing UTC hourly bars and timeframe', () => {
  const run = sandboxRun(`indicator('UTC contract',{overlay:true});
    if(n!==600 || timeframe.seconds!==3600 || time[0]!==1700000000)throw Error('fixture changed');
    for(let i=0;i<n;i++)if(time[i]!==1700000000+i*3600)throw Error('UTC bars changed');
    if(!Object.isFrozen(time_utc) || time_utc.some((t,i)=>t!==time[i]))throw Error('main UTC binding changed'); draw.vline(0);`);
  assert.equal(run.ok, true, JSON.stringify(run)); assert.equal(verdict(run).ok, true);
});

// Separate, boundary-aligned data for exact HH:00 / HH:30 session logic; do not change the
// community runner's historical 600-hour sample. Main's time_utc binding remains available.
let reply;
globalThis.self = { postMessage: (m) => { reply = m; } };
await import('../public/js/script-worker.js');
function alignedData(n = 96) {
  const time = Float64Array.from({ length: n }, (_, i) => Date.UTC(2024, 0, 1) / 1000 + i * 1800);
  return { time, utcTime: time.slice(), ...Object.fromEntries(['open', 'high', 'low', 'close', 'volume']
    .map((k) => [k, Float64Array.from({ length: n }, (_, i) => 100 + i)])) };
}
function worker(code, ctx = {}) {
  const data = alignedData(); reply = null;
  self.onmessage({ data: { id: 1, code, data, inputs: {}, ctx: { tfSec: 1800, tzOffset: 0, ...ctx } } });
  assert.equal(reply?.ok, true, reply?.error);
  return sanitizeResult(reply.result, { bars: data.time.length });
}
let session;
test('real worker and sanitizer produce exact whole/half-hour UTC session drawings', () => {
  const data = alignedData(); assert.deepEqual(data.utcTime, data.time);
  session = worker(`indicator('Session',{overlay:true});
    for(let i=0;i<n;i++){const d=new Date(time[i]*1000);
      if(d.getUTCHours()===9 && d.getUTCMinutes()===0)draw.vline(i,{text:'09:00'});
      if(d.getUTCHours()===9 && d.getUTCMinutes()===30)draw.text(i,close[i],{text:'09:30'});}`);
  assert.deepEqual(session.drawings.map((d) => [d.type, d.i1, d.text]),
    [['vline', 18, '09:00'], ['text', 19, '09:30'], ['vline', 66, '09:00'], ['text', 67, '09:30']]);
});
test('metadata sanitation stays identical to the page and suppresses noPlots drawings', () => {
  const result = sanitizeResult({ meta: { name: {}, overlay: 0, precision: 'oops' },
    drawings: [{ type: 'vline', i1: 0 }] }, { bars: 96 });
  assert.equal(result.meta.name, 'Untitled script'); assert.equal(result.meta.overlay, false);
  assert.equal(result.meta.precision, 2); assert.equal(result.drawings.length, 1);
  assert.equal(verdict({ ...extended, overlay: result.meta.overlay }).ok, false);
  assert.equal(sanitizeResult({ meta: null }, { bars: 96 }).meta.overlay, false);
  assert.throws(() => sanitizeResult({ plots: [{ values: [1] }] }, { bars: 96 }), /96 bars/);
  const suppressed = worker(`indicator('Report',{overlay:true}); ${allDraws}`, { noPlots: true });
  assert.equal(suppressed.drawings.length, 0);
});

globalThis.window = new EventTarget();
const { ChartView } = await import('../public/js/chart-view.js');
test('actual ChartView mounting agrees with verdict: overlay, missing pane and first plot', () => {
  const view = Object.create(ChartView.prototype), calls = [];
  const target = (name) => ({ attachPrimitive: (p) => calls.push([name, p]), detachPrimitive() {} });
  view.main = target('main'); const pane = target('pane');
  const times = Array.from(alignedData().time);
  for (const [overlay, plots, expected] of [[true, 0, 'main'], [false, 0, null], [false, 1, 'pane']]) {
    const entry = { def: { overlay }, inst: {}, series: plots ? [{ api: pane }] : [] };
    calls.length = 0; view.applyScriptDrawings(entry, session.drawings, times);
    assert.equal(calls[0]?.[0] ?? null, expected);
    assert.equal(verdict({ ...extended, drawings: session.drawings.length, overlay, plots }).ok, expected !== null);
    if (expected) { assert.equal(entry.drawData[0].t1, times[18]); assert.equal(entry.drawData[1].t1, times[19]); }
    view.applyScriptDrawings(entry, [], times); assert.equal(entry.drawPrim, null);
  }
});

test('workflow host-side verdict accepts only the cleaned extension and mountable drawings', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wickline-community-drawings-'));
  try {
    const event = path.join(dir, 'event.json'), result = path.join(dir, 'result.json'), output = path.join(dir, 'outputs');
    const body = `### Script name\nDrawing study\n### Description\nA local drawing boundary fixture.\n### Code\nindicator('Study',{overlay:true}); draw.vline(0);\n### License\n[x]`;
    writeFileSync(event, JSON.stringify({ issue: { number: 1, body, user: { login: 'local-test' } } }));
    for (const [run, expected] of [[extended, true], [{ ...extended, overlay: false }, false],
      [{ ...extended, overlay: 'true' }, false], [{ ...legacy, drawings: 1 }, false]]) {
      writeFileSync(result, JSON.stringify(run)); writeFileSync(output, '');
      const r = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/community.mjs', import.meta.url)),
        'verdict', event, result], { env: { ...process.env, GITHUB_OUTPUT: output, RUN_STATUS: '0' }, encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 0, r.stderr || r.error?.message);
      const outputs = Object.fromEntries([...readFileSync(output, 'utf8').matchAll(/^(\w+)<<(EOF_\w+)\n([\s\S]*?)\n\2$/gm)]
        .map((m) => [m[1], m[3]]));
      assert.equal(outputs.ok, String(expected));
      assert.equal(outputs.summary, expected ? '0 plots, 1 drawing' : '');
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
// Published files: an app released before `draw` runs the header's first check and names the version.
const drawCode = "indicator('Study',{overlay:true}); draw.vline(0);\n";
test('published draw scripts start with a version check; other scripts keep their exact header', () => {
  const header = fileHeader({ name: 'Study', author: 'octo', issue: 7, code: drawCode });
  assert.equal(header.split('\n').filter((l) => !l.startsWith('//') && l).length, 1);
  assert.ok(header.includes(versionGuard({ api: 'draw', version: API_VERSIONS.draw })));
  const plain = "indicator('Plain'); plot(close);\n";
  assert.equal(fileHeader({ name: 'Plain', author: 'octo', issue: 7, code: plain }), fileHeader({ name: 'Plain', author: 'octo', issue: 7 }));
  // `draw` only as part of another name or property is not the API.
  for (const code of ["const redraw = 1; indicator('x'); plot(close);", "indicator('x'); const o={draw:1}; plot(close);", "indicator('x'); o.draw.line(); plot(close);"]) {
    assert.equal(neededVersion(code), null, code);
  }
  assert.deepEqual(neededVersion(drawCode), { api: 'draw', version: API_VERSIONS.draw });
});
test('an app without draw stops on the header with the needed version, not "draw is not defined"', () => {
  const file = fileHeader({ name: 'Study', author: 'octo', issue: 7, code: drawCode }) + drawCode;
  // Stand-in for an older worker: the same script call, without the draw binding.
  const older = new Function('indicator', 'plot', 'n', file); // eslint-disable-line no-new-func
  assert.throws(() => older(() => {}, () => {}, 1), new RegExp(`needs Wickline ${API_VERSIONS.draw.replace(/\./g, '\\.')} or newer`));
  const current = sandboxRun(file);
  assert.equal(current.ok, true, JSON.stringify(current)); assert.equal(current.drawings, 1);
});
console.log(`\n${count} community drawing checks passed`);
