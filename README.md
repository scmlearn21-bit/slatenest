# Slatenest

An infinite, Ziteboard-style whiteboard made for iPad + Apple Pencil (and fingers, mice and trackpads too). Part of the **Era** suite.

## What's new in v0.2

- **Home screen** with all your boards: search, rename, duplicate, delete
- **Autosave** within a second of every change (plus a 3-second safety net), with a *Saved* indicator
- **Style panel** (tap the color dot, or tap the active pen/shape tool again): Pen, Fountain, Marker, Pencil and Highlighter brushes, size + opacity sliders with a live preview, a curated palette, a custom color picker and recent colors
- **Shape tools**: line, arrow, rectangle, circle, triangle (hold Shift for perfect squares and circles)
- **Auto math**: in math mode, write an equation and pause, and it turns into clean math by itself
- **Graphing calculator**: tap *Graph* on any equation (or the graph button in the toolbar). It's a floating panel you can drag, resize and 📌 pin so it stays open while you draw. It marks x-intercepts, and for equations like `x^2 = 4` it plots both sides and marks the solutions

## v0.8
- **Writing stays writing:** the reader tells math from words from drawings. Math → math text, words → neat typed text, drawings stay ink. Every conversion has an Undo chip
- **Neat handwriting** (board setting): handwritten words clean up into tidy text
- **Sketch → 3D** (board setting): draw a box (two offset squares), cylinder (two ovals), cone (oval + lines to a point), sphere (circle + equator), pyramid or prism like on paper and it becomes a 3D model
- **Lesson helper** (✦ button): topic, summary, worked examples and practice problems for what's on your board
- **Blackboard** paper with chalk-textured ink
- Redeploy `supabase/functions/read-math` to turn on neat handwriting + the lesson helper

## v0.7
- **Import worksheets:** PDF or photo (button in the toolbar, drag & drop, or paste). Pages sit under your ink; the eraser leaves them alone
- **Step-by-step solver:** select a problem, tap Solve, uncover each step
- **Real rolling physics:** spin markers, v = ωr check, rolling acceleration, energy bar (K trans / K rot / U / lost)
- Type exact sizes for 3D shapes; shapes snap on lift by default
- pdf.js (Apache-2.0) vendored in `js/vendor/pdfjs`

## v0.6: 3D, physics, accounts & live collab

- **3D shapes**: cube, pyramid, prism, cylinder, cone, sphere, textbook-style with dashed hidden edges. Select one and drag to spin it. V and SA show when it's selected. Turn any flat shape 3D from the selection menu
- **Physics sims** (atom button): circles & boxes fall, while lines, triangles and your ink become ramps & ground. Shows force arrows (mg, N, f), speed in m/s and a timer. Pause, slow-mo, Earth/Moon/Mars/zero g and friction μ. Grab things while it runs. *Keep* saves where everything landed. Pin/unpin shapes from the selection menu
- **Accounts** (Settings): email + password or a magic link, using the same Era Supabase project as Citenest & Tasknest, so those accounts work here. Boards sync to the cloud
- **Share** (top right): private / anyone with the link can view / can edit. Friends see each other's **live cursors, names and strokes**
- **Era app switcher** (9 dots): jump to Citenest and Tasknest
- **Easier**: toolbar on the left (drag the little bar to move it, double-tap it to reset), a quick tour (?), long-press to type text, resize from any corner, an empty home starts with just **+**

### One-time setup for accounts & sharing
1. Supabase → **SQL Editor** → paste `supabase/schema.sql` → **Run**
2. Supabase → **Authentication → URL Configuration** → add `https://scmlearn21-bit.github.io/slatenest/` to **Redirect URLs** (for sign-up confirmation emails and magic links)

## v0.5: smart shapes + graphs on the board

- **More shapes:** pentagon, hexagon, star (outline *or* one-stroke pentagram), equilateral and right triangles, squares/rectangles at any angle, rhombus, parallelogram, single-stroke arrows. Draw a little **V** at the end of a line to turn it into an arrow
- **Snapping:** line ends snap to corners, edge midpoints and circle centers. Lines drawn almost parallel/perpendicular to another line snap to exact ∥ / ⊥
- **Geometry marks** (board setting): intersection dots, right-angle boxes, ∥ chevrons on slanted parallel lines
- **Measurements** (optional, in the style panel): turn on **Lengths**, **Angles** and/or **Area** separately (1 grid square = 1 unit)
- **Graphs on the board:** graph panel → *Add to board*. Select a board graph → *Edit graph* to change it, and edits sync live

## v0.4: instant on-device math reading

- Handwriting is read **right on your device** in about a second, with no internet after the first load (the ~7 MB model is cached)
- **Instant + AI check** (default): converts instantly, then the AI double-checks and quietly fixes mistakes, or puts your ink back if it was a drawing
- Settings → Math reader: *Instant + AI check*, *Instant only*, or *AI only*

> ⚠️ The on-device model (CoMER via ink-on) was trained on CROHME, which is licensed for **non-commercial** use. Fine while Slatenest is free. Before charging, replace it with a model trained on commercially-licensed data (e.g. handwriting Slatenest collects with users' permission).

## v0.3

- **Scribble to erase**: scribble back and forth over something to delete it (toggle in Settings)
- **Version history** (clock icon): automatic snapshots every couple of minutes while you work, plus *Save a version now*. Preview any version and restore it, and the current one is saved first so nothing is lost
- **Teach Slatenest your handwriting** (Settings): write each digit, letter and symbol once. Every read then includes your sample so the AI knows how *you* write
- **Faster math reading**: Gemini Flash-Lite with minimal thinking, smaller images, a quicker auto-convert, and automatic fallback to another model when Google says it's busy. *Redeploy `supabase/functions/read-math` to get this.*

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
- **Math mode** (turn it on in board settings): circle handwritten math with the ∑ lasso, and AI reads it and turns it into clean math text. You can fix the LaTeX before converting. Tap converted math with ∑ or T to edit it

Boards save in your browser (localStorage) for now.

## Set up the AI math reader

Math mode reads handwriting through a small Supabase Edge Function (`supabase/functions/read-math`), so your AI key never ends up in the website.

1. Get a free **Gemini API key** at https://aistudio.google.com/apikey (or use an Anthropic key)
2. Supabase dashboard → **Edge Functions → Deploy a new function → Via editor**. Name it `read-math` and paste in `supabase/functions/read-math/index.ts`
3. Edge Functions → **Secrets** → add `GEMINI_API_KEY` (or `ANTHROPIC_API_KEY`)
4. In Slatenest → 👤 Settings → **AI math reader**, paste
   - the function URL: `https://YOUR-PROJECT.supabase.co/functions/v1/read-math`
   - your project's anon / publishable key (Project Settings → API)

If requests come back 401, open the function's settings and turn off **Verify JWT**.
Without the reader, math mode still works. You just type the LaTeX yourself (quick buttons help).

## Coming next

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
| M | Math lasso (when math mode is on) |
| Space + drag | Pan |
| Ctrl/⌘ + Z, Ctrl/⌘ + Shift + Z | Undo / redo |
| Ctrl/⌘ + D | Duplicate selection |
| Delete | Delete selection |
| + / − / 0 | Zoom in / out / 100% |

## Credits

Physics by [matter-js](https://brm.io/matter-js/) (MIT, vendored in `js/vendor/matter.min.js`). Accounts & realtime by [Supabase](https://supabase.com).

On-device math recognition by [ink-on](https://github.com/kimseungdae/ink-on) (Apache-2.0, © 2025 kimseungdae), running a quantized [CoMER](https://github.com/Green-Wood/CoMER) model with [ONNX Runtime Web](https://onnxruntime.ai) (MIT). Vendored files are in `js/vendor/ink-on/` and the model files in `models/comer/`.

Stroke smoothing by [perfect-freehand](https://github.com/steveruizok/perfect-freehand) (MIT), calculator math by [math.js](https://mathjs.org) (Apache-2.0), math rendering by [MathJax](https://www.mathjax.org) (Apache-2.0).
