# AGENTS.md

## What this is

Windows-friendly static scoreboard for an 8-team, 19-match SoccerBot tournament. Traditional Chinese UI. Static HTML/CSS/ES modules with no build step, package manager, third-party dependencies, or server program.

- `index.html` is the app entry point.
- `js/app.js` wires overview, split setup, control panel, records, sync, and boot.
- `js/state.js` owns defaults, localStorage migration, the bracket model, and backups.
- `js/pane.js` owns one match pane: timer, penalty shootout clock, score, camera, result card.
- `js/keyboard.js`, `js/camera.js`, `js/audio.js`, `js/sync.js`, `js/history.js` are focused modules.
- `scoreboard.html` is only a redirect to `./` for old links.
- `camtest.html` is a camera diagnostic page, not part of the app.

## Run and verify

- GitHub Pages serves `index.html` from `main` / root: <https://embarrass9426.github.io/scoreboard/>. All paths are relative so project Pages subpaths work.
- Do **not** add Python/Node server scripts to the repo. For local preview use any static HTTP server (e.g. VS Code Live Server) or the Pages URL; `file://` is blocked by ES-module CORS.
- Do **not** switch between `localhost`, `127.0.0.1`, and the Pages URL: they are different localStorage origins.
- No tests, lint, typecheck, CI, or build step.
- Optional syntax check: `node --check js/<file>.js`.
- Smoke test: open two ready matches in `並行比賽`, start/pause both, score both panes with `A/S` and `K/L`, use `D/F` and `J/;` for +3, finish one, refresh, and confirm drafts/results persist.
- Penalty test: set the match time to 1 second, run a 0:0 match to time-up, confirm the 5-second 十二碼 clock, shooter switching, and `勝出` recording `endedBy: 'penalty'`.
- Full tournament test: play M01–M19 through the UI, draw the semifinal pairs after M09/M13/M14/M15, and confirm 19/19 finished with a champion.

## Storage and sync

- All state is `localStorage["soccerbot-v2"]`; the app is stateless.
- Same browser/origin windows sync through `BroadcastChannel` (`js/sync.js`) with a `storage` fallback.
- Different browsers, profiles, devices, or origins do not share data. Move data with `匯出備份` / `匯入備份` / `匯出歷史`.
- For a live event, pick one origin (the GitHub Pages URL) and use only that one for the whole event: `soccerbot-v2` and the version history are per-origin, so switching between `localhost` and Pages looks like lost data.
- `soccerbot-v2-last-good` is the pre-reset/pre-import backup.
- Migration must keep reading the existing `soccerbot-v2` data; do not bump the key without migrating.
- Two tabs do not live-merge the whole database: match actions are broadcast individually. One operator should score a given match at a time.
- A stale tab must not clobber newer data: `saveDb()` compares the stored raw string with what this tab last saw and dispatches `db-conflict` instead of writing; the app reloads from storage.

## Version history

- `js/history.js` keeps an IndexedDB log (`soccerbot-history`, stores `commits` + `snapshots`). Every `saveDb()` that actually changes the data appends a full JSON snapshot, so the newest entry always equals the current state.
- `saveDb(action)` labels the entry (`M07 賽果`, `M05 2:1`, `重設全部`, …) and marks results, imports, resets and restores as checkpoints. Non-checkpoint entries are pruned past 800 versions / 24 MB; checkpoints never are.
- Remote broadcasts call `saveDb({ remote: true })` after `adoptStored()` so the receiving tab persists without adding a duplicate entry.
- Restoring must run `neutralizeTimers()` first: it pauses drafts and refills a zeroed clock, otherwise `buildCur()` finishes the match on load and writes a result nobody asked for.
- Restore/import close the session, back up to `soccerbot-v2-last-good`, apply, then broadcast `{ type: 'reload' }` so other tabs do not keep stale state.
- History cannot survive clearing site data; `匯出歷史` writes a `soccerbot-history/v1` bundle that restores both the current data and the log on another origin or machine.
- Boot shows `#recoverBar` when `soccerbot-v2` is missing but history exists.

## Match rules and invariants

- Teams are indices 0–7. `db.results` and `db.drafts` are keyed `M01`–`M19`.
- Result records store the resolved `a`/`b` team indices. If earlier results change, downstream records become `stale` but are not deleted; review/delete them in `比賽記錄`, then replay.
- Semifinal slots `{s:0..3}` resolve only when `db.semi` contains exactly the winners of M09/M13/M14/M15.
- M19 is the optional third-place match.
- A running pane must pause and show a notice if its teams become stale.
- Match length defaults to 3 minutes (`db.matchSec = 180`); already-saved data keeps its own value.
- Time-up with a tied score enters the `penalty` draft phase instead of finishing: a 5-second clock (`PENALTY_SEC`), shooter alternating after each used kick. The operator then presses `勝出` to record the winner (`endedBy: 'penalty'`) or `和局完結` to record a draw. Penalty state is persisted in the draft so a refresh keeps it.
- Camera assignment is per slot (`db.cameras.left/right`), not per match. Both panes must not use the same `deviceId`.

## UI conventions

- Keep new copy in Traditional Chinese (`lang="zh-Hant"`), UTF-8 without BOM.
- Keyboard map is intentionally split: left pane `Q/A/Z/S/X/D/F/W/E`, right pane `P/K/M/L/,/J/;/O/I`, `Space` toggles both. `D/F` and `J/;` are +3 for the left/right team. Preserve the mapping unless the control panel hints are updated too.
- BGM defaults off (`db.settings.bgm === false`) and must never autoplay on page load.
- Match view is fluid: `clamp()`/`vh` sizing, no logos in split mode, and a `narrow` class below ~540px pane width.
- `#masterBar` hides while a pane result overlay is open.
