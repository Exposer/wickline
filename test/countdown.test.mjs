// Tests for the bar-close countdown (public/js/primitives.js): the seconds left do not depend on the
// clock the chart shows, and an intraday bar counts down from its own instant.
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.window = new EventTarget();

const { Countdown } = await import('../public/js/primitives.js');

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};

const NOW = 1782900000;
const realNow = Date.now;
const frozen = (fn) => { Date.now = () => NOW * 1000; try { fn(); } finally { Date.now = realNow; } };
const view = (last, extra = {}) => ({
  lastBar: { open: 100, close: 101, ...last }, feed: {}, meta: { tzOffset: -18000 }, isCrypto: false,
  tf: { sec: 300, daily: false, n: 1, id: '5m' }, ...extra,
});
const text = (v) => { const c = new Countdown(v, { up: 'up', down: 'down' }); c.tick(); return c.text; };

test('an intraday bar counts down from its own instant', () => frozen(() => {
  const last = { time: NOW - 210 - 18000, utcTime: NOW - 210 };
  assert.equal(text(view(last)), '01:30');
}));

test('a tab open across a DST change no longer drifts by an hour', () => frozen(() => {
  const last = { time: NOW - 210 - 14400, utcTime: NOW - 210 }; // chart time and offset from the summer
  assert.equal(text(view(last, { meta: { tzOffset: -18000 } })), '01:30', 'read with the winter offset');
}));

test('the displayed clock does not change the countdown', () => frozen(() => {
  const last = { time: NOW - 210 - 18000, utcTime: NOW - 210 };
  for (const off of [-18000, 0, 3600, 28800]) assert.equal(text(view(last, { meta: { tzOffset: off } })), '01:30');
}));

test('older bars without an instant fall back to chart time and today\'s offset', () => frozen(() => {
  assert.equal(text(view({ time: NOW - 210 - 18000 })), '01:30');
  assert.equal(text(view({ time: NOW - 210 })), '');
}));

test('a stock daily bar has no countdown; a crypto one counts its day', () => frozen(() => {
  const last = { time: NOW - 210 - 18000, utcTime: NOW - 210 };
  assert.equal(text(view(last, { tf: { sec: 86400, daily: true, n: 1, id: '1D' } })), '');
  assert.equal(text(view(last, { tf: { sec: 86400, daily: true, n: 1, id: '1D' }, isCrypto: true })), '23:56:30');
}));

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('countdown: all checks passed');
