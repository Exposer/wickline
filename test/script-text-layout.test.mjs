// Direct Node tests of real cleaners, worker and Canvas primitive. No GUI, server or packages.
// The Canvas stand-in measures variable advances, signed ink overhangs and baseline-dependent
// ascent/descent using the CURRENT ctx font/align/baseline, rather than a fixed empty rectangle.
import assert from 'node:assert/strict';
import { cleanDrawing, createDrawingApi } from '../public/js/script-drawings-data.js';
import { safeColor, sanitizeResult } from '../public/js/script-sanitize.js';
import { ScriptDrawings } from '../public/js/script-drawings.js';
import { layoutScriptText, measureTextBounds, intersectsText, textLeaderSegments } from '../public/js/script-text-layout.js';

let count = 0;
const ok = (name, fn) => { fn(); count++; console.log(`  ok ${name}`); };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
class CanvasContext {
  constructor() {
    Object.assign(this, { font: '10px sans-serif', textAlign: 'left', textBaseline: 'middle', fillStyle: '#fff', strokeStyle: '#fff', lineWidth: 1, globalAlpha: 1, dash: [] });
    this.stack = []; this.text = []; this.strokes = []; this.fills = []; this.measures = []; this.path = [];
  }
  save() { this.stack.push(Object.fromEntries(['font', 'textAlign', 'textBaseline', 'fillStyle', 'strokeStyle', 'lineWidth', 'globalAlpha', 'dash'].map((k) => [k, this[k]]))); }
  restore() { Object.assign(this, this.stack.pop()); }
  beginPath() { this.path = []; }
  rect() {} clip() {}
  moveTo(x, y) { this.path.push(['M', x, y]); }
  lineTo(x, y) { this.path.push(['L', x, y]); }
  setLineDash(v) { this.dash = [...v]; }
  stroke() { this.strokes.push({ path: this.path.slice(), color: this.strokeStyle, width: this.lineWidth, alpha: this.globalAlpha, dash: this.dash }); }
  strokeRect(x, y, w, h) { this.strokes.push({ rect: [x, y, w, h], color: this.strokeStyle }); }
  fillRect(x, y, w, h) { this.fills.push({ x, y, w, h, color: this.fillStyle }); }
  measureText(text) {
    const size = Number.parseFloat(this.font);
    const width = [...text].reduce((sum, c) => sum + size * (/\s/.test(c) ? .32 : /[il1.,:]/.test(c) ? .28 : /[WM]/.test(c) ? .94 : c.charCodeAt(0) > 255 ? 1 : .58), 0);
    const start = this.textAlign === 'right' ? -width : this.textAlign === 'center' ? -width / 2 : 0;
    const shift = this.textBaseline === 'top' ? .8 : this.textBaseline === 'bottom' ? -.2 : .3;
    const metrics = { width, actualBoundingBoxLeft: -(start - (text.startsWith('j') ? .12 * size : 0)),
      actualBoundingBoxRight: start + width + (text.endsWith('W') ? .08 * size : 0),
      actualBoundingBoxAscent: (.72 - shift) * size, actualBoundingBoxDescent: (.18 + shift) * size };
    this.measures.push({ text, font: this.font, align: this.textAlign, baseline: this.textBaseline, metrics });
    return metrics;
  }
  fillText(text, x, y, maxWidth) {
    this.text.push({ text, x, y, font: this.font, align: this.textAlign, baseline: this.textBaseline, color: this.fillStyle, maxWidth,
      bounds: measureTextBounds(this, text, x, y, Number.parseFloat(this.font)) });
  }
}
const baseline = (position) => position === 'below' ? 'top' : position === 'above' ? 'bottom' : 'middle';
function label(id, options = {}) {
  const item = { id, text: id, color: '#ab2345', anchorX: 100, anchorY: 100, fontSize: 10, position: 'below', align: 'left', ...options };
  item.x = item.anchorX + (item.align === 'right' ? -6 : item.align === 'center' ? 0 : 6);
  item.y = item.anchorY + (item.position === 'below' ? 4 : item.position === 'above' ? -4 : 0);
  const ctx = new CanvasContext(); ctx.font = `${item.fontSize}px sans-serif`; ctx.textAlign = item.align; ctx.textBaseline = baseline(item.position);
  item.bounds = measureTextBounds(ctx, item.text, item.x, item.y, item.fontSize);
  return item;
}
function disjoint(result, width, height, obstacles = []) {
  const placed = result.filter((p) => p.status === 'placed');
  for (const [i, item] of placed.entries()) {
    assert.ok(item.bounds.left >= -1e-6 && item.bounds.right <= width + 1e-6);
    assert.ok(item.bounds.top >= -1e-6 && item.bounds.bottom <= height + 1e-6);
    for (const other of [...obstacles, ...placed.slice(0, i).map((p) => p.bounds)]) assert.equal(intersectsText(item.bounds, other, 2), false, `${item.id} overlaps ${JSON.stringify(other)}`);
    if (item.position === 'below') assert.ok(item.bounds.top > item.anchorY);
    if (item.position === 'above') assert.ok(item.bounds.bottom < item.anchorY);
  }
}
const drawText = (text, p1 = 100, options = {}) => ({ type: 'text', t1: 100, p1, fontSize: 10, position: 'below', align: 'left', color: '#e8a333', text, avoidOverlap: true, ...options });

// A small native-details DOM stand-in. It retains textContent safely, real parent ownership,
// open/toggle state and measured rectangles; no global document is needed by the Canvas path.
class Element {
  constructor(tag, doc) { this.tagName = tag; this.ownerDocument = doc; this.style = {}; this.dataset = {}; this.children = []; this.attributes = {}; this.listeners = {}; this.parentElement = null; this.open = false; this._text = ''; }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parentElement = this; this.children.push(node); } }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((c) => c !== this); this.parentElement = null; }
  replaceChildren(...nodes) { for (const node of this.children) node.parentElement = null; this.children = []; this.append(...nodes); }
  set textContent(text) { this._text = String(text); this.replaceChildren(); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(event, fn) { (this.listeners[event] ||= []).push(fn); }
  dispatch(event) { for (const fn of this.listeners[event.type] || []) fn(event); }
  closest(selector) { return selector === '.cell' ? this.ownerDocument.cell : null; }
  querySelector(selector) { return selector === '.legend' ? this.ownerDocument.legend : null; }
  getBoundingClientRect() {
    if (this.rect) return { ...this.rect, right: this.rect.left + this.rect.width, bottom: this.rect.top + this.rect.height };
    const parent = this.parentElement?.getBoundingClientRect() || { left: 0, top: 0 };
    const left = parent.left + (Number.parseFloat(this.style.left) || 0), top = parent.top + (Number.parseFloat(this.style.top) || 0);
    const width = Number.parseFloat(this.style.width) || 0, height = Number.parseFloat(this.style.height) || 0;
    return { left, top, right: left + width, bottom: top + height, width, height };
  }
}
function dom(width, height) {
  const doc = { createElement: (tag) => new Element(tag, doc) };
  doc.cell = new Element('cell', doc); doc.legend = new Element('legend', doc);
  doc.cell.rect = { left: 100, top: 80, width, height };
  doc.legend.rect = { left: 100, top: 80, width: 100, height: 0 };
  const host = new Element('chart', doc), pane = new Element('pane', doc);
  host.rect = pane.rect = { left: 100, top: 80, width, height }; doc.cell.append(host, doc.legend);
  return { doc, host, pane };
}
function fixture(items, width = 640, height = 320, withDOM = false) {
  const state = { width, height, xScale: 1, xShift: 0, yScale: 1, yShift: 0, theme: { bg: '#17191d', text: '#ddd', border: '#555' }, updates: 0 };
  const elements = withDOM ? dom(width, height) : null;
  const chart = { timeScale: () => ({ timeToCoordinate: (t) => typeof t === 'number' ? t * state.xScale + state.xShift : null, options: () => ({ barSpacing: 6 }) }),
    ...(elements ? { chartElement: () => elements.host, priceScale: () => ({ width: () => 0 }) } : {}) };
  const series = { priceToCoordinate: (p) => typeof p === 'number' ? p * state.yScale + state.yShift : null,
    ...(elements ? { getPane: () => ({ getHTMLElement: () => elements.pane }) } : {}) };
  const primitive = new ScriptDrawings(() => items, () => state.theme);
  primitive.attached({ chart, series, requestUpdate: () => state.updates++ });
  const paint = (layer = 'top') => {
    const ctx = new CanvasContext();
    if (elements) elements.host.rect = elements.pane.rect = { left: 100, top: 80, width: state.width, height: state.height };
    primitive.draw({ useMediaCoordinateSpace: (fn) => fn({ context: ctx, mediaSize: { width: state.width, height: state.height } }) }, layer);
    assert.equal(ctx.stack.length, 0); return ctx;
  };
  return { state, chart, series, primitive, paint, elements };
}

ok('only strict true opts into layout; legacy serialized shape is unchanged', () => {
  const base = { type: 'text', i1: 0, p1: 123, text: 'PDL' };
  const plain = cleanDrawing(base, 3, safeColor);
  for (const v of [undefined, false, null, 0, 1, 'true', [], {}]) assert.deepEqual(cleanDrawing({ ...base, avoidOverlap: v }, 3, safeColor), plain);
  assert.deepEqual(cleanDrawing({ ...base, avoidOverlap: true }, 3, safeColor), { ...plain, avoidOverlap: true });
});
ok('non-text drawings cannot smuggle layout or arbitrary nested metadata', () => {
  const line = cleanDrawing({ type: 'line', i1: 0, i2: 1, p1: 1, p2: 1, avoidOverlap: true, bounds: {} }, 3, safeColor);
  assert.equal('avoidOverlap' in line, false); assert.equal('bounds' in line, false);
});
ok('draw API preserves only safe opt-in on text and leaves price/time indices exact', () => {
  const items = []; const draw = createDrawingApi(3, items, safeColor);
  draw.text(2, 123.456789, { text: 'PDL', avoidOverlap: true, color: '#123456', fontSize: 10 });
  draw.text(2, 123.456789, { text: 'NYAM Low' });
  assert.equal(items[0].avoidOverlap, true); assert.equal('avoidOverlap' in items[1], false);
  assert.equal(items[0].p1, 123.456789); assert.equal(items[0].i1, 2);
});

let reply;
globalThis.self = { postMessage: (m) => { reply = m; } };
await import('../public/js/script-worker.js');
function run(code, ctx = {}) {
  const data = Object.fromEntries(['time', 'open', 'high', 'low', 'close', 'volume'].map((k) => [k, Float64Array.from([0, 1, 2, 3].map((i) => k === 'time' ? 1700000000 + i * 300 : 100 + i))]));
  self.onmessage({ data: { id: 1, code, data, inputs: {}, ctx: { tfSec: 300, ...ctx } } });
  return reply;
}
ok('actual worker AND page independently preserve strict opt-in without plots', () => {
  const r = run(`indicator('Names',{overlay:true}); draw.text(3,101,{text:'PDL',avoidOverlap:true}); draw.text(3,101,{text:'NYAM Low',avoidOverlap:'true'});`);
  assert.equal(r.ok, true, r.error); assert.equal(r.result.drawings[0].avoidOverlap, true);
  assert.equal('avoidOverlap' in r.result.drawings[1], false);
  const page = sanitizeResult(r.result, { bars: 4 });
  assert.equal(page.drawings[0].avoidOverlap, true); assert.equal('avoidOverlap' in page.drawings[1], false);
  assert.deepEqual(page.plots, []); assert.deepEqual(page.markers, []);
});
ok('page distrusts forged flag strings/objects even if they bypass the worker', () => {
  const r = run(`draw.text(0,100,{text:'PDL',avoidOverlap:true});`);
  for (const avoidOverlap of ['true', 1, {}]) {
    const page = sanitizeResult({ ...r.result, drawings: [{ ...r.result.drawings[0], avoidOverlap }] }, { bars: 4 });
    assert.equal('avoidOverlap' in page.drawings[0], false);
  }
});
ok('noPlots still suppresses opted-in geometry entirely', () => {
  const r = run(`draw.text(0,100,{text:'PDL',avoidOverlap:true});`, { noPlots: true });
  assert.equal(r.ok, true); assert.deepEqual(r.result.drawings, []);
});

ok('signed ink overhangs and current font are measured, not guessed from character count', () => {
  const ctx = new CanvasContext(); ctx.font = '20px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  const b = measureTextBounds(ctx, 'jW', 100, 50, 20);
  near(b.left, 97.6); assert.ok(b.right > 130); assert.ok(b.top > 50);
  assert.ok(ctx.measures[0].metrics.actualBoundingBoxAscent < 0);
  const small = label('small', { text: 'WWWW', fontSize: 8 });
  const large = label('large', { text: 'iiii', fontSize: 24 });
  assert.notEqual(small.bounds.right - small.bounds.left, large.bounds.right - large.bounds.left);
});
ok('negative bottom-baseline descent is retained, not clamped into a wrong box', () => {
  const item = label('bottom', { position: 'above', fontSize: 20 });
  assert.ok(item.bounds.bottom < item.y); near(item.bounds.bottom, item.y - .4);
});
ok('width-only and zero-ink whitespace contexts use honest nonzero conservative bounds', () => {
  const ctx = { textAlign: 'right', textBaseline: 'bottom', measureText: () => ({ width: 30 }) };
  assert.deepEqual(measureTextBounds(ctx, 'PDL', 100, 50, 12), { left: 70, right: 100, top: 38, bottom: 50 });
  ctx.measureText = () => ({ width: 15, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0 });
  assert.equal(measureTextBounds(ctx, '   ', 100, 50, 12).bottom, 50);
});
ok('the fixture really collides before layout: same-price PDL and NYAM Low', () => {
  const labels = [label('PDL'), label('NYAM Low')];
  assert.equal(intersectsText(labels[0].bounds, labels[1].bounds, 2), true);
  const result = layoutScriptText(labels, { width: 640, height: 320 });
  assert.deepEqual(result.map((p) => p.status), ['placed', 'placed']);
  near(result[0].y, labels[0].y); near(result[1].y, labels[1].y);
  assert.ok(result[1].dx !== 0); assert.equal(result[1].dy, 0); disjoint(result, 640, 320);
});
ok('near-price labels also separate using ink height rather than comparing exact prices', () => {
  const labels = Array.from({ length: 12 }, (_, i) => label(`Level ${i}`, { anchorY: 80 + (i % 4) * 1.5 }));
  const result = layoutScriptText(labels, { width: 300, height: 240 });
  assert.ok(result.every((p) => p.status === 'placed')); disjoint(result, 300, 240);
});
for (const position of ['below', 'above', 'right']) for (const align of ['left', 'center', 'right']) {
  ok(`noncolliding ${position}/${align} retains exact legacy fillText origin and baseline`, () => {
    const original = label('PDL', { position, align });
    const [item] = layoutScriptText([original], { width: 640, height: 320 });
    assert.equal(item.status, 'placed'); assert.equal(item.x, original.x); assert.equal(item.y, original.y); assert.equal(item.leader, null);
    disjoint([item], 640, 320);
  });
}
ok('below and above stack on their original side when horizontal space fills', () => {
  for (const position of ['below', 'above']) {
    const labels = Array.from({ length: 18 }, (_, i) => label(`Level ${i}`, { anchorX: 35, anchorY: 180, position }));
    const result = layoutScriptText(labels, { width: 130, height: 360 });
    assert.ok(result.every((p) => p.status === 'placed')); assert.ok(result.some((p) => p.dy !== 0));
    assert.ok(result.every((p) => position === 'below' ? p.dy >= 0 : p.dy <= 0)); disjoint(result, 130, 360);
  }
});
ok('global search beyond 96px is mandatory before declaring overflow', () => {
  const item = label('PDL', { anchorX: 20, anchorY: 90 });
  const obstacles = [{ left: 0, right: 300, top: 0, bottom: 200 }];
  const [result] = layoutScriptText([item], { width: 640, height: 200, obstacles });
  assert.equal(result.status, 'placed'); assert.ok(result.dx > 96); near(result.dy, 0); disjoint([result], 640, 200, obstacles);
});
ok('pane-edge fitting retains every character at original font and does not move the true anchor', () => {
  for (const align of ['left', 'center', 'right']) {
    const item = label('Long visible name', { anchorX: align === 'right' ? 2 : 199, align });
    const [result] = layoutScriptText([item], { width: 200, height: 200 });
    assert.equal(result.status, 'placed'); assert.equal(result.text, item.text); assert.equal(result.fontSize, 10);
    assert.equal(result.anchorX, item.anchorX); assert.equal(result.anchorY, item.anchorY); assert.ok(result.leader); disjoint([result], 200, 200);
  }
});
ok('obstacles declared after labels are still avoided; existing obstacles are not mutated', () => {
  const obstacles = [{ left: 100, right: 230, top: 90, bottom: 140 }, { left: 0, right: 80, top: 150, bottom: 190 }];
  const before = structuredClone(obstacles);
  const result = layoutScriptText([label('PDL'), label('NYAM Low')], { width: 320, height: 240, obstacles });
  assert.ok(result.every((p) => p.status === 'placed')); disjoint(result, 320, 240, obstacles); assert.deepEqual(obstacles, before);
});
ok('identical repeated PDL names are never deduplicated or merged', () => {
  const input = [label('previous-day', { text: 'PDL', p1: 123.4, t1: 10 }), label('older-day', { text: 'PDL', p1: 123.4, t1: 5 })];
  const result = layoutScriptText(input, { width: 320, height: 200 });
  assert.equal(result.length, 2); assert.deepEqual(result.map((p) => [p.id, p.text, p.p1, p.t1]), input.map((p) => [p.id, p.text, p.p1, p.t1])); disjoint(result, 320, 200);
});
ok('layout is deterministic and pure across repeated draws and obstacle permutations', () => {
  const input = Array.from({ length: 36 }, (_, i) => label(`PDL ${i}`, { anchorX: 70 + i % 3, anchorY: 100 + i % 6 }));
  const before = structuredClone(input), obstacles = [{ left: 0, right: 50, top: 0, bottom: 200 }, { left: 250, right: 310, top: 140, bottom: 220 }];
  const result = layoutScriptText(input, { width: 640, height: 320, obstacles });
  assert.deepEqual(layoutScriptText(input, { width: 640, height: 320, obstacles: obstacles.toReversed() }), result);
  assert.deepEqual(input, before); disjoint(result, 640, 320, obstacles);
});
ok('offscreen/null/nonfinite real anchors are skipped, never pinned or counted as overflow', () => {
  const input = [-1, 640, NaN, null].map((anchorX, i) => label(String(i), { anchorX }));
  input.push(label('too-low', { anchorY: 320 }));
  const result = layoutScriptText(input, { width: 640, height: 320 });
  assert.ok(result.every((p) => p.status === 'offscreen'));
});
ok('genuine one-side or too-wide capacity failures are explicit, not intersecting fake placements', () => {
  const input = [label('below', { anchorY: 99 }), label('above', { anchorY: 0, position: 'above' }), label('wide', { text: 'W'.repeat(40), fontSize: 24, anchorY: 50 })];
  const result = layoutScriptText(input, { width: 120, height: 100 });
  assert.ok(result.every((p) => p.status === 'overflow'));
  assert.deepEqual(result.map((p) => p.reason), ['no-room-on-required-side', 'no-room-on-required-side', 'text-larger-than-pane']);
});
ok('bounded 512-object density keeps every identity and paints only nonintersecting names', () => {
  const input = Array.from({ length: 512 }, (_, i) => label(`Level ${i}`, { anchorX: 40, anchorY: 20 }));
  const started = performance.now(); const result = layoutScriptText(input, { width: 240, height: 160 });
  assert.equal(result.length, 512); assert.ok(result.some((p) => p.status === 'overflow'));
  assert.equal(new Set(result.map((p) => p.id)).size, 512); disjoint(result, 240, 160);
  assert.ok(performance.now() - started < 5000, '512 bounded objects should not stall for seconds');
});
ok('thin leader segments cannot overprint text or table rectangles', () => {
  const leader = { from: { x: 0, y: 20 }, to: { x: 100, y: 20 } };
  const parts = textLeaderSegments(leader, [{ left: 30, right: 60, top: 10, bottom: 30 }]);
  assert.equal(parts.length, 2); near(parts[0].to.x, 29); near(parts[1].from.x, 61);
  assert.deepEqual(textLeaderSegments({ from: { x: 20, y: 0 }, to: { x: 20, y: 100 } }, [{ left: 10, right: 30, top: 0, bottom: 100 }]), []);
});

ok('real renderer measures actual font before layout and preserves all opted text/color/size', () => {
  const items = [drawText('PDL'), drawText('NYAM Low', 100, { color: '#83ccfa' })];
  const f = fixture(items), ctx = f.paint();
  assert.deepEqual(ctx.text.map((t) => [t.text, t.color, t.font]), items.map((i) => [i.text, i.color, '10px sans-serif']));
  assert.ok(ctx.measures.every((m) => m.font === '10px sans-serif' && m.baseline === 'top'));
  assert.ok(ctx.text.every((t) => t.maxWidth === undefined)); disjoint(f.primitive.textLayout, 640, 320);
  assert.ok(ctx.strokes.some((s) => s.width === 1 && s.dash?.join() === '2,3'));
});
ok('legacy text remains exact even when overlapping; no opt-in means no layout/UI work', () => {
  const f = fixture([drawText('PDL', 100, { avoidOverlap: undefined, fontSize: 12 }), drawText('NYAM Low', 100, { avoidOverlap: false, fontSize: 12 })], 640, 320, true);
  const ctx = f.paint(); assert.deepEqual(ctx.text.map((t) => [t.x, t.y, t.font, t.baseline]), [[106, 104, '12px sans-serif', 'top'], [106, 104, '12px sans-serif', 'top']]);
  assert.deepEqual(f.primitive.textLayout, []); assert.equal(f.primitive.textOverflow.element, null); assert.equal(ctx.strokes.length, 0);
});
ok('real renderer treats later legacy text, timestamps and stats table as immutable obstacles', () => {
  const f = fixture([drawText('PDL'), drawText('NYAM Low', 299), drawText('legacy', 100, { avoidOverlap: undefined }),
    { type: 'vline', t1: 100, width: 1, color: '#555', style: 'dotted', text: '09:30' },
    { type: 'table', rows: [['Statistics', 'Range'], ['ASIA', '12.34']], fontSize: 10, position: 'bottomRight', color: null, background: null }]);
  const ctx = f.paint(); assert.deepEqual(f.primitive.textObstacles.map((p) => p.kind), ['text', 'vline', 'table']);
  assert.equal(ctx.text.find((t) => t.text === 'legacy').x, 106); assert.equal(ctx.text.find((t) => t.text === '09:30').y, 315);
  disjoint(f.primitive.textLayout, 640, 320, f.primitive.textObstacles); assert.ok(f.primitive.textLayout.every((p) => p.status === 'placed'));
});
ok('line endpoints and box anchor geometry remain byte-for-byte equivalent with layout enabled', () => {
  const geometry = [{ type: 'line', t1: 20, p1: 100, t2: 220, p2: 100, width: 2, color: '#cc5588', style: 'dashed' },
    { type: 'box', t1: 20, p1: 80, t2: 220, p2: 120, color: '#cc5588', opacity: 15, borderWidth: 1 }];
  const plain = fixture(geometry), opted = fixture([...geometry, drawText('PDL'), drawText('NYAM Low')]);
  assert.deepEqual(opted.paint('bottom').fills, plain.paint('bottom').fills);
  assert.deepEqual(opted.paint().strokes.filter((s) => s.width === 2), plain.paint().strokes);
  assert.equal('autoscaleInfo' in opted.primitive, false); assert.equal('priceAxisViews' in opted.primitive, false);
});
ok('pan, zoom, price transform and resize remeasure and reproject on EVERY actual draw', () => {
  const f = fixture([drawText('PDL'), drawText('NYAM Low')]); f.paint();
  f.state.xScale = 1.5; f.state.xShift = 35; f.state.yScale = .7; f.state.yShift = 20; f.state.width = 260;
  const ctx = f.paint(); assert.ok(ctx.measures.length >= 2);
  assert.ok(f.primitive.textLayout.every((p) => p.anchorX === 185 && p.anchorY === 90)); disjoint(f.primitive.textLayout, 260, 320);
  const snapshot = structuredClone(f.primitive.textLayout); f.paint(); assert.deepEqual(f.primitive.textLayout, snapshot);
});
ok('dark/light themes and 240/280/320px panes retain all ordinary fixture names with zero overflow', () => {
  const names = ['PDL', 'NYAM Low', 'PDH', 'NYAM High', 'PWL', 'PWH', 'ASIA.H', 'LONDON.L'];
  for (const width of [240, 280, 320]) for (const theme of [{ bg: '#fff', text: '#222', border: '#ddd' }, { bg: '#16191d', text: '#ddd', border: '#555' }]) {
    const f = fixture(names.map((name, i) => drawText(name, 100 + (i % 2) * 2, { t1: 120 })), width, 320, true); f.state.theme = theme;
    const ctx = f.paint(); assert.equal(ctx.text.length, names.length); assert.ok(f.primitive.textLayout.every((p) => p.status === 'placed'));
    assert.equal(f.primitive.textOverflow.element, null); disjoint(f.primitive.textLayout, width, 320);
  }
});
ok('offscreen renderer anchors produce no name, no edge pin and no overflow disclosure', () => {
  const f = fixture([drawText('left', 100, { t1: -1 }), drawText('right', 100, { t1: 640 }), drawText('high', -1), drawText('low', 320)], 640, 320, true);
  assert.deepEqual(f.paint().text, []); assert.ok(f.primitive.textLayout.every((p) => p.status === 'offscreen')); assert.equal(f.primitive.textOverflow.element, null);
});
ok('extreme density exposes every overflow identity in native accessible details, never draws them overlapped', () => {
  const items = Array.from({ length: 80 }, (_, i) => drawText(`PDL ${i}`, 30, { p1: 30.123456789, t1: 60, color: i % 2 ? '#ff1122' : '#44aaff' }));
  const f = fixture(items, 160, 100, true), ctx = f.paint(), { primitive: p } = f;
  const over = p.textLayout.filter((r) => r.status === 'overflow'), placed = p.textLayout.filter((r) => r.status === 'placed');
  assert.ok(over.length > 0); assert.equal(ctx.text.length, placed.length); disjoint(p.textLayout, 160, 100, p.textObstacles);
  const details = p.textOverflow.element, [summary, list] = details.children;
  assert.equal(details.tagName, 'details'); assert.ok('scriptTextOverflow' in details.dataset); assert.equal(list.children.length, over.length);
  assert.equal(summary.textContent, `+${over.length}`); assert.match(summary.attributes['aria-label'], /expand.*zoom in/);
  for (const record of over) {
    const row = list.children.find((r) => r.dataset.scriptTextIndex === String(record.id));
    assert.ok(row); assert.equal(row.dataset.text, record.text); assert.equal(row.dataset.price, String(record.p1)); assert.equal(row.dataset.time, String(record.t1)); assert.equal(row.dataset.color, record.color);
    assert.ok(row.textContent.includes(record.text)); assert.ok(row.textContent.includes(String(record.p1))); assert.equal(row.children[0].style.background, record.color);
  }
});
ok('expanded overflow is scrollable and its entire measured region becomes a layout obstacle', () => {
  const f = fixture(Array.from({ length: 80 }, (_, i) => drawText(`Level ${i}`, 20, { t1: 60 })), 240, 160, true); f.paint();
  const panel = f.primitive.textOverflow.element; panel.open = true; panel.dispatch({ type: 'toggle' }); assert.equal(f.state.updates, 1);
  f.paint(); assert.equal(f.primitive.textOverflow.element, panel); assert.equal(panel.children[1].style.overflowY, 'auto');
  assert.ok(Number.parseFloat(panel.children[1].style.height) > 0); assert.equal(f.primitive.textOverflow.mode, 'pane');
  assert.ok(f.primitive.textObstacles.some((p) => p.kind === 'overflow')); disjoint(f.primitive.textLayout, 240, 160, f.primitive.textObstacles);
});
ok('disclosure interactions stop chart handlers without cancelling native keyboard/toggle/scroll', () => {
  const f = fixture(Array.from({ length: 40 }, (_, i) => drawText(`Name ${i}`, 20, { t1: 40 })), 120, 80, true); f.paint();
  const panel = f.primitive.textOverflow.element; let stopped = 0;
  for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick', 'wheel', 'keydown']) panel.dispatch({ type, stopPropagation: () => stopped++, preventDefault: () => assert.fail('native action must remain enabled') });
  assert.equal(stopped, 6);
  // App drawing click/pointer handlers use capture on chart-host. The panel must be a sibling,
  // not just rely on stopPropagation after an ancestor has already begun a drawing gesture.
  assert.equal(panel.parentElement, f.elements.doc.cell); assert.notEqual(panel.parentElement, f.elements.host);
});
ok('overflow plain text is not HTML and identical redraws preserve disclosure/scroll nodes', () => {
  const f = fixture([drawText('<img src=x onerror=alert(1)>', 1, { position: 'above' })], 160, 100, true); f.paint();
  const panel = f.primitive.textOverflow.element, list = panel.children[1], row = list.children[0];
  assert.equal(row.children[1].textContent, '<img src=x onerror=alert(1)>'); assert.equal('innerHTML' in row, false);
  f.paint(); assert.equal(f.primitive.textOverflow.element, panel); assert.equal(list.children[0], row);
});
ok('when even a badge cannot fit, diagnosed normal-flow legend fallback retains all full identities', () => {
  const f = fixture([drawText('Complete name', 1, { t1: 1, position: 'above' })], 40, 20, true); f.paint();
  const p = f.primitive; assert.equal(p.textOverflow.mode, 'legend-flow'); assert.equal(p.textOverflow.element.parentElement, f.elements.doc.legend);
  assert.equal(p.textOverflow.element.children[1].children[0].dataset.text, 'Complete name');
  assert.equal(p.textLayout[0].status, 'overflow');
});
ok('hidden/detach/empty/new legacy results remove overflow immediately with no stale identities', () => {
  const items = [drawText('Full name', 1, { position: 'above' })], f = fixture(items, 160, 100, true); f.paint();
  const panel = f.primitive.textOverflow.element; f.primitive.setHidden(true);
  assert.equal(panel.parentElement, null); assert.equal(f.primitive.textOverflow.element, null); assert.deepEqual(f.primitive.textLayout, []);
  f.primitive.setHidden(false); f.paint(); assert.ok(f.primitive.textOverflow.element);
  items[0] = drawText('Legacy', 40, { avoidOverlap: undefined }); f.paint(); assert.equal(f.primitive.textOverflow.element, null);
  items[0] = drawText('Full name', 1, { position: 'above' }); f.paint(); f.primitive.detached(); assert.equal(f.primitive.textOverflow.element, null);
  f.primitive.attached({ chart: f.chart, series: f.series }); f.paint(); items.length = 0; f.paint(); assert.equal(f.primitive.textOverflow.element, null);
});
ok('restoring adequate pane space unfolds overflow names back to canvas and removes details', () => {
  const items = Array.from({ length: 40 }, (_, i) => drawText(`Level ${i}`, 10, { t1: 30 }));
  const f = fixture(items, 120, 60, true); f.paint(); assert.ok(f.primitive.textOverflow.element);
  f.state.width = 1000; f.state.height = 600; const ctx = f.paint(); assert.equal(ctx.text.length, 40);
  assert.ok(f.primitive.textLayout.every((p) => p.status === 'placed')); assert.equal(f.primitive.textOverflow.element, null); disjoint(f.primitive.textLayout, 1000, 600);
});
ok('unplaced diagnostics retain natural measurements separately, never fake final paint rectangles', () => {
  const input = label('too wide', { text: 'W'.repeat(40), anchorX: 20, anchorY: 20 });
  const [result] = layoutScriptText([input], { width: 40, height: 40 });
  assert.equal(result.status, 'overflow'); assert.equal('x' in result, false); assert.equal('y' in result, false); assert.equal('bounds' in result, false);
  assert.deepEqual(result.preferred, { x: input.x, y: input.y, bounds: input.bounds });
});
ok('unusual glyph ink crossing a natural baseline still stays strictly on the price-line side', () => {
  for (const position of ['below', 'above']) {
    const input = label('accent', { position });
    input.bounds = { left: 100, right: 130, top: 97, bottom: 110 };
    const [result] = layoutScriptText([input], { width: 300, height: 300 });
    assert.equal(result.status, 'placed'); disjoint([result], 300, 300);
    assert.ok(position === 'below' ? result.dy >= 0 : result.dy <= 0);
  }
});
ok('dense final overflow list survives preview/reservation redraws and is keyboard scrollable', () => {
  const f = fixture(Array.from({ length: 80 }, (_, i) => drawText(`Level ${i}`, 20, { t1: 60 })), 240, 160, true); f.paint();
  const panel = f.primitive.textOverflow.element; panel.open = true; f.paint();
  const list = panel.children[1], rows = [...list.children];
  assert.equal(list.attributes.tabindex, '0'); assert.match(list.attributes['aria-label'], /names, prices/);
  f.paint(); assert.equal(f.primitive.textOverflow.element, panel); assert.deepEqual(list.children, rows);
  for (let i = 0; i < rows.length; i++) assert.equal(list.children[i], rows[i]);
});
ok('overflow overlay uses its own pane left scale and pane offset rather than pane-zero geometry', () => {
  const f = fixture(Array.from({ length: 120 }, (_, i) => drawText(`Level ${i}`, 20, { t1: 60 })), 240, 160, true);
  f.series.getPane = () => ({ getHTMLElement: () => f.elements.pane, priceScale: (id) => { assert.equal(id, 'left'); return { width: () => 36 }; } });
  f.paint(); const panel = f.primitive.textOverflow;
  assert.equal(panel.mode, 'pane'); near(panel.element.getBoundingClientRect().left, f.elements.pane.rect.left + 36 + panel.bounds.left);
});
// Frozen Chromium native metrics from source-Gnvfqo/table-clipping-diagnostic.json.
// These are real ink overhangs, not an assumption that measureText.width contains the glyphs.
const nativeTableMetrics = Object.fromEntries([
  ['N/20', 22.249969482421875, 0, 22.699981689453125, 5.796875],
  ['Last Range', 50.50830078125, 0, 50.96830749511719, 6.796875],
  ['Average', 36.8740234375, 1, 37.33403015136719, 6.796875],
  ['ASIA', 21.049957275390625, 1, 21.969970703125, 4.796875],
  ...['299.1186', '276.8573', '200.2699', '252.1942'].map((text) => [text, 41.629913330078125, 0, 42.079925537109375, 4.796875]),
].map(([text, width, left, right, descent]) => [text, { width, actualBoundingBoxLeft: left, actualBoundingBoxRight: right,
  actualBoundingBoxAscent: 4.203125, actualBoundingBoxDescent: descent }]));
class TableInkContext extends CanvasContext {
  constructor(metrics = nativeTableMetrics) { super(); this.metrics = metrics; this.clipBounds = null; this.clipStack = []; this.rectPath = null; this.painted = []; }
  save() { super.save(); this.clipStack.push(this.clipBounds && { ...this.clipBounds }); }
  restore() { super.restore(); this.clipBounds = this.clipStack.pop(); }
  beginPath() { super.beginPath(); this.rectPath = null; }
  rect(x, y, width, height) { this.rectPath = { left: x, top: y, right: x + width, bottom: y + height }; }
  clip() {
    if (!this.rectPath) return;
    const r = this.rectPath, previous = this.clipBounds;
    this.clipBounds = previous ? { left: Math.max(previous.left, r.left), top: Math.max(previous.top, r.top),
      right: Math.min(previous.right, r.right), bottom: Math.min(previous.bottom, r.bottom) } : { ...r };
  }
  measureText(text) {
    if (!this.metrics[text]) return super.measureText(text);
    const size = Number.parseFloat(this.font), scale = size / 10;
    const metrics = Object.fromEntries(Object.entries(this.metrics[text]).map(([key, value]) => [key, value * scale]));
    const start = this.textAlign === 'right' ? -metrics.width : this.textAlign === 'center' ? -metrics.width / 2 : 0;
    if (Number.isFinite(metrics.actualBoundingBoxLeft)) metrics.actualBoundingBoxLeft -= start;
    if (Number.isFinite(metrics.actualBoundingBoxRight)) metrics.actualBoundingBoxRight += start;
    this.measures.push({ text, font: this.font, align: this.textAlign, baseline: this.textBaseline, metrics }); return metrics;
  }
  fillText(text, x, y, maxWidth) {
    const m = this.measureText(text), size = Number.parseFloat(this.font);
    // Independent raw ink oracle: deliberately NOT production measureTextBounds.
    const ink = { left: x - (m.actualBoundingBoxLeft ?? 0), right: x + (m.actualBoundingBoxRight ?? m.width),
      top: y - (m.actualBoundingBoxAscent ?? size / 2), bottom: y + (m.actualBoundingBoxDescent ?? size / 2) };
    this.painted.push({ text, x, y, ink, advance: m.width, clip: this.clipBounds && { ...this.clipBounds } });
    super.fillText(text, x, y, maxWidth);
  }
}
const tableItem = (rows, options = {}) => ({ type: 'table', rows, fontSize: 10, position: 'topRight', color: '#739abc', background: '#17191d', ...options });
function tableInkFits(ctx) {
  for (const p of ctx.painted) {
    assert.ok(p.clip, `${p.text} must have a real cell clip`);
    assert.ok(p.ink.left >= p.clip.left + 1 - 1e-7 && p.ink.right <= p.clip.right - 1 + 1e-7,
      `${p.text} ink ${JSON.stringify(p.ink)} escaped buffered cell ${JSON.stringify(p.clip)}`);
    assert.ok(p.x >= p.clip.left + 1 - 1e-7 && p.x + p.advance <= p.clip.right - 1 + 1e-7, `${p.text} advance escaped buffered cell`);
    assert.ok(p.ink.top >= p.clip.top - 1e-7 && p.ink.bottom <= p.clip.bottom + 1e-7);
  }
  assert.equal(ctx.stack.length, 0); assert.equal(ctx.clipStack.length, 0); assert.equal(ctx.clipBounds, null);
}
ok('native N/20 and Last Range right ink beyond advance is not cropped by the actual cell clip', () => {
  near(nativeTableMetrics['N/20'].actualBoundingBoxRight - nativeTableMetrics['N/20'].width, .45001220703125);
  assert.ok(nativeTableMetrics['Last Range'].actualBoundingBoxRight > nativeTableMetrics['Last Range'].width);
  const ctx = new TableInkContext(), primitive = new ScriptDrawings(() => []);
  primitive.drawTable(ctx, tableItem([['N/20', 'Last Range']]), 640, 320, {}); tableInkFits(ctx);
  assert.deepEqual(ctx.painted.map((p) => p.text), ['N/20', 'Last Range']);
});
ok('native ASIA and Average left ink get a paint inset without clipping the opposite edge', () => {
  const ctx = new TableInkContext(), primitive = new ScriptDrawings(() => []), item = tableItem([['Average', 'ASIA']]);
  primitive.drawTable(ctx, item, 640, 320, {}); tableInkFits(ctx);
  for (const p of ctx.painted) near(p.x - p.clip.left, 2); // 1px native left overhang + 1 CSS px safety.
  assert.ok(ctx.text.every((p) => p.font === '10px sans-serif' && p.color === item.color && p.maxWidth === undefined));
});
ok('cross-row left and right maxima reserve their combined column extent in both row orders', () => {
  for (const rows of [[['Average'], ['299.1186']], [['299.1186'], ['Average']]]) {
    const ctx = new TableInkContext(), primitive = new ScriptDrawings(() => []), item = tableItem(rows);
    const layout = primitive.tableLayout(ctx, item, 640, 320);
    // max(single-cell union width) is 42.0799; the common 1px overhang inset plus both
    // 1 CSS px safety edges requires 45.0799, regardless of which row appears first.
    near(layout.cols[0], 3 + nativeTableMetrics['299.1186'].actualBoundingBoxRight);
    primitive.drawTable(ctx, item, 640, 320, {}); tableInkFits(ctx);
    near(ctx.painted[0].x, ctx.painted[1].x);
  }
});
ok('signed left bearings do not erase advance-only space or add a false left overhang', () => {
  const ctx = new TableInkContext({
    inset: { width: 18, actualBoundingBoxLeft: -3, actualBoundingBoxRight: 11 },
    overhang: { width: 9, actualBoundingBoxLeft: 4, actualBoundingBoxRight: 8 },
  });
  const primitive = new ScriptDrawings(() => []), item = tableItem([['inset'], ['overhang']]);
  const layout = primitive.tableLayout(ctx, item, 640, 320);
  near(layout.cols[0], 24); near(layout.colInsets[0], 5); // [-4,18] + 1px per side.
  primitive.drawTable(ctx, item, 640, 320, {}); tableInkFits(ctx);
});
ok('table measurement uses its paint font/left/middle state and restores arbitrary incoming state', () => {
  const primitive = new ScriptDrawings(() => []);
  for (const fontSize of [8, 10, 12, 24]) for (const position of ['topLeft', 'topRight', 'bottomLeft', 'bottomRight']) {
    // Captured native metrics are for 10px only; other fonts use the variable-size mock,
    // rather than pretending hinted Chromium ink is linearly scalable between font sizes.
    const ctx = new TableInkContext(fontSize === 10 ? nativeTableMetrics : {}), item = tableItem([['N/20', 'Average'], ['ASIA', '299.1186']], { fontSize, position });
    Object.assign(ctx, { font: '22px serif', textAlign: 'right', textBaseline: 'top' });
    const layout = primitive.tableLayout(ctx, item, 640, 320);
    assert.equal(ctx.font, '22px serif'); assert.equal(ctx.textAlign, 'right'); assert.equal(ctx.textBaseline, 'top');
    primitive.drawTable(ctx, item, 640, 320, {}); tableInkFits(ctx);
    assert.ok(ctx.measures.every((m) => m.font === `${fontSize}px sans-serif` && m.align === 'left' && m.baseline === 'middle'));
    assert.equal(ctx.font, '22px serif'); assert.equal(ctx.textAlign, 'right'); assert.equal(ctx.textBaseline, 'top');
    near(position.endsWith('Right') ? layout.x + layout.w : layout.x, position.endsWith('Right') ? 630 : 10);
    near(position.startsWith('bottom') ? layout.y + layout.h : layout.y, position.startsWith('bottom') ? 310 : 54);
  }
});
ok('width-only table metrics reserve advance plus safety insets and bounded plain text', () => {
  const ctx = new TableInkContext({ 'N/20': { width: 22.249969482421875 }, Average: { width: 36.8740234375 } });
  const primitive = new ScriptDrawings(() => []), item = tableItem([['N/20', 'Average']]);
  const layout = primitive.tableLayout(ctx, item, 640, 320);
  assert.deepEqual(layout.cols, [24.249969482421875, 38.8740234375]);
  primitive.drawTable(ctx, item, 640, 320, {}); tableInkFits(ctx);
  near(ctx.painted[0].x, layout.x + 8 + 1); near(ctx.painted[1].x, layout.x + 8 + layout.cols[0] + 14 + 1);
});
ok('table obstacle and actually painted outer rectangle use exactly the same ink-aware layout', () => {
  const table = tableItem([['N/20', 'Last Range', 'Average'], ['ASIA', '276.8573', '299.1186'], ['ASIA', '200.2699', '252.1942']]);
  const f = fixture([drawText('PDL', 50, { t1: 230 }), table], 400, 200), ctx = new TableInkContext();
  f.primitive.draw({ useMediaCoordinateSpace: (fn) => fn({ context: ctx, mediaSize: { width: 400, height: 200 } }) }, 'top');
  const obstacle = f.primitive.textObstacles.find((r) => r.kind === 'table'), painted = ctx.fills[0];
  assert.deepEqual({ left: obstacle.left, top: obstacle.top, right: obstacle.right, bottom: obstacle.bottom },
    { left: painted.x, top: painted.y, right: painted.x + painted.w, bottom: painted.y + painted.h });
  disjoint(f.primitive.textLayout, 400, 200, [obstacle]);
  // Only table cells have cell clips; opt-in labels retain the enclosing pane clip instead.
  tableInkFits({ ...ctx, painted: ctx.painted.filter((p) => p.text !== 'PDL') });
});
ok('narrow ink-aware tables retain pane bounds and nonoverlapping cell clips without changing text/font', () => {
  const primitive = new ScriptDrawings(() => []), rows = [['Average', 'N/20', 'Last Range'], ['299.1186', 'ASIA', '276.8573']];
  for (const width of [80, 120, 240]) {
    const ctx = new TableInkContext(), item = tableItem(rows), layout = primitive.tableLayout(ctx, item, width, 160);
    primitive.drawTable(ctx, item, width, 160, {});
    near(layout.w, Math.min(width - 20, layout.natural)); near(layout.x + layout.w, width - 10);
    for (const [i, p] of ctx.painted.entries()) {
      assert.ok(p.clip.left >= layout.x && p.clip.right <= layout.x + layout.w);
      if (i % 3) assert.ok(ctx.painted[i - 1].clip.right <= p.clip.left);
    }
    assert.deepEqual(ctx.text.map((p) => p.text), rows.flat());
    assert.ok(ctx.text.every((p) => p.font === '10px sans-serif' && p.maxWidth === undefined && p.color === item.color));
  }
});
// Frozen Chromium footer-caption metrics from source-COSUHN/resize-collision-diagnostic.json.
// Native 1360x860 window: the actual pane is 932x756 CSS px with a (48,48) global offset.
const nativeFooterMetric = { width: 24.979949951171875, actualBoundingBoxLeft: 0,
  actualBoundingBoxRight: 25.429962158203125, actualBoundingBoxAscent: 9.203125, actualBoundingBoxDescent: -0.203125 };
const nativeFooterMetrics = { '12:00': nativeFooterMetric, '09:30': nativeFooterMetric };
const footerItem = (text = '09:30', t1 = 100, options = {}) => ({ type: 'vline', text, t1, width: 2, style: 'dotted', color: '#008000', avoidOverlap: true, ...options });
const frozenFooters = () => [footerItem('12:00', 751.5396317053643, { color: '#ffa500' }), footerItem('09:30', 729.1537229783827)];
function paintFooters(f, ctx = new TableInkContext(nativeFooterMetrics), layer = 'top') {
  const { width, height } = f.state;
  if (f.elements) f.elements.host.rect = f.elements.pane.rect = { left: 100, top: 80, width, height };
  f.primitive.draw({ useMediaCoordinateSpace: (fn) => fn({ context: ctx, mediaSize: { width, height } }) }, layer);
  assert.equal(ctx.stack.length, 0); assert.equal(ctx.clipStack.length, 0); assert.equal(ctx.clipBounds, null); return ctx;
}
function rawInkSeparated(a, b, gap = 2) {
  // Independent from production bounds/intersectsText; these rectangles come from raw Canvas metrics.
  assert.ok(a.right + gap <= b.left + 1e-7 || b.right + gap <= a.left + 1e-7 ||
    a.bottom + gap <= b.top + 1e-7 || b.bottom + gap <= a.top + 1e-7, `raw ink needs ${gap}px gap: ${JSON.stringify({ a, b })}`);
}
ok('frozen native 09:30/12:00 bottom-baseline collision is resolved by explicit caption opt-in alone', () => {
  const items = frozenFooters(), legacy = paintFooters(fixture(items.map(({ avoidOverlap, ...v }) => v), 932, 756));
  near(items[0].t1 - items[1].t1, 22.3859087269816);
  near(legacy.painted[1].ink.right - legacy.painted[0].ink.left, 3.0440534312215); // The genuine pre-fix failure.
  const f = fixture(items, 932, 756), ctx = paintFooters(f);
  assert.equal(ctx.painted.length, 2); rawInkSeparated(ctx.painted[0].ink, ctx.painted[1].ink);
  assert.equal(f.primitive.textLayout.length, 2); assert.ok(f.primitive.textLayout.every((p) => p.type === 'vline' && p.status === 'placed'));
  assert.ok(ctx.text.every((p) => p.font === '10px sans-serif' && p.align === 'left' && p.baseline === 'bottom' && p.maxWidth === undefined));
  disjoint(f.primitive.textLayout, 932, 756);
});
ok('vline cleaner admits strict true only for a bounded nonempty caption and preserves the full legacy shape', () => {
  const base = { type: 'vline', i1: 2, text: '09:30', color: '#008000', width: 2, style: 'dotted', p1: 999, fontSize: 24, align: 'right', bounds: {} };
  const plain = { type: 'vline', i1: 2, color: '#008000', width: 2, style: 'dotted', text: '09:30' };
  for (const avoidOverlap of [undefined, false, null, 0, 1, 'true', [], {}]) assert.deepEqual(cleanDrawing({ ...base, avoidOverlap }, 4, safeColor), plain);
  assert.deepEqual(cleanDrawing({ ...base, avoidOverlap: true }, 4, safeColor), { ...plain, avoidOverlap: true });
  for (const text of ['', null, undefined, [], {}]) {
    const cleaned = cleanDrawing({ ...base, text, avoidOverlap: true }, 4, safeColor);
    assert.equal(cleaned.text, ''); assert.equal('avoidOverlap' in cleaned, false); assert.equal('p1' in cleaned, false);
  }
  assert.equal(cleanDrawing({ ...base, text: 0, avoidOverlap: true }, 4, safeColor).avoidOverlap, true);
  const bounded = cleanDrawing({ ...base, text: 'x'.repeat(100), avoidOverlap: true }, 4, safeColor);
  assert.equal(bounded.text, 'x'.repeat(40)); assert.equal(bounded.avoidOverlap, true);
});
ok('worker, draw API and hostile page boundary preserve only explicit caption opt-in and never a fake price', () => {
  const code = `draw.vline(3,{text:'09:30',avoidOverlap:true,p1:999,fontSize:24}); draw.vline(2,{text:'12:00',avoidOverlap:'true'}); draw.vline(1,{text:'',avoidOverlap:true});`;
  const r = run(code); assert.equal(r.ok, true, r.error);
  const page = sanitizeResult(r.result, { bars: 4 }); assert.deepEqual(page.drawings, r.result.drawings);
  assert.equal(page.drawings[0].avoidOverlap, true); assert.equal(page.drawings[0].i1, 3);
  for (const item of page.drawings) { assert.equal('p1' in item, false); assert.equal('fontSize' in item, false); }
  for (const item of page.drawings.slice(1)) assert.equal('avoidOverlap' in item, false);
  for (const avoidOverlap of [undefined, false, 'true', 1, {}]) {
    const forged = sanitizeResult({ ...r.result, drawings: [{ ...r.result.drawings[0], avoidOverlap, p1: 999 }] }, { bars: 4 }).drawings[0];
    assert.equal('avoidOverlap' in forged, false); assert.equal('p1' in forged, false);
  }
  const items = []; createDrawingApi(4, items, safeColor).vline(3, { text: '09:30', avoidOverlap: true });
  assert.equal(items[0].avoidOverlap, true); assert.equal('p1' in items[0], false);
  const suppressed = run(code, { noPlots: true }); assert.equal(suppressed.ok, true); assert.deepEqual(suppressed.result.drawings, []);
});
ok('omitted, false and nonboolean caption flags leave every legacy fill and vertical stroke exactly unchanged', () => {
  const control = paintFooters(fixture(frozenFooters().map(({ avoidOverlap, ...v }) => v), 932, 756));
  for (const avoidOverlap of [undefined, false, null, 0, 1, 'true', {}]) {
    const f = fixture(frozenFooters().map((v) => ({ ...v, avoidOverlap })), 932, 756);
    f.series.priceToCoordinate = () => { throw new Error('a vline has no price coordinate'); };
    const ctx = paintFooters(f); assert.deepEqual(ctx.text, control.text); assert.deepEqual(ctx.strokes, control.strokes);
    assert.deepEqual(f.primitive.textLayout, []); assert.equal(f.primitive.textOverflow.element, null);
  }
  assert.deepEqual(control.text.map(({ x, y, font, align, baseline }) => ({ x, y, font, align, baseline })),
    [{ x: 755.5396317053643, y: 751, font: '10px sans-serif', align: 'left', baseline: 'bottom' },
      { x: 733.1537229783827, y: 751, font: '10px sans-serif', align: 'left', baseline: 'bottom' }]);
});
ok('an isolated opted footer retains its exact old fill with a real time/footer anchor and no price', () => {
  const item = footerItem('09:30', 100), f = fixture([item]);
  f.series.priceToCoordinate = () => { throw new Error('caption layout must not invent a price'); };
  const ctx = new TableInkContext(nativeFooterMetrics); Object.assign(ctx, { font: '24px serif', textAlign: 'right', textBaseline: 'top' });
  paintFooters(f, ctx); const plain = paintFooters(fixture([{ ...item, avoidOverlap: undefined }]));
  assert.deepEqual(ctx.text, plain.text); assert.deepEqual(ctx.strokes, plain.strokes);
  const [record] = f.primitive.textLayout;
  assert.equal(record.type, 'vline'); assert.equal(record.t1, 100); assert.equal(record.anchorX, 100); assert.equal(record.anchorY, 319);
  assert.equal(record.x, 104); assert.equal(record.y, 315); assert.equal(record.dx, 0); assert.equal(record.dy, 0); assert.equal(record.leader, null);
  assert.equal(record.fontSize, 10); assert.equal(record.align, 'left'); assert.equal(record.position, 'above'); assert.equal('p1' in record, false);
  assert.ok(ctx.measures.every((p) => p.font === '10px sans-serif' && p.align === 'left' && p.baseline === 'bottom'));
  assert.equal(ctx.font, '24px serif'); assert.equal(ctx.textAlign, 'right'); assert.equal(ctx.textBaseline, 'top');
});
ok('caption placement never skips, shifts or restyles its original full-height vertical lines', () => {
  const items = frozenFooters(), snapshot = structuredClone(items), f = fixture(items, 932, 756), ctx = paintFooters(f);
  const legacy = paintFooters(fixture(items.map(({ avoidOverlap, ...v }) => v), 932, 756));
  assert.deepEqual(ctx.strokes.filter((s) => s.alpha === 1), legacy.strokes); assert.deepEqual(items, snapshot);
  for (const [i, line] of legacy.strokes.entries()) {
    assert.deepEqual(line.path, [['M', items[i].t1, 0], ['L', items[i].t1, 756]]);
    assert.equal(line.color, items[i].color); assert.equal(line.width, 2); assert.deepEqual(line.dash, [1, 3]);
  }
  assert.equal('autoscaleInfo' in f.primitive, false); assert.equal('priceAxisViews' in f.primitive, false);
});
ok('opted captions and price text share one layout while later legacy captions and tables stay fixed obstacles', () => {
  const table = tableItem([['Stats', 'Range'], ['Last', '9.99']], { position: 'bottomRight' });
  const items = [footerItem('09:30', 60), drawText('PDL', 150, { t1: 60, position: 'above' }), footerItem('12:00', 60, { avoidOverlap: undefined }), table];
  const f = fixture(items, 240, 160), ctx = paintFooters(f), p = f.primitive;
  assert.deepEqual(p.textLayout.map((r) => [r.id, r.type]), [[0, 'vline'], [1, 'text']]);
  assert.deepEqual(p.textObstacles.map((r) => r.kind), ['vline', 'table']);
  const legacy = ctx.text.find((r) => r.text === '12:00'); assert.equal(legacy.x, 64); assert.equal(legacy.y, 155); assert.equal(legacy.baseline, 'bottom');
  assert.ok(p.textLayout.every((r) => r.status === 'placed')); disjoint(p.textLayout, 240, 160, p.textObstacles);
  for (const painted of ctx.painted.filter((r) => r.text === '09:30' || r.text === 'PDL')) {
    for (const other of ctx.painted.filter((r) => r !== painted)) rawInkSeparated(painted.ink, other.ink);
    rawInkSeparated(painted.ink, p.textObstacles.find((r) => r.kind === 'table'));
  }
});
ok('offscreen and missing time anchors skip captions without changing finite offscreen vline strokes', () => {
  const items = [-1, 0, 159, 160, null, Infinity].map((t1, i) => footerItem(`time ${i}`, t1));
  const f = fixture(items, 160, 80, true), ctx = paintFooters(f), records = f.primitive.textLayout;
  assert.deepEqual(records.map((r) => r.status), ['offscreen', 'placed', 'placed', 'offscreen', 'offscreen', 'offscreen']);
  assert.deepEqual(ctx.text.map((r) => r.text), ['time 1', 'time 2']); assert.equal(f.primitive.textOverflow.element, null);
  for (const r of records.filter((r) => r.status === 'offscreen')) {
    assert.equal('x' in r, false); assert.equal('y' in r, false); assert.equal('bounds' in r, false); assert.equal('p1' in r, false);
  }
  const plain = paintFooters(fixture(items.map(({ avoidOverlap, ...v }) => v), 160, 80));
  assert.deepEqual(ctx.strokes.filter((s) => s.alpha === 1), plain.strokes); assert.equal(plain.strokes.length, 4);
  const empty = fixture([footerItem('', 40)], 160, 80, true), noCaption = paintFooters(empty);
  assert.deepEqual(empty.primitive.textLayout, []); assert.deepEqual(noCaption.text, []); assert.equal(noCaption.strokes.length, 1);
});
ok('footer-only pan, zoom, resize and theme repaint remeasure time/footer anchors independently of the price scale', () => {
  const items = [footerItem('09:30', 100), footerItem('12:00', 110)], f = fixture(items, 240, 160);
  f.series.priceToCoordinate = () => { throw new Error('price scale must not affect captions'); }; paintFooters(f);
  Object.assign(f.state, { xScale: .5, xShift: 20, yScale: 99, yShift: -900, width: 120, height: 80, theme: { bg: '#fff', text: '#222' } });
  const ctx = paintFooters(f); assert.ok(ctx.measures.length >= 2);
  for (const [i, r] of f.primitive.textLayout.entries()) {
    assert.equal(r.anchorX, items[i].t1 * .5 + 20); assert.equal(r.anchorY, 79); assert.equal(r.status, 'placed');
    assert.equal(r.y, 75); assert.equal(ctx.text[i].color, items[i].color);
  }
  disjoint(f.primitive.textLayout, 120, 80); rawInkSeparated(ctx.painted[0].ink, ctx.painted[1].ink);
  const snapshot = structuredClone(f.primitive.textLayout); paintFooters(f); assert.deepEqual(f.primitive.textLayout, snapshot);
});
ok('narrow footer captions expand upward beyond 96px without losing time anchors or shrinking native glyphs', () => {
  const items = Array.from({ length: 15 }, (_, i) => footerItem(i % 2 ? '09:30' : '12:00', 15));
  const f = fixture(items, 30, 200), ctx = paintFooters(f), records = f.primitive.textLayout;
  assert.equal(ctx.text.length, 15); assert.ok(records.every((r) => r.status === 'placed' && r.anchorX === 15 && r.anchorY === 199));
  assert.ok(records.some((r) => r.dy < -96)); assert.ok(ctx.text.every((r) => r.font === '10px sans-serif' && r.maxWidth === undefined));
  disjoint(records, 30, 200);
  for (const [i, r] of ctx.painted.entries()) {
    assert.ok(r.ink.left >= -1e-7 && r.ink.right <= 30 + 1e-7 && r.ink.top >= 0 && r.ink.bottom < 199);
    for (const other of ctx.painted.slice(0, i)) rawInkSeparated(r.ink, other.ink);
  }
});
function rawSegmentHitsInk(a, b, ink) {
  let lo = 0, hi = 1;
  for (const [p, d, min, max] of [[a.x, b.x - a.x, ink.left, ink.right], [a.y, b.y - a.y, ink.top, ink.bottom]]) {
    if (Math.abs(d) < 1e-10) { if (p <= min || p >= max) return false; }
    else { const ts = [(min - p) / d, (max - p) / d].sort((x, y) => x - y); lo = Math.max(lo, ts[0]); hi = Math.min(hi, ts[1]); }
  }
  return hi - lo > 1e-9;
}
ok('displaced caption leaders originate at the actual footer and thin paint segments never cross any raw caption ink', () => {
  const f = fixture(frozenFooters(), 932, 756), ctx = paintFooters(f), moved = f.primitive.textLayout.find((r) => r.leader);
  assert.ok(moved); assert.deepEqual(moved.leader.from, { x: moved.t1, y: 755 });
  const leaders = ctx.strokes.filter((s) => s.alpha === .65); assert.ok(leaders.some((s) => s.path.length >= 2));
  for (const stroke of leaders) {
    assert.equal(stroke.width, 1); assert.equal(stroke.color, moved.color);
    let start;
    for (const [cmd, x, y] of stroke.path) {
      if (cmd === 'M') start = { x, y };
      else if (cmd === 'L') { for (const r of ctx.painted) assert.equal(rawSegmentHitsInk(start, { x, y }, r.ink), false); start = { x, y }; }
    }
  }
});
ok('footer-only density retains every full caption/time/type/color in accessible overflow without a fake price', () => {
  const items = Array.from({ length: 80 }, (_, i) => footerItem(i % 4 ? `09:30 <b>session ${i}</b>` : '09:30', 60 + i / 100));
  const f = fixture(items, 160, 80, true), ctx = paintFooters(f), p = f.primitive;
  const over = p.textLayout.filter((r) => r.status === 'overflow'), placed = p.textLayout.filter((r) => r.status === 'placed');
  assert.ok(over.length > 0 && placed.length > 0); assert.equal(p.textLayout.length, items.length); assert.equal(ctx.text.length, placed.length);
  assert.equal(ctx.strokes.filter((s) => s.alpha === 1).length, items.length); disjoint(p.textLayout, 160, 80, p.textObstacles);
  const panel = p.textOverflow.element, list = panel.children[1]; assert.equal(list.children.length, over.length); assert.equal(list.attributes.tabindex, '0');
  for (const [i, r] of over.entries()) {
    const row = list.children[i]; assert.equal(r.type, 'vline'); assert.equal('p1' in r, false); assert.equal(r.anchorY, 79);
    for (const key of ['x', 'y', 'bounds']) assert.equal(key in r, false);
    near(r.preferred.x, r.anchorX + 4); near(r.preferred.y, 75);
    assert.equal(row.dataset.scriptTextIndex, String(r.id)); assert.equal(row.dataset.type, 'vline'); assert.equal(row.dataset.time, String(r.t1));
    assert.equal(row.dataset.text, r.text); assert.equal(row.children[1].textContent, r.text); assert.equal(row.dataset.color, r.color);
    assert.equal('price' in row.dataset, false); assert.doesNotMatch(row.textContent, /Price:|undefined|NaN/); assert.match(row.children[2].textContent, /Vertical-line caption/);
  }
  panel.open = true; paintFooters(f); const rows = [...list.children]; list.scrollTop = 20; paintFooters(f);
  assert.deepEqual(list.children, rows); assert.equal(list.scrollTop, 20);
  p.setHidden(true); assert.equal(p.textOverflow.element, null); assert.deepEqual(p.textLayout, []);
  items.splice(3); f.state.width = 640; f.state.height = 320; p.setHidden(false); paintFooters(f);
  assert.equal(p.textOverflow.element, null); assert.ok(p.textLayout.every((r) => r.status === 'placed'));
});
ok('mixed price/caption overflow preserves actual prices only on price text and preserves all original times', () => {
  const items = Array.from({ length: 120 }, (_, i) => i % 2 ? footerItem(`09:30 #${i}`, 60) : drawText(`PDL #${i}`, 30.123456789, { t1: 60 }));
  const f = fixture(items, 120, 90, true); paintFooters(f); const p = f.primitive, over = p.textLayout.filter((r) => r.status === 'overflow');
  assert.ok(over.some((r) => r.type === 'vline')); assert.ok(over.some((r) => r.type === 'text'));
  const rows = p.textOverflow.element.children[1].children; assert.equal(rows.length, over.length);
  for (const [i, r] of over.entries()) {
    const row = rows[i]; assert.equal(row.dataset.type, r.type); assert.equal(row.dataset.time, '60'); assert.equal(row.dataset.text, items[r.id].text);
    if (r.type === 'vline') { assert.equal('p1' in r, false); assert.equal('price' in row.dataset, false); assert.doesNotMatch(row.textContent, /Price:|undefined|NaN/); }
    else { assert.equal(r.p1, 30.123456789); assert.equal(row.dataset.price, '30.123456789'); assert.match(row.children[2].textContent, /Price: 30\.123456789/); }
  }
});
ok('overflow row identity includes drawing type and cannot reuse a stale price row for a caption', () => {
  const f = fixture([], 160, 80, true), panel = f.primitive.textOverflow;
  const options = { chart: f.chart, series: f.series, width: 160, height: 80, theme: {}, obstacles: [] };
  const record = { id: 0, type: 'text', text: 'same name', p1: 123, t1: 1700000000, color: '#008000', reason: 'no-free-slot' };
  panel.update([record], options); const list = panel.element.children[1], old = list.children[0]; assert.equal(old.dataset.price, '123');
  // Even if a direct caller supplies a stale p1, type owns the description; no invented price.
  panel.update([{ ...record, type: 'vline' }], options); const row = list.children[0]; assert.notEqual(row, old);
  assert.equal(row.dataset.type, 'vline'); assert.equal(row.dataset.time, '1700000000'); assert.equal('price' in row.dataset, false); assert.doesNotMatch(row.textContent, /Price:|undefined|NaN/);
});
console.log(`\n${count} script text layout checks passed`);

// Frozen source-G8jKje extreme-physical-space: 126x136 CSS px, native DPR 1.5.
// Font metrics and true projected anchors are captured inputs, NOT diagnostic paint exemptions.
// Preserve original drawing-array IDs, real prices/times, full names and offscreen identities.
const overflowNativeMetrics = Object.fromEntries([
  ['Close', 'left', 'middle', 25.449264526367188, 0, 25.909271240234375, 4.203125, 4.796875],
  ['16:00', 'left', 'bottom', 24.979949951171875, 0, 25.429962158203125, 9.203125, -0.203125],
  ['NYPM High', 'center', 'top', 50.96995544433594, 25.48497772216797, 25.41498565673828, -0.796875, 11.796875],
  ['NYPM Low', 'center', 'top', 48.512939453125, 24.2564697265625, 25.236480712890625, -0.796875, 9.796875],
  ['Midday', 'left', 'middle', 34.10997009277344, 0, 34.89997863769531, 4.203125, 6.796875],
  ['12:00', 'left', 'bottom', 24.979949951171875, 0, 25.429962158203125, 9.203125, -0.203125],
  ['NYAM High', 'center', 'top', 50.53974914550781, 25.269874572753906, 25.19988250732422, -0.796875, 11.796875],
  ['NYAM Low', 'left', 'middle', 48.082733154296875, 0, 49.062744140625, 4.203125, 4.796875],
  ['NY Open', 'left', 'middle', 40.03996276855469, 0, 39.939971923828125, 4.203125, 6.796875],
  ['09:30', 'left', 'bottom', 24.979949951171875, 0, 25.429962158203125, 9.203125, -0.203125],
  ['LNDN High', 'center', 'top', 50.74995422363281, 25.374977111816406, 25.30498504638672, -0.796875, 11.796875],
  ['LNDN Low', 'center', 'top', 48.292938232421875, 24.146469116210938, 25.126480102539062, -0.796875, 9.796875],
  ['PDH', 'left', 'middle', 20.489974975585938, 0, 20.209976196289062, 4.203125, 3.796875],
  ['PDL', 'left', 'middle', 18.639968872070312, 0, 19.209976196289062, 4.203125, 3.796875],
  ['PD Mid', 'left', 'middle', 32.51995849609375, 0, 32.31996154785156, 4.203125, 4.796875],
  ['ASIA High', 'center', 'top', 45.029937744140625, 23.514968872070312, 22.444976806640625, -0.796875, 11.796875],
  ['NYAM Low', 'center', 'top', 48.082733154296875, 24.041366577148438, 25.021377563476562, -0.796875, 9.796875],
].map(([text, align, base, width, left, right, ascent, descent]) => [`${text}|${align}|${base}`,
  { width, actualBoundingBoxLeft: left, actualBoundingBoxRight: right, actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent }]));
const overflowNativeRows = [
  [2, 'text', 'Close', 58201.28979346589, 1795956900, '#ff0000', 'left', 'right', 120.25, 67.99651667906778],
  [3, 'vline', '16:00', null, 1795928400, '#ff0000', 'left', 'above', 72.75, 135],
  [6, 'text', 'NYPM High', 58275.99883918832, 1795929000, '#e040fb', 'center', 'below', 73.75, 30.613533229004616],
  [8, 'text', 'NYPM Low', 58161.99605101292, 1795929000, '#e040fb', 'center', 'below', 73.75, 87.65835695029861],
  [10, 'text', 'Midday', 58198.99642139796, 1795956900, '#ffa500', 'left', 'right', 120.25, 69.14407637858169],
  [11, 'vline', '12:00', null, 1795914000, '#ffa500', 'left', 'above', 48.75, 135],
  [14, 'text', 'NYAM High', 58221.99864226426, 1795912200, '#089981', 'center', 'below', 45.75, 57.63420319462574],
  [16, 'text', 'NYAM Low', 58100, 1795956900, '#089981', 'left', 'right', 120.25, 118.68],
  [18, 'text', 'NY Open', 58163.553010487914, 1795956900, '#0000ff', 'left', 'right', 120.25, 86.87928408538072],
  [19, 'vline', '09:30', null, 1795905000, '#008000', 'left', 'above', 33.75, 135],
  [22, 'text', 'LNDN High', 58231.829090506544, 1795912200, '#f23645', 'center', 'below', 45.75, 52.715234140820655],
  [24, 'text', 'LNDN Low', 58140.004180331605, 1795900200, '#f23645', 'center', 'below', 25.75, 98.66267014645197],
  [26, 'text', 'PDH', 58310, 1795956900, '#787b86', 'left', 'right', 120.25, 13.599999999999994],
  [28, 'text', 'PDL', 58100, 1795956900, '#787b86', 'left', 'right', 120.25, 118.68],
  [30, 'text', 'PD Mid', 58205, 1795956900, '#787b86', 'left', 'right', 120.25, 66.13999999999999],
  [33, 'text', 'ASIA High', 58287.99728138312, 1795929000, '#2962ff', 'center', 'below', 73.75, 24.60974129648497],
  [35, 'text', 'ASIA Low', 58172.00382903306, 1795878000, '#2962ff', 'center', 'below', -11.25, 82.65065545336063],
  [38, 'text', 'NYPM High', 58275.99883918832, 1795842600, '#e040fb', 'center', 'below', -70.25, 30.613533229004616],
  [40, 'text', 'NYPM Low', 58161.99605101292, 1795842600, '#e040fb', 'center', 'below', -70.25, 87.65835695029861],
  [43, 'text', 'NYAM High', 58221.99864226426, 1795825800, '#089981', 'center', 'below', -98.25, 57.63420319462574],
  [45, 'text', 'NYAM Low', 58105, 1795900200, '#089981', 'center', 'below', 25.75, 116.17809523809524],
  [48, 'text', 'LNDN High', 58231.829090506544, 1795825800, '#f23645', 'center', 'below', -98.25, 52.715234140820655],
  [50, 'text', 'LNDN Low', 58140.004180331605, 1795813800, '#f23645', 'center', 'below', -118.25, 98.66267014645197],
  [52, 'text', 'PDH', 58290, 1795870500, '#787b86', 'left', 'right', -23.75, 23.60761904761904],
  [54, 'text', 'PDL', 58080, 1795870500, '#787b86', 'left', 'right', -23.75, 128.68761904761905],
  [56, 'text', 'PD Mid', 58185, 1795870500, '#787b86', 'left', 'right', -23.75, 76.14761904761905],
  [59, 'text', 'ASIA High', 58267.99728138312, 1795825800, '#2962ff', 'center', 'below', -98.25, 34.617360344104014],
  [61, 'text', 'ASIA Low', 58152.00382903306, 1795791600, '#2962ff', 'center', 'below', -155.25, 92.65827450097967],
  [64, 'text', 'NYPM High', 58255.99883918832, 1795756200, '#e040fb', 'center', 'below', -214.25, 40.62115227662366],
  [66, 'text', 'NYPM Low', 58141.99605101292, 1795756200, '#e040fb', 'center', 'below', -214.25, 97.66597599791767],
  [69, 'text', 'NYAM High', 58201.99864226426, 1795739400, '#089981', 'center', 'below', -242.25, 67.64182224224479],
  [71, 'text', 'NYAM Low', 58085, 1795956900, '#089981', 'left', 'right', 120.25, 126.18571428571428],
  [74, 'text', 'LNDN High', 58211.829090506544, 1795739400, '#f23645', 'center', 'below', -242.25, 62.7228531884397],
  [76, 'text', 'LNDN Low', 58120.004180331605, 1795727400, '#f23645', 'center', 'below', -262.25, 108.67028919407102],
  [78, 'text', 'PDH', 58270, 1795784100, '#787b86', 'left', 'right', -167.75, 33.615238095238084],
  [80, 'text', 'PDL', 58060, 1795784100, '#787b86', 'left', 'right', -167.75, 138.6952380952381],
  [82, 'text', 'PD Mid', 58165, 1795784100, '#787b86', 'left', 'right', -167.75, 86.15523809523809],
  [84, 'text', 'ASIA High', 58247.99728138312, 1795739400, '#2962ff', 'center', 'below', -242.25, 44.62497939172306],
  [86, 'text', 'ASIA Low', 58132.00382903306, 1795705200, '#2962ff', 'center', 'below', -299.25, 102.66589354859872],
];
class OverflowNativeContext extends TableInkContext {
  measureText(text) {
    const metrics = overflowNativeMetrics[`${text}|${this.textAlign}|${this.textBaseline}`];
    if (!metrics) return super.measureText(text);
    assert.equal(this.font, '10px sans-serif');
    const copy = { ...metrics }; this.measures.push({ text, font: this.font, align: this.textAlign, baseline: this.textBaseline, metrics: copy }); return copy;
  }
}
function overflowNativeFixture(withDOM = true) {
  // Empty non-text placeholders keep original IDs without introducing extra ink/obstacles.
  const items = Array.from({ length: 87 }, () => ({ type: 'line', t1: null, t2: null, p1: null, p2: null }));
  const times = new Map(), prices = new Map();
  for (const [id, type, text, p1, t1, color, align, position, x, y] of overflowNativeRows) {
    items[id] = type === 'vline' ? footerItem(text, t1, { color, width: 1 }) : drawText(text, p1, { t1, color, align, position });
    times.set(t1, x); if (type === 'text') prices.set(p1, y);
  }
  const f = fixture(items, 126, 136, withDOM);
  f.chart.timeScale = () => ({ timeToCoordinate: (t) => times.get(t) ?? null, options: () => ({ barSpacing: .5 }) });
  f.series.priceToCoordinate = (p) => prices.get(p) ?? null;
  return { ...f, items, paintNative: () => paintFooters(f, new OverflowNativeContext()) };
}
function overflowNaturalLabels(f) {
  const ctx = new OverflowNativeContext();
  return overflowNativeRows.map(([id, type, , , , , , , anchorX]) => {
    const item = f.items[id], anchorY = type === 'vline' ? f.state.height - 1 : f.series.priceToCoordinate(item.p1);
    const identity = { ...item, ...(type === 'vline' ? { fontSize: 10, align: 'left', position: 'above' } : {}), id, anchorX, anchorY };
    if (anchorX < 0 || anchorX >= f.state.width || anchorY < 0 || anchorY >= f.state.height) return { ...identity, bounds: null };
    const x = anchorX + (type === 'vline' ? 4 : item.align === 'center' ? 0 : item.align === 'right' ? -6 : 6);
    const y = type === 'vline' ? f.state.height - 5 : anchorY + (item.position === 'below' ? 4 : item.position === 'above' ? -4 : 0);
    ctx.font = '10px sans-serif'; ctx.textAlign = identity.align; ctx.textBaseline = baseline(identity.position);
    return { ...identity, x, y, bounds: measureTextBounds(ctx, item.text, x, y, 10) };
  });
}
const overflowNativePlaced = [2, 6, 8, 10, 11, 14, 18, 19, 26, 30, 33];
const overflowNativeReasons = [[3, 'overflow-ui-obscures-leader'], [16, 'overflow-ui-obscures-anchor'],
  [22, 'no-free-slot'], [24, 'no-free-slot'], [28, 'overflow-ui-obscures-anchor'], [45, 'no-free-slot'], [71, 'overflow-ui-obscures-anchor']];
const overflowNativePanel = { left: 50, right: 122, top: 104, bottom: 132 };
ok('126x136 native counterexample keeps the fixed badge and yields exactly 11 placed, 7 honest overflow, 21 offscreen', () => {
  const f = overflowNativeFixture(); f.paintNative(); const records = f.primitive.textLayout;
  assert.deepEqual(f.primitive.textOverflow.bounds, overflowNativePanel);
  assert.deepEqual(records.filter((r) => r.status === 'placed').map((r) => r.id), overflowNativePlaced);
  assert.deepEqual(records.filter((r) => r.status === 'overflow').map((r) => [r.id, r.reason]), overflowNativeReasons);
  assert.equal(records.filter((r) => r.status === 'offscreen').length, 21);
  const unfiltered = layoutScriptText(overflowNaturalLabels(f), { width: 126, height: 136, obstacles: [overflowNativePanel] });
  assert.equal(unfiltered.filter((r) => r.status === 'placed').length, 15);
  const nyam = unfiltered.find((r) => r.id === 16); near(nyam.anchorX, 120.25); near(nyam.anchorY, 118.68);
  near(nyam.leader.to.x, 120.25); near(nyam.leader.to.y, 90.45523195029861);
});
ok('B preserves every unaffected record and coordinate from the existing full-pane second layout', () => {
  const f = overflowNativeFixture(); f.paintNative();
  const unfiltered = layoutScriptText(overflowNaturalLabels(f), { width: 126, height: 136, obstacles: [overflowNativePanel] });
  for (const item of f.primitive.textLayout.filter((r) => !r.reason?.startsWith('overflow-ui-')))
    assert.deepEqual(item, unfiltered.find((r) => r.id === item.id));
  disjoint(f.primitive.textLayout, 126, 136, [overflowNativePanel]);
});
ok('a real footer anchor outside UI still overflows when only its displaced route is actually cut', () => {
  const f = overflowNativeFixture(); f.paintNative();
  const item = f.primitive.textLayout.find((r) => r.id === 3);
  assert.equal(item.status, 'overflow'); assert.equal(item.reason, 'overflow-ui-obscures-leader');
  assert.equal(item.anchorX, 72.75); assert.equal(item.anchorY, 135); assert.ok(item.anchorY > overflowNativePanel.bottom + 1);
  const before = layoutScriptText(overflowNaturalLabels(f), { width: 126, height: 136, obstacles: [overflowNativePanel] }).find((r) => r.id === 3);
  assert.ok(rawSegmentHitsInk(before.leader.from, before.leader.to, { left: 49, right: 123, top: 103, bottom: 133 }));
});
ok('UI overflow keeps full price/caption identity and natural preferred metrics but no stale placed geometry', () => {
  const f = overflowNativeFixture(); f.paintNative(); const natural = overflowNaturalLabels(f);
  for (const r of f.primitive.textLayout.filter((r) => r.reason?.startsWith('overflow-ui-'))) {
    const source = natural.find((p) => p.id === r.id), { x, y, bounds, ...identity } = source;
    assert.deepEqual(r, { ...identity, status: 'overflow', reason: r.reason, preferred: { x, y, bounds } });
    for (const key of ['x', 'y', 'bounds', 'leader', 'dx', 'dy']) assert.equal(key in r, false);
  }
  const records = f.primitive.textLayout;
  assert.deepEqual([16, 28].map((id) => records.find((r) => r.id === id).p1), [58100, 58100]);
  assert.equal(records.find((r) => r.id === 71).p1, 58085);
  assert.equal('p1' in records.find((r) => r.id === 3), false);
});
ok('one final DOM list commit retains all seven full names, exact prices/times and the price-free vline row', () => {
  const f = overflowNativeFixture(), ui = f.primitive.textOverflow, calls = [], original = ui.update.bind(ui);
  ui.update = (records, options) => { calls.push({ ids: records.map((r) => r.id), preview: options.preview === true }); return original(records, options); };
  f.paintNative(); assert.deepEqual(calls.map((c) => c.preview), [true, false]);
  assert.deepEqual(calls[1].ids, overflowNativeReasons.map(([id]) => id));
  const rows = ui.element.children[1].children; assert.equal(rows.length, 7); assert.equal(ui.element.children[0].textContent, '+7');
  for (const row of rows) {
    const r = f.primitive.textLayout.find((p) => p.id === Number(row.dataset.scriptTextIndex));
    assert.equal(row.dataset.type, r.type); assert.equal(row.dataset.text, r.text); assert.equal(row.children[1].textContent, r.text);
    assert.equal(row.dataset.time, String(r.t1)); assert.equal(row.dataset.color, r.color); assert.match(row.textContent, new RegExp(r.color));
    if (r.type === 'vline') { assert.equal('price' in row.dataset, false); assert.doesNotMatch(row.textContent, /Price:|undefined|NaN/); }
    else { assert.equal(row.dataset.price, String(r.p1)); assert.ok(row.textContent.includes(`Price: ${r.p1}`)); }
  }
  assert.equal(rows.filter((r) => r.dataset.text === 'NYAM Low').length, 3);
});
ok('B paints every safe full name at unchanged size/color and no UI-overflow name on Canvas', () => {
  const f = overflowNativeFixture(), ctx = f.paintNative(), placed = f.primitive.textLayout.filter((r) => r.status === 'placed');
  assert.deepEqual(ctx.text.map((p) => p.text), placed.map((r) => r.text)); assert.equal(ctx.text.length, 11);
  for (const [i, p] of ctx.text.entries()) {
    assert.equal(p.font, '10px sans-serif'); assert.equal(p.color, placed[i].color); assert.equal(p.align, placed[i].align);
    assert.equal(p.baseline, baseline(placed[i].position)); assert.equal(p.maxWidth, undefined);
    near(p.x, placed[i].x); near(p.y, placed[i].y);
  }
  assert.ok(!ctx.text.some((p) => ['16:00', 'PDL', 'NYAM Low'].includes(p.text)));
  for (const [i, p] of ctx.painted.entries()) {
    rawInkSeparated(p.ink, overflowNativePanel);
    for (const other of ctx.painted.slice(0, i)) rawInkSeparated(p.ink, other.ink);
  }
});
ok('native-fixture price lines and full-height real-time vlines are byte-for-byte unchanged by B', () => {
  const f = overflowNativeFixture();
  f.items.push({ type: 'line', t1: 1795900200, t2: 1795956900, p1: 58100, p2: 58100, color: '#123456', width: 2, style: 'dashed' });
  const ctx = f.paintNative(), snapshots = ctx.strokes.filter((s) => s.alpha === 1);
  for (const item of f.items) if (item.avoidOverlap === true) item.avoidOverlap = false;
  const legacy = f.paintNative(); assert.deepEqual(snapshots, legacy.strokes); assert.equal(snapshots.length, 4);
  const horizontal = snapshots.find((s) => s.color === '#123456');
  assert.deepEqual(horizontal.path, [['M', 25.75, 118.68], ['L', 120.25, 118.68]]); assert.deepEqual(horizontal.dash, [5, 4]);
  for (const s of snapshots.filter((s) => s.color !== '#123456')) { assert.equal(s.path[0][2], 0); assert.equal(s.path[1][2], 136); assert.deepEqual(s.dash, [1, 3]); }
});
ok('safe native-fixture leaders remain nonzero and no painted dashed segment crosses UI or any raw name ink', () => {
  const f = overflowNativeFixture(), ctx = f.paintNative();
  const safe = f.primitive.textLayout.filter((r) => r.status === 'placed' && r.leader);
  assert.ok(safe.some((r) => r.id === 11));
  for (const r of safe) {
    const parts = textLeaderSegments(r.leader, [overflowNativePanel]); assert.equal(parts.length, 1);
    near(parts[0].from.x, r.anchorX); near(parts[0].from.y, r.anchorY); near(parts[0].to.x, r.leader.to.x); near(parts[0].to.y, r.leader.to.y);
  }
  let nonzero = 0;
  for (const s of ctx.strokes.filter((s) => s.alpha === .65 && s.dash.length)) for (let i = 1; i < s.path.length; i++) {
    if (s.path[i][0] !== 'L') continue;
    const a = { x: s.path[i - 1][1], y: s.path[i - 1][2] }, b = { x: s.path[i][1], y: s.path[i][2] };
    if (Math.hypot(b.x - a.x, b.y - a.y) > 0) nonzero++;
    assert.equal(rawSegmentHitsInk(a, b, { left: 49, right: 123, top: 103, bottom: 133 }), false);
    for (const p of ctx.painted) assert.equal(rawSegmentHitsInk(a, b, p.ink), false);
  }
  assert.ok(nonzero > 0);
});
ok('fixed-size badge and final identities are deterministic across repaint without list/scroll churn', () => {
  const f = overflowNativeFixture(), first = f.paintNative(), snapshot = structuredClone(f.primitive.textLayout), ui = f.primitive.textOverflow;
  const rows = [...ui.element.children[1].children]; ui.element.children[1].scrollTop = 23;
  const second = f.paintNative(); assert.deepEqual(f.primitive.textLayout, snapshot); assert.deepEqual(second.text, first.text); assert.deepEqual(second.strokes, first.strokes);
  assert.deepEqual(ui.bounds, overflowNativePanel); assert.equal(ui.element.children[0].textContent, '+7');
  rows.forEach((row, i) => assert.equal(ui.element.children[1].children[i], row)); assert.equal(ui.element.children[1].scrollTop, 23);
});
ok('no disclosure leaves the original full-pane solver result unchanged, including legitimate no-free-slot overflow', () => {
  const f = overflowNativeFixture(false); f.paintNative();
  assert.deepEqual(f.primitive.textLayout, layoutScriptText(overflowNaturalLabels(f), { width: 126, height: 136, obstacles: [] }));
  assert.equal(f.primitive.textLayout.filter((r) => r.status === 'placed').length, 17);
  assert.equal(f.primitive.textLayout.filter((r) => r.status === 'overflow').length, 1);
  assert.ok(!f.primitive.textLayout.some((r) => r.reason?.startsWith('overflow-ui-')));
});
ok('restoring enough room removes UI-specific overflow and narrowing restores the exact fixed-panel result', () => {
  const f = overflowNativeFixture(); f.paintNative(); const snapshot = structuredClone(f.primitive.textLayout);
  f.state.width = 1000; f.state.height = 600; const ctx = f.paintNative();
  assert.equal(f.primitive.textOverflow.element, null); assert.equal(f.primitive.textLayout.filter((r) => r.status === 'overflow').length, 0);
  assert.equal(ctx.text.length, 18); assert.ok(ctx.text.some((p) => p.text === '16:00')); assert.ok(ctx.text.some((p) => p.text === 'PDL'));
  assert.deepEqual(f.primitive.textLayout, layoutScriptText(overflowNaturalLabels(f), { width: 1000, height: 600, obstacles: [] }));
  f.state.width = 126; f.state.height = 136; f.paintNative(); assert.deepEqual(f.primitive.textLayout, snapshot);
});
function fixedOverflowUiFixture(item, panel) {
  const f = fixture([item], 200, 140), commits = [];
  // Isolate a known measured UI rectangle, not a native-paint exemption or a solver substitution.
  f.primitive.textOverflow.update = (records, options) => { if (!options.preview) commits.push(records); return panel; };
  return { ...f, commits };
}
ok('anchor guard uses exactly the existing 1px protection, without hiding an adjacent normally readable name', () => {
  const panel = { left: 50, right: 122, top: 50, bottom: 78 };
  const guarded = fixedOverflowUiFixture(drawText('normal', 60, { t1: 122.5, position: 'right' }), panel); guarded.paint();
  const r = guarded.primitive.textLayout[0]; assert.equal(r.status, 'overflow'); assert.equal(r.reason, 'overflow-ui-obscures-anchor');
  assert.equal(r.preferred.x, 128.5); assert.equal(r.p1, 60); assert.equal(r.t1, 122.5); assert.equal(guarded.commits[0][0], r);
  const safe = fixedOverflowUiFixture(drawText('normal', 60, { t1: 123.01, position: 'right' }), panel), ctx = safe.paint();
  assert.equal(safe.primitive.textLayout[0].status, 'placed'); assert.equal(safe.primitive.textLayout[0].x, 129.01); assert.equal(ctx.text[0].text, 'normal');
});
ok('a displaced zero-length leader with its true anchor inside its own native name is not unnecessarily hidden', () => {
  const f = fixedOverflowUiFixture(drawText('own', 60, { t1: 100, align: 'center', position: 'right' }), { left: 107, right: 179, top: 50, bottom: 78 });
  const ctx = f.paint(), r = f.primitive.textLayout[0]; assert.equal(r.status, 'placed'); assert.ok(Math.abs(r.dx) > 3);
  assert.deepEqual(r.leader, { from: { x: 100, y: 60 }, to: { x: 100, y: 60 } }); assert.equal(ctx.text[0].text, 'own');
  assert.ok(r.anchorX >= ctx.text[0].bounds.left && r.anchorX <= ctx.text[0].bounds.right);
  assert.ok(r.anchorY >= ctx.text[0].bounds.top && r.anchorY <= ctx.text[0].bounds.bottom);
});
ok('every independently free native-metric leader interval still has an actual nonzero recorded dashed segment', () => {
  const f = overflowNativeFixture(), ctx = f.paintNative();
  // Derive obstacles from raw fill metrics/advance, not layout bounds, diagnostics or the DOM UI.
  const ink = ctx.painted.map((p, i) => {
    const align = ctx.text[i].align, start = p.x + (align === 'center' ? -p.advance / 2 : align === 'right' ? -p.advance : 0);
    return { ...p.ink, left: Math.min(p.ink.left, start), right: Math.max(p.ink.right, start + p.advance) };
  });
  for (const r of f.primitive.textLayout.filter((p) => p.status === 'placed' && p.leader)) {
    const a = r.leader.from, b = r.leader.to, dx = b.x - a.x, dy = b.y - a.y;
    if (dx === 0 && dy === 0) {
      assert.ok(ink.some((p) => a.x >= p.left && a.x <= p.right && a.y >= p.top && a.y <= p.bottom)); continue;
    }
    const cuts = [];
    for (const p of ink) {
      let lo = 0, hi = 1;
      for (const [v, d, min, max] of [[a.x, dx, p.left - 1, p.right + 1], [a.y, dy, p.top - 1, p.bottom + 1]]) {
        if (d === 0) { if (v < min || v > max) { hi = -1; break; } }
        else { const ts = [(min - v) / d, (max - v) / d].sort((x, y) => x - y); lo = Math.max(lo, ts[0]); hi = Math.min(hi, ts[1]); }
      }
      if (hi >= lo) cuts.push([lo, hi]);
    }
    const offer = (lo, hi) => {
      if (hi - lo <= 1e-7) return;
      const t = (lo + hi) / 2, point = { x: a.x + dx * t, y: a.y + dy * t };
      assert.ok(ctx.strokes.some((s) => s.color === r.color && s.width === 1 && s.alpha === .65 && JSON.stringify(s.dash) === '[2,3]' &&
        s.path.some((end, i) => {
          if (end[0] !== 'L' || !i) return false;
          const start = s.path[i - 1], sx = end[1] - start[1], sy = end[2] - start[2], length = Math.hypot(sx, sy);
          if (!length) return false;
          const u = ((point.x - start[1]) * sx + (point.y - start[2]) * sy) / (length * length);
          return u >= -1e-7 && u <= 1 + 1e-7 && Math.abs((point.x - start[1]) * sy - (point.y - start[2]) * sx) / length <= 1e-7;
        })), `missing real dashed segment for ${r.id} ${r.text} on independent free interval ${lo}..${hi}`);
    };
    let at = 0;
    for (const [lo, hi] of cuts.sort((x, y) => x[0] - y[0])) { offer(at, lo); at = Math.max(at, hi); }
    offer(at, 1);
  }
});
console.log(`\n${count} script text layout checks passed (including fixed overflow-UI regressions)`);
