# Medical Reels: Phase 0

Proves that the browser preview and the exported MP4 match, using one shared React component (`src/Reel.tsx`) for both.

## Run it

- `npm install`
- `npm run samples`: makes stand-in footage (drifting blood cells, with a click on every caption word)
- `npm run render`: exports the samples with the templates into `out/`
- `npm run parity`: compares the browser preview with those exports, frame by frame
- `node scripts/audio-sync.mjs vertical-speech__explainer.mp4`: checks that sound matches the captions
- `npm run preview`: opens the template picker in a browser

`sh scripts/all.sh` rebuilds the samples and all nine exports. Set `CHROME_PATH` to use an installed headless Chrome, and `PLAYWRIGHT_PATH` if Playwright is not installed globally.

## Where things are

| Path | What it holds |
| --- | --- |
| `src/templates.ts` | The five templates, as settings |
| `src/Reel.tsx` | Footage, zooms, captions, title and progress bar |
| `src/timing.ts` | Groups words into caption pages and picks zoom moments |
| `src/samples.ts` | Sample captions and footage details |

## Rules learned from the tests

- Make preview copies with `scripts/make-previews.mjs`. Browsers round seek times, so in an ordinary copy about a third of paused frames showed the frame before. Moving the timestamps 0.13 ms earlier fixed every frame tested.
- Tag every video as BT.709, or the preview and the export show different colours.
- Bundle the fonts. Never rely on fonts installed on the machine.

## Before selling this

Remotion needs a paid licence for some companies. Check its current licence terms.
