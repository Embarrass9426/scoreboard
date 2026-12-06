# AGENTS.md

## What this is

Windows-friendly static scoreboard for an 8-team, four-session SoccerBot event. Traditional Chinese UI. Static HTML/CSS/ES modules with no build step, package manager, third-party dependency, backend, tests, lint, or CI. Do not add a `package.json`, bundler, server script, or CDN reference.

- `index.html` is the app entry point; `styles.css` holds all styles.
- `js/app.js` owns overview, session cards, group setup, live match view, operator panels, records, sync, and boot.
- `js/state.js` owns defaults, `soccerbot-v3` migration, the four-session model, standings, S2 swap formula, and backups.
- `js/pane.js` is one live pane: camera, countdown timer, start/pause/reset. It intentionally knows nothing about scores or teams.
- `js/keyboard.js` keeps only `Space` (toggle), `O` (operator panel), and `Esc` (close/back).
- `js/camera.js`, `js/audio.js`, `js/sync.js`, `js/history.js` are focused modules.
- `scoreboard.html` only redirects to `./`; `camtest.html` is a camera diagnostic page.
- Root screenshots, MP3s, the PDF, and `logs/` are local-only and gitignored. The site uses `assets/logo.png` and `assets/bgm.mp3`; do not reference the root copies.

## Run and verify

- GitHub Pages serves `main` / root: <https://embarrass9426.github.io/scoreboard/>. `.nojekyll` is committed. All paths are relative.
- Preview with any static HTTP server (e.g. VS Code Live Server) or the Pages URL. `file://` is blocked by ES-module CORS; cameras need HTTPS or `localhost`.
- Keep one origin for the whole event: `localhost`, `127.0.0.1`, and Pages have separate `localStorage` and history.
- Deep links: `/?session=S1` or `/?match=S3A`; a split session opens both panes.
- Parse check: `node --check js/<file>.js`. It catches syntax only.
- Manual smoke test: open S1, start both, type four scores, pause/reset, end one match, refresh, open S2, use `依積分自動填入`, enter S3 before S2 ends, enter S4 without S3, edit a record, and confirm the history restore/reload path.

## Write path, storage, and sync

- Nothing persists automatically: mutate `db`, then `saveDb(action)` and `sync?.broadcast(action)`. Use `commit(action, mutate)` for control-panel edits; pane actions call app callbacks. If `saveDb()` returns `false` (`db-conflict`), stop and let the app reload.
- `saveDb()` writes `localStorage["soccerbot-v3"]` and appends history to the `soccerbot-history-v3` IndexedDB only when the serialized db changed. Remote actions call `setDb(loadDb())` and rebuild pane state; do not live-merge whole databases.
- `soccerbot-v3-last-good` is the pre-reset/pre-import backup. `soccerbot-v2` is the retired 19-match bracket and must stay untouched; `loadDb()` copies only teams, colors, cameras, and settings from it. Default `matchSec` is 480.
- Same-browser/origin tabs sync individual actions through `BroadcastChannel` (`js/sync.js`); `storage` is only a fallback when BroadcastChannel is unavailable. One operator should score a given match at a time.
- A stale tab must not clobber newer data: `saveDb()` compares the stored raw string with what this tab last saw and dispatches `db-conflict` instead of writing.

## Match model and invariants

- Sessions: `S1`/`S2` have `S1A+S1B` / `S2A+S2B`; `S3` has `S3A`; `S4` has `S4A`. Each match has exactly four team indices in `db.groups[matchId]`; empty slots are `null`.
- S1 default groups: 0–3 and 4–7. S2 auto formula sorts S1A and S1B by points and sets `S2A = A1 + A4 + B2 + B3`, `S2B = A2 + A3 + B1 + B4`. Sort direction does not change membership; ties are warned and editable.
- S3/S4 auto groups use `standings({ includeDrafts: true })`: top four by S1+S2 total and the rest. S3 and S4 are independent; neither blocks the other. Overlap warns but is allowed.
- `db.results[matchId] = { teams, points, duration, finishedAt }`; `db.drafts[matchId]` holds live `{ teams, points, total, remaining, started, running, endAt }`.
- A result becomes `stale` when its `teams` no longer equal the current group. Stale results stay in records but are excluded from standings; replaying and pressing `結束` overwrites the result.
- `standings()` uses S1+S2 only for the total; S3/S4 are shown separately. Invalid/stale results are ignored.
- Timers store absolute `endAt` epoch ms and `pane.buildCur()` recomputes remaining from `Date.now()`. Never decrement stored time in a tick. `00:00` stops the clock and plays the buzzer; it does not save a result. The operator must press `結束`.
- Camera assignment is per slot (`db.cameras.left/right`), not per match. Panes must not share a `deviceId`; split requests 720p first, single 1080p.

## UI conventions

- Live panes show camera, timer, `開始／暫停`, `重設` only. No team names, scores, winners, banners, result overlays, fireworks, or victory sound. Last-30-second ticks and the end buzzer are the only match sounds.
- Scores live in the operator panel: `合併` shows one panel for both matches; `分開` puts one under each pane. Both modes expose `開始兩場 / 暫停兩場 / 重設兩場`.
- Score inputs are direct text/number fields; commit on `Enter` or blur. `重設` clears the timer and all four scores after confirmation.
- Keep new copy in Traditional Chinese (`lang="zh-Hant"`), UTF-8 without BOM. Windows shells may render Chinese as mojibake; trust the Read tool rather than `Get-Content`/`rg` output and do not "fix" the encoding.
- Overview cards may show scores; projection/live panes must not.
