// Tests for the watchlist's order and sections (public/js/watchlist.js).
import assert from 'node:assert/strict';
import {
  isSection, sectionName, sectionOf, symbolsOf, cleanList, uniqueName, addSection, renameSection,
  removeSection, moveEntry, sectionsBySymbol, nextSort, sortedOrder, uniqueListName, cleanLists,
  loadWatchlists, addList, renameList, removeList, updateList,
} from '../public/js/watchlist.js';

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};

const L = ['A', 'B', '§Crypto', 'BTC', 'ETH', '§Tech', 'AAPL', 'NVDA'];

test('sections are marked entries in the same list', () => {
  assert.equal(isSection('§Crypto'), true);
  assert.equal(isSection('YAHOO:AAPL'), false);
  assert.equal(sectionName('§Crypto'), 'Crypto');
  assert.equal(sectionOf('Tech'), '§Tech');
  assert.deepEqual(symbolsOf(L), ['A', 'B', 'BTC', 'ETH', 'AAPL', 'NVDA']);
});

test('old saved lists load unchanged; bad entries are dropped', () => {
  assert.deepEqual(cleanList(['YAHOO:AAPL', 'BINANCE:BTCUSDT']), ['YAHOO:AAPL', 'BINANCE:BTCUSDT']);
  assert.deepEqual(cleanList(['A', 'A', 3, null, '', '§', '§  ', '§ X ', '§X']), ['A', '§X']);
  assert.equal(cleanList('nope'), null);
});

test('new sections get unique names and go at the end', () => {
  assert.equal(uniqueName(L, 'Crypto'), 'Crypto 2');
  assert.equal(uniqueName(L, '  '), 'Section');
  assert.equal(uniqueName(L, 'Crypto', 'Crypto'), 'Crypto');
  const { list, name } = addSection(L, 'Tech');
  assert.equal(name, 'Tech 2');
  assert.deepEqual(list.slice(-1), ['§Tech 2']);
});

test('renaming keeps names unique; a blank name changes nothing', () => {
  assert.deepEqual(renameSection(L, 'Tech', 'Stocks').list, ['A', 'B', '§Crypto', 'BTC', 'ETH', '§Stocks', 'AAPL', 'NVDA']);
  assert.equal(renameSection(L, 'Tech', 'Crypto').name, 'Crypto 2');
  assert.equal(renameSection(L, 'Tech', '   ').name, 'Tech');
});

test('deleting a section keeps its symbols', () => {
  assert.deepEqual(removeSection(L, 'Crypto'), ['A', 'B', 'BTC', 'ETH', '§Tech', 'AAPL', 'NVDA']);
});

test('a symbol moves anywhere, into or out of sections', () => {
  assert.deepEqual(moveEntry(L, 0, 2), ['B', 'A', '§Crypto', 'BTC', 'ETH', '§Tech', 'AAPL', 'NVDA']); // down one
  assert.deepEqual(moveEntry(L, 7, 0), ['NVDA', 'A', 'B', '§Crypto', 'BTC', 'ETH', '§Tech', 'AAPL']); // to the top
  assert.deepEqual(moveEntry(L, 0, 4), ['B', '§Crypto', 'BTC', 'A', 'ETH', '§Tech', 'AAPL', 'NVDA']); // into Crypto
  assert.deepEqual(moveEntry(L, 3, 8), ['A', 'B', '§Crypto', 'ETH', '§Tech', 'AAPL', 'NVDA', 'BTC']); // to the end
  assert.deepEqual(moveEntry(L, 3, 3), L); // onto itself
  assert.deepEqual(moveEntry(L, 3, 4), L);
});

test('a section moves with its symbols, only between sections', () => {
  assert.deepEqual(moveEntry(L, 5, 2), ['A', 'B', '§Tech', 'AAPL', 'NVDA', '§Crypto', 'BTC', 'ETH']);
  assert.deepEqual(moveEntry(L, 2, 8), ['A', 'B', '§Tech', 'AAPL', 'NVDA', '§Crypto', 'BTC', 'ETH']);
  // Dropped among the ungrouped symbols at the top or inside another section: snaps to the next section.
  assert.deepEqual(moveEntry(L, 5, 0), ['A', 'B', '§Tech', 'AAPL', 'NVDA', '§Crypto', 'BTC', 'ETH']);
  assert.deepEqual(moveEntry(L, 2, 7), ['A', 'B', '§Tech', 'AAPL', 'NVDA', '§Crypto', 'BTC', 'ETH']);
  assert.deepEqual(moveEntry(L, 2, 4), L); // inside itself
  assert.equal(symbolsOf(moveEntry(L, 2, 8)).length, 6);
});

test('each symbol knows its section', () => {
  const m = sectionsBySymbol(L);
  assert.equal(m.get('A'), '');
  assert.equal(m.get('ETH'), 'Crypto');
  assert.equal(m.get('NVDA'), 'Tech');
});

test('the % change header cycles high to low, low to high, own order', () => {
  assert.equal(nextSort(null), 'desc');
  assert.equal(nextSort('desc'), 'asc');
  assert.equal(nextSort('asc'), null);
});

test('sorting is a view inside each section and never changes the list', () => {
  const list = ['A', 'B', 'C', '§Tech', 'D', 'E', 'F'];
  const before = [...list];
  const chg = { A: 1, B: 3, C: -2, D: NaN, E: 5, F: 5 };
  const show = (mode) => sortedOrder(list, (s) => chg[s], mode).map((i) => list[i]);
  assert.deepEqual(show('desc'), ['B', 'A', 'C', '§Tech', 'E', 'F', 'D']);
  assert.deepEqual(show('asc'), ['C', 'A', 'B', '§Tech', 'E', 'F', 'D']); // ties keep order, no change last
  assert.deepEqual(show(null), list);
  assert.deepEqual(list, before);
});

test('lists: add, rename, delete, unique names', () => {
  let lists = [{ id: 'wl1', name: 'Watchlist 1', list: ['A'], collapsed: [] }];
  let r = addList(lists, 'Watchlist 1');
  assert.equal(r.id, 'wl2');
  assert.equal(r.lists[1].name, 'Watchlist 1 (2)');
  assert.deepEqual(r.lists[1].list, []);
  lists = renameList(r.lists, 'wl2', '  Crypto ');
  assert.equal(lists[1].name, 'Crypto');
  assert.equal(renameList(lists, 'wl2', '   '), lists); // blank keeps the name
  assert.equal(uniqueListName(lists, 'Crypto', 'wl2'), 'Crypto'); // its own name is free
  lists = updateList(lists, 'wl2', { list: ['BTC'] });
  assert.deepEqual(lists[1].list, ['BTC']);
  assert.deepEqual(lists[0].list, ['A']);
  r = removeList(lists, 'wl2', 'wl2');
  assert.deepEqual(r.lists.map((l) => l.id), ['wl1']);
  assert.equal(r.active, 'wl1');
  assert.equal(removeList(r.lists, 'wl1', 'wl1').lists.length, 1); // never the last
  assert.equal(removeList(lists, 'wl1', 'wl2').active, 'wl2'); // another list shown: stays
});

test('the old single watchlist becomes "Watchlist 1" with nothing lost', () => {
  const legacy = ['YAHOO:AAPL', '§Crypto', 'BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', '§Tech', 'YAHOO:NVDA'];
  const r = loadWatchlists({ lists: null, active: null, legacy, legacyCollapsed: ['Crypto'], fallback: ['X'], firstName: 'Watchlist 1' });
  assert.equal(r.migrated, true);
  assert.equal(r.active, 'wl1');
  assert.deepEqual(r.lists, [{ id: 'wl1', name: 'Watchlist 1', list: legacy, collapsed: ['Crypto'] }]);
  // An emptied old list stays empty; nothing saved at all gets the default.
  assert.deepEqual(loadWatchlists({ legacy: [], fallback: ['X'] }).lists[0].list, []);
  assert.deepEqual(loadWatchlists({ legacy: null, fallback: ['X'] }).lists[0].list, ['X']);
});

test('saved lists load as saved, with the shown one remembered', () => {
  const lists = [{ id: 'wl1', name: 'Main', list: ['A'], collapsed: [] }, { id: 'wl2', name: 'Crypto', list: ['§Coins', 'BTC'], collapsed: ['Coins'] }];
  const r = loadWatchlists({ lists, active: 'wl2', legacy: ['IGNORED'] });
  assert.equal(r.migrated, false);
  assert.equal(r.active, 'wl2');
  assert.deepEqual(r.lists, lists);
  assert.equal(loadWatchlists({ lists, active: 'gone' }).active, 'wl1');
  // Broken entries are dropped; repeated ids and names are fixed.
  const fixed = cleanLists([null, { id: 'a', name: 'X', list: ['A'] }, { id: 'a', name: 'X', list: ['B'] }, { id: 'b', list: 'nope' }]);
  assert.deepEqual(fixed.map((l) => [l.id, l.name]), [['a', 'X'], ['wl1', 'X (2)']]);
  assert.equal(cleanLists([]), null);
});

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
