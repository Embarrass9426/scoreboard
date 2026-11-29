# AGENTS.md

## What this is

Windows-friendly local scoreboard for an 8-team, 19-match SoccerBot tournament. Traditional Chinese UI. Static HTML/CSS/ES modules with no build step, package manager, or third-party dependencies.

- `index.html` is the app entry point.
- `js/app.js` wires overview, split setup, control panel, records, sync, and boot.
- `js/state.js` owns defaults, localStorage migration, the bracket model, and backups.
- `js/pane.js` owns one match pane: timer, score, camera, result card.
- `js/keyboard.js`, `js/camera.js`, `js/audio.js`, `js/sync.js` are focused modules.
- `server.py` is a Python-stdlib static server. It opens `http://localhost:8000`.
- `start.bat` launches `server.py`, installing Python 3.13 via `winget` if needed.
- `scoreboard.html` is only a redirect to `./` for old links.

## Run and verify

```powershell
python server.py        # or: py -3 server.py
```

- Open http://localhost:8000. Do **not** switch between `localhost` and `127.0.0.1`: they are different localStorage origins.
- No tests, lint, typecheck, CI, or build step.
- Syntax check modules with `node --check js/<file>.js`; server with `python -m py_compile server.py`.
- Smoke test: open two ready matches in `並行比賽`, start/pause both, score both panes with `A/S` and `K/L`, finish one, refresh, and confirm drafts/results persist.
- GitHub Pages serves `index.html` directly. All paths are relative so project Pages subpaths work.

## Storage and sync

- All state is `localStorage["soccerbot-v2"]`; the server is stateless.
- Same browser/origin windows sync through `BroadcastChannel` (`js/sync.js`) with a `storage` fallback.
- Different browsers, profiles, devices, or origins do not share data. Move data with `匯出備份` / `匯入備份`.
- `soccerbot-v2-last-good` is the pre-reset/pre-import backup.
- Migration must keep reading the existing `soccerbot-v2` data; do not bump the key without migrating.
- Two tabs do not live-merge the whole database: match actions are broadcast individually. One operator should score a given match at a time.

## Match rules and invariants

- Teams are indices 0–7. `db.results` and `db.drafts` are keyed `M01`–`M19`.
- Result records store the resolved `a`/`b` team indices. If earlier results change, downstream records become `stale` but are not deleted; review/delete them in `比賽記錄`, then replay.
- Semifinal slots `{s:0..3}` resolve only when `db.semi` contains exactly the winners of M09/M13/M14/M15.
- M19 is the optional third-place match.
- A running pane must pause and show a notice if its teams become stale.
- Camera assignment is per slot (`db.cameras.left/right`), not per match. Both panes must not use the same `deviceId`.

## UI conventions

- Keep new copy in Traditional Chinese (`lang="zh-Hant"`), UTF-8 without BOM.
- Keyboard map is intentionally split: left pane `Q/A/Z/S/X/W/E`, right pane `P/K/M/L/,/O/I`, `Space` toggles both. Preserve the mapping unless the control panel hints are updated too.
- BGM defaults off (`db.settings.bgm === false`) and must never autoplay on page load.
- Match view is fluid: `clamp()`/`vh` sizing, no logos in split mode, and a `narrow` class below ~540px pane width.
- `#masterBar` hides while a pane result overlay is open.
