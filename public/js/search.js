import { searchCrypto, searchYahoo, warmSymbolLists, parseSymbol } from './datafeed.js';
import { isServerMode } from './env.js';
import { CRYPTOCAP_IDS, cryptocapRow, searchCryptocap } from './cryptocap.js';
import { $, esc } from './util.js';
import { t, lang } from './i18n.js';
import { mergeResults, parseSymbolList, pickMatch } from './symbol-list.js';
import { detectFormula, formatFormula, resolveFormula, symbolAt, quoteSymbol } from './formula.js';

/** Every source's results for a query, merged and ranked like the search box shows them. */
export async function searchAll(q) {
  const [yahoo, crypto] = await Promise.all([searchYahoo(q).catch(() => []), searchCrypto(q).catch(() => [])]);
  return mergeResults([yahoo, crypto, searchCryptocap(q)], q);
}

// A formula's lookups, kept for the session: charting the same formula again needs no searches.
const lookups = new Map();
const searchCached = (q) => {
  const key = q.toUpperCase();
  if (!lookups.has(key)) {
    const p = searchAll(q);
    lookups.set(key, p);
    p.catch(() => lookups.delete(key));
  }
  return lookups.get(key);
};

const p = (full, ticker, name, exchange, type, category) => ({ full, ticker, name, exchange, type, category });
const POPULAR = [
  p('BINANCE:BTCUSDT', 'BTCUSDT', 'BTC / USDT', 'Binance', 'Crypto', 'crypto'),
  p('BINANCE:ETHUSDT', 'ETHUSDT', 'ETH / USDT', 'Binance', 'Crypto', 'crypto'),
  p('BINANCEF:BTCUSDT', 'BTCUSDT.P', t('feed.perpName', { base: 'BTC', quote: 'USDT' }), 'Binance Futures', 'Crypto perpetual', 'crypto'),
  p('COINBASE:BTC-USD', 'BTC-USD', 'BTC / USD', 'Coinbase', 'Crypto', 'crypto'),
  p('YAHOO:AAPL', 'AAPL', 'Apple Inc.', 'NASDAQ', 'Stock', 'stocks'),
  p('YAHOO:NVDA', 'NVDA', 'NVIDIA Corporation', 'NASDAQ', 'Stock', 'stocks'),
  p('YAHOO:TSLA', 'TSLA', 'Tesla, Inc.', 'NASDAQ', 'Stock', 'stocks'),
  p('YAHOO:SPY', 'SPY', 'SPDR S&P 500 ETF', 'NYSE Arca', 'ETF', 'funds'),
  p('YAHOO:QQQ', 'QQQ', 'Invesco QQQ (Nasdaq 100)', 'NASDAQ', 'ETF', 'funds'),
  p('YAHOO:^GSPC', '^GSPC', 'S&P 500', 'Index', 'Index', 'indices'),
  p('YAHOO:^IXIC', '^IXIC', 'NASDAQ Composite', 'Index', 'Index', 'indices'),
  p('YAHOO:^GDAXI', '^GDAXI', 'DAX', 'Index', 'Index', 'indices'),
  p('YAHOO:EURUSD=X', 'EURUSD=X', 'EUR / USD', 'Forex', 'Currency', 'forex'),
  p('YAHOO:USDJPY=X', 'USDJPY=X', 'USD / JPY', 'Forex', 'Currency', 'forex'),
  p('YAHOO:GC=F', 'GC=F', 'Gold Futures', 'COMEX', 'Futures', 'futures'),
  p('YAHOO:CL=F', 'CL=F', 'Crude Oil Futures', 'NYMEX', 'Futures', 'futures'),
  p('YAHOO:ES=F', 'ES=F', 'S&P 500 E-mini Futures', 'CME', 'Futures', 'futures'),
];

const TITLES = {
  open: t('search.title.open'), add: t('search.title.add'), compare: t('search.title.compare'), alert: t('search.title.alert'),
};

// Instrument types (and the words Index / Forex / Crypto in the exchange column) in the UI language.
// Display only: rows keep the English type, and English shows it as the source gives it.
const TYPE_KEYS = {
  stock: 'stock', equity: 'stock', 'common stock': 'stock', index: 'index', currency: 'currency',
  'physical currency': 'currency', forex: 'forex', futures: 'futures', future: 'futures', crypto: 'crypto',
  cryptocurrency: 'crypto', 'digital currency': 'crypto', 'crypto perpetual': 'cryptoPerp', fund: 'fund',
  'mutual fund': 'mutualFund', mutualfund: 'mutualFund', 'depositary receipt': 'depositary',
  'preferred stock': 'preferred', bond: 'bond', warrant: 'warrant',
};
function typeLabel(word) {
  const key = lang !== 'en' && TYPE_KEYS[String(word || '').toLowerCase()];
  return key ? t(`search.type.${key}`) : word;
}

/** Where a result's data comes from, shown as a badge on its row. */
function sourceOf(r) {
  const src = parseSymbol(r.full).source;
  if (src === 'BINANCE') return { key: 'binance', label: 'Binance' };
  if (src === 'BINANCEF') return { key: 'binance', label: 'Binance Futures' };
  if (src === 'COINBASE') return { key: 'coinbase', label: 'Coinbase' };
  if (src === 'BYBIT' || src === 'BYBITF') return { key: 'bybit', label: src === 'BYBIT' ? 'Bybit' : 'Bybit Futures' };
  if (src === 'OKX' || src === 'OKXF') return { key: 'okx', label: src === 'OKX' ? 'OKX' : 'OKX Futures' };
  if (src === 'CRYPTOCAP') return { key: 'cmc', label: 'CoinMarketCap' };
  return isServerMode() ? { key: 'yahoo', label: 'Yahoo' } : { key: 'twelvedata', label: 'Twelve Data' };
}

// Short names traders know, for the long ones Yahoo returns.
const EXCHANGE_SHORT = {
  'Chicago Mercantile Exchange': 'CME', 'Chicago Board of Trade': 'CBOT', 'New York Commodity Exchange': 'COMEX',
  'New York Mercantile Exchange': 'NYMEX', 'BATS Trading': 'Cboe BZX', 'Zurich Stock Exchange': 'SIX',
  'Chicago Board Options Exchange': 'Cboe', 'Nasdaq GIDS': 'Nasdaq', 'NYSEArca': 'NYSE Arca', CCC: 'Crypto', CCY: 'Forex',
};
const shortExchange = (e) => EXCHANGE_SHORT[e] || e;

export class SymbolSearch {
  /** onSelect(full, mode); onAddMany(tokens): a list of symbols typed or pasted in 'add' mode. */
  constructor({ onSelect, onAddMany }) {
    this.onSelect = onSelect;
    this.onAddMany = onAddMany;
    this.listTokens = null; // 'add' mode with a list in the box: the symbols to add
    this.el = $('#search-modal');
    this.input = $('#search-input');
    this.list = $('#search-results');
    this.mode = 'open';
    this.crypto = [];
    this.yahoo = [];
    this.rows = [];
    this.active = 0;
    this.seq = 0;
    this.yahooTimer = null;

    this.input.addEventListener('input', () => this.query());
    // In a formula, moving the caret onto another symbol shows that symbol's results.
    const caretMoved = () => { if (this.isOpen && this.tokenKey(this.formulaToken()) !== this.tokenKey(this.token)) this.query(); };
    this.input.addEventListener('click', caretMoved);
    this.input.addEventListener('keyup', (e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) caretMoved(); });
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    // Pasting a list into "Add to watchlist" adds every symbol in it at once.
    this.input.addEventListener('paste', (e) => {
      if (this.mode !== 'add' || !this.onAddMany) return;
      const pasted = e.clipboardData?.getData('text') ?? '';
      const { value, selectionStart: a, selectionEnd: b } = this.input;
      const tokens = parseSymbolList(value.slice(0, a ?? value.length) + pasted + value.slice(b ?? value.length));
      if (!tokens) return;
      e.preventDefault();
      this.addMany(tokens);
    });
    this.el.addEventListener('mousedown', (e) => { if (e.target === this.el) this.close(); });
    this.el.querySelector('.close').addEventListener('click', () => this.close());
    this.list.addEventListener('click', (e) => {
      if (e.target.closest('[data-list]') && this.listTokens) { this.addMany(this.listTokens); return; }
      const row = e.target.closest('[data-i]');
      if (row) this.pick(Number(row.dataset.i));
    });
  }

  get isOpen() { return !this.el.hidden; }

  open(mode = 'open', text = '') {
    this.mode = mode;
    this.el.hidden = false;
    this.el.querySelector('.search-title').textContent = TITLES[mode] || TITLES.open;
    this.input.value = text;
    this.input.focus();
    this.query();
    warmSymbolLists();
  }

  query() {
    const q = this.input.value.trim();
    const seq = ++this.seq;
    clearTimeout(this.yahooTimer);
    // Drop results for the previous text right away, so Enter never picks a stale row.
    this.crypto = [];
    this.yahoo = [];
    // A list of symbols ("AAPL, MSFT"): Enter adds them all, so there is nothing to search for.
    this.listTokens = this.mode === 'add' && this.onAddMany ? parseSymbolList(this.input.value) : null;
    if (this.listTokens) { this.renderList(); return; }
    // In a formula, the results are for the symbol under the caret: picking one puts it in the formula.
    this.token = this.formulaToken();
    const sq = this.searchText(q);
    this.render(q);
    if (!sq) return;
    searchCrypto(sq)
      .then((rows) => { if (seq === this.seq) { this.crypto = rows; this.render(q); } })
      .catch(() => { if (seq === this.seq) { this.crypto = []; this.render(q); } });
    this.yahooTimer = setTimeout(() => {
      searchYahoo(sq)
        .then((rows) => { if (seq === this.seq) { this.yahoo = rows; this.render(q); } })
        .catch(() => { if (seq === this.seq) { this.yahoo = []; this.render(q); } });
    }, 220);
  }

  /** The formula symbol under the caret ({ start, end, symbol }), or null. Sets formulaLike. */
  formulaToken() {
    const text = this.input.value;
    const f = detectFormula(text);
    this.formulaLike = !!f && !f.ambiguous;
    return this.formulaLike ? symbolAt(text, this.input.selectionStart ?? text.length) : null;
  }

  /**
   * What to search for: the symbol under the caret in a formula (one with a source, YAHOO:TSLA, by its
   * ticker, to switch markets), nothing when the caret is on an operator, else the whole text.
   */
  searchText(q) {
    if (this.token) return this.token.symbol.replace(/^[A-Z]+:/, '');
    return this.formulaLike ? '' : q;
  }

  tokenKey(tok) { return tok ? `${tok.start}:${tok.symbol}` : ''; }

  render(q) {
    const tok = this.token;
    const sq = this.searchText(q);
    // Empty: the popular symbols, then crypto market cap and dominance in a section of their own.
    const rows = !q ? [...POPULAR, ...CRYPTOCAP_IDS.map(cryptocapRow)]
      : sq ? mergeResults([this.yahoo, this.crypto, searchCryptocap(sq)], sq) : [];
    // A formula (GC=F/SI=F, issue #69): "Chart formula" first, or after the results when the text is
    // more likely a ticker with a dash (BTC-USD). Text that doesn't read as one says why, first.
    const formula = q ? detectFormula(q) : null;
    if (formula?.error) rows.unshift({ formulaError: formula.error });
    else if (formula) {
      const row = { formula, full: '' };
      if (formula.ambiguous) rows.push(row); else rows.unshift(row);
    }
    this.rows = rows;
    let html = q ? '' : `<div class="sr-section">${t('search.popular')}</div>`;
    rows.forEach((r, i) => {
      if (r.formulaError) {
        html += `<div class="sr-row sr-formula sr-formula-error" data-i="${i}" role="alert">
          <span class="sr-ticker">${esc(t('formula.row'))}</span><span class="sr-name">${esc(r.formulaError)}</span></div>`;
        return;
      }
      if (r.formula) {
        html += `<div class="sr-row sr-formula" data-i="${i}">
          <span class="sr-ticker">${esc(t('formula.chart'))}</span>
          <span class="sr-name sr-expr">${esc(formatFormula(r.formula.ast, (x) => x, true))}</span>
          <span class="sr-type">${esc(t('formula.hint', { n: r.formula.symbols.length }))}</span></div>`;
        if (tok && rows.length > i + 1) html += `<div class="sr-section">${esc(t('formula.pickFor', { symbol: tok.symbol }))}</div>`;
        return;
      }
      if (!q && i === POPULAR.length) html += `<div class="sr-section">${t('search.cryptocap')}</div>`;
      const src = sourceOf(r);
      // Crypto rows: the exchange is the source. Others: the exchange, then where the data comes from.
      const exch = ['binance', 'coinbase', 'bybit', 'okx', 'cmc'].includes(src.key) ? '' : shortExchange(r.exchange);
      html += `<div class="sr-row" data-i="${i}">
          <span class="sr-ticker">${esc(r.ticker)}</span>
          <span class="sr-name">${esc(r.name)}</span>
          <span class="sr-type">${esc(typeLabel(r.type))}</span>
          <span class="sr-src">${exch ? `<span class="sr-exch">${esc(typeLabel(exch))}</span>` : ''}<span class="sr-badge" data-src="${src.key}" title="${esc(t('search.dataFrom', { source: src.label }))}">${esc(src.label)}</span></span>
        </div>`;
    });
    if (!rows.length) html = `<div class="sr-empty">${q ? t('search.searching') : t('search.typeToSearch')}</div>`;
    this.list.innerHTML = html;
    this.active = 0;
    this.highlight();
    // Enter was pressed before results arrived: take the best match now.
    if (this.pendingEnter && this.rows.length) { this.pendingEnter = false; this.pick(0); }
  }

  renderList() {
    const n = this.listTokens.length;
    const shown = this.listTokens.slice(0, 12).map((s) => s.toUpperCase()).join(', ') + (n > 12 ? '…' : '');
    this.rows = [];
    this.list.innerHTML = `<div class="sr-row sr-list active" data-list="1">${esc(t('wl.bulk.hint', { n, list: shown }))}</div>`;
  }

  /** Closes the box and hands the symbols over to be looked up and added. */
  addMany(tokens) {
    this.close();
    this.onAddMany(tokens);
  }

  highlight() {
    this.list.querySelectorAll('.sr-row').forEach((el) => {
      const on = Number(el.dataset.i) === this.active;
      el.classList.toggle('active', on);
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
  }

  onKey(e) {
    if (e.key === 'ArrowDown') { this.active = Math.min(this.active + 1, this.rows.length - 1); this.highlight(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { this.active = Math.max(this.active - 1, 0); this.highlight(); e.preventDefault(); }
    else if (e.key === 'Enter') {
      if (this.listTokens) this.addMany(this.listTokens);
      else if (this.rows.length) this.pick(this.active);
      else if (this.input.value.trim()) {
        // Results may still be loading: wait briefly for them, then fall back to the raw text.
        this.pendingEnter = true;
        const text = this.input.value.trim();
        setTimeout(() => { if (this.pendingEnter && this.isOpen) { this.pendingEnter = false; this.pickRaw(text); } }, 2500);
      }
    } else if (e.key === 'Escape') { this.close(); e.stopPropagation(); }
  }

  pick(i) {
    const r = this.rows[i];
    if (!r) return;
    if (r.formulaError) { this.input.focus(); return; } // the row already says what is wrong
    if (r.formula) { this.pickFormula(r.formula); return; }
    if (this.token) { this.putInFormula(r.full); return; }
    this.close();
    this.onSelect(r.full, this.mode);
  }

  /** Puts a picked result in the formula in place of the symbol under the caret; the box stays open. */
  putInFormula(full) {
    const { start, end } = this.token;
    const v = this.input.value;
    const sym = quoteSymbol(String(full).toUpperCase());
    this.input.value = v.slice(0, start) + sym + v.slice(end);
    const caret = start + sym.length;
    this.input.focus();
    this.input.setSelectionRange(caret, caret);
    this.query();
  }

  /** Looks each symbol of the formula up like the search box would, then opens the formula. */
  async pickFormula(parsed) {
    const seq = ++this.seq;
    clearTimeout(this.yahooTimer);
    this.rows = [];
    this.list.innerHTML = `<div class="sr-empty">${esc(t('formula.resolving'))}</div>`;
    const full = await resolveFormula(parsed, searchCached, pickMatch);
    if (seq !== this.seq || !this.isOpen) return;
    this.close();
    this.onSelect(full, this.mode);
  }

  pickRaw(text) {
    this.close();
    const t = text.toUpperCase().replace(/\s+/g, '');
    const looksCrypto = /^[A-Z0-9]{2,12}(USDT|USDC|FDUSD|BTC|ETH|BNB)$/.test(t);
    const full = t.includes(':') ? t : looksCrypto ? `BINANCE:${t}` : `YAHOO:${t}`;
    this.onSelect(full, this.mode);
  }

  close() {
    this.el.hidden = true;
    this.token = null;
    this.formulaLike = false;
    this.pendingEnter = false;
    this.listTokens = null;
    clearTimeout(this.yahooTimer);
  }
}
