// Load an Excalidraw scene from any supported container into one normalized shape.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import LZString from 'lz-string';

const IMAGE_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.avif': 'image/avif',
};

export function expandHome(p) {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

/** True when the text looks like an Obsidian Excalidraw note. */
export function isObsidianDrawing(text) {
  return /excalidraw-plugin\s*:/.test(text.slice(0, 2000)) || /```compressed-json\n|^## Drawing\s*$/m.test(text);
}

/**
 * Parse file contents into a scene. Pure: no file system access beyond what the caller passes.
 * Returns { kind, scene, embeddedLinks } where embeddedLinks maps fileId -> link text.
 */
export function parseDrawing(text, filename = '') {
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{')) {
    const scene = JSON.parse(trimmed);
    if (!Array.isArray(scene.elements)) throw new Error('JSON has no "elements" array; not an Excalidraw scene');
    return { kind: 'excalidraw', scene, embeddedLinks: {} };
  }
  if (!isObsidianDrawing(text)) {
    throw new Error(`${filename || 'input'} is not an Excalidraw drawing (no excalidraw-plugin frontmatter or Drawing block)`);
  }
  let json;
  const compressed = text.match(/```compressed-json\s*\n([\s\S]*?)\n```/);
  if (compressed) {
    json = LZString.decompressFromBase64(compressed[1].replace(/\s+/g, ''));
    if (!json) throw new Error('compressed-json block failed to decompress');
  } else {
    const plain = text.match(/## Drawing\s*\n```json\s*\n([\s\S]*?)\n```/);
    if (!plain) throw new Error('Obsidian note has no Drawing JSON block');
    json = plain[1];
  }
  const scene = JSON.parse(json);
  const embeddedLinks = {};
  const section = text.match(/## Embedded Files\s*\n([\s\S]*?)(?:\n%%|\n## Drawing|\n# |$)/);
  if (section) {
    for (const line of section[1].split('\n')) {
      const m = line.match(/^([0-9a-fA-F]{8,}|[A-Za-z0-9_-]{8,}):\s*(.+?)\s*$/);
      if (m) embeddedLinks[m[1]] = m[2];
    }
  }
  return { kind: 'obsidian', scene, embeddedLinks };
}

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

export async function findVaultRoot(startDir) {
  let dir = startDir;
  for (;;) {
    if (await exists(path.join(dir, '.obsidian'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.obsidian', '.trash']);
const vaultIndexCache = new Map();

/** Map of lowercase basename -> [absolute paths] for every file in the vault. */
async function vaultIndex(root) {
  if (vaultIndexCache.has(root)) return vaultIndexCache.get(root);
  const index = new Map();
  const walk = async (dir) => {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) await walk(path.join(dir, e.name)); continue; }
      const key = e.name.toLowerCase();
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(path.join(dir, e.name));
    }
  };
  await walk(root);
  vaultIndexCache.set(root, index);
  return index;
}

/** Resolve an Obsidian link target ("Pasted image.png", "sub/x.png", "Drawing") to a file path. */
export async function resolveLink(target, noteDir, vaultRoot) {
  const clean = decodeURIComponent(target.split('|')[0].split('#')[0].trim());
  if (!clean || /^[a-z]+:\/\//i.test(clean)) return null;
  const candidates = [clean, `${clean}.md`, `${clean}.excalidraw.md`, `${clean}.excalidraw`];
  for (const c of candidates) {
    for (const base of [noteDir, vaultRoot].filter(Boolean)) {
      const p = path.resolve(base, c);
      if (await exists(p)) return p;
    }
  }
  if (!vaultRoot) return null;
  const index = await vaultIndex(vaultRoot);
  for (const c of candidates) {
    const hits = index.get(path.basename(c).toLowerCase());
    if (hits?.length) {
      // Prefer the hit whose path ends with the full relative target (handles "folder/name.png").
      return hits.find((h) => h.toLowerCase().endsWith(c.toLowerCase())) ?? hits[0];
    }
  }
  return null;
}

function linkTarget(linkText) {
  const wiki = linkText.match(/!?\[\[([^\]]+)\]\]/);
  if (wiki) return wiki[1];
  const md = linkText.match(/!?\[[^\]]*\]\(([^)]+)\)/);
  if (md) return md[1];
  return null;
}

/**
 * Load a drawing from disk and resolve its embedded images.
 * files: { [fileId]: { dataURL } | { drawingPath } } ; drawingPath means a nested Excalidraw drawing.
 */
export async function loadDrawing(file) {
  const source = path.resolve(expandHome(file));
  const text = await fs.readFile(source, 'utf8');
  const { kind, scene, embeddedLinks } = parseDrawing(text, source);
  const warnings = [];
  const files = {};
  for (const [id, f] of Object.entries(scene.files ?? {})) {
    if (f?.dataURL) files[id] = { dataURL: f.dataURL };
  }
  const noteDir = path.dirname(source);
  const vaultRoot = kind === 'obsidian' ? await findVaultRoot(noteDir) : null;
  for (const [id, linkText] of Object.entries(embeddedLinks)) {
    if (files[id]) continue;
    const target = linkTarget(linkText);
    if (!target) { warnings.push(`embedded file ${id} is not a file link (${linkText.slice(0, 60)}); skipped`); continue; }
    const resolved = await resolveLink(target, noteDir, vaultRoot);
    if (!resolved) { warnings.push(`embedded file not found: ${target}`); continue; }
    const ext = path.extname(resolved).toLowerCase();
    if (ext === '.md' || ext === '.excalidraw') { files[id] = { drawingPath: resolved }; continue; }
    const mime = IMAGE_MIME[ext];
    if (!mime) { warnings.push(`embedded file type ${ext} not supported: ${target}`); continue; }
    const data = await fs.readFile(resolved);
    files[id] = { dataURL: `data:${mime};base64,${data.toString('base64')}`, path: resolved };
  }
  const elements = (scene.elements ?? []).filter((e) => e && !e.isDeleted);
  return { source, kind, elements, appState: scene.appState ?? {}, files, warnings };
}
