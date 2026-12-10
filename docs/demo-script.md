# Demo GIF Capture Script (20 Seconds)

Use this script to record the README hero GIF from the bundled sanitized sample session (`examples/sample-session.jsonl`). Nothing personal or secret appears on screen.

## Setup

1. Build the project:
   ```bash
   pnpm run build
   ```
2. Start ReplayLens against the bundled sample session:
   ```bash
   node packages/cli/dist/bin.js --no-open --port 7420 --demo
   ```
   _(Or pass `--dir examples` explicitly.)_
3. Open `http://127.0.0.1:7420` in a browser window sized to **1280x800** (dark mode default, 100% zoom, DevTools closed, bookmarks bar hidden).

## 20-Second Shot List

| Time        | Action                                        | What the viewer sees                                                                                                                                                                                       |
| ----------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00 – 0:03 | Start on Session List (`/`)                   | Clean dark table showing `Fix invoice discount edge case`, project `acme-billing`, step count, token total, USD cost, and `3 findings`.                                                                    |
| 0:03 – 0:06 | Click the session row                         | Timeline opens with paired tool steps, summary bar showing total cost and estimated waste pill. Press `j` twice to move selection and update Step Detail on the right.                                     |
| 0:06 – 0:11 | Click **Diff** tab (or press `2`)             | Diff Scrubber opens on `src/discount.ts`. Drag the step slider forward, toggle **vs. Previous Step** -> **vs. Session Start**, then click `src/tax.ts` in the sidebar to show the amber **Partial** badge. |
| 0:11 – 0:16 | Click **Findings** tab (or press `3`)         | Waste report displays repeated reads (`rates.ts`, 3x), failing test retry loop (`pnpm test`, 3x), and oversized output (`invoice-debug.log`), plus deduplicated wasted token/cost totals.                  |
| 0:16 – 0:20 | Click `#3` (or any `#step` chip) on a finding | Inspector jumps directly back to Timeline with that exact step highlighted and its payload open in Step Detail. Hold 2 seconds, end recording.                                                             |

## Encoding to GIF

Record as MP4/MOV at 30 fps, then convert with `gifski` (recommended for crisp monospace text) or `ffmpeg`:

```bash
# Using gifski (sharpest output, ~2-3 MB)
gifski --fps 15 --width 1080 --quality 90 -o docs/assets/demo.gif recording.mp4

# Or using ffmpeg palettegen
ffmpeg -i recording.mp4 -vf "fps=15,scale=1080:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse" docs/assets/demo.gif
```

Save the result to `docs/assets/demo.gif` so `README.md` renders it automatically.
