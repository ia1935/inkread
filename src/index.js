// Public API. Every integration (CLI, MCP server, skills) goes through these three functions.
//
// renderDrawing(file, opts) -> Promise<RenderResult>
//   opts: { outDir?, maxSize = 1568, theme = 'light' | 'dark', padding = 24, scale? }
//   RenderResult: {
//     source: string,                       // absolute path of the input
//     kind: 'excalidraw' | 'obsidian',      // container format
//     bounds: { x, y, width, height },      // scene coordinates
//     scale: number,                        // px per scene unit used for tiles
//     images: [{ role: 'overview' | 'tile', path, width, height, row?, col? }],
//     text: [{ text, x, y }],               // typed text in reading order
//     stats: { freedraw, text, shapes, images, total },
//     warnings: string[],
//   }
//   A small drawing yields one image (role 'overview'). A large one yields an overview plus tiles.
//
// extractText(file) -> Promise<{ source, kind, text: [{ text, x, y }] }>
//
// findDrawings(dir, { limit = 200 }) -> Promise<[{ path, kind, mtime, stats }]>

export { renderDrawing } from './render.js';
export { extractText } from './text.js';
export { findDrawings } from './find.js';
export { loadDrawing } from './load.js';
