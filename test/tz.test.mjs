// Tests for time-zone offsets (public/js/tz.js): seconds in and out, the offset of a bar's own day
// rather than today's, and chart time back to the instant it stands for.
import assert from 'node:assert/strict';
import { tzOffset, offsetAt, chartToUtc } from '../public/js/tz.js';
import { tzOffset as libTzOffset, offsetAt as libOffsetAt, chartToUtc as libChartToUtc } from '../lib/tz.mjs';

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};

const at = (y, mo, d, h = 12, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) / 1000;

test('offsets are seconds, local minus UTC', () => {
  assert.equal(tzOffset('America/New_York', at(2024, 1, 15)), -18000);
  assert.equal(tzOffset('America/New_York', at(2024, 7, 15)), -14400);
  assert.equal(tzOffset('Europe/Madrid', at(2024, 1, 15)), 3600);
  assert.equal(tzOffset('Europe/Madrid', at(2024, 7, 15)), 7200);
});

test('an unknown zone or non-finite time is null, and offsetAt falls back', () => {
  assert.equal(tzOffset('Mars/Olympus', at(2024, 7, 15)), null);
  assert.equal(tzOffset('America/New_York', NaN), null);
  assert.equal(offsetAt('Mars/Olympus', at(2024, 7, 15), -18000), -18000);
  assert.equal(offsetAt('America/New_York', NaN, -18000), -18000);
  assert.equal(offsetAt(null, at(2024, 7, 15), 28800), 28800);
});

test("a bar's offset is the one of its own day", () => {
  // US summer time starts on 2024-03-10 at 07:00 UTC, EU summer time on 2024-03-31 at 01:00 UTC.
  assert.equal(tzOffset('America/New_York', at(2024, 3, 9)), -18000);
  assert.equal(tzOffset('America/New_York', at(2024, 3, 10)), -14400);
  assert.equal(tzOffset('Europe/Madrid', at(2024, 3, 30)), 3600);
  assert.equal(tzOffset('Europe/Madrid', at(2024, 3, 31)), 7200);
});

test("a bar's offset changes at the DST transition instant, not UTC midnight", () => {
  // US spring forward on 2026-03-08 at 07:00 UTC (02:00 EST -> 03:00 EDT).
  assert.equal(tzOffset('America/New_York', at(2026, 3, 8, 0, 0)), -18000);
  assert.equal(tzOffset('America/New_York', at(2026, 3, 8, 6, 0)), -18000);
  assert.equal(tzOffset('America/New_York', at(2026, 3, 8, 7, 0)), -14400);
  // US fall back on 2026-11-01 at 06:00 UTC (02:00 EDT -> 01:00 EST).
  assert.equal(tzOffset('America/New_York', at(2026, 11, 1, 0, 0)), -14400);
  assert.equal(tzOffset('America/New_York', at(2026, 11, 1, 5, 0)), -14400);
  assert.equal(tzOffset('America/New_York', at(2026, 11, 1, 6, 0)), -18000);
  // EU spring forward on 2024-03-31 at 01:00 UTC.
  assert.equal(tzOffset('Europe/Madrid', at(2024, 3, 31, 0, 30)), 3600);
  assert.equal(tzOffset('Europe/Madrid', at(2024, 3, 31, 1, 0)), 7200);
});

test('chart time comes back to its instant through a DST change, in both directions', () => {
  const summer = at(2024, 7, 15, 13, 30); // 09:30 in New York, summer
  const summerChart = summer + tzOffset('America/New_York', summer);
  assert.equal(chartToUtc('America/New_York', summerChart, -18000), summer); // read in winter
  const winter = at(2024, 1, 15, 14, 30); // 09:30 in New York, winter
  const winterChart = winter + tzOffset('America/New_York', winter);
  assert.equal(chartToUtc('America/New_York', winterChart, -14400), winter); // read in summer
});

test('without a zone the fallback is the only offset', () => {
  const utc = 1700000000;
  assert.equal(chartToUtc(null, utc + 3600, 3600), utc);
  assert.equal(chartToUtc('', utc - 7200, -7200), utc);
});

test('the server and the page share one implementation', () => {
  assert.equal(libTzOffset, tzOffset);
  assert.equal(libOffsetAt, offsetAt);
  assert.equal(libChartToUtc, chartToUtc);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('tz: all checks passed');
