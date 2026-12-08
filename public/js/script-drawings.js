// Script geometry uses actual time/price coordinates on its host series; it adds no data points,
// axis labels, price-scale margins or autoscale provider. Canvas operates in CSS/media pixels.
import { measureTextBounds } from './script-text-metrics.js';

export class ScriptDrawings {
  constructor(getData, getTheme = () => ({})) {
    this.getData = getData;
    this.getTheme = getTheme;
    this.chart = null;
    this.series = null;
    this.hidden = false;
    this._request = null;
    this._views = ['bottom', 'top'].map((layer) => ({
      zOrder: () => layer,
      renderer: () => ({ draw: (target) => this.draw(target, layer) }),
    }));
  }
  attached({ chart, series, requestUpdate }) { this.chart = chart; this.series = series; this._request = requestUpdate; }
  detached() { this.chart = null; this.series = null; this._request = null; }
  updateAllViews() {} // Reproject on every draw, not just when the script finishes (pan/zoom/scale).
  paneViews() { return this._views; }
  update() { this._request?.(); }
  setHidden(on) { this.hidden = on; this.update(); }

  draw(target, layer) {
    const items = this.hidden ? null : this.getData();
    if (!items?.length || !this.chart || !this.series) return;
    const ts = this.chart.timeScale();
    const theme = this.getTheme();
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize: { width, height } }) => {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, width, height); ctx.clip();
      for (const item of items) {
        if ((item.type === 'box') !== (layer === 'bottom')) continue;
        if (item.type === 'table') { this.drawTable(ctx, item, width, height, theme); continue; }
        const x1 = ts.timeToCoordinate(item.t1);
        const y1 = item.type === 'vline' ? 0 : this.series.priceToCoordinate(item.p1);
        if (!Number.isFinite(x1) || !Number.isFinite(y1)) continue;
        ctx.save();
        ctx.strokeStyle = item.color;
        ctx.fillStyle = item.color;
        if (item.type === 'text') {
          // Never clamp text anchored to an off-screen candle/price onto a pane edge.
          if (x1 >= 0 && x1 < width && y1 >= 0 && y1 < height) {
            ctx.font = `${item.fontSize}px sans-serif`;
            ctx.textAlign = item.align;
            ctx.textBaseline = this.textBaseline(item.position);
            const x = x1 + (item.align === 'right' ? -6 : item.align === 'center' ? 0 : 6);
            const y = y1 + (item.position === 'below' ? 4 : item.position === 'above' ? -4 : 0);
            ctx.fillText(item.text, x, y);
          }
        } else if (item.type === 'vline') {
          ctx.lineWidth = item.width;
          ctx.setLineDash(this.dash(item.style));
          ctx.beginPath(); ctx.moveTo(x1, 0); ctx.lineTo(x1, height); ctx.stroke();
          if (item.text && x1 >= 0 && x1 < width) {
            ctx.font = '10px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
            ctx.fillText(item.text, x1 + 4, height - 5);
          }
        } else {
          const x2 = ts.timeToCoordinate(item.t2), y2 = this.series.priceToCoordinate(item.p2);
          if (Number.isFinite(x2) && Number.isFinite(y2)) {
            if (item.type === 'box') {
              const half = Math.max(0.5, ts.options?.().barSpacing ?? 6) / 2;
              const x = Math.min(x1, x2) - half, y = Math.min(y1, y2);
              const w = Math.abs(x2 - x1) + 2 * half, h = Math.max(1, Math.abs(y2 - y1));
              ctx.globalAlpha = item.opacity / 100;
              ctx.fillRect(x, y, w, h);
              if (item.borderWidth > 0) {
                ctx.globalAlpha = Math.min(1, item.opacity / 100 + 0.15);
                ctx.lineWidth = item.borderWidth; ctx.setLineDash([]);
                ctx.strokeRect(x, y, w, h);
              }
            } else {
              ctx.lineWidth = item.width; ctx.setLineDash(this.dash(item.style));
              ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
            }
          }
        }
        ctx.restore();
      }
      ctx.restore();
    });
  }

  textBaseline(position) { return position === 'below' ? 'top' : position === 'above' ? 'bottom' : 'middle'; }

  dash(style) { return style === 'dotted' ? [1, 3] : style === 'dashed' ? [5, 4] : []; }

  tableLayout(ctx, item, width, height) {
    const rows = item.rows;
    if (!rows.length || width < 50 || height < 50) return null;
    const count = Math.max(0, ...rows.map((r) => r.length));
    if (!count) return null;
    ctx.save(); ctx.font = `${item.fontSize}px sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const gap = 14, pad = 8, rowH = item.fontSize + 8, inkPad = 1; // CSS px of hinting/raster safety per side.
    const extents = Array.from({ length: count }, () => ({ left: 0, right: 0 }));
    rows.forEach((row) => row.forEach((cell, ci) => {
      const bounds = measureTextBounds(ctx, cell, 0, 0, item.fontSize);
      extents[ci].left = Math.min(extents[ci].left, bounds.left);
      extents[ci].right = Math.max(extents[ci].right, bounds.right);
    }));
    // All rows share one paint origin per column. Left and right extrema may belong to DIFFERENT
    // cells, so max(single-cell width) is insufficient once a common left inset is applied.
    const colInsets = extents.map((b) => inkPad - b.left);
    const cols = extents.map((b) => b.right - b.left + 2 * inkPad);
    ctx.restore();
    const natural = cols.reduce((a, b) => a + b, 0) + (count - 1) * gap + 2 * pad;
    const w = Math.min(width - 20, natural), h = Math.min(height - 20, rows.length * rowH + 2 * pad);
    const x = item.position.endsWith('Right') ? width - w - 10 : 10;
    // Top tables leave space for the chart's existing indicator/OHLC legend.
    const y = item.position.startsWith('bottom') ? height - h - 10 : Math.min(54, height - h - 10);
    return { rows, gap, pad, rowH, cols, colInsets, natural, x, y, w, h };
  }

  drawTable(ctx, item, width, height, theme) {
    const layout = this.tableLayout(ctx, item, width, height);
    if (!layout) return;
    const { rows, gap, pad, rowH, cols, colInsets, natural, x, y, w, h } = layout;
    const count = cols.length;
    ctx.save(); ctx.font = `${item.fontSize}px sans-serif`;
    ctx.fillStyle = item.background || theme.bg || '#15171b';
    ctx.globalAlpha = 0.94; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1;
    ctx.strokeStyle = theme.border || '#444'; ctx.lineWidth = 1; ctx.setLineDash([]); ctx.strokeRect(x, y, w, h);
    ctx.beginPath(); ctx.rect(x + 1, y + 1, w - 2, h - 2); ctx.clip();
    ctx.fillStyle = item.color || theme.text || '#a9a49b';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const scale = natural > w ? Math.max(0, (w - 2 * pad - (count - 1) * gap) / Math.max(1, cols.reduce((a, b) => a + b, 0))) : 1;
    rows.forEach((r, ri) => {
      let cx = x + pad;
      r.forEach((cell, ci) => {
        // A clipped cell cannot overwrite its neighbour on small panes. Values are plain canvas text.
        ctx.save(); ctx.beginPath(); ctx.rect(cx, y + pad + ri * rowH, Math.max(1, cols[ci] * scale), rowH); ctx.clip();
        ctx.fillText(cell, cx + colInsets[ci], y + pad + (ri + 0.5) * rowH); ctx.restore();
        cx += cols[ci] * scale + gap;
      });
    });
    ctx.restore();
  }
}
