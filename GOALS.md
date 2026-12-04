# inkread goals

Turn Excalidraw drawings (including handwritten notes) into PNG images an AI agent can look at.

## Core goals
1. Read every common Excalidraw container: plain `.excalidraw` JSON, Obsidian Excalidraw
   `.excalidraw.md` / `.md` notes (compressed or plain JSON block).
2. Render freehand strokes, shapes, arrows, text and embedded images faithfully enough to read
   handwriting. No browser, no Obsidian, no network.
3. Output sized for vision models: cap the long edge and split tall canvases into tiles.
4. Give agents the typed text directly (no vision call needed for typed labels).
5. One install, every harness: a CLI with `--json`, an Agent Skill, and an MCP server.

## Non-goals
- Editing drawings, or pixel-perfect parity with Excalidraw's hand-drawn (roughjs) shape style.
- OCR. The agent's own vision model reads the image.
