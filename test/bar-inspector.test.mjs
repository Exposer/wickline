// Press-and-hold candle readout: the pure helpers and the gesture. Run: node test/bar-inspector.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BarInspector, HOLD_MS, HOLD_SLOP, barChange, barIndexAt, placeBox } from '../public/js/bar-inspector.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ok ${name}`); };

ok('change is close minus the same candle\'s open, as a percentage of that open', () => {
  const c = barChange({ open: 47568.58, high: 47700, low: 47552.88, close: 47696.69 });
  assert.equal(c.change.toFixed(2), '128.11');
  assert.equal(c.pct.toFixed(2), '0.27');
  const d = barChange({ open: 200, close: 190 });
  assert.equal(d.change, -10);
  assert.equal(d.pct, -5);
  assert.deepEqual(barChange({ open: 5, close: 5 }), { change: 0, pct: 0 });
});

ok('a zero open or missing prices never produce an infinite percentage', () => {
  assert.deepEqual(barChange({ open: 0, close: 3 }), { change: 3, pct: null });
  assert.equal(barChange({ open: NaN, close: 3 }), null);
  assert.equal(barChange(null), null);
});

ok('the bar under the pointer rounds to the nearest candle and stays within the loaded bars', () => {
  assert.equal(barIndexAt(4.4, 10), 4);
  assert.equal(barIndexAt(4.6, 10), 5);
  assert.equal(barIndexAt(-3, 10), 0);
  assert.equal(barIndexAt(25, 10), 9); // the empty space right of the last candle reads the last candle
  assert.equal(barIndexAt(3, 0), -1);
  assert.equal(barIndexAt(null, 10), -1);
});

ok('the box sits below-right of the cursor, flips near the edges and stays inside the chart', () => {
  assert.deepEqual(placeBox(100, 100, 200, 150, 800, 600), { left: 116, top: 116 });
  assert.deepEqual(placeBox(700, 100, 200, 150, 800, 600), { left: 484, top: 116 });
  assert.deepEqual(placeBox(100, 550, 200, 150, 800, 600), { left: 116, top: 384 });
  assert.deepEqual(placeBox(10, 10, 300, 300, 250, 250), { left: 4, top: 4 });
});

function gesture({ start = true } = {}) {
  const win = new EventTarget(), doc = new EventTarget(), host = new EventTarget(), classes = new Set();
  const timers = new Map();
  let next = 1;
  win.setTimeout = (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); return id; };
  win.clearTimeout = (id) => timers.delete(id);
  const elapse = () => { const all = [...timers.values()]; timers.clear(); all.forEach((x) => x.fn()); };
  doc.defaultView = win;
  host.ownerDocument = doc;
  host.contains = () => true;
  host.classList = { add: (k) => classes.add(k), remove: (k) => classes.delete(k) };
  const shown = [], log = [];
  let enabled = start;
  const c = new BarInspector(host, {
    canStart: () => enabled,
    inside: (e) => e.clientX >= 0 && e.clientX <= 800 && e.clientY >= 0 && e.clientY <= 600,
    show: (e) => { shown.push(Math.round(e.clientX / 10)); log.push('show'); return true; },
    end: () => log.push('end'),
  });
  // Listeners that stand for the chart library and the chart's own click handling (bubble phase).
  const lib = { mousemove: 0, click: 0 };
  win.addEventListener('mousemove', () => lib.mousemove++);
  win.addEventListener('click', () => lib.click++);
  const fire = (type, values = {}) => {
    const e = new Event(type, { cancelable: true });
    Object.assign(e, { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: 100, clientY: 300, ...values });
    win.dispatchEvent(e);
    return e;
  };
  return { c, fire, elapse, timers, classes, shown, log, lib, disable: () => { enabled = false; } };
}

ok('holding still for the hold time shows the bar; moving while held reads other bars; release hides it', () => {
  const g = gesture();
  assert.equal(HOLD_MS, 500);
  g.fire('pointerdown');
  assert.equal(g.c.active, null);
  assert.equal([...g.timers.values()][0].ms, HOLD_MS);
  g.fire('pointermove', { clientX: 102 }); // a small tremor keeps the hold
  g.elapse();
  assert.ok(g.c.active);
  assert.ok(g.classes.has('bar-inspecting'));
  assert.deepEqual(g.shown, [10]);
  const pm = g.fire('pointermove', { clientX: 300 });
  const mm = g.fire('mousemove', { clientX: 300 });
  assert.ok(pm.defaultPrevented && mm.defaultPrevented);
  assert.equal(g.lib.mousemove, 0, 'the chart library must not pan or move its crosshair');
  g.fire('pointermove', { clientX: 520 });
  assert.deepEqual(g.shown, [10, 30, 52]);
  g.fire('pointerup', { buttons: 0 });
  g.fire('mouseup', { buttons: 0 });
  assert.equal(g.c.active, null);
  assert.equal(g.classes.size, 0);
  assert.deepEqual(g.log.filter((x) => x === 'end'), ['end']);
  assert.ok(g.fire('click').defaultPrevented, 'releasing a long press is not a click');
  assert.equal(g.lib.click, 0);
  g.fire('mousemove', { buttons: 0 });
  assert.equal(g.lib.mousemove, 1, 'ordinary hover is untouched afterwards');
});

ok('dragging before the hold time is an ordinary pan, and a quick click stays a click', () => {
  const g = gesture();
  g.fire('pointerdown');
  g.fire('pointermove', { clientX: 100 + HOLD_SLOP + 2 });
  assert.equal(g.timers.size, 0);
  g.elapse();
  assert.equal(g.c.active, null);
  assert.equal(g.fire('mousemove').defaultPrevented, false);
  g.fire('pointerup', { buttons: 0 });
  g.fire('pointerdown');
  g.fire('pointerup', { buttons: 0 });
  assert.equal(g.timers.size, 0);
  assert.equal(g.fire('click').defaultPrevented, false);
  assert.equal(g.lib.click, 1);
  assert.deepEqual(g.shown, []);
});

ok('other buttons, modifiers, touch, outside the plot or a busy chart never start it', () => {
  for (const v of [{ button: 2, buttons: 2 }, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true },
    { pointerType: 'touch' }, { clientX: 900 }, { buttons: 5 }]) {
    const g = gesture();
    g.fire('pointerdown', v);
    assert.equal(g.timers.size, 0, JSON.stringify(v));
  }
  const g = gesture({ start: false });
  g.fire('pointerdown');
  assert.equal(g.timers.size, 0);
});

ok('a chart that became busy during the hold (drawing drag, reload) does not open the readout', () => {
  const g = gesture();
  g.fire('pointerdown');
  g.disable();
  g.elapse();
  assert.equal(g.c.active, null);
  assert.deepEqual(g.shown, []);
  assert.equal(g.fire('click').defaultPrevented, false);
});

ok('Escape, another key, blur, a second button or a lost button end the readout', () => {
  const ends = [
    (g) => assert.ok(g.fire('keydown', { key: 'Escape' }).defaultPrevented),
    (g) => g.fire('keydown', { key: 'a' }),
    (g) => g.fire('blur'),
    (g) => g.fire('pointermove', { buttons: 3 }),
    (g) => g.fire('pointermove', { buttons: 0 }),
    (g) => g.fire('pointercancel'),
    (g) => g.fire('contextmenu'),
  ];
  for (const end of ends) {
    const g = gesture();
    g.fire('pointerdown');
    g.elapse();
    assert.ok(g.c.active);
    end(g);
    assert.equal(g.c.active, null);
    assert.deepEqual(g.log, ['show', 'end']);
  }
});

ok('destroy removes every listener', () => {
  const g = gesture();
  g.c.destroy();
  g.fire('pointerdown');
  assert.equal(g.timers.size, 0);
});

ok('the chart wires the gesture, cancels it with other modes and styles the box', () => {
  const src = readFileSync(new URL('../public/js/chart-view.js', import.meta.url), 'utf8');
  assert.match(src, /new BarInspector\(this\.chartEl/);
  assert.equal((src.match(/this\.barInspector\?\.cancel\(\)/g) || []).length, 4); // rebuild, tool change, reload, replay pick
  assert.match(src, /this\.barInspector\?\.destroy\(\)/);
  for (const key of ['common.open', 'common.high', 'common.low', 'common.closePrice', 'common.change']) assert.ok(src.includes(`t('${key}')`), key);
  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.bar-inspect \{[^}]*pointer-events: none/);
});

console.log(`bar-inspector: ${n} passed`);
