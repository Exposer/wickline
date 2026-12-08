// Tests for adding a pasted list of symbols in one go (public/js/symbol-list.js, issue #56).
import assert from 'node:assert/strict';
import {
  parseSymbolList, queryOf, pickMatch, resolveSymbols, addSymbols, bulkAddNotice, mergeResults,
} from '../public/js/symbol-list.js';

let failed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('commas, semicolons, spaces and new lines separate symbols', () => {
  assert.deepEqual(parseSymbolList('AAPL, MSFT,NVDA'), ['AAPL', 'MSFT', 'NVDA']);
  assert.deepEqual(parseSymbolList('aapl;msft\nnvda\r\ntsla\tgoog'), ['aapl', 'msft', 'nvda', 'tsla', 'goog']);
  assert.deepEqual(parseSymbolList('AAPL MSFT  BRK.B ^GSPC GC=F BINANCE:BTCUSDT'), ['AAPL', 'MSFT', 'BRK.B', '^GSPC', 'GC=F', 'BINANCE:BTCUSDT']);
  assert.deepEqual(parseSymbolList('"AAPL", \'MSFT\', aapl,, '), ['AAPL', 'MSFT']); // quotes off, repeats dropped
});

test('one symbol or a name search is not a list', () => {
  assert.equal(parseSymbolList('AAPL'), null);
  assert.equal(parseSymbolList(''), null);
  assert.equal(parseSymbolList('Toyota Motor'), null);
  assert.equal(parseSymbolList('apple inc'), null);
  assert.equal(parseSymbolList('AAPL, aapl'), null); // one symbol twice
  assert.equal(parseSymbolList(Array.from({ length: 300 }, (_, i) => `S${i}`).join(',')).length, 200);
  assert.equal(queryOf('BINANCE:BTCUSDT'), 'BTCUSDT');
  assert.equal(queryOf('AAPL'), 'AAPL');
});

const row = (full, ticker, name = '', category = 'stock', extra = {}) => ({ full, ticker, name, category, ...extra });
const btc = [
  row('BINANCE:BTCUSDT.P', 'BTCUSDT.P', 'BTC/USDT', 'crypto'),
  row('BINANCE:BTCUSDT', 'BTCUSDT', 'BTC/USDT', 'crypto'),
  row('BYBIT:BTCUSDT', 'BTCUSDT', 'BTC/USDT', 'crypto'),
];

test('the user\'s exact match wins over the top result', () => {
  assert.equal(pickMatch(btc, 'BTCUSDT'), 'BINANCE:BTCUSDT');
  assert.equal(pickMatch(btc, 'bybit:btcusdt'), 'BYBIT:BTCUSDT');
  assert.equal(pickMatch(btc, 'OKX:BTCUSDT'), null); // a full symbol that isn't there
});

test('otherwise the top result, when it is a real match', () => {
  assert.equal(pickMatch(btc, 'BTC'), 'BINANCE:BTCUSDT.P'); // the coin: its top pair
  assert.equal(pickMatch([row('YAHOO:SAP.DE', 'SAP.DE', 'SAP SE')], 'SAP'), 'YAHOO:SAP.DE');
  assert.equal(pickMatch([row('YAHOO:GC=F', 'GC=F', 'Gold', 'futures', { alias: true })], 'XAUUSD'), 'YAHOO:GC=F');
  assert.equal(pickMatch([row('YAHOO:FOOD', 'FOOD', 'Foodstuff Inc')], 'FOO'), null); // only a prefix
  assert.equal(pickMatch([row('YAHOO:XYZ', 'XYZ', 'Foo Holdings')], 'FOO'), null); // only the name
  assert.equal(pickMatch([], 'AAPL'), null);
});

test('mergeResults still ranks exact tickers first', () => {
  const merged = mergeResults([[row('YAHOO:AAPLX', 'AAPLX', 'x'), row('YAHOO:AAPL', 'AAPL', 'Apple')]], 'AAPL');
  assert.equal(merged[0].full, 'YAHOO:AAPL');
});

test('resolveSymbols looks each one up, keeps order, reports the missing', async () => {
  const db = { AAPL: [row('YAHOO:AAPL', 'AAPL', 'Apple')], MSFT: [row('YAHOO:MSFT', 'MSFT', 'Microsoft')], BTCUSDT: btc };
  const asked = [];
  const search = async (q) => {
    asked.push(q);
    if (q === 'BOOM') throw new Error('network');
    await new Promise((r) => setTimeout(r, q === 'AAPL' ? 20 : 1));
    return db[q.toUpperCase()] ?? [];
  };
  const r = await resolveSymbols(['AAPL', 'FOO', 'MSFT', 'BOOM', 'BINANCE:BTCUSDT', 'aapl'], search, { concurrency: 2 });
  assert.deepEqual(r.found, ['YAHOO:AAPL', 'YAHOO:MSFT', 'BINANCE:BTCUSDT']);
  assert.deepEqual(r.missing, ['FOO', 'BOOM']);
  assert.ok(asked.includes('BTCUSDT'));
  assert.equal(asked.length, 6);
});

test('addSymbols skips ones already in the list', () => {
  const list = ['YAHOO:AAPL', '§Tech', 'YAHOO:NVDA'];
  const r = addSymbols(list, ['YAHOO:AAPL', 'YAHOO:MSFT', 'YAHOO:TSLA']);
  assert.deepEqual(r.list, ['YAHOO:AAPL', '§Tech', 'YAHOO:NVDA', 'YAHOO:MSFT', 'YAHOO:TSLA']);
  assert.deepEqual(r.added, ['YAHOO:MSFT', 'YAHOO:TSLA']);
  assert.equal(r.skipped, 1);
  assert.equal(addSymbols(list, ['YAHOO:AAPL']).list, list);
});

test('one short notice reports the result', () => {
  assert.equal(bulkAddNotice({ added: 12, skipped: 0, missing: ['foo', 'BAR'] }), 'Added 12 symbols. Not found: FOO, BAR');
  assert.equal(bulkAddNotice({ added: 1, skipped: 2, missing: [] }), 'Added 1 symbol. 2 were already in the list.');
  assert.equal(bulkAddNotice({ added: 0, skipped: 1, missing: [] }), 'No symbols added. 1 was already in the list.');
  const many = bulkAddNotice({ added: 0, skipped: 0, missing: 'ABCDEFGHIJ'.split('') });
  assert.equal(many, 'No symbols added. Not found: A, B, C, D, E, F, G, H…');
});

for (const [name, fn] of tests) {
  try { await fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
