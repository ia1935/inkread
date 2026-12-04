// Typed text (not handwriting) straight from the scene JSON, in reading order.
import { loadDrawing } from './load.js';

const ROW = 24; // scene units; text whose tops differ by less than this reads as one row

export function textElements(elements) {
  return elements
    .filter((el) => el.type === 'text' && (el.originalText ?? el.text ?? '').trim())
    .map((el) => ({ text: (el.originalText ?? el.text).trim(), x: Math.round(el.x), y: Math.round(el.y) }))
    .sort((a, b) => (Math.abs(a.y - b.y) < ROW ? a.x - b.x : a.y - b.y));
}

export async function extractText(file) {
  const d = await loadDrawing(file);
  return { source: d.source, kind: d.kind, text: textElements(d.elements) };
}
