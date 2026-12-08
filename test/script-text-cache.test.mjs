// The text layout is reused across repaints until something that can move a name changes.
// Real ScriptDrawings primitive and layout; a Canvas stand-in that counts measurements.
import assert from 'node:assert/strict';
import { ScriptDrawings } from '../public/js/script-drawings.js';

let count = 0;
const ok = (name, fn) => { fn(); count++; console.log(`  ok ${name}`); };
const stack = [];
const painted = [];
const ctx = {
  font: '10px sans-serif', textAlign: 'left', textBaseline: 'middle',
  save() { stack.push({ font: this.font, textAlign: this.textAlign, textBaseline: this.textBaseline }); },
  restore() { Object.assign(this, stack.pop()); },
  beginPath() {}, rect() {}, clip() {}, moveTo() {}, lineTo() {}, stroke() {}, setLineDash() {}, fillRect() {}, strokeRect() {},
  measureText(t) { return { width: t.length * Number.parseFloat(this.font) * 0.6 }; },
  fillText(t, x, y) { painted.push([t, x, y]); },
};
let size = { width: 600, height: 400 };
const target = { useMediaCoordinateSpace(fn) { fn({ context: ctx, mediaSize: size }); } };
let dx = 0;
const chart = { timeScale: () => ({ timeToCoordinate: (t) => t + dx, options: () => ({ barSpacing: 10 }) }) };
const series = { priceToCoordinate: (p) => 400 - p };
// Two names at the same price: the second has to move, so the layout does real work.
let data = [
  { type: 'text', t1: 200, p1: 200, text: 'PDL', color: '#f00', fontSize: 10, position: 'below', align: 'left', avoidOverlap: true },
  { type: 'text', t1: 200, p1: 200, text: 'NYAM Low', color: '#0f0', fontSize: 10, position: 'below', align: 'left', avoidOverlap: true },
];
let theme = { bg: '#000', text: '#fff', border: '#444' };
const prim = new ScriptDrawings(() => data, () => theme);
prim.attached({ chart, series, requestUpdate: () => {} });
const paint = () => { painted.length = 0; prim.draw(target, 'top'); return painted.slice(); };

let first;
ok('the first repaint lays out and moves the colliding name', () => {
  first = paint();
  assert.equal(prim.textLayout.length, 2);
  assert.ok(prim.textLayout.every((r) => r.status === 'placed'));
  assert.notDeepEqual(first[0].slice(1), first[1].slice(1));
});
ok('an unchanged repaint (crosshair, live tick) reuses the layout and paints the same', () => {
  const layout = prim.textLayout;
  assert.deepEqual(paint(), first);
  assert.equal(prim.textLayout, layout, 'same layout object: no new search');
});
const changes = {
  'panning moves the anchors': () => { dx = 15; },
  'a new pane size': () => { size = { width: 500, height: 300 }; },
  'new text from the script': () => { data = data.map((d, i) => (i ? { ...d, text: 'NYAM.L' } : d)); },
  'a new font size': () => { data = data.map((d, i) => (i ? { ...d, fontSize: 12 } : d)); },
  'a new theme (the overflow list uses its colors)': () => { theme = { ...theme, bg: '#fff' }; },
};
for (const [what, change] of Object.entries(changes)) {
  ok(`${what} lays the names out again`, () => {
    paint(); const before = prim.textLayout;
    change();
    paint();
    assert.notEqual(prim.textLayout, before);
    const after = prim.textLayout; paint(); assert.equal(prim.textLayout, after, 'and is reused from then on');
  });
}
ok('opening the overflow list lays out again (the open list reserves more room)', () => {
  paint(); const before = prim.textLayout;
  prim.textOverflow.element = { open: true, remove() {} };
  paint(); assert.notEqual(prim.textLayout, before);
  prim.textOverflow.element = null;
});
ok('hiding, detaching or clearing forgets the cached layout', () => {
  paint(); const before = prim.textLayout;
  prim.setHidden(true); prim.setHidden(false);
  paint(); assert.notEqual(prim.textLayout, before);
});
ok('an overflow list in the legend flow depends on the page around it: never reused', () => {
  const real = prim.textOverflow.update.bind(prim.textOverflow);
  prim.textOverflow.update = (records, options) => {
    if (!records.length) return real(records, options);
    prim.textOverflow.mode = 'legend-flow'; return { left: 0, right: 1, top: 0, bottom: 1 };
  };
  try {
    // A pane so narrow that a name overflows.
    size = { width: 60, height: 40 };
    data = [0, 1, 2, 3].map((i) => ({ type: 'text', t1: 20, p1: 380, text: `Name ${i}`, color: '#f00', fontSize: 10, position: 'below', align: 'left', avoidOverlap: true }));
    paint(); const before = prim.textLayout;
    assert.ok(before.some((r) => r.status === 'overflow'));
    paint(); assert.notEqual(prim.textLayout, before);
  } finally { prim.textOverflow.update = real; prim.textOverflow.mode = null; }
});
globalThis.window = new EventTarget();
const { ChartView } = await import('../public/js/chart-view.js');
ok('replacing or clearing a script\'s drawings removes its overflow list and cached layout', () => {
  const view = Object.create(ChartView.prototype);
  view.main = { attachPrimitive(p) { p.attached({ chart, series, requestUpdate: () => {} }); }, detachPrimitive(p) { p.detached(); } };
  const entry = { def: { overlay: true }, inst: {}, series: [] };
  view.applyScriptDrawings(entry, [{ type: 'vline', i1: 0, color: '#fff', width: 1, style: 'solid', text: 'x', avoidOverlap: true }], [10]);
  const p = entry.drawPrim; let removed = 0;
  p.textOverflow.element = { open: false, remove: () => removed++ }; p._layoutKey = 'old'; p.textLayout = [{ status: 'overflow' }];
  view.clearScriptDrawings(entry);
  assert.equal(removed, 1); assert.equal(p.textOverflow.element, null); assert.equal(p._layoutKey, null); assert.deepEqual(p.textLayout, []);
});
console.log(`\n${count} script text cache checks passed`);
