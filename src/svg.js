// Convert a loaded scene into SVG markup. No DOM, no browser.
import { getStroke } from 'perfect-freehand';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

// ---------- colors ----------

const NAMED = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', transparent: null };

function parseColor(c) {
  if (!c || c === 'transparent') return null;
  const s = c.trim().toLowerCase();
  if (s in NAMED) return NAMED[s] && parseColor(NAMED[s]);
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join('');
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
  }
  m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const [r, g, b, a = 1] = m[1].split(',').map((x) => parseFloat(x));
    return { r, g, b, a };
  }
  return undefined; // unknown: pass through unchanged
}

// Excalidraw dark mode = CSS `invert(93%) hue-rotate(180deg)` over the canvas.
function darken({ r, g, b, a }) {
  const inv = (c) => 237.15 - 0.86 * c;
  const [R, G, B] = [inv(r), inv(g), inv(b)];
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return {
    r: clamp(-0.574 * R + 1.43 * G + 0.144 * B),
    g: clamp(0.426 * R + 0.43 * G + 0.144 * B),
    b: clamp(0.426 * R + 1.43 * G - 0.856 * B),
    a,
  };
}

export function makeColor(theme) {
  return (c) => {
    const p = parseColor(c);
    if (p === null) return 'none';
    if (p === undefined) return esc(c);
    const q = theme === 'dark' ? darken(p) : p;
    const hex = '#' + [q.r, q.g, q.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    return q.a < 1 ? `rgba(${Math.round(q.r)},${Math.round(q.g)},${Math.round(q.b)},${n(q.a)})` : hex;
  };
}

// ---------- geometry ----------

function pointsBounds(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x; if (y < minY) minY = y;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y;
  }
  return points.length ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}

/** Axis-aligned box of the element in scene coordinates, before rotation, plus its rotation center. */
function localBox(el) {
  if (Array.isArray(el.points) && (el.type === 'freedraw' || el.type === 'line' || el.type === 'arrow')) {
    const b = pointsBounds(el.points);
    return { x1: el.x + b.minX, y1: el.y + b.minY, x2: el.x + b.maxX, y2: el.y + b.maxY };
  }
  return { x1: el.x, y1: el.y, x2: el.x + (el.width || 0), y2: el.y + (el.height || 0) };
}

export function elementBounds(el) {
  const { x1, y1, x2, y2 } = localBox(el);
  const pad = (el.strokeWidth || 1) * (el.type === 'freedraw' ? 3 : 1) + (el.type === 'arrow' ? 20 : 0);
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
  const a = el.angle || 0;
  const corners = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]].map(([x, y]) => {
    if (!a) return [x, y];
    const dx = x - cx, dy = y - cy;
    return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
  });
  const b = pointsBounds(corners);
  return { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
}

export function sceneBounds(elements) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const el of elements) {
    const b = elementBounds(el);
    minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 1, height: 1 };
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

// ---------- element renderers ----------

const med = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function strokeToPath(pts) {
  if (!pts.length) return '';
  const max = pts.length - 1;
  const parts = ['M', pts[0], 'Q'];
  pts.forEach((p, i) => {
    if (i === max) parts.push(p, med(p, pts[0]), 'L', pts[0], 'Z');
    else parts.push(p, med(p, pts[i + 1]));
  });
  return parts.map((p) => (Array.isArray(p) ? `${n(p[0])},${n(p[1])}` : p)).join(' ');
}

function freedraw(el, ctx) {
  const pts = el.points?.length ? el.points : [[0, 0]];
  const usePressure = !el.simulatePressure && Array.isArray(el.pressures) && el.pressures.length === pts.length;
  const input = usePressure ? pts.map(([x, y], i) => [x, y, el.pressures[i]]) : pts;
  const so = el.strokeOptions ?? {};
  const constant = so.variability === 'constant' || so.constantPressure;
  const outline = getStroke(input, {
    simulatePressure: !usePressure && !constant,
    size: (el.strokeWidth || 1) * 4.25 * (so.width ?? 1),
    thinning: constant ? 0 : (so.thinning ?? 0.6),
    smoothing: so.smoothing ?? 0.5,
    streamline: so.streamline ?? 0.5,
    easing: (t) => Math.sin((t * Math.PI) / 2),
    last: true,
  });
  const d = strokeToPath(outline);
  return `<path transform="translate(${n(el.x)} ${n(el.y)})" d="${d}" fill="${ctx.color(el.strokeColor)}" stroke="none"/>`;
}

function strokeAttrs(el, ctx) {
  const sw = el.strokeWidth || 1;
  let dash = '';
  if (el.strokeStyle === 'dashed') dash = ` stroke-dasharray="${8} ${8 + sw}"`;
  if (el.strokeStyle === 'dotted') dash = ` stroke-dasharray="${1.5} ${6 + sw}"`;
  return `stroke="${ctx.color(el.strokeColor)}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${dash}`;
}

function fillAttr(el, ctx) {
  const fill = ctx.color(el.backgroundColor);
  if (fill === 'none') return 'fill="none"';
  if (!el.fillStyle || el.fillStyle === 'solid') return `fill="${fill}"`;
  return `fill="url(#${ctx.pattern(fill, el.fillStyle)})"`;
}

function cornerRadius(el, size) {
  if (!el.roundness) return 0;
  if (el.roundness.type === 3) {
    const fixed = el.roundness.value ?? 32;
    return size <= fixed / 0.25 ? size * 0.25 : fixed;
  }
  return size * 0.25;
}

function shape(el, ctx) {
  const w = el.width || 0, h = el.height || 0;
  const common = `${fillAttr(el, ctx)} ${strokeAttrs(el, ctx)}`;
  if (el.type === 'ellipse') return `<ellipse cx="${n(el.x + w / 2)}" cy="${n(el.y + h / 2)}" rx="${n(w / 2)}" ry="${n(h / 2)}" ${common}/>`;
  if (el.type === 'diamond') {
    const p = [[el.x + w / 2, el.y], [el.x + w, el.y + h / 2], [el.x + w / 2, el.y + h], [el.x, el.y + h / 2]];
    return `<polygon points="${p.map((q) => q.map(n).join(',')).join(' ')}" ${common}/>`;
  }
  const r = cornerRadius(el, Math.min(w, h));
  return `<rect x="${n(el.x)}" y="${n(el.y)}" width="${n(w)}" height="${n(h)}" rx="${n(r)}" ${common}/>`;
}

function smoothPath(pts) {
  if (pts.length < 3) return `M ${pts.map((p) => p.map(n).join(',')).join(' L ')}`;
  let d = `M ${n(pts[0][0])},${n(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const m = med(pts[i], pts[i + 1]);
    d += ` Q ${n(pts[i][0])},${n(pts[i][1])} ${n(m[0])},${n(m[1])}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L ${n(last[0])},${n(last[1])}`;
}

function arrowhead(kind, tip, from, el, ctx) {
  if (!kind) return '';
  const dx = tip[0] - from[0], dy = tip[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const size = Math.min(30, len * 0.5) + (el.strokeWidth || 1);
  const color = ctx.color(el.strokeColor);
  const sw = el.strokeWidth || 1;
  const wing = (deg) => {
    const a = (deg * Math.PI) / 180;
    const bx = -ux, by = -uy;
    return [tip[0] + size * (bx * Math.cos(a) - by * Math.sin(a)), tip[1] + size * (bx * Math.sin(a) + by * Math.cos(a))];
  };
  const pt = (p) => `${n(p[0])},${n(p[1])}`;
  if (kind === 'dot' || kind === 'circle' || kind === 'circle_outline') {
    const fill = kind === 'circle_outline' ? 'none' : color;
    return `<circle cx="${n(tip[0])}" cy="${n(tip[1])}" r="${n(size / 4)}" fill="${fill}" stroke="${color}" stroke-width="${sw}"/>`;
  }
  if (kind === 'bar') {
    const a = wing(90), b = wing(-90);
    return `<path d="M ${pt(a)} L ${pt(b)}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round"/>`;
  }
  if (kind.startsWith('triangle') || kind.startsWith('diamond')) {
    const fill = kind.endsWith('_outline') ? 'none' : color;
    return `<polygon points="${pt(tip)} ${pt(wing(25))} ${pt(wing(-25))}" fill="${fill}" stroke="${color}" stroke-width="${sw}"/>`;
  }
  return `<path d="M ${pt(wing(25))} L ${pt(tip)} L ${pt(wing(-25))}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function linear(el, ctx) {
  const pts = (el.points?.length ? el.points : [[0, 0]]).map(([x, y]) => [el.x + x, el.y + y]);
  const closed = el.type === 'line' && pts.length > 2 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 1;
  const d = el.roundness && el.elbowed !== true ? smoothPath(pts) : `M ${pts.map((p) => p.map(n).join(',')).join(' L ')}`;
  let out = `<path d="${d}${closed ? ' Z' : ''}" ${closed ? fillAttr(el, ctx) : 'fill="none"'} ${strokeAttrs(el, ctx)}/>`;
  if (el.type === 'arrow' && pts.length > 1) {
    out += arrowhead(el.endArrowhead, pts.at(-1), pts.at(-2), el, ctx);
    out += arrowhead(el.startArrowhead, pts[0], pts[1], el, ctx);
  }
  return out;
}

const FONT = {
  3: 'Cascadia Code, Menlo, Consolas, monospace',
  8: 'Comic Shanns, Menlo, monospace',
};

function text(el, ctx) {
  const content = el.originalText ?? el.text ?? '';
  const fontSize = el.fontSize || 20;
  const lh = fontSize * (el.lineHeight || 1.25);
  const lines = String(el.text ?? content).split('\n');
  const anchor = el.textAlign === 'center' ? 'middle' : el.textAlign === 'right' ? 'end' : 'start';
  const x = el.textAlign === 'center' ? el.x + el.width / 2 : el.textAlign === 'right' ? el.x + el.width : el.x;
  const family = FONT[el.fontFamily] ?? 'Helvetica, Arial, sans-serif';
  const tspans = lines.map((line, i) => {
    const y = el.y + i * lh + (lh - fontSize) / 2 + fontSize * 0.82;
    return `<tspan x="${n(x)}" y="${n(y)}">${esc(line) || ' '}</tspan>`;
  }).join('');
  return `<text font-family="${family}" font-size="${n(fontSize)}" fill="${ctx.color(el.strokeColor)}" text-anchor="${anchor}" xml:space="preserve">${tspans}</text>`;
}

function image(el, ctx) {
  const f = ctx.files[el.fileId];
  const w = el.width || 0, h = el.height || 0;
  if (!f) {
    return `<rect x="${n(el.x)}" y="${n(el.y)}" width="${n(w)}" height="${n(h)}" fill="none" stroke="#999" stroke-dasharray="6 6"/>`
      + `<text x="${n(el.x + 8)}" y="${n(el.y + 24)}" font-family="Helvetica, sans-serif" font-size="16" fill="#999">[missing image]</text>`;
  }
  const href = f.dataURL ?? ctx.nested(f.drawingPath);
  if (!href) return '';
  const [sx, sy] = el.scale ?? [1, 1];
  const flip = sx < 0 || sy < 0
    ? ` transform="translate(${n(el.x + (sx < 0 ? w : 0))} ${n(el.y + (sy < 0 ? h : 0))}) scale(${sx < 0 ? -1 : 1} ${sy < 0 ? -1 : 1}) translate(${n(-el.x)} ${n(-el.y)})"`
    : '';
  if (el.crop) {
    const c = el.crop;
    return `<g${flip}><svg x="${n(el.x)}" y="${n(el.y)}" width="${n(w)}" height="${n(h)}" viewBox="${n(c.x)} ${n(c.y)} ${n(c.width)} ${n(c.height)}" preserveAspectRatio="none">`
      + `<image href="${href}" width="${n(c.naturalWidth)}" height="${n(c.naturalHeight)}" preserveAspectRatio="none"/></svg></g>`;
  }
  return `<image href="${href}" x="${n(el.x)}" y="${n(el.y)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="none"${flip}/>`;
}

function frame(el, ctx) {
  const label = el.name ?? 'Frame';
  return `<rect x="${n(el.x)}" y="${n(el.y)}" width="${n(el.width)}" height="${n(el.height)}" rx="8" fill="none" stroke="${ctx.color('#bbbbbb')}" stroke-width="1"/>`
    + `<text x="${n(el.x)}" y="${n(el.y - 6)}" font-family="Helvetica, sans-serif" font-size="14" fill="${ctx.color('#888888')}">${esc(label)}</text>`;
}

function placeholder(el, ctx) {
  const label = el.link ? `[${el.type}: ${el.link}]` : `[${el.type}]`;
  return `<rect x="${n(el.x)}" y="${n(el.y)}" width="${n(el.width)}" height="${n(el.height)}" fill="none" stroke="${ctx.color('#999999')}" stroke-dasharray="6 6"/>`
    + `<text x="${n(el.x + 8)}" y="${n(el.y + 22)}" font-family="Helvetica, sans-serif" font-size="14" fill="${ctx.color('#888888')}">${esc(label.slice(0, 80))}</text>`;
}

function renderElement(el, ctx) {
  switch (el.type) {
    case 'freedraw': return freedraw(el, ctx);
    case 'rectangle': case 'ellipse': case 'diamond': return shape(el, ctx);
    case 'line': case 'arrow': return linear(el, ctx);
    case 'text': return text(el, ctx);
    case 'image': return image(el, ctx);
    case 'frame': case 'magicframe': return frame(el, ctx);
    case 'selection': return '';
    default: return placeholder(el, ctx);
  }
}

function wrapTransform(el, body) {
  if (!body) return '';
  const { x1, y1, x2, y2 } = localBox(el);
  const parts = [];
  if (el.angle) parts.push(`rotate(${n((el.angle * 180) / Math.PI)} ${n((x1 + x2) / 2)} ${n((y1 + y2) / 2)})`);
  const opacity = el.opacity != null && el.opacity < 100 ? ` opacity="${el.opacity / 100}"` : '';
  return parts.length || opacity ? `<g${parts.length ? ` transform="${parts.join(' ')}"` : ''}${opacity}>${body}</g>` : body;
}

/**
 * Build an SVG for the given region of the scene.
 * region: { x, y, width, height } in scene units; pxWidth/pxHeight: output size.
 * nested(path) -> data URL for a nested drawing, or null.
 */
export function sceneToSvg({ elements, files, appState }, { region, pxWidth, pxHeight, theme = 'light', nested = () => null }) {
  const color = makeColor(theme);
  const patterns = new Map();
  const ctx = {
    color,
    files,
    nested,
    pattern(fill, style) {
      const key = `${fill}|${style}`;
      if (!patterns.has(key)) {
        const id = `p${patterns.size}`;
        const lines = style === 'cross-hatch'
          ? `<path d="M0,0 L0,10 M0,0 L10,0" stroke="${fill}" stroke-width="1.5"/>`
          : `<path d="M0,0 L0,10" stroke="${fill}" stroke-width="1.5"/>`;
        patterns.set(key, { id, def: `<pattern id="${id}" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">${lines}</pattern>` });
      }
      return patterns.get(key).id;
    },
  };
  const body = elements.map((el) => wrapTransform(el, renderElement(el, ctx))).join('\n');
  const bg = color(appState?.viewBackgroundColor ?? '#ffffff');
  const defs = patterns.size ? `<defs>${[...patterns.values()].map((p) => p.def).join('')}</defs>` : '';
  const vb = `${n(region.x)} ${n(region.y)} ${n(region.width)} ${n(region.height)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${Math.round(pxWidth)}" height="${Math.round(pxHeight)}" viewBox="${vb}">`
    + `${defs}<rect x="${n(region.x)}" y="${n(region.y)}" width="${n(region.width)}" height="${n(region.height)}" fill="${bg === 'none' ? '#ffffff' : bg}"/>\n${body}</svg>`;
}
