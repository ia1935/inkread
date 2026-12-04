// Public API. Every integration (CLI, MCP server, skills) goes through these three functions.
//
// renderDrawing(file, opts) -> Promise<RenderResult>
//   opts: { outDir?, maxSize = 1568, theme = 'auto' | 'light' | 'dark', padding = 24, scale? }
//   theme 'auto' (default) uses the theme the drawing was saved in.
//   RenderResult: {
//     source: string,                       // absolute path of the input
//     kind: 'excalidraw' | 'obsidian',      // container format
//     theme: 'light' | 'dark',              // theme actually used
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
//
// resolveDrawings(path) -> Promise<string[]>
//   A drawing -> [itself]; a plain Markdown note -> drawings it embeds via ![[...]]; a directory -> drawings inside.

export { renderDrawing } from './render.js';
export { extractText } from './text.js';
export { findDrawings, resolveDrawings } from './find.js';
export { loadDrawing } from './load.js';
