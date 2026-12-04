---
name: inkread
description: Render Excalidraw/Obsidian handwriting to PNGs for vision.
license: MIT
compatibility: Requires Node.js 18+ and the inkread CLI (npm i -g inkread, or npm link from the repo).
metadata:
  hermes:
    tags: [excalidraw, obsidian, handwriting, vision]
---

# inkread

Excalidraw stores handwriting as stroke coordinates, so reading the file as text shows nothing useful.
`inkread` renders the drawing to PNGs; you then look at the PNGs with your image tool.

## When to Use

- The user asks what is in an Excalidraw drawing, a whiteboard sketch, or handwritten notes.
- A file is `.excalidraw`, `.excalidraw.md`, or a Markdown note whose frontmatter has `excalidraw-plugin:`
  (its body shows `compressed-json` or "Switch to EXCALIDRAW VIEW").
- A Markdown note embeds drawings with `![[...]]` and you need their content.

Use this instead of decoding the drawing JSON yourself or asking the user for a screenshot.

Don't use for: plain images (open them directly), or editing drawings.

## Procedure

1. Render. Run in the shell:
   `inkread <path>`
   `<path>` may be a drawing, a note that embeds drawings, or a folder. Output is one PNG path per line.
   If `inkread` is not on PATH, run `scripts/inkread <path>` from this skill's directory.
   Done when you have at least one PNG path.
2. Look at the images with your image tool (Hermes `vision_analyze`, pi `read`, Claude Code `Read`).
   - One path: that is the whole drawing.
   - Several paths: `overview.png` shows layout only; read every `tile-<row>-<col>.png` for detail,
     row by row. Tiles overlap by a few pixels, so text cut at an edge appears in the next tile.
   Done when every tile has been viewed.
3. Answer from what you saw. Mark words you could not read as `[illegible]`; do not guess.

## Quick Reference

- `inkread <path>`: render, print PNG paths
- `inkread render <path> --json`: paths plus bounds, stats, typed text, warnings
- `inkread text <path>`: typed text only (fast, no image needed; handwriting is not included)
- `inkread list <dir>`: drawings under a folder, newest first, with stroke/text/image counts
- `--theme light|dark`: override colors (default: the theme the drawing was saved in)
- `--max-size <px>`: longest edge per PNG (default 1568)

## Pitfalls

- Do not read the `.md` file to understand a drawing: the scene is compressed JSON.
- `text` returns typed text only. Handwriting appears only in rendered images.
- Warnings like `embedded file not found` mean a pasted screenshot could not be located; that area
  renders as a dashed "[missing image]" box.
- Shapes are drawn clean, not in Excalidraw's sketchy style; this is expected.

## Verification

`inkread list <vault>` lists the drawing, and the rendered PNG shows the same strokes the user sees in Obsidian.
