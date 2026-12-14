---
name: record-demo
description: Record a polished demo video of a web app from its real UI, frame by frame at 4K60, with a smooth cursor, camera moves, crossfades and a fade to black, and no text cards. Use when asked to record, film or make a demo, walkthrough, product video or screen recording of a web app.
---

# Record a demo

Real footage of the running app, captured deterministically, then cut together in code. No screen recorder,
no video editor, no title cards.

```
scripts/director.ts   capture: fake clock, cursor, camera track, helpers
scripts/edit.ts       cut: camera punch-ins, crossfades, fades, 4K60 encode
scripts/sheet.sh      contact sheet of chosen frames, for checking a take
examples/             two real takes from a supply chain app, to copy from
```

Needs Bun, Google Chrome, ffmpeg on the path, and `bun install` once in `scripts/`. Run everything with Bun:
Node's type stripping rejects some of the syntax.

## How it works

- **The page runs on a fake clock.** `page.clock.install()` freezes time and every `tick()` advances it exactly
  1/60 s, syncs CSS and WAAPI animations to it, then screenshots. Capture can take a second a frame and the
  video still plays at a perfect 60 fps.
- **Frames are 5760x3240.** The page is laid out at 1920x1080 with a device scale of 3, so a 2x camera
  punch-in still lands on a sharp 4K frame.
- **The cursor is drawn into the page.** An SVG arrow is injected and moved each frame, and the real mouse
  follows it, so hover states and tooltips show.
- **The camera is applied in post.** Each frame records a `{ x, y, zoom }` in CSS pixels to `camera.json`,
  and `edit.ts` crops it. Never zoom with a scaled CDP capture: it changes the page's pixel ratio mid-capture
  and canvases redraw wrongly.
- **Canvas libraries are driven through their own APIs.** `exposeFiber(page, 'canvas', 'graphData', '__fg')`
  walks React's fiber tree up from a DOM node to the component with that prop and puts its ref methods and
  props on `window`, for example react-force-graph's `zoom` and `centerAt` or react-globe.gl's `pointOfView`.

## Steps

1. **Agree the beats with the user.** Write the sequence as a short list of shots: what is on screen, what
   moves, what is clicked. Group them into takes, one continuous shot each, cut together with crossfades.
2. **Start the app** in the theme and state the user wants, and fix any visual bug you would otherwise film.
   Confirm with the user before recording if they asked to check first.
3. **Explore before filming.** Throwaway Playwright scripts find selectors, positions and data. Check
   selectors exist; a missing one fails late in a long take.
4. **Write one script per take**, copying the shape of `examples/`. Each starts with
   `Director.open(out, { origin, cookies })`, uses cookies for theme and persisted UI state, and ends with
   `d.save()`. Run it with `bun take-a.ts <frames-dir>`.
5. **Check every take** with a contact sheet at the marks you set:
   `bash scripts/sheet.sh <frames-dir> sheet.png 0 120 400 ...`, then look at it. Fix and reshoot until each
   beat reads clearly.
6. **Cut**: `bun scripts/edit.ts demo-4k60.mp4 <take-a> <take-b> ...`. Use `--preview 0:600` for a quick
   1080p look at a stretch first. Defaults: 24 frame fade in, 30 frame crossfades, 96 frame fade out, 30
   black frames.
7. **Make a 1080p copy**:
   `ffmpeg -i demo-4k60.mp4 -vf scale=1920:1080:flags=lanczos -c:v libx264 -preset slow -crf 16 -tune animation -movflags +faststart demo-1080p60.mp4`.
8. Give the user both paths, the duration, and anything that came out differently from the plan.

## The director

| Call | Does |
| --- | --- |
| `settle(ms, until?)` | lets real work (network, workers, layout) happen while the clock creeps, without capturing |
| `hold(s)` / `tick()` | capture still frames |
| `tween(s, step)` | runs `step(t)` for t from 0 to 1, one frame each |
| `moveTo(point or locator, s, alongside?)` | glides the cursor on a gentle arc |
| `click(target?, s)` / `press()` / `release()` | moves there, then a small press and release on the cursor |
| `type(text)` | types key by key with a human rhythm |
| `showCursor(s, visible)` | fades the cursor in or out |
| `moveCamera({ x, y, zoom }, s, curve)` | post camera, zoom on a log scale, kept inside the page |
| `mark(name)` | names the current frame in `marks.json`, for contact sheets |
| `everyFrame.push(fn)` | work before each frame, such as holding a globe's auto rotate off |

## Taste

- Hold longer than feels right. A viewer needs about three seconds on a result they have not seen before,
  and a cut that comes too quickly is the most common note.
- Ease everything (`ease.inOut` for moves, `ease.sine` for drifts). Zoom on a log scale. Long flights over
  a graph: about 9 s.
- Hide the cursor when it is not about to do something, and move it to where the eye should go.
- Lean the camera in (1.3 to 1.7) on what is being read or changed, and out again before the next action.
- End on a slow drift and a long fade to black.

## Pitfalls

- **Anything idle and time based** (auto rotating globes, pulses) drifts with capture timing. Turn it off in
  `everyFrame` and move it explicitly.
- **Live backends** (an AI reply) need real time. Tick with a real minimum per frame, about 62 ms, so the
  wait plays back roughly four times faster; see the reply loop in `examples/take-b.ts`.
- **Hover targets can be ambiguous.** Find a point whose tooltip is the right one off camera: move the real
  mouse, read the tooltip, then put the mouse back before the next captured frame.
- **Flicker on camera moves** in canvas or WebGL views is usually the app recreating objects each render.
  Fix it in the app before filming.
- JPEG quality is 100. Anything lower rings around thin lines once zoomed.
- An 80 s 4K60 cut is about 5000 frames of 5760x3240 JPEGs: several GB, and the encode takes a few minutes.
  Run it in the background.
