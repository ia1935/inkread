// Discover drawings under a directory.
import fs from 'node:fs/promises';
import path from 'node:path';
import { expandHome, findVaultRoot, isObsidianDrawing, loadDrawing, resolveLink } from './load.js';
import { sceneStats } from './render.js';

const SKIP_DIRS = new Set(['node_modules', '.git', '.obsidian', '.trash']);

async function isDrawingFile(p, name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.excalidraw') || lower.endsWith('.excalidraw.json') || lower.endsWith('.excalidraw.md')) return true;
  if (!lower.endsWith('.md')) return false;
  const fh = await fs.open(p, 'r');
  try {
    const buf = Buffer.alloc(2048);
    const { bytesRead } = await fh.read(buf, 0, 2048, 0);
    return isObsidianDrawing(buf.subarray(0, bytesRead).toString('utf8'));
  } finally {
    await fh.close();
  }
}

export async function findDrawings(dir, { limit = 200 } = {}) {
  const root = path.resolve(expandHome(dir));
  const found = [];
  const walk = async (d) => {
    if (found.length >= limit) return;
    let entries;
    try { entries = await fs.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (found.length >= limit) return;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) await walk(p); continue; }
      if (e.isFile() && (await isDrawingFile(p, e.name))) found.push(p);
    }
  };
  await walk(root);
  const out = [];
  for (const p of found) {
    const { mtime } = await fs.stat(p);
    try {
      const d = await loadDrawing(p);
      out.push({ path: p, kind: d.kind, mtime: mtime.toISOString(), stats: sceneStats(d.elements) });
    } catch (err) {
      out.push({ path: p, kind: 'unreadable', mtime: mtime.toISOString(), error: err.message });
    }
  }
  return out.sort((a, b) => b.mtime.localeCompare(a.mtime));
}

/**
 * Turn any path into the drawings it refers to:
 * a drawing -> itself; a plain Markdown note -> the drawings it embeds (![[...]]); a directory -> drawings inside it.
 */
export async function resolveDrawings(target, { limit = 50 } = {}) {
  const p = path.resolve(expandHome(target));
  const st = await fs.stat(p);
  if (st.isDirectory()) return (await findDrawings(p, { limit })).filter((d) => d.kind !== 'unreadable').map((d) => d.path);
  if (await isDrawingFile(p, path.basename(p))) return [p];
  if (!p.toLowerCase().endsWith('.md')) return [p]; // let the loader report a precise error
  const text = await fs.readFile(p, 'utf8');
  const vault = await findVaultRoot(path.dirname(p));
  const out = [];
  for (const m of text.matchAll(/!\[\[([^\]]+)\]\]|!\[[^\]]*\]\(([^)]+)\)/g)) {
    const resolved = await resolveLink(m[1] ?? m[2], path.dirname(p), vault);
    if (resolved && !out.includes(resolved) && (await isDrawingFile(resolved, path.basename(resolved)))) out.push(resolved);
  }
  if (!out.length) throw new Error(`${p} is not a drawing and embeds no drawings`);
  return out;
}
