# Medical Reels

Upload any video, pick a template, and get a finished reel: captions, zooms, silences removed. Change what you like, then download the MP4 or share a preview link.

## Run it

You need Node 22, Python 3, FFmpeg and PostgreSQL 16.

1. `npm install`
2. `npm run speech-model`: installs the speech-to-text engine and its model (about 480 MB)
3. Create a database called `reels`, or set `DATABASE_URL`
4. `npm run build`
5. `npm start`, then open http://localhost:3000

Set `TEST_CREDITS=1` to get a button that adds free credits. It never works when `NODE_ENV=production`.

## Settings

| Name | What it does |
| --- | --- |
| `DATABASE_URL`, `PUBLIC_URL`, `MEDIA_SECRET` | Required in production. `MEDIA_SECRET` signs links to video files: use a long random value |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Turn on card payments. Send `checkout.session.completed` and `checkout.session.async_payment_succeeded` to `/api/stripe/webhook` |
| `DATA_DIR` | Where videos are stored. The default is `data/` |
| `CHROME_PATH` | Headless Chrome for exports, if Remotion should not download its own |

With `APP_URL` set, a Base44 app is in front: the engine accepts its signed passes, and has no website, sign-up or payments of its own. Settings, routes and messages are in [`docs/BASE44.md`](docs/BASE44.md).

## Teams

- A team shares its videos, reels, styles, and any file used in a team video. Personal videos stay private.
- Credits are never shared. Whoever starts a reel pays for it, and gets the refund if it fails (`edits.user_id`).
- People join with a link that lasts 7 days. Removing someone switches the link off.
- `server/access.ts` holds the one rule for who can open a video. Use it for any new route.

## Put it online

- [`deploy/`](deploy/README.md) puts everything on one AWS server, with daily backups and an alert email.
- `Dockerfile` holds everything except the database and the speech model. Mount a disk at `/data`, and put the model in `/data/models/small.en` (`scripts/get-speech-model.sh` downloads it to `data/models/small.en`).
- `/healthz` answers 200 when the database works new edits are not stuck and the disk has room. Point an uptime monitor at it.
- `scripts/backup.sh FOLDER` saves the database and videos. The top of the file says how to restore them.
- There is no "forgot my password" yet, because the app cannot send email.

## Test it

- `npm test`: charging, refunds, access, share links and timing. It **wipes** the database in `TEST_DATABASE_URL` (default `reels_test`)
- `node scripts/check-engine.mjs URL`: plays the Base44 app against a running engine, from sign-in to a finished reel
- `node test/browser.mjs speech`, `other`, `editor` or `team`: the whole journey in a real browser. Needs test clips in `out/e2e`
- `npm run samples`, `npm run render`, `npm run parity`: checks that the browser preview matches the exported MP4, frame by frame

## Where things are

| Path | What it holds |
| --- | --- |
| `src/` | The reel itself, shared by the browser preview and the export: `Reel.tsx`, `templates.ts`, and `timing.ts` for cuts and captions |
| `server/` | API (`app.ts`), credits (`credits.ts`), background jobs (`worker.ts`), video files (`media.ts`) |
| `server/base44.ts`, `server/events.ts` | The Base44 connection: passes, private routes, and messages with retries |
| `web/` | The website, used only without Base44 |
| `web/public/sounds/` | Original sound effects, and starter music made by `scripts/make-music.py` |

## Rules to keep

- Credits are only ever added as new rows in `credit_entries`. A charge and its edit are saved together, and a failed edit always gets a refund row.
- A customer from Base44 is known by their Base44 user id, never by email.
- The preview and the export must use the same `Reel` component and the same 30 fps files.
- Browsers round seek times, so preview copies have their timestamps moved 0.13 ms earlier. Without it, about a third of paused frames showed the frame before.
- Tag every video as BT.709, and bundle the fonts. Otherwise the preview and the export look different.
- A share link only ever shows the finished video, never the original upload.

## Before selling this

- Template prices in `src/templates.ts` and pack prices in `server/config.ts` are placeholders.
- Remotion needs a paid licence for some companies. Check its current terms.
