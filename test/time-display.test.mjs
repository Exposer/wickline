// Tests for the chart clock (public/js/time-display.js): the zone chosen in the settings, chart time
// read in another zone, daily bars left alone, and the axis labels of the five tick types.
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
globalThis.window = new EventTarget();

const { chosenZone, appZone, instantText, clockSeconds, chartSeconds, tickText, crosshairText, utcSuffix } = await import('../public/js/time-display.js');

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};

const pick = (v) => mem.set('wickline.chartTimeZone', JSON.stringify(v));
const at = (y, mo, d, h = 12, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) / 1000;
const ny = { exchangeTz: 'America/New_York', tzOffset: -18000 };

test('the setting picks the clock; exchange is no clock at all', () => {
  pick('exchange');
  assert.equal(chosenZone(), null);
  pick('utc');
  assert.equal(chosenZone(), 'utc');
  pick('Europe/Madrid');
  assert.equal(chosenZone(), 'Europe/Madrid');
  pick('Mars/Olympus');
  assert.equal(chosenZone(), null, 'an unknown zone falls back to exchange time');
  pick('local');
  assert.equal(chosenZone(), Intl.DateTimeFormat().resolvedOptions().timeZone || null);
});

test('global clocks use the chosen zone; exchange time keeps the computer\'s clock', () => {
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  pick('exchange');
  assert.equal(appZone(), local);
  pick('local');
  assert.equal(appZone(), local);
  pick('utc');
  assert.equal(appZone(), 'UTC');
  pick('Europe/Madrid');
  assert.equal(appZone(), 'Europe/Madrid');
  pick('Mars/Olympus');
  assert.equal(appZone(), local);
});

test('an instant printed in the app clock follows the zone, with or without seconds', () => {
  const ms = Date.UTC(2026, 6, 1, 13, 5, 9);
  assert.equal(instantText(ms, 'America/New_York', 'en-GB'), '09:05');
  assert.equal(instantText(ms, 'Europe/Madrid', 'en-GB', true), '15:05:09');
  assert.equal(instantText(ms, 'UTC', 'en-GB', true), '13:05:09');
});

test('a New York summer bar read in Madrid is 15:30, in winter and in summer', () => {
  const summer = at(2026, 7, 1, 9, 30); // 09:30 chart time: the New York open in July
  assert.equal(clockSeconds(ny, summer, 'Europe/Madrid', false), at(2026, 7, 1, 15, 30));
  const winter = at(2026, 11, 2, 9, 30); // the same open in November
  assert.equal(clockSeconds(ny, winter, 'Europe/Madrid', false), at(2026, 11, 2, 15, 30));
});

test('the same instant lines up on a stock and on a crypto pair', () => {
  const utc = at(2026, 7, 1, 13, 30);
  const stock = utc + (-4 * 3600); // chart time: exchange wall clock
  const crypto = utc + (3 * 3600); // chart time: UTC plus the feed's constant shift
  assert.equal(clockSeconds(ny, stock, 'Europe/Madrid', false), at(2026, 7, 1, 15, 30));
  assert.equal(clockSeconds({ tzOffset: 3 * 3600 }, crypto, 'Europe/Madrid', false), at(2026, 7, 1, 15, 30));
});

test('a 24/7 symbol switches DST at the transition hour, not UTC midnight', () => {
  const btc = { exchangeTz: null, tzOffset: 0 };
  // 2026-03-08 spring forward in America/New_York at 07:00 UTC
  assert.equal(clockSeconds(btc, at(2026, 3, 7, 23, 0), 'America/New_York', false), at(2026, 3, 7, 18, 0));
  assert.equal(clockSeconds(btc, at(2026, 3, 8, 0, 0), 'America/New_York', false), at(2026, 3, 7, 19, 0));
  assert.equal(clockSeconds(btc, at(2026, 3, 8, 6, 0), 'America/New_York', false), at(2026, 3, 8, 1, 0));
  assert.equal(clockSeconds(btc, at(2026, 3, 8, 7, 0), 'America/New_York', false), at(2026, 3, 8, 3, 0));
  // 2026-11-01 fall back in America/New_York at 06:00 UTC
  assert.equal(clockSeconds(btc, at(2026, 10, 31, 23, 0), 'America/New_York', false), at(2026, 10, 31, 19, 0));
  assert.equal(clockSeconds(btc, at(2026, 11, 1, 0, 0), 'America/New_York', false), at(2026, 10, 31, 20, 0));
  assert.equal(clockSeconds(btc, at(2026, 11, 1, 5, 0), 'America/New_York', false), at(2026, 11, 1, 1, 0));
  assert.equal(clockSeconds(btc, at(2026, 11, 1, 6, 0), 'America/New_York', false), at(2026, 11, 1, 1, 0));
});

test('chartSeconds is the inverse of clockSeconds for stocks, crypto, exchange time and daily bars', () => {
  const summer = at(2026, 7, 1, 9, 30);
  const madridSummer = clockSeconds(ny, summer, 'Europe/Madrid', false);
  assert.equal(chartSeconds(ny, madridSummer, 'Europe/Madrid', false), summer);
  const winter = at(2026, 11, 2, 9, 30);
  const madridWinter = clockSeconds(ny, winter, 'Europe/Madrid', false);
  assert.equal(chartSeconds(ny, madridWinter, 'Europe/Madrid', false), winter);
  const crypto = { exchangeTz: null, tzOffset: 7200 };
  const cryptoBar = at(2026, 7, 1, 15, 30);
  const utcBar = clockSeconds(crypto, cryptoBar, 'utc', false);
  assert.equal(chartSeconds(crypto, utcBar, 'utc', false), cryptoBar);
  assert.equal(chartSeconds(ny, summer, null, false), summer);
  assert.equal(chartSeconds(ny, at(2026, 7, 1, 0, 0), 'Europe/Madrid', true), at(2026, 7, 1, 0, 0));
});

test('exchange time and daily bars are left untouched', () => {
  const t = at(2026, 7, 1, 9, 30);
  assert.equal(clockSeconds(ny, t, null, false), t);
  const day = at(2026, 7, 1, 0, 0);
  assert.equal(clockSeconds(ny, day, 'Europe/Madrid', true), day);
});

test('axis labels for every tick type', () => {
  const t = at(2026, 7, 1, 9, 30); // 09:30 New York, summer
  assert.equal(tickText(ny, t, 'Europe/Madrid', false, 0, 'en'), '2026');
  assert.equal(tickText(ny, t, 'Europe/Madrid', false, 1, 'en'), 'Jul');
  assert.equal(tickText(ny, t, 'Europe/Madrid', false, 2, 'en'), '1');
  assert.equal(tickText(ny, t, 'Europe/Madrid', false, 3, 'en'), '15:30');
  assert.equal(tickText(ny, t, 'Europe/Madrid', false, 4, 'en'), '15:30:00');
  assert.equal(tickText(ny, t, 'Europe/Madrid', false, 3, 'de'), '15:30');
});

test('a month or year tick that lands in the previous month shows its actual date', () => {
  const cryptoUtc2 = { exchangeTz: null, tzOffset: 7200 };
  const jan1 = at(2026, 1, 1, 0, 0);
  assert.equal(tickText(cryptoUtc2, jan1, 'utc', false, 0, 'en'), "31 Dec '25");
  assert.equal(tickText(cryptoUtc2, jan1, 'utc', false, 1, 'en'), '31 Dec');
  const btc = { exchangeTz: null, tzOffset: 0 };
  assert.equal(tickText(btc, at(2026, 2, 1, 0, 0), 'America/New_York', false, 1, 'en'), '31 Jan');
  // A stock's first trading day of the year (Jan 2) stays "2026" when the year didn't change.
  assert.equal(tickText(ny, at(2026, 1, 2, 9, 30), 'Europe/Madrid', false, 0, 'en'), '2026');
  assert.equal(tickText(ny, at(2026, 1, 2, 9, 30), 'Europe/Madrid', false, 1, 'en'), 'Jan');
});

test('a daily chart labels the session date, not a shifted one', () => {
  const day = at(2026, 7, 1, 0, 0);
  assert.equal(tickText(ny, day, 'Europe/Madrid', true, 2, 'en'), '1');
  assert.equal(tickText(ny, day, 'Europe/Madrid', true, 1, 'en'), 'Jul');
});

test('the crosshair label keeps the chart\'s own shape', () => {
  const t = at(2026, 7, 1, 9, 30); // 09:30 New York, summer
  assert.equal(crosshairText(ny, t, 'Europe/Madrid', false, 'es'), '2026-07-01   15:30');
  assert.equal(crosshairText(ny, t, 'Europe/Madrid', false, 'en'), "01 Jul '26   15:30");
  assert.equal(crosshairText(ny, t, 'Europe/Madrid', true, 'es'), '2026-07-01');
  assert.equal(crosshairText(ny, t, 'Europe/Madrid', true, 'en'), "01 Jul '26");
});

test('the UTC suffix a zone has right now', () => {
  assert.equal(utcSuffix(null), '');
  assert.equal(utcSuffix('Mars/Olympus'), '');
  assert.equal(utcSuffix('utc'), 'UTC');
  assert.equal(utcSuffix('Europe/Madrid', at(2026, 7, 1)), 'UTC+2');
  assert.equal(utcSuffix('Europe/Madrid', at(2026, 1, 15)), 'UTC+1');
  assert.equal(utcSuffix('America/New_York', at(2026, 1, 15)), 'UTC-5');
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('time display: all checks passed');
