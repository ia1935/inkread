import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runMcpServer } from '../src/mcp.js';

// Valid 1x1 transparent PNG.
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

async function withTmpPng(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'inkread-mcp-'));
  try {
    const overview = path.join(dir, 'overview.png');
    const tile = path.join(dir, 'tile-0-0.png');
    await writeFile(overview, Buffer.from(PNG_B64, 'base64'));
    await writeFile(tile, Buffer.from(PNG_B64, 'base64'));
    return await fn({ dir, overview, tile });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function fakeApi(files = {}) {
  const calls = [];
  return {
    calls,
    async renderDrawing(file, opts) {
      calls.push(['renderDrawing', file, opts]);
      await new Promise((r) => setTimeout(r, 20)); // slow call, to exercise concurrency
      return {
        source: file,
        kind: 'excalidraw',
        bounds: { x: 0, y: 0, width: 100, height: 50 },
        scale: 1,
        images: [
          { role: 'tile', path: files.tile, width: 1, height: 1, row: 0, col: 0 },
          { role: 'overview', path: files.overview, width: 1, height: 1 },
        ],
        text: [{ text: 'Hello', x: 0, y: 0 }, { text: 'World', x: 0, y: 10 }],
        stats: { freedraw: 3, text: 2, shapes: 1, images: 0, total: 6 },
        warnings: [],
      };
    },
    async extractText(file) {
      calls.push(['extractText', file]);
      return { source: file, kind: 'excalidraw', text: [] };
    },
    async findDrawings(dir, opts) {
      calls.push(['findDrawings', dir, opts]);
      return [{ path: path.join(dir, 'a.excalidraw'), kind: 'excalidraw', mtime: 0, stats: { freedraw: 1, text: 0, shapes: 0, images: 0, total: 1 } }];
    },
  };
}

// Send messages, close stdin, collect every line written to stdout.
async function session(api, messages) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  let out = '';
  stdout.setEncoding('utf8');
  stdout.on('data', (c) => (out += c));
  const done = runMcpServer({ api, stdin, stdout });
  for (const m of messages) stdin.write(typeof m === 'string' ? m : JSON.stringify(m) + '\n');
  stdin.end();
  await done;
  const lines = out.split('\n').filter(Boolean);
  const parsed = lines.map((l) => JSON.parse(l)); // every stdout line must be valid JSON
  return parsed;
}

const byId = (msgs, id) => msgs.find((m) => m.id === id);

test('initialize echoes protocol version and reports server info', async () => {
  const msgs = await session(fakeApi(), [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } } },
  ]);
  const r = byId(msgs, 1).result;
  assert.equal(r.protocolVersion, '2024-11-05');
  assert.deepEqual(r.capabilities, { tools: {} });
  assert.equal(r.serverInfo.name, 'inkread');
  assert.match(r.serverInfo.version, /^\d+\.\d+\.\d+/);
});

test('notifications get no reply; ping replies {}', async () => {
  const msgs = await session(fakeApi(), [
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 9 } },
    { jsonrpc: '2.0', method: 'some/unknown/notification' },
    { jsonrpc: '2.0', id: 'p', method: 'ping' },
  ]);
  assert.equal(msgs.length, 1);
  assert.deepEqual(byId(msgs, 'p').result, {});
});

test('tools/list returns three tools with input schemas', async () => {
  const msgs = await session(fakeApi(), [{ jsonrpc: '2.0', id: 2, method: 'tools/list' }]);
  const tools = byId(msgs, 2).result.tools;
  assert.deepEqual(tools.map((t) => t.name).sort(), ['drawing_text', 'list_drawings', 'read_drawing']);
  for (const t of tools) {
    assert.equal(typeof t.description, 'string');
    assert.equal(t.inputSchema.type, 'object');
    assert.ok(Array.isArray(t.inputSchema.required) && t.inputSchema.required.length === 1);
  }
});

test('read_drawing returns summary text then base64 PNG images, overview first', async () => {
  await withTmpPng(async (files) => {
    const api = fakeApi(files);
    const msgs = await session(api, [
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read_drawing', arguments: { path: '~/notes/x.excalidraw', theme: 'dark', max_size: 800 } } },
      { jsonrpc: '2.0', id: 4, method: 'ping' }, // answered while the slow render is in flight
    ]);
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0].id, 4, 'fast ping should not wait for slow tool call');

    const res = byId(msgs, 3).result;
    assert.ok(!res.isError);
    assert.equal(res.content.length, 3);
    assert.equal(res.content[0].type, 'text');
    const summary = JSON.parse(res.content[0].text);
    assert.equal(summary.kind, 'excalidraw');
    assert.equal(summary.text, 'Hello\nWorld');
    assert.equal(summary.stats.total, 6);
    assert.equal(summary.images[0].role, 'overview');
    assert.equal(summary.images[0].path, files.overview);
    assert.deepEqual([summary.images[1].row, summary.images[1].col], [0, 0]);
    for (const block of res.content.slice(1)) {
      assert.equal(block.type, 'image');
      assert.equal(block.mimeType, 'image/png');
      assert.equal(block.data, PNG_B64);
    }

    const [, file, opts] = api.calls[0];
    assert.equal(file, path.join(os.homedir(), 'notes/x.excalidraw'));
    assert.deepEqual(opts, { theme: 'dark', maxSize: 800 });
  });
});

test('missing required argument returns isError result, not protocol error', async () => {
  const api = fakeApi();
  const msgs = await session(api, [
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'read_drawing', arguments: {} } },
    { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'list_drawings' } },
  ]);
  for (const id of [5, 6]) {
    const m = byId(msgs, id);
    assert.equal(m.error, undefined);
    assert.equal(m.result.isError, true);
    assert.equal(m.result.content[0].type, 'text');
    assert.match(m.result.content[0].text, /Missing required argument/);
  }
  assert.equal(api.calls.length, 0);
});

test('drawing_text and list_drawings return text blocks', async () => {
  const msgs = await session(fakeApi(), [
    { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'drawing_text', arguments: { path: '/tmp/a.excalidraw' } } },
    { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'list_drawings', arguments: { dir: '/tmp/vault', limit: 5 } } },
  ]);
  assert.match(byId(msgs, 7).result.content[0].text, /No typed text.*read_drawing/);
  assert.match(byId(msgs, 8).result.content[0].text, /a\.excalidraw\texcalidraw\tfreedraw=1/);
});

test('unknown method returns -32601; bad JSON returns -32700', async () => {
  const msgs = await session(fakeApi(), [
    { jsonrpc: '2.0', id: 9, method: 'resources/list' },
    '{not json\n',
  ]);
  assert.equal(byId(msgs, 9).error.code, -32601);
  assert.equal(byId(msgs, null).error.code, -32700);
});
