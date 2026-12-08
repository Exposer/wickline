# Script drawings

Scripts can draw bounded lines, boxes, text, vertical lines and one table without adding synthetic plot data.

```js
indicator('Range', { overlay: true, requires: '0.1.24' });
const color = input('Range color', '#5897ff', { type: 'color' });
if (n > 1) {
  draw.box(0, high[0], n - 1, low[0], { color, opacity: 15 });
  draw.line(0, high[0], n - 1, high[0], { color, style: 'dashed' });
  draw.text(n - 1, high[0], { text: 'Range.H', color, position: 'below' });
  draw.vline(0, { text: 'Start', color });
  draw.table([['Bars', n], ['First high', high[0]]], { position: 'bottomRight' });
}
```

## Geometry

```js
draw.box(firstIndex, high, lastIndex, low, { color, opacity: 15, borderWidth: 1 });
draw.line(firstIndex, high, endIndex, high, { color, width: 1, style: 'dashed' });
draw.text(endIndex, high, { text: 'ASIA.H', color, fontSize: 10, position: 'below', align: 'left' });
draw.vline(index, { color, width: 1, style: 'dotted', text: '09:30' });
draw.table([['Session', 'Range'], ['ASIA', '12.00']], { position: 'topRight', fontSize: 10 });
```

- Anchors are bar indices of the chart's bars. Invalid, non-integer or out-of-range indices and non-finite prices are skipped.
- Width 1–4, box border 0–4, opacity 0–100, font size 8–24, text up to 40 characters. Line styles: `solid`, `dashed`, `dotted`.
- Text positions: `right` (middle baseline), `above` (4 px above the price), `below` (4 px below). Alignment: `left`, `right`, `center`.
- At most 512 objects and one table per run. A table has up to 24 rows of 8 cells, in one of the four corners (`topRight`, `topLeft`, `bottomRight`, `bottomLeft`), in the chart theme's colors by default. Each column is as wide as its widest cell, so text in one column never runs into the next.
- The worker fails a run that exceeds a limit; the page checks every result again before drawing it.

Overlays draw on the price chart; a script in its own pane draws on its first plot (like markers). Boxes are drawn under the candles, everything else above them. Drawings follow pan, zoom and price-scale changes, are clipped to the pane, and add no series, price-axis labels or autoscale range. Text whose anchor is off screen is skipped rather than pinned to an edge. Hiding the indicator, errors, symbol/timeframe changes, replay and removal hide or clear its drawings.

## Keeping names apart (opt-in)

```js
draw.text(lastIndex, pdl, { text: 'PDL', fontSize: 10, position: 'below', avoidOverlap: true });
draw.text(lastIndex, nyamLow, { text: 'NYAM Low', fontSize: 10, position: 'below', avoidOverlap: true });
draw.vline(sessionIndex, { text: '09:30', color: '#008000', avoidOverlap: true });
```

Only `avoidOverlap: true` on `draw.text` or a non-empty `draw.vline` caption opts in; anything else draws exactly as before. Opted-in names keep their text, font size and color; the lines, boxes, prices and times they belong to never move.

- Names are measured with the font they're painted in and kept at least 2 px apart and away from the script's other text and its table. The search starts at the name's own place, then nearby rows on the same side of its price (`below` stays below, `above` stays above), then the whole pane.
- A moved name gets a thin dashed leader in its color to its real anchor. Leaders skip over other names.
- A vertical-line caption can move sideways or up; its line stays where it is.
- Only names within the same script are arranged; other scripts, the legend and candles aren't.
- A name that can't fit anywhere isn't painted on top of another. It goes into a `+N` list in the pane's corner instead, with its full name, type, price (text only), time and color. Opening the list reserves its room and arranges the names again; if even the list doesn't fit, it sits under the legend. A name whose anchor or leader the list would cover goes into the list too.
- Names whose anchor is off screen are skipped, never pinned to an edge or listed.
- The arrangement is reused across repaints and only searched again when the names, their fonts or anchors (pan, zoom, price scale), the pane size, the theme or the list's open state change.

## Minimum Wickline version

Older builds don't have `draw`. A script declares the version it needs with `requires`:

```js
indicator('Range', { overlay: true, requires: '0.1.24' });
```

A Wickline older than `requires` stops before running the script and says which version it needs ("This script needs Wickline 0.1.24 or newer (this is 0.1.23). Update Wickline to run it."), in the UI language. A version that can't be determined (a static copy of the site) never blocks a script. If the script reaches a name the app doesn't have after declaring a newer version, the message is the same rather than `ReferenceError`.

Builds released before `requires` existed ignore it. For them, the community workflow adds one line to the top of every published script that uses `draw`:

```js
if (typeof draw === 'undefined') throw new Error('This script needs Wickline 0.1.24 or newer. Update Wickline to run it.');
```

So an older app shows that message instead of `draw is not defined`. Scripts you share another way can start with the same line.

## Community check

The community check runs the script's real worker output through the same sanitizer as the chart. Drawings count as output only when they have a series to attach to: `overlay: true`, or a `plot()` for the script's own pane. Invalid drawings and logs don't count. The existing plot/marker checks and sandbox permissions are unchanged.

## Notices

```js
if (close[n - 1] > asiaHigh) notify(`asia-high-${time[n - 1]}`, 'Asia high broken');
```

`notify(key, text)` shows a toast in the app. It is never an OS notification, a network request or a trading alert, and asks for no browser permission.

- Each toast names the script and the symbol, like `ICT Pro · AAPL: Asia high broken`.
- At most 20 notices per run (later ones are dropped and the script keeps running); keys up to 80 characters, messages up to 200.
- Only new events on later live updates show. The first run, changes to settings, code, symbol, timeframe or history, restarts, replay and hidden indicators show none, and the same bar/key pair shows once.
- All new notices from one run are one toast (`… (+2 more)`).
- Each script gets at most 3 toasts a minute, counted across every chart it runs on. Notices beyond that are held back and counted in the script's next toast, so one script can't flood the screen.
- Date-range backtests ignore `notify`.
