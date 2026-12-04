// Minimal, dependency-free MCP server over stdio.
// Transport: newline-delimited JSON-RPC 2.0 on stdin/stdout. Only protocol messages go to stdout;
// diagnostics go to stderr.

import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const MAX_IMAGES = 12;
const DEFAULT_PROTOCOL = '2025-06-18';

function readVersion() {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const TOOLS = [
  {
    name: 'read_drawing',
    description:
      'Render an Excalidraw drawing (.excalidraw, .excalidraw.md, Obsidian) to PNG images you can see. ' +
      'Returns a JSON summary (bounds, stats, typed text, image paths) then the images: overview first, then tiles for large drawings. Use this to read handwriting and diagrams.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'A drawing, a Markdown note that embeds drawings, or a folder (~ allowed).' },
        theme: { type: 'string', enum: ['auto', 'light', 'dark'], description: 'Colors (default auto: the theme the drawing was saved in).' },
        max_size: { type: 'integer', minimum: 64, description: 'Max image edge in px (default 1568).' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'drawing_text',
    description:
      'Fast: return only the typed text elements of a drawing, in reading order. Does not read handwriting; use read_drawing for that.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to the drawing file (~ allowed).' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_drawings',
    description: 'Find drawings under a directory (recursive), newest first, with element counts.',
    inputSchema: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Directory to search (~ allowed).' },
        limit: { type: 'integer', minimum: 1, description: 'Max results (default 200).' },
      },
      required: ['dir'],
      additionalProperties: false,
    },
  },
];

class ToolError extends Error {}

function expandHome(p) {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function requireString(args, key) {
  const v = args?.[key];
  if (typeof v !== 'string' || v.trim() === '') {
    throw new ToolError(`Missing required argument "${key}" (string).`);
  }
  return expandHome(v.trim());
}

function optionalInt(args, key) {
  const v = args?.[key];
  if (v === undefined || v === null) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new ToolError(`Argument "${key}" must be a positive integer.`);
  return n;
}

function textBlock(text) {
  return { type: 'text', text };
}

function statsLine(stats) {
  if (!stats) return '';
  return `freedraw=${stats.freedraw ?? 0} text=${stats.text ?? 0} shapes=${stats.shapes ?? 0} images=${stats.images ?? 0} total=${stats.total ?? 0}`;
}

async function toolReadDrawing(api, args) {
  const file = requireString(args, 'path');
  const opts = {};
  if (args.theme !== undefined) {
    if (!['auto', 'light', 'dark'].includes(args.theme)) throw new ToolError('Argument "theme" must be "auto", "light" or "dark".');
    opts.theme = args.theme;
  }
  const maxSize = optionalInt(args, 'max_size');
  if (maxSize !== undefined) opts.maxSize = maxSize;

  // A note that embeds drawings, or a folder, expands to several drawings.
  const files = api.resolveDrawings ? await api.resolveDrawings(file) : [file];
  if (files.length > 1) {
    const results = [];
    for (const f of files) results.push(await api.renderDrawing(f, opts));
    const images = results.flatMap((x) => x.images.filter((i) => i.role === 'tile' || x.images.length === 1));
    const summary = results.map((x) => ({ source: x.source, stats: x.stats, warnings: x.warnings, images: x.images.map((i) => i.path) }));
    const content = [textBlock(JSON.stringify({ drawings: summary, note: images.length > MAX_IMAGES ? `Only the first ${MAX_IMAGES} detail images are attached; call read_drawing on one source for the rest.` : undefined }))];
    for (const img of images.slice(0, MAX_IMAGES)) content.push({ type: 'image', data: (await readFile(img.path)).toString('base64'), mimeType: 'image/png' });
    return content;
  }
  const r = await api.renderDrawing(files[0], opts);
  const images = [...(r.images || [])].sort(
    (a, b) => (a.role === 'overview' ? 0 : 1) - (b.role === 'overview' ? 0 : 1),
  );
  const shown = images.slice(0, MAX_IMAGES);
  const rest = images.slice(MAX_IMAGES);

  const summary = {
    source: r.source,
    kind: r.kind,
    bounds: r.bounds,
    stats: r.stats,
    warnings: r.warnings || [],
    text: (r.text || []).map((t) => t.text).join('\n'),
    images: images.map((img) => {
      const o = { role: img.role, path: img.path };
      if (img.row !== undefined) o.row = img.row;
      if (img.col !== undefined) o.col = img.col;
      return o;
    }),
  };
  if (rest.length) {
    summary.note = `${images.length} images rendered; only the first ${MAX_IMAGES} are attached. Remaining paths: ${rest.map((i) => i.path).join(', ')}`;
  }

  const content = [textBlock(JSON.stringify(summary))];
  for (const img of shown) {
    const data = await readFile(img.path);
    content.push({ type: 'image', data: data.toString('base64'), mimeType: 'image/png' });
  }
  return content;
}

async function toolDrawingText(api, args) {
  const file = requireString(args, 'path');
  const r = await api.extractText(file);
  const lines = (r.text || []).map((t) => t.text).filter((s) => typeof s === 'string' && s.length);
  if (!lines.length) {
    return [textBlock(`No typed text in ${r.source || file}. Handwriting is not extracted here; use read_drawing to see it.`)];
  }
  return [textBlock(lines.join('\n'))];
}

async function toolListDrawings(api, args) {
  const dir = requireString(args, 'dir');
  const opts = {};
  const limit = optionalInt(args, 'limit');
  if (limit !== undefined) opts.limit = limit;
  const list = await api.findDrawings(dir, opts);
  if (!list || !list.length) return [textBlock(`No drawings found under ${dir}.`)];
  const lines = list.map((d) => `${d.path}\t${d.kind}\t${statsLine(d.stats)}`);
  return [textBlock(lines.join('\n'))];
}

const HANDLERS = {
  read_drawing: toolReadDrawing,
  drawing_text: toolDrawingText,
  list_drawings: toolListDrawings,
};

export async function callTool(api, name, args) {
  const handler = HANDLERS[name];
  if (!handler) return { content: [textBlock(`Unknown tool: ${name}`)], isError: true };
  try {
    return { content: await handler(api, args && typeof args === 'object' ? args : {}) };
  } catch (err) {
    const msg = err instanceof ToolError ? err.message : `${name} failed: ${err?.message || err}`;
    return { content: [textBlock(msg)], isError: true };
  }
}

/**
 * Run the MCP stdio server. Resolves when stdin ends and all in-flight requests have been answered.
 * @param {{ api?: {renderDrawing, extractText, findDrawings}, stdin?: NodeJS.ReadableStream, stdout?: NodeJS.WritableStream }} [opts]
 */
export async function runMcpServer({ api, stdin = process.stdin, stdout = process.stdout } = {}) {
  let apiPromise = api ? Promise.resolve(api) : null;
  const getApi = () => (apiPromise ??= import('./index.js'));
  const version = readVersion();

  // Serialize writes: one complete line per message, in completion order.
  let writeChain = Promise.resolve();
  const send = (msg) => {
    const line = JSON.stringify(msg) + '\n';
    writeChain = writeChain.then(
      () =>
        new Promise((resolve) => {
          if (stdout.write(line)) resolve();
          else stdout.once('drain', resolve);
        }),
    );
    return writeChain;
  };
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
  const replyError = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

  async function handle(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') {
      return replyError(msg?.id ?? null, -32600, 'Invalid Request');
    }
    const isNotification = !('id' in msg);
    const { id, method, params } = msg;
    if (typeof method !== 'string') {
      // A response from the client (we never send requests) or garbage: ignore responses.
      if (!isNotification && ('result' in msg || 'error' in msg)) return;
      return isNotification ? undefined : replyError(id, -32600, 'Invalid Request');
    }
    if (isNotification) return; // notifications/initialized, cancelled, etc.

    try {
      switch (method) {
        case 'initialize':
          return reply(id, {
            protocolVersion: params?.protocolVersion || DEFAULT_PROTOCOL,
            capabilities: { tools: {} },
            serverInfo: { name: 'inkread', version },
          });
        case 'ping':
          return reply(id, {});
        case 'tools/list':
          return reply(id, { tools: TOOLS });
        case 'tools/call': {
          const name = params?.name;
          if (typeof name !== 'string') return replyError(id, -32602, 'Invalid params: missing tool name');
          let impl;
          try {
            impl = await getApi();
          } catch (err) {
            return reply(id, { content: [textBlock(`inkread failed to load: ${err?.message || err}`)], isError: true });
          }
          return reply(id, await callTool(impl, name, params.arguments));
        }
        default:
          return replyError(id, -32601, `Method not found: ${method}`);
      }
    } catch (err) {
      process.stderr.write(`inkread mcp: ${err?.stack || err}\n`);
      return replyError(id, -32603, `Internal error: ${err?.message || err}`);
    }
  }

  const inflight = new Set();
  const dispatch = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      replyError(null, -32700, 'Parse error');
      return;
    }
    const msgs = Array.isArray(msg) ? msg : [msg];
    for (const m of msgs) {
      const p = handle(m).catch((err) => process.stderr.write(`inkread mcp: ${err?.stack || err}\n`));
      inflight.add(p);
      p.finally(() => inflight.delete(p));
    }
  };

  await new Promise((resolve, reject) => {
    let buf = '';
    stdin.setEncoding?.('utf8');
    stdin.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        dispatch(line);
      }
    });
    stdin.on('end', () => {
      if (buf.trim()) dispatch(buf);
      buf = '';
      resolve();
    });
    stdin.on('error', reject);
  });

  while (inflight.size) await Promise.all([...inflight]);
  await writeChain;
}
