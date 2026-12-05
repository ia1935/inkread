# inkread

[![CI](https://github.com/ia1935/inkread/actions/workflows/ci.yml/badge.svg)](https://github.com/ia1935/inkread/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/inkread)](https://www.npmjs.com/package/inkread)

Render Excalidraw drawings, including handwritten Obsidian notes, to PNG images that an AI agent can look at.

Excalidraw stores handwriting as stroke coordinates inside JSON (compressed, in Obsidian notes). An agent
reading the file sees noise. `inkread` turns the scene into images sized for vision models, so any agent
with an image tool can read your notes. No browser, no Obsidian, no network.

```
$ inkread ~/vault/Notes/2Sum.md
/tmp/inkread/2Sum-1a2b3c4d/overview.png
/tmp/inkread/2Sum-1a2b3c4d/tile-1-1.png
/tmp/inkread/2Sum-1a2b3c4d/tile-2-1.png
```

## What it reads

| Input | Notes |
|---|---|
| `.excalidraw`, `.excalidraw.json` | Plain Excalidraw scenes, embedded images via `files` |
| Obsidian Excalidraw notes (`.excalidraw.md` or `.md`) | `compressed-json` or plain `json` Drawing block |
| Embedded files in Obsidian notes | `[[Pasted image.png]]` resolved through the vault; nested drawings rendered inline |
| A regular Markdown note | Renders every drawing it embeds with `![[...]]` |
| A directory | Renders every drawing inside it |

Rendered: freehand strokes (pressure-aware, same stroke model as Excalidraw), rectangles, ellipses,
diamonds, lines, arrows and arrowheads, text, images (crop and flip), frames, rotation, opacity, and
hachure fills. Other element types render as labeled placeholders. Shapes are drawn clean rather than
in Excalidraw's sketchy style.

## Output sized for vision models

- Each PNG's longest edge is at most `--max-size` (default 1568 px, Anthropic's recommended maximum before
  downscaling; raise it for models that accept larger images).
- Small drawings give one `overview.png`. Large canvases also give overlapping `tile-<row>-<col>.png`
  at a legible scale; tiles with nothing on them are skipped.
- Colors follow the theme the drawing was saved in (`--theme auto`). Notes written in dark mode often put
  light ink over dark screenshots, which would vanish in a light render.

## Install

```
npm install -g inkread
# or from a clone:
git clone https://github.com/ia1935/inkread.git && cd inkread && npm install && npm link
```

Node 20 or newer. Dependencies: `lz-string`, `perfect-freehand`, `@resvg/resvg-js` (prebuilt native binary).

## CLI

```
inkread <path...>                 render, print one PNG path per line
inkread render <path> --json      paths plus bounds, stats, typed text, warnings
inkread text <path>               typed text only (handwriting needs render)
inkread list <dir>                drawings under a folder, newest first
inkread mcp                       MCP server on stdio
inkread install-skill <target>    symlink the agent skill: hermes | agents | claude | <dir>
```

Options: `-o/--out <dir>`, `--max-size <px>`, `--theme auto|light|dark`, `--scale <n>`.

## Agent integration

Three layers, pick what your harness supports. All share the same core.

### 1. Agent Skill (Hermes, pi, Claude Code, Codex, anything that reads `SKILL.md`)

`skills/inkread/SKILL.md` follows the [Agent Skills](https://agentskills.io/specification) format. It
tells the agent to run `inkread <path>`, then open each PNG with its own image tool.

```
inkread install-skill agents    # ~/.agents/skills/inkread  (pi, Codex, other Agent Skills harnesses)
inkread install-skill hermes    # ~/.hermes/skills/note-taking/inkread
inkread install-skill claude    # ~/.claude/skills/inkread
```

The install is a symlink, so `git pull` updates the skill everywhere.

### 2. MCP server (Claude Code, Claude Desktop, Cursor, Hermes, pi via pi-mcp-adapter, ...)

`inkread mcp` is a dependency-free stdio MCP server. Its tools return the images as MCP image content,
so the model sees the drawing in one call with no extra file read.

| Tool | Does |
|---|---|
| `read_drawing` | `{ path, theme?, max_size? }` render and return a JSON summary plus the PNGs |
| `drawing_text` | `{ path }` typed text only |
| `list_drawings` | `{ dir, limit? }` find drawings |

Client config (same shape almost everywhere):

```json
{ "mcpServers": { "inkread": { "command": "inkread", "args": ["mcp"] } } }
```

- Claude Code: `claude mcp add inkread -- inkread mcp`
- pi: add the block above to `~/.pi/agent/mcp.json` (needs `pi-mcp-adapter`)
- Hermes: in `~/.hermes/config.yaml`

  ```yaml
  mcp_servers:
    inkread:
      command: inkread
      args: [mcp]
  ```

### 3. Library

```js
import { renderDrawing, extractText, findDrawings, resolveDrawings } from 'inkread';
const r = await renderDrawing('Notes/2Sum.md', { maxSize: 1568 });
// r.images -> [{ role: 'overview' | 'tile', path, width, height, row?, col? }]
```

The contract is documented at the top of `src/index.js`. A new harness integration is a thin wrapper
over these four functions.

## Development

```
npm test
```

Tests generate their fixtures (plain scenes, compressed and plain Obsidian notes, a fake vault) at run time.

Releases: `npm version patch|minor && git push --follow-tags`. The tag triggers `.github/workflows/release.yml`,
which tests, stages the version on npm through trusted publishing (with provenance) and creates the GitHub release.
Approve the staged version with 2FA (npmjs.com > Staged Packages, or `npm stage approve`) to make it live.

## License

MIT
