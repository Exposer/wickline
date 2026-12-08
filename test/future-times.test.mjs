// Future dates right of the last candle (issue #31): the empty time points' times per timeframe and
// market, the setting's range, and drawings keeping their exact times there.
// Run: node test/future-times.test.mjs
import assert from 'node:assert/strict';
import {
  FUTURE_BARS_DEFAULT, FUTURE_BARS_MAX, closedDays, futureBarsSetting, futureLogical, futureTime, futureTimes, sessionGap,
} from '../public/js/future-times.js';
import { makeTf } from '../public/js/timeframes.js';
import { DrawingLayer } from '../public/js/drawings.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ok ${name}`); };
const DAY = 86400;
const at = (s) => Date.UTC(...s.split(/[-T:]/).map((x, i) => (i === 1 ? Number(x) - 1 : Number(x)))) / 1000;
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 16);
const bar = (time) => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1 });

/** Daily bars from `from` for `days` calendar days, weekends left out unless `weekends`. */
function dailyBars(from, days, weekends = false) {
  const out = [];
  for (let d = 0; d < days; d++) {
    const t = at(from) + d * DAY, wd = new Date(t * 1000).getUTCDay();
    if (weekends || (wd !== 0 && wd !== 6)) out.push(bar(t));
  }
  return out;
}

/** Intraday bars every `sec` from `open` to `close` (times of day, seconds) on weekdays. */
function sessionBars(from, days, sec, open, close, weekends = false) {
  const out = [];
  for (const b of dailyBars(from, days, weekends)) for (let s = open; s < close; s += sec) out.push(bar(b.time + s));
  return out;
}

ok('the setting is a whole number 0-500, 10 by default', () => {
  assert.equal(FUTURE_BARS_DEFAULT, 10);
  assert.equal(futureBarsSetting(undefined), 10);
  assert.equal(futureBarsSetting(''), 10);
  assert.equal(futureBarsSetting('abc'), 10);
  assert.equal(futureBarsSetting(0), 0);
  assert.equal(futureBarsSetting('25'), 25);
  assert.equal(futureBarsSetting(7.6), 8);
  assert.equal(futureBarsSetting(-3), 0);
  assert.equal(futureBarsSetting(99999), FUTURE_BARS_MAX);
});

ok('no bars, no count or 0: no future points', () => {
  assert.deepEqual(futureTimes([], makeTf(1, 'D'), 10), []);
  assert.deepEqual(futureTimes(dailyBars('2026-11-02', 10), makeTf(1, 'D'), 0), []);
  assert.deepEqual(futureTimes(dailyBars('2026-11-02', 10), null, 5), []);
});

ok('1D stock: weekends skipped (Friday → Monday)', () => {
  const bars = dailyBars('2026-11-02', 19); // Mon 2 Nov .. Fri 20 Nov
  assert.equal(iso(bars.at(-1).time), '2026-11-20T00:00');
  assert.deepEqual(closedDays(bars), new Set([0, 6]));
  const f = futureTimes(bars, makeTf(1, 'D'), 6).map(iso);
  assert.deepEqual(f, ['2026-11-23T00:00', '2026-11-24T00:00', '2026-11-25T00:00', '2026-11-26T00:00', '2026-11-27T00:00', '2026-11-30T00:00']);
});

ok('1D crypto keeps all 7 days, even from a short weekday-only history', () => {
  const bars = dailyBars('2026-11-16', 5); // Mon-Fri only
  const f = futureTimes(bars, makeTf(1, 'D'), 3, { crypto: true }).map(iso);
  assert.deepEqual(f, ['2026-11-21T00:00', '2026-11-22T00:00', '2026-11-23T00:00']);
  assert.equal(closedDays(dailyBars('2026-11-02', 21, true)).size, 0, 'bars on weekends: nothing closed');
});

ok('forex-like: Sunday bars keep Sunday, Saturday is skipped', () => {
  const bars = dailyBars('2026-11-02', 20, true).filter((b) => new Date(b.time * 1000).getUTCDay() !== 6);
  assert.deepEqual(closedDays(bars), new Set([6]));
  const f = futureTimes(bars, makeTf(1, 'D'), 3).map(iso); // last bar Sat 21 is dropped → Fri 20
  assert.deepEqual(f, ['2026-11-22T00:00', '2026-11-23T00:00', '2026-11-24T00:00']);
});

ok('3D steps three trading days', () => {
  const bars = dailyBars('2026-11-02', 19);
  assert.deepEqual(futureTimes(bars, makeTf(3, 'D'), 2).map(iso), ['2026-11-25T00:00', '2026-11-30T00:00']);
});

ok('1W and 2W step 7 and 14 days', () => {
  const bars = [bar(at('2026-11-16T00:00')), bar(at('2026-11-23T00:00'))];
  assert.deepEqual(futureTimes(bars, makeTf(1, 'W'), 2).map(iso), ['2026-11-30T00:00', '2026-12-07T00:00']);
  assert.deepEqual(futureTimes(bars, makeTf(2, 'W'), 2).map(iso), ['2026-12-07T00:00', '2026-12-21T00:00']);
});

ok('1M steps calendar months, the day kept or clamped to the month end', () => {
  const first = [bar(at('2026-10-01T00:00')), bar(at('2026-11-01T00:00'))];
  assert.deepEqual(futureTimes(first, makeTf(1, 'M'), 3).map(iso), ['2026-12-01T00:00', '2027-01-01T00:00', '2027-02-01T00:00']);
  const end = [bar(at('2028-01-31T00:00'))];
  assert.deepEqual(futureTimes(end, makeTf(1, 'M'), 3).map(iso), ['2028-02-29T00:00', '2028-03-31T00:00', '2028-04-30T00:00']);
  assert.deepEqual(futureTimes(first, makeTf(3, 'M'), 2).map(iso), ['2027-02-01T00:00', '2027-05-01T00:00']);
});

ok('1m crypto around the clock: plain one-minute steps over midnight and weekends', () => {
  const bars = sessionBars('2026-11-18', 4, 60, 0, DAY, true);
  assert.equal(sessionGap(bars, 60), null);
  const f = futureTimes(bars, makeTf(1, 'm'), 3, { crypto: true }).map(iso);
  assert.deepEqual(f, ['2026-11-22T00:00', '2026-11-22T00:01', '2026-11-22T00:02']); // 22 Nov is a Sunday
});

ok('1h stock session 09:30-16:00: after Friday 15:30 comes Monday 09:30', () => {
  const bars = sessionBars('2026-11-16', 5, 3600, 9.5 * 3600, 16 * 3600); // Mon 16 .. Fri 20 Nov
  assert.deepEqual(sessionGap(bars, 3600), { from: 15.5 * 3600, to: 9.5 * 3600 });
  const f = futureTimes(bars, makeTf(1, 'h'), 9).map(iso);
  assert.deepEqual(f, ['2026-11-23T09:30', '2026-11-23T10:30', '2026-11-23T11:30', '2026-11-23T12:30', '2026-11-23T13:30',
    '2026-11-23T14:30', '2026-11-23T15:30', '2026-11-24T09:30', '2026-11-24T10:30']);
});

ok('5m stock mid-session: steps within the day, then the next morning', () => {
  const bars = sessionBars('2026-11-16', 4, 300, 9.5 * 3600, 16 * 3600).filter((b) => b.time <= at('2026-11-19T15:45'));
  const f = futureTimes(bars, makeTf(5, 'm'), 4).map(iso);
  assert.deepEqual(f, ['2026-11-19T15:50', '2026-11-19T15:55', '2026-11-20T09:30', '2026-11-20T09:35']);
});

ok('futures with a 17:00-18:00 break skip that hour', () => {
  const bars = sessionBars('2026-11-16', 4, 3600, 0, DAY).filter((b) => new Date(b.time * 1000).getUTCHours() !== 17);
  const last = bars.filter((b) => b.time <= at('2026-11-19T16:00'));
  assert.deepEqual(futureTimes(last, makeTf(1, 'h'), 3).map(iso), ['2026-11-19T18:00', '2026-11-19T19:00', '2026-11-19T20:00']);
});

ok('a size that does not divide a day restarts at midnight around the clock', () => {
  const bars = [];
  for (let d = 0; d < 3; d++) for (let s = 0; s < DAY; s += 1500) bars.push(bar(at('2026-11-17') + d * DAY + s));
  const f = futureTimes(bars, makeTf(25, 'm'), 3, { crypto: true }).map(iso);
  assert.equal(iso(bars.at(-1).time), '2026-11-19T23:45');
  assert.deepEqual(f, ['2026-11-20T00:00', '2026-11-20T00:25', '2026-11-20T00:50']);
});

ok('under two days of bars: no session guessed, plain steps', () => {
  const bars = sessionBars('2026-11-19', 1, 3600, 9.5 * 3600, 16 * 3600);
  assert.equal(sessionGap(bars, 3600), null);
  assert.deepEqual(futureTimes(bars, makeTf(1, 'h'), 2).map(iso), ['2026-11-19T16:30', '2026-11-19T17:30']);
});

ok('futureLogical and futureTime are inverses, exact on the points, linear past them', () => {
  const future = [100, 300, 400]; // uneven gaps (a weekend), last bar at 0, index 9
  assert.equal(futureLogical(9, 0, future, 100, 50), 10);
  assert.equal(futureLogical(9, 0, future, 300, 50), 11);
  assert.equal(futureLogical(9, 0, future, 400, 50), 12);
  assert.equal(futureLogical(9, 0, future, 200, 50), 10.5);
  assert.equal(futureLogical(9, 0, future, 500, 50), 14);
  assert.equal(futureLogical(9, 0, [], 500, 50), 19);
  assert.equal(futureLogical(9, 0, future, -50, 50), 8);
  for (const l of [9, 9.5, 10, 10.25, 11, 11.5, 12, 13, 20]) {
    assert.equal(futureLogical(9, 0, future, futureTime(9, 0, future, l, 50), 50), l, `round trip ${l}`);
  }
  assert.equal(futureTime(9, 0, future, 11, 50), 300);
  assert.equal(futureTime(9, 0, future, 14, 50), 500);
  assert.equal(futureTime(9, 0, [], 11, 50), 100);
});

function layerWith(bars, tfSec) {
  const chart = { timeScale: () => ({ coordinateToLogical: (x) => x / 10, logicalToCoordinate: (l) => l * 10, width: () => 800 }) };
  const series = { coordinateToPrice: (y) => 100 - y / 10, priceToCoordinate: (p) => (100 - p) * 10 };
  const layer = new DrawingLayer({ formatPrice: (v) => String(v) });
  layer.attached({ chart, series, requestUpdate() {} });
  layer.setContext(`FUTURE-TEST-${Math.random()}`, tfSec);
  layer.setBars(bars);
  return layer;
}

ok('a drawing placed in the future area stores that point\'s exact time', () => {
  const bars = dailyBars('2026-11-02', 19); // 15 bars, last Fri 20 Nov at index 14
  const tf = makeTf(1, 'D'), future = futureTimes(bars, tf, 10);
  const layer = layerWith(bars, tf.sec);
  layer.setFuture(future);
  layer.setTool('hray');
  layer.handleClick({ point: { x: 160, y: 500 } }); // logical 16: the 2nd empty point, Tue 24 Nov
  const d = layer.items.at(-1);
  assert.equal(iso(d.p1.time), '2026-11-24T00:00');
  assert.equal(layer.logicalFromTime(d.p1.time), 16);
  assert.equal(layer._x(d.p1.time), 160);
  // Without the future points the old straight-line guess would say Sun 22 Nov: the reason for them.
  layer.setFuture([]);
  assert.equal(iso(layer.timeFromLogical(16)), '2026-11-22T00:00');
});

ok('after a reload and once that time is a real bar, the drawing stays on its time', () => {
  const tf = makeTf(1, 'D');
  const bars = dailyBars('2026-11-02', 19);
  const target = futureTimes(bars, tf, 10)[3]; // Thu 26 Nov
  // Reload: same bars, same future, same place.
  const again = layerWith(bars, tf.sec);
  again.setFuture(futureTimes(bars, tf, 10));
  assert.equal(again.logicalFromTime(target), 18); // last bar at 14, then Mon Tue Wed Thu
  // Two days later the bar exists: the time is that bar's.
  const later = dailyBars('2026-11-02', 26); // .. Fri 27 Nov
  const live = layerWith(later, tf.sec);
  live.setFuture(futureTimes(later, tf, 10));
  const idx = later.findIndex((b) => b.time === target);
  assert.ok(idx > 0);
  assert.equal(live.logicalFromTime(target), idx);
  assert.equal(live.timeFromLogical(idx), target);
});

ok('the future never reaches the bars array', () => {
  const bars = dailyBars('2026-11-02', 19), copy = JSON.stringify(bars);
  futureTimes(bars, makeTf(1, 'D'), 50);
  const layer = layerWith(bars, DAY);
  layer.setFuture(futureTimes(bars, makeTf(1, 'D'), 50));
  assert.equal(JSON.stringify(layer.bars), copy);
  assert.equal(layer.bars.length, 15);
});

console.log(`future-times: ${n} tests passed`);
