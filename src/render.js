// Rasterize a drawing to PNG files sized for vision models, tiling large canvases.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Resvg } from '@resvg/resvg-js';
import { loadDrawing } from './load.js';
import { sceneToSvg, sceneBounds, elementBounds } from './svg.js';
import { textElements } from './text.js';

const OVERLAP_PX = 64;
const MIN_SCALE = 0.5;
const MAX_SCALE = 2;
const MAX_NESTING = 2;

export function sceneStats(elements) {
  const stats = { freedraw: 0, text: 0, shapes: 0, images: 0, total: elements.length };
  for (const el of elements) {
    if (el.type === 'freedraw') stats.freedraw++;
    else if (el.type === 'text') stats.text++;
    else if (el.type === 'image') stats.images++;
    else stats.shapes++;
  }
  return stats;
}

/** Replace nested-drawing file refs with SVG data URLs (depth-limited). */
async function inlineNested(drawing, theme, depth, warnings) {
  for (const [id, f] of Object.entries(drawing.files)) {
    if (!f.drawingPath) continue;
    if (depth >= MAX_NESTING) { warnings.push(`nested drawing skipped (depth limit): ${f.drawingPath}`); delete drawing.files[id]; continue; }
    try {
      const inner = await loadDrawing(f.drawingPath);
      await inlineNested(inner, theme, depth + 1, warnings);
      const region = sceneBounds(inner.elements);
      const svg = sceneToSvg(inner, { region, pxWidth: region.width, pxHeight: region.height, theme });
      drawing.files[id] = { dataURL: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` };
    } catch (err) {
      // A linked markdown note that is not a drawing: leave a placeholder.
      warnings.push(`embedded note not rendered (${path.basename(f.drawingPath)}): ${err.message}`);
      delete drawing.files[id];
    }
  }
}

/** Split [0, total) px into windows of at most `size` px with OVERLAP_PX overlap. */
export function windows(total, size) {
  if (total <= size) return [[0, total]];
  const step = size - OVERLAP_PX;
  const count = Math.ceil((total - OVERLAP_PX) / step);
  const actualStep = (total - size) / (count - 1);
  return Array.from({ length: count }, (_, i) => [Math.round(i * actualStep), size]);
}

/** Pick px-per-unit: fit the width into maxSize, clamped so handwriting stays legible. */
export function chooseScale(bounds, maxSize, override) {
  if (override) return override;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, maxSize / bounds.width));
}

function rasterize(svg) {
  const resvg = new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: 'Helvetica' } });
  return resvg.render().asPng();
}

function defaultOutDir(source, key) {
  const hash = crypto.createHash('sha1').update(key).digest('hex').slice(0, 8);
  const base = path.basename(source).replace(/\.(excalidraw\.md|excalidraw|md|json)$/i, '').replace(/[^\w.-]+/g, '_');
  return path.join(os.tmpdir(), 'inkread', `${base}-${hash}`);
}

export async function renderDrawing(file, opts = {}) {
  const { maxSize = 1568, padding = 24, scale: scaleOverride } = opts;
  if (!(maxSize >= 256)) throw new Error('maxSize must be at least 256');
  const drawing = await loadDrawing(file);
  // Default to the theme the drawing was saved in: notes written in dark mode often put
  // dark-mode-colored ink over dark screenshots, which vanishes in light mode.
  const theme = !opts.theme || opts.theme === 'auto' ? (drawing.appState.theme === 'dark' ? 'dark' : 'light') : opts.theme;
  if (theme !== 'light' && theme !== 'dark') throw new Error('theme must be "auto", "light" or "dark"');
  const warnings = [...drawing.warnings];
  await inlineNested(drawing, theme, 0, warnings);

  const stats = sceneStats(drawing.elements);
  const raw = sceneBounds(drawing.elements);
  const bounds = { x: raw.x - padding, y: raw.y - padding, width: raw.width + 2 * padding, height: raw.height + 2 * padding };
  const scale = chooseScale(bounds, maxSize, scaleOverride);

  const stat = await fs.stat(drawing.source);
  const outDir = opts.outDir
    ? path.resolve(opts.outDir)
    : defaultOutDir(drawing.source, `${drawing.source}|${stat.mtimeMs}|${maxSize}|${theme}|${padding}|${scaleOverride ?? ''}`);
  await fs.mkdir(outDir, { recursive: true });
  for (const f of await fs.readdir(outDir)) if (/^(overview|tile-\d+-\d+)\.png$/.test(f)) await fs.rm(path.join(outDir, f));

  const images = [];
  const write = async (name, region, pxW, pxH, meta) => {
    const svg = sceneToSvg(drawing, { region, pxWidth: pxW, pxHeight: pxH, theme });
    const p = path.join(outDir, name);
    await fs.writeFile(p, rasterize(svg));
    images.push({ ...meta, path: p, width: Math.round(pxW), height: Math.round(pxH) });
  };

  const fullW = bounds.width * scale, fullH = bounds.height * scale;
  const fitScale = Math.min(scale, maxSize / Math.max(bounds.width, bounds.height));
  await write('overview.png', bounds, bounds.width * fitScale, bounds.height * fitScale, { role: 'overview' });

  if (fullW > maxSize || fullH > maxSize) {
    const cols = windows(Math.round(fullW), maxSize);
    const rows = windows(Math.round(fullH), maxSize);
    const boxes = drawing.elements.map(elementBounds);
    const occupied = (g) => boxes.some((b) => b.maxX >= g.x && b.minX <= g.x + g.width && b.maxY >= g.y && b.minY <= g.y + g.height);
    for (const [r, [py, ph]] of rows.entries()) {
      for (const [c, [px, pw]] of cols.entries()) {
        const region = { x: bounds.x + px / scale, y: bounds.y + py / scale, width: pw / scale, height: ph / scale };
        if (!occupied(region)) continue; // blank tiles waste a vision call
        await write(`tile-${r + 1}-${c + 1}.png`, region, pw, ph, { role: 'tile', row: r + 1, col: c + 1, rows: rows.length, cols: cols.length });
      }
    }
  }

  return {
    source: drawing.source,
    kind: drawing.kind,
    theme,
    bounds,
    scale: Math.round(scale * 1000) / 1000,
    outDir,
    images,
    text: textElements(drawing.elements),
    stats,
    warnings,
  };
}
