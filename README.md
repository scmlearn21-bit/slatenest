# Slatenest

An infinite, Ziteboard-style whiteboard made for iPad + Apple Pencil (and fingers, mice and trackpads too). Part of the **Era** suite.

## What's in v0.1

- **Infinite canvas**: pinch / Ctrl+scroll to zoom, two fingers or space-drag to pan. The grid rescales as you zoom
- **Smooth pen** with Apple Pencil pressure, plus a **highlighter** that sits *behind* your ink
- **Shape perfecting**: draw a circle, rectangle, triangle or line and hold still (or pick *Auto*), and it snaps perfect. Resize it with the corner handle
- **Select tool**: tap or drag a box to select, move, resize, recolor, duplicate or delete
- **Text tool**
- **Eraser**: erases whole strokes
- **Backgrounds**: plain, dots, graph, lined, coordinate plane, isometric. **Paper colors**: white, cream, dark, chalkboard, blueprint
- **Floating calculator** with a scientific mode and history. Drop answers right onto the board
- **Multiple boards**, each with its own settings
- **Input modes** in Settings (Auto / Apple Pencil / Finger / Mouse). In Pencil mode only the Pencil draws, which gives you palm rejection
- **Gestures**: two-finger tap = undo, three-finger tap = redo

Boards save in your browser (localStorage) for now.

## Coming next

- Math mode: lasso handwriting → clean math (LaTeX)
- Write → graph
- Supabase accounts + sync
- Drawing mode (layers, opacity, brushes), PDF import, sharing

## Run it

It's a static site, so there's no build step.

- **GitHub Pages:** Settings → Pages → Deploy from branch → `main` / root
- **Locally:** `python3 -m http.server` in this folder, then open `http://localhost:8000`

## Shortcuts

| Key | Action |
| --- | --- |
| P / H / E / V / T | Pen / Highlighter / Eraser / Select / Text |
| Space + drag | Pan |
| Ctrl/⌘ + Z, Ctrl/⌘ + Shift + Z | Undo / redo |
| Ctrl/⌘ + D | Duplicate selection |
| Delete | Delete selection |
| + / − / 0 | Zoom in / out / 100% |

## Credits

Stroke smoothing by [perfect-freehand](https://github.com/steveruizok/perfect-freehand) (MIT), math by [math.js](https://mathjs.org) (Apache-2.0).
