import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import LZString from 'lz-string';
import { renderDrawing, extractText, findDrawings, resolveDrawings, loadDrawing } from '../src/index.js';
import { makeColor } from '../src/svg.js';
import { windows } from '../src/render.js';

const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG_SIG = '89504e470d0a1a0a';

let seed = 1;
const base = (type, x, y, extra = {}) => ({
  id: `e${seed++}`, type, x, y, width: 100, height: 60, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent',
  fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, isDeleted: false, ...extra,
});
const stroke = (x, y) => base('freedraw', x, y, { points: [[0, 0], [10, 5], [20, 0], [30, 10]], pressures: [0.5, 0.5, 0.5, 0.5], simulatePressure: false });

function scene(elements, extra = {}) {
  return { type: 'excalidraw', version: 2, source: 'test', elements, appState: { viewBackgroundColor: '#ffffff' }, files: {}, ...extra };
}

function obsidianNote(sceneObj, embedded = {}, { compressed = true } = {}) {
  const json = JSON.stringify(sceneObj);
  const block = compressed
    ? '```compressed-json\n' + LZString.compressToBase64(json).match(/.{1,256}/g).join('\n\n') + '\n```'
    : '```json\n' + json + '\n```';
  const files = Object.entries(embedded).map(([id, link]) => `${id}: ${link}\n`).join('\n');
  return `---\n\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n\n---\n# Excalidraw Data\n\n## Text Elements\n## Embedded Files\n${files}\n%%\n## Drawing\n${block}\n%%`;
}

async function tmpdir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'inkread-test-'));
}

async function assertPng(p) {
  const buf = await fs.readFile(p);
  assert.equal(buf.subarray(0, 8).toString('hex'), PNG_SIG, `${p} is not a PNG`);
}

test('renders every element type from a plain .excalidraw file', async () => {
  const dir = await tmpdir();
  const elements = [
    base('rectangle', 0, 0, { backgroundColor: '#ffc9c9', roundness: { type: 3 } }),
    base('ellipse', 150, 0, { backgroundColor: '#a5d8ff', fillStyle: 'hachure' }),
    base('diamond', 300, 0, { strokeStyle: 'dashed', angle: 0.5 }),
    base('arrow', 0, 100, { points: [[0, 0], [100, 40], [200, 0]], endArrowhead: 'arrow', startArrowhead: 'dot', roundness: { type: 2 } }),
    base('line', 250, 100, { points: [[0, 0], [50, 50], [0, 50], [0, 0]], backgroundColor: '#b2f2bb' }),
    base('text', 0, 200, { text: 'Hello\nworld', originalText: 'Hello\nworld', fontSize: 20, fontFamily: 1, textAlign: 'left' }),
    base('text', 300, 205, { text: 'right side', fontSize: 16, fontFamily: 3, textAlign: 'center' }),
    stroke(0, 300),
    base('image', 100, 300, { fileId: 'img1', scale: [-1, 1] }),
    base('frame', -20, -20, { width: 500, height: 400, name: 'My frame' }),
    base('embeddable', 400, 300, { link: 'https://example.com' }),
    base('rectangle', 900, 900, { isDeleted: true }),
  ];
  const file = path.join(dir, 'all.excalidraw');
  await fs.writeFile(file, JSON.stringify(scene(elements, { files: { img1: { dataURL: `data:image/png;base64,${PNG_1x1}` } } })));
  const r = await renderDrawing(file, { outDir: path.join(dir, 'out') });
  assert.equal(r.kind, 'excalidraw');
  assert.equal(r.theme, 'light');
  assert.deepEqual(r.stats, { freedraw: 1, text: 2, shapes: 7, images: 1, total: 11 });
  assert.equal(r.images.length, 1);
  assert.equal(r.images[0].role, 'overview');
  await assertPng(r.images[0].path);
  assert.deepEqual(r.text.map((t) => t.text), ['Hello\nworld', 'right side']);
  assert.deepEqual(r.warnings, []);
  assert.ok(r.bounds.width < 900, 'deleted element must not widen the bounds');
});

test('reads compressed Obsidian notes and resolves embedded images through the vault', async () => {
  const vault = await tmpdir();
  await fs.mkdir(path.join(vault, '.obsidian'));
  await fs.mkdir(path.join(vault, 'attachments'));
  await fs.mkdir(path.join(vault, 'notes'));
  await fs.writeFile(path.join(vault, 'attachments', 'Pasted image 1.png'), Buffer.from(PNG_1x1, 'base64'));
  const note = path.join(vault, 'notes', 'Drawing.md');
  const s = scene([stroke(0, 0), base('image', 50, 0, { fileId: 'aaaaaaaaaaaa' }), base('image', 200, 0, { fileId: 'bbbbbbbbbbbb' })]);
  await fs.writeFile(note, obsidianNote(s, { aaaaaaaaaaaa: '[[Pasted image 1.png]]', bbbbbbbbbbbb: '[[missing.png]]' }));
  const d = await loadDrawing(note);
  assert.equal(d.kind, 'obsidian');
  assert.ok(d.files.aaaaaaaaaaaa.dataURL.startsWith('data:image/png;base64,'));
  assert.deepEqual(d.warnings, ['embedded file not found: missing.png']);
  const r = await renderDrawing(note, { outDir: path.join(vault, 'out') });
  await assertPng(r.images[0].path);
});

test('reads uncompressed Obsidian notes', async () => {
  const dir = await tmpdir();
  const note = path.join(dir, 'Plain.excalidraw.md');
  await fs.writeFile(note, obsidianNote(scene([base('text', 0, 0, { text: 'typed', fontSize: 20 })]), {}, { compressed: false }));
  const t = await extractText(note);
  assert.deepEqual(t.text.map((x) => x.text), ['typed']);
});

test('large canvases produce an overview plus tiles and skip blank tiles', async () => {
  const dir = await tmpdir();
  const file = path.join(dir, 'tall.excalidraw');
  // Strokes at the top and bottom of a tall canvas; the middle is empty.
  await fs.writeFile(file, JSON.stringify(scene([stroke(0, 0), base('rectangle', 0, 0, { width: 1000, height: 10 }), stroke(0, 9000)])));
  const r = await renderDrawing(file, { outDir: path.join(dir, 'out'), maxSize: 512 });
  const tiles = r.images.filter((i) => i.role === 'tile');
  assert.equal(r.images[0].role, 'overview');
  assert.ok(tiles.length >= 2, 'expected tiles');
  assert.ok(tiles.length < tiles[0].rows * tiles[0].cols, 'blank tiles should be skipped');
  for (const img of r.images) {
    assert.ok(img.width <= 512 && img.height <= 512, `${img.path} exceeds maxSize`);
    await assertPng(img.path);
  }
});

test('theme auto follows the saved theme; dark mode inverts ink', async () => {
  const dir = await tmpdir();
  const file = path.join(dir, 'dark.excalidraw');
  await fs.writeFile(file, JSON.stringify(scene([stroke(0, 0)], { appState: { theme: 'dark', viewBackgroundColor: '#ffffff' } })));
  assert.equal((await renderDrawing(file, { outDir: path.join(dir, 'a') })).theme, 'dark');
  assert.equal((await renderDrawing(file, { outDir: path.join(dir, 'b'), theme: 'light' })).theme, 'light');
  const dark = makeColor('dark');
  const lum = (hex) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16);
  assert.ok(lum(dark('#1e1e1e')) > 600, 'black ink becomes light in dark mode');
  assert.ok(lum(dark('#ffffff')) < 150, 'white background becomes dark');
  assert.equal(dark('transparent'), 'none');
});

test('resolveDrawings follows embeds in plain notes and scans directories', async () => {
  const vault = await tmpdir();
  await fs.mkdir(path.join(vault, '.obsidian'));
  await fs.writeFile(path.join(vault, 'Sketch.excalidraw.md'), obsidianNote(scene([stroke(0, 0)])));
  await fs.writeFile(path.join(vault, 'Daily.md'), '# Today\n\n![[Sketch.excalidraw]]\n\nsome text\n');
  await fs.writeFile(path.join(vault, 'Empty.md'), '# nothing here\n');
  assert.deepEqual(await resolveDrawings(path.join(vault, 'Daily.md')), [path.join(vault, 'Sketch.excalidraw.md')]);
  await assert.rejects(resolveDrawings(path.join(vault, 'Empty.md')), /embeds no drawings/);
  const found = await findDrawings(vault);
  assert.deepEqual(found.map((f) => path.basename(f.path)), ['Sketch.excalidraw.md']);
  assert.equal(found[0].stats.freedraw, 1);
});

test('non-drawings fail with a clear error', async () => {
  const dir = await tmpdir();
  const file = path.join(dir, 'note.md');
  await fs.writeFile(file, '# just a note\n');
  await assert.rejects(renderDrawing(file), /not an Excalidraw drawing/);
});

test('windows() covers the full length with bounded overlap', () => {
  assert.deepEqual(windows(500, 1000), [[0, 500]]);
  const w = windows(3000, 1000);
  assert.equal(w[0][0], 0);
  assert.equal(w.at(-1)[0] + w.at(-1)[1], 3000);
  for (let i = 1; i < w.length; i++) assert.ok(w[i][0] < w[i - 1][0] + w[i - 1][1], 'windows must overlap');
});
