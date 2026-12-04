#!/usr/bin/env node
// inkread CLI. Every command prints plain text by default and a JSON document with --json.
import { parseArgs } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { renderDrawing, extractText, findDrawings, resolveDrawings } from '../src/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_DIR = path.join(ROOT, 'skills', 'inkread');

const HELP = `inkread - render Excalidraw drawings and handwritten notes to PNGs an AI agent can read

Usage
  inkread render <path...> [options]   Render drawings to PNG (also: inkread <path...>)
  inkread text <path...> [--json]      Print typed text from drawings (handwriting needs render)
  inkread list <dir> [--limit N]       Find drawings under a directory, newest first
  inkread mcp                          Run the MCP server on stdio
  inkread install-skill <target>       Symlink the agent skill: hermes | agents | claude | <dir>

<path> can be a drawing (.excalidraw, Obsidian Excalidraw .md), a Markdown note that embeds
drawings with ![[...]], or a directory.

Render options
  -o, --out <dir>        Output directory (default: a cache dir under the system temp dir)
  --max-size <px>        Longest edge of each PNG (default 1568)
  --theme <auto|light|dark>  Excalidraw light/dark colors (default auto: as the drawing was saved)
  --scale <n>            Fixed px per scene unit (default: fit width, clamped 0.5-2)
  --json                 Print the full result as JSON

Output: one PNG path per line. Large canvases give overview.png plus tile-<row>-<col>.png.
Read the tiles for detail; the overview shows layout only.`;

function fail(msg) {
  process.stderr.write(`inkread: ${msg}\n`);
  process.exit(1);
}

async function cmdRender(paths, v) {
  if (!paths.length) fail('render needs at least one path');
  const drawings = [];
  for (const p of paths) for (const d of await resolveDrawings(p)) if (!drawings.includes(d)) drawings.push(d);
  const results = [];
  for (const d of drawings) {
    const outDir = v.out && drawings.length > 1
      ? path.join(v.out, path.basename(d).replace(/\.(excalidraw\.md|excalidraw|md)$/i, ''))
      : v.out;
    results.push(await renderDrawing(d, {
      outDir,
      maxSize: v['max-size'] ? Number(v['max-size']) : undefined,
      theme: v.theme,
      scale: v.scale ? Number(v.scale) : undefined,
    }));
  }
  if (v.json) return console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
  for (const r of results) {
    if (results.length > 1) console.log(`# ${r.source}`);
    for (const img of r.images) console.log(img.path);
    for (const w of r.warnings) process.stderr.write(`warning: ${w}\n`);
  }
}

async function cmdText(paths, v) {
  if (!paths.length) fail('text needs at least one path');
  const results = [];
  for (const p of paths) for (const d of await resolveDrawings(p)) results.push(await extractText(d));
  if (v.json) return console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
  for (const r of results) {
    if (results.length > 1) console.log(`# ${r.source}`);
    if (!r.text.length) console.log('(no typed text; handwriting needs `inkread render`)');
    for (const t of r.text) console.log(t.text);
  }
}

async function cmdList(paths, v) {
  const list = await findDrawings(paths[0] ?? '.', { limit: v.limit ? Number(v.limit) : undefined });
  if (v.json) return console.log(JSON.stringify(list, null, 2));
  for (const d of list) {
    const s = d.stats;
    console.log(s ? `${d.path}\t${d.mtime.slice(0, 10)}\tstrokes=${s.freedraw} text=${s.text} shapes=${s.shapes} images=${s.images}` : `${d.path}\tunreadable: ${d.error}`);
  }
}

async function cmdInstallSkill(target) {
  const home = os.homedir();
  const dirs = {
    hermes: path.join(home, '.hermes', 'skills', 'note-taking'),
    agents: path.join(home, '.agents', 'skills'), // pi, Codex and other Agent Skills harnesses
    claude: path.join(home, '.claude', 'skills'),
  };
  if (!target) fail(`install-skill needs a target: ${Object.keys(dirs).join(' | ')} | <dir>`);
  const parent = dirs[target] ?? path.resolve(target);
  const link = path.join(parent, 'inkread');
  await fs.mkdir(parent, { recursive: true });
  const existing = await fs.lstat(link).catch(() => null);
  if (existing && !existing.isSymbolicLink()) fail(`${link} exists and is not a symlink; remove it first`);
  if (existing) await fs.rm(link);
  await fs.symlink(SKILL_DIR, link, 'dir');
  console.log(`${link} -> ${SKILL_DIR}`);
}

async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      'max-size': { type: 'string' },
      theme: { type: 'string' },
      scale: { type: 'string' },
      limit: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if (v.version) {
    const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
    return console.log(pkg.version);
  }
  const [cmd, ...rest] = positionals;
  if (v.help || !cmd || cmd === 'help') return console.log(HELP);
  switch (cmd) {
    case 'render': return cmdRender(rest, v);
    case 'text': return cmdText(rest, v);
    case 'list': return cmdList(rest, v);
    case 'mcp': {
      const { runMcpServer } = await import('../src/mcp.js');
      return runMcpServer();
    }
    case 'install-skill': return cmdInstallSkill(rest[0]);
    default: return cmdRender(positionals, v);
  }
}

main().catch((err) => fail(err.message));
