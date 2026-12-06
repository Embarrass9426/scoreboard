# AGENTS.md

## What this is

Windows-friendly static scoreboard for an 8-team, 19-match SoccerBot tournament. Traditional Chinese UI. Static HTML/CSS/ES modules with no build step, package manager, third-party dependency, backend, tests, lint, or CI. Do not add a `package.json`, bundler, server script, or CDN reference.

- `index.html` is the app entry point; `styles.css` holds all styles.
- `js/app.js` wires overview, split setup, control panel, records, sync, and boot.
- `js/state.js` owns defaults, localStorage migration, the bracket model, and backups.
- `js/pane.js` owns one match pane: timer, penalty shootout clock, score, camera, result card.
- `js/keyboard.js`, `js/camera.js`, `js/audio.js`, `js/sync.js`, `js/history.js` are focused modules.
- `scoreboard.html` only redirects to `./` for old links; `camtest.html` is a camera diagnostic page.
- Root screenshots, MP3s, the PDF, and `logs/` are local-only and gitignored. The site uses `assets/logo.png`, `assets/bgm.mp3`, and `assets/victory.mp3`; do not reference the root copies.

## Run and verify

- GitHub Pages serves `main` / root: <https://embarrass9426.github.io/scoreboard/>. `.nojekyll` is committed. All paths are relative so project Pages subpaths work.
- Preview with any static HTTP server (e.g. VS Code Live Server) or the Pages URL. `file://` is blocked by ES-module CORS; cameras also need HTTPS or `localhost`.
- Keep one origin for the whole event: `localhost`, `127.0.0.1`, and the Pages URL are different localStorage origins.
- Deep links open panes directly: `/?match=M01` and `/?split=M01,M02` (`routeFromUrl()` in `app.js`).
- Parse check: `node --check js/<file>.js`. It catches syntax only.
- Smoke test: open two ready matches in `並行比賽`, start/pause both, score both panes with `A/S` and `K/L`, use `D/F` and `J/;` for +3, finish one, refresh, and confirm drafts/results persist.
- Penalty test: set the match time to 1 second, run a 0:0 match to time-up, confirm the 5-second 十二碼 clock, shooter switching, and `勝出` recording `endedBy: 'penalty'`.
- Full tournament test: play M01–M19 through the UI, draw the semifinal pairs after M09/M13/M14/M15, and confirm the champion. `18/19` is enough for a champion because M19 is the optional third-place match.

## Write path, storage, and sync

- Nothing persists automatically: mutate `db`, then `saveDb(action)`, then `sync.broadcast(action)`. In `app.js` use `commit(action, mutate)` for control-panel edits; panes emit `onSave` after `persistDraft()` / `commitDraft()`. If `saveDb()` returns `false` (`db-conflict`), stop the operation and let the app reload from storage.
- `saveDb()` writes `localStorage["soccerbot-v2"]` and appends history only when the serialized db changed. Broadcast handlers apply the action, then call `saveDb({ remote: true })` to persist without a duplicate history entry.
- Same-browser/origin tabs sync individual actions through `BroadcastChannel` (`js/sync.js`); the `storage` event is only a fallback when BroadcastChannel is unavailable. Do not live-merge whole databases between tabs; one operator should score a given match at a time.
- Different browsers, profiles, devices, or origins do not share data. Move it with `匯出備份` / `匯入備份` / `匯出歷史`.
- `soccerbot-v2-last-good` is the pre-reset/pre-import backup. Migration must keep reading `soccerbot-v2`; do not bump the key without migrating.
- A stale tab must not clobber newer data: `saveDb()` compares the stored raw string with what this tab last saw and dispatches `db-conflict` instead of writing.

## Version history

- `js/history.js` keeps an IndexedDB log (`soccerbot-history`, stores `commits` + `snapshots`). Every `saveDb()` that actually changes the data appends a full JSON snapshot, so the newest entry always equals the current state.
- `saveDb(action)` labels the entry (`M07 賽果`, `M05 2:1`, `重設全部`, …) and marks results, semi draws, imports, resets, restores, and manual checkpoints. Non-checkpoint entries are pruned past 800 versions / 24 MB; checkpoints are never pruned.
- Restoring must run `neutralizeTimers()` first: it pauses drafts and refills a zeroed clock, otherwise `buildCur()` finishes the match on load and writes a result nobody asked for.
- Restore/import close the session, back up to `soccerbot-v2-last-good`, apply, then broadcast `{ type: 'reload' }` so other tabs do not keep stale state.
- History cannot survive clearing site data; `匯出歷史` writes a `soccerbot-history/v1` bundle that restores both the current data and the log on another origin or machine.
- Boot shows `#recoverBar` when `soccerbot-v2` is missing but history exists.

## Match rules and invariants

- Teams are indices 0–7. `db.results` and `db.drafts` are keyed `M01`–`M19`.
- Result records store the resolved `a`/`b` team indices. If earlier results change, downstream records become `stale` but are not deleted; review/delete them in `比賽記錄`, then replay.
- Semifinal slots `{s:0..3}` resolve only when `db.semi` contains exactly the winners of M09/M13/M14/M15 (sorted-set comparison). M19 is the optional third-place match; `M18.winner` is the champion.
- A running pane must pause and show a notice if its teams become stale.
- Match length defaults to 3 minutes (`db.matchSec = 180`); already-saved data keeps its own value.
- Timers store an absolute `endAt` (epoch ms); `buildCur()` recomputes `remaining` from `Date.now()`. Never decrement stored time in a tick. Starting sets `endAt`, pausing converts it back to `remaining`, and a zero clock on load immediately finishes or enters penalties.
- Time-up with a tied score enters the `penalty` draft phase instead of finishing: a 5-second clock (`PENALTY_SEC`), shooter alternating after each used kick. The operator then presses `勝出` to record the winner (`endedBy: 'penalty'`) or `和局完結` to record a draw. Penalty state is persisted in the draft so a refresh keeps it.
- Camera assignment is per slot (`db.cameras.left/right`), not per match. Both panes must not use the same `deviceId`; split mode requests 720p first, single mode 1080p.

## UI conventions

- Keep new copy in Traditional Chinese (`lang="zh-Hant"`), UTF-8 without BOM. Files are valid UTF-8; Windows shells may render Chinese as mojibake, so trust the Read tool rather than `Get-Content`/`rg` output and do not "fix" the encoding.
- Keyboard map is intentionally split: left pane `Q/A/Z/S/X/D/F/W/E`, right pane `P/K/M/L/,/J/;/O/I`, `Space` toggles both. `D/F` and `J/;` are +3 for the left/right team. Preserve the mapping unless the control panel hints are updated too.
- BGM defaults off (`db.settings.bgm === false`), `refreshAudio()` only plays it while a pane is running and `document.hasFocus()`, and it must never autoplay on page load.
- Match view is fluid: `clamp()`/`vh` sizing, no logos in split mode, and a `narrow` class below ~540px pane width. `#masterBar` hides while a pane result overlay is open.
