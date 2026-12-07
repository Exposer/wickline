// Fixed-range volume profile: binning bar volume by price, the point of control and the value area.
// Run: node test/volume-profile.test.mjs
import assert from 'node:assert/strict';
import { volumeProfile, VP_DEFAULTS, vpOf } from '../public/js/volume-profile.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ok ${name}`); };

const bar = (price, volume, band = 0.1) => ({
  time: 1000 * n++, open: price, high: price + band, low: price - band, close: price, volume,
});

ok('a profile is null without bars', () => {
  assert.equal(volumeProfile([], 0, 0), null);
});

ok('a reversed range is swapped, and an out-of-range one is clamped', () => {
  const bars = [bar(10, 1), bar(11, 2), bar(12, 3)];
  const a = volumeProfile(bars, 2, 0, { bins: 3 });
  const b = volumeProfile(bars, 0, 2, { bins: 3 });
  assert.deepEqual(a.points, b.points);
  const c = volumeProfile(bars, -5, 99, { bins: 3 });
  assert.deepEqual(c.points, b.points);
});

ok('a bar spanning two bins splits its volume by how much of each bin it covers', () => {
  // Range 10..12, three bins: [10,10.67) [10.67,13.33) [12,12]... use bins: 2 for clean edges.
  const bars = [{ time: 0, open: 10, high: 12, low: 10, close: 11, volume: 100 },
    { time: 1, open: 10, high: 10, low: 10, close: 10, volume: 0 },
    { time: 2, open: 12, high: 12, low: 12, close: 12, volume: 0 }];
  const p = volumeProfile(bars, 0, 2, { bins: 2 });
  assert.equal(p.total, 100);
  assert.deepEqual(p.points.map((x) => Math.round(x.vol)), [50, 50]);
  assert.equal(p.points.reduce((s, x) => s + x.vol, 0), 100);
});

ok('the point of control is the bin with the most volume', () => {
  const bars = [bar(10.5, 40), bar(11.5, 30), bar(15.5, 10), bar(10, 0, 0), bar(20, 0, 0)];
  const p = volumeProfile(bars, 0, 4, { bins: 10 });
  assert.ok(Math.abs(p.poc - 10.5) < 0.6, `poc ${p.poc}`);
  assert.equal(p.poc, p.points.reduce((a, b) => (b.vol > a.vol ? b : a)).price);
});

ok('the 70% value area grows from POC to the fuller neighbour and stops at 70%', () => {
  const bars = [bar(10.5, 40), bar(11.5, 30), bar(12.5, 20), bar(15.5, 10), bar(10, 0, 0), bar(20, 0, 0)];
  const p = volumeProfile(bars, 0, 5, { bins: 10, valueArea: 0.7 });
  assert.equal(p.total, 100);
  assert.ok(Math.abs(p.val - 10) < 1e-9, `val ${p.val}`);
  assert.ok(Math.abs(p.vah - 12) < 1e-9, `vah ${p.vah}`);
});

ok('a larger value area reaches further out', () => {
  const bars = [bar(10.5, 40), bar(11.5, 30), bar(12.5, 20), bar(15.5, 10), bar(10, 0, 0), bar(20, 0, 0)];
  const p = volumeProfile(bars, 0, 5, { bins: 10, valueArea: 0.9 });
  assert.ok(p.vah > 12, `vah ${p.vah}`);
});

ok('zero volume still returns finite prices and levels (one unit per bar)', () => {
  const p = volumeProfile([bar(10, 0, 0), bar(20, 0, 0)], 0, 1, { bins: 5 });
  assert.equal(p.total, 2, 'two bars counted once each');
  for (const v of [p.poc, p.val, p.vah, ...p.points.flatMap((x) => [x.price, x.vol])]) {
    assert.ok(Number.isFinite(v), `${v} is not finite`);
  }
});

ok('a single-price range spreads volume into one finite bin', () => {
  const p = volumeProfile([bar(42, 7, 0)], 0, 0, { bins: 8 });
  assert.equal(p.total, 7);
  assert.ok(p.points.every((x) => Number.isFinite(x.price) && Number.isFinite(x.vol)));
  assert.ok(p.poc > 0);
});

ok('points are ordered by price and include a level for every bin', () => {
  const p = volumeProfile([bar(10, 1, 0), bar(20, 1, 0)], 0, 1, { bins: 7 });
  assert.equal(p.points.length, 7);
  assert.deepEqual(p.points, [...p.points].sort((a, b) => a.price - b.price));
});

ok('each bucket keeps up and down volume apart, adding up to its total', () => {
  const bars = [
    { time: 0, open: 10, high: 12, low: 10, close: 11, volume: 60 }, // up, spans both buckets
    { time: 1, open: 12, high: 12, low: 10, close: 10, volume: 40 }, // down, spans both
  ];
  const p = volumeProfile(bars, 0, 1, { bins: 2 });
  for (const point of p.points) {
    assert.equal(point.up, 30);
    assert.equal(point.down, 20);
    assert.equal(point.vol, point.up + point.down);
  }
});

ok('a profile with no config has safe defaults', () => {
  const cfg = vpOf({});
  assert.deepEqual(cfg, VP_DEFAULTS);
});

ok('saved config is cleaned: placement, width, booleans and colors', () => {
  const cfg = vpOf({ vp: {
    placement: 'left', width: 300, poc: false, vah: 0, val: true,
    up: '#fff', down: '#123456', vaUp: 'red', vaDown: '#abcdef', box: '#000000',
  } });
  assert.equal(cfg.placement, 'left');
  assert.equal(cfg.width, 100);
  assert.equal(cfg.poc, false);
  assert.equal(cfg.vah, VP_DEFAULTS.vah);
  assert.equal(cfg.val, true);
  assert.equal(cfg.up, VP_DEFAULTS.up, 'bad colors fall back');
  assert.equal(cfg.down, '#123456');
  assert.equal(cfg.vaUp, VP_DEFAULTS.vaUp);
  assert.equal(cfg.vaDown, '#abcdef');
  assert.equal(cfg.box, '#000000');
});

ok('rowHeight sets the bin count from the price range instead of a fixed count', () => {
  const bars = [{ time: 0, open: 10, high: 20, low: 10, close: 15, volume: 100 },
    { time: 1, open: 20, high: 20, low: 10, close: 20, volume: 100 }];
  const p = volumeProfile(bars, 0, 1, { rowHeight: 2 }); // range 10..20 → 5 rows of 2
  assert.equal(p.points.length, 5);
  const capped = volumeProfile(bars, 0, 1, { rowHeight: 0.01 }); // far too many → capped at 500
  assert.equal(capped.points.length, 500);
});

ok('config carries row layout, volume type and value-area percent, all cleaned', () => {
  const def = vpOf({});
  assert.equal(def.rowMode, 'rows');
  assert.equal(def.rows, 50);
  assert.equal(def.ticks, 1);
  assert.equal(def.volume, 'updown');
  assert.equal(def.vaPercent, 70);
  const cfg = vpOf({ vp: { rowMode: 'ticks', rows: 9999, ticks: 0, volume: 'total', vaPercent: 500 } });
  assert.equal(cfg.rowMode, 'ticks');
  assert.equal(cfg.rows, 500, 'rows clamped to 1..500');
  assert.equal(cfg.ticks, 1, 'ticks clamped to >=1');
  assert.equal(cfg.volume, 'total');
  assert.equal(cfg.distribution, 'uniform', 'default is the unbiased uniform rule');
  assert.equal(vpOf({ vp: { distribution: 'normal' } }).distribution, 'normal');
  assert.equal(vpOf({ vp: { distribution: 'junk' } }).distribution, 'uniform');
  assert.equal(vpOf({}).pocColor, VP_DEFAULTS.pocColor);
  assert.equal(vpOf({ vp: { pocColor: 'red' } }).pocColor, VP_DEFAULTS.pocColor);
  assert.equal(vpOf({ vp: { vahColor: '#112233', valColor: '#aabbcc' } }).vahColor, '#112233');
  assert.equal(vpOf({ vp: { valColor: '#aabbcc' } }).valColor, '#aabbcc');
  assert.equal(cfg.vaPercent, 100, 'percent clamped to 1..100');
  assert.equal(vpOf({ vp: { volume: 'delta' } }).volume, 'updown', 'delta is no longer an option');
  assert.equal(vpOf({ vp: { volume: 'junk', rowMode: 'junk' } }).volume, 'updown');
});

ok('tickSize aligns row boundaries to the tick grid instead of the raw data range', () => {
  // data range 10.03..10.97; with tickSize 0.1 the grid runs 10.0..11.0
  const bars = [{ time: 0, open: 10.03, high: 10.97, low: 10.03, close: 10.5, volume: 100 }];
  const p = volumeProfile(bars, 0, 0, { rowHeight: 0.1, tickSize: 0.1 });
  assert.equal(p.points.length, 10);
  assert.ok(Math.abs(p.points[0].low - 10.0) < 1e-9, `first row starts at ${p.points[0].low}, not 10.0`);
  assert.ok(Math.abs(p.points.at(-1).high - 11.0) < 1e-9, `last row ends at ${p.points.at(-1).high}, not 11.0`);
});

ok('value area grows greedily until it includes 70% of volume', () => {
  // buckets: row0=5, row1=45, row2=50, row3=0 → total 100, target 70, POC row2 = 50.
  // Greedy growth absorbs row1 (45) next, reaching 95 ≥ 70 — the row that crosses is included.
  const bars = [0.5, 1.5, 2.5, 3.5].map((price, i) => ({ time: i, open: price, high: price, low: price, close: price,
    volume: [5, 45, 50, 0][i] }));
  const p = volumeProfile(bars, 0, 3, { bins: 4 });
  assert.ok(Math.abs(p.val - 1.25) < 1e-9, `VAL ${p.val} — the crossing row is part of the value area`);
  assert.ok(Math.abs(p.vah - 2.75) < 1e-9, `VAH ${p.vah}`);
});

ok('normal distribution concentrates a bar volume near its midpoint and conserves the total', () => {
  const bars = [{ time: 0, open: 105, high: 110, low: 100, close: 105, volume: 1000 }];
  const flat = volumeProfile(bars, 0, 0, { bins: 5, distribution: 'uniform' });
  const bell = volumeProfile(bars, 0, 0, { bins: 5, distribution: 'normal' });
  assert.ok(flat.points.every((p) => Math.abs(p.vol - 200) < 1e-6), 'uniform spreads evenly');
  assert.ok(bell.points[2].vol > bell.points[0].vol * 5, 'normal peaks at the midpoint');
  assert.ok(bell.points[0].vol < 100 && bell.points.at(-1).vol < 100, 'tails are thin');
  for (const p of [flat, bell]) {
    assert.ok(Math.abs(p.points.reduce((s, x) => s + x.vol, 0) - 1000) < 1e-6, 'total conserved');
  }
});

ok('a bar with NaN high/low but real volume is skipped, not poisoning the profile', () => {
  const bars = [
    { time: 0, open: 10, high: 10, low: 10, close: 10, volume: 100 },
    { time: 1, open: 20, high: NaN, low: NaN, close: 20, volume: 50 }, // bad print
    { time: 2, open: 12, high: 12, low: 12, close: 12, volume: 30 },
  ];
  const p = volumeProfile(bars, 0, 2, { bins: 4 });
  assert.ok(Number.isFinite(p.poc) && Number.isFinite(p.vah) && Number.isFinite(p.val), 'levels are finite');
  assert.ok(p.points.every((x) => Number.isFinite(x.price) && Number.isFinite(x.vol)), 'no NaN rows');
  assert.equal(p.total, 130, 'only the two good bars count');
});

ok('without volume the profile falls back to one unit per bar, like Market Profile TPO', () => {
  const bars = [10, 11, 12, 12].map((price, i) => ({ time: i, open: price, high: price + 1, low: price - 1,
    close: price, volume: 0 }));
  const p = volumeProfile(bars, 0, 3, { bins: 4 });
  assert.equal(p.total, 4, 'one unit per bar');
  assert.ok(p.points.every((x) => Number.isFinite(x.vol)), 'no NaN rows');
  assert.ok(p.points.some((x) => x.vol > 0), 'rows carry the bar counts');
  assert.ok(Number.isFinite(p.poc) && Number.isFinite(p.vah) && Number.isFinite(p.val));
});

console.log(`volume-profile: ${n} checks passed`);
