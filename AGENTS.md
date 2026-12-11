# AGENTS.md

## What this is

Windows-friendly static scoreboard for an 8-team, four-session SoccerBot event. Traditional Chinese UI. Static HTML/CSS/ES modules with no build step, package manager, third-party dependency, backend, tests, lint, or CI. Do not add a `package.json`, bundler, server script, or CDN reference.

- `index.html` is the only app entry and holds the static markup; `styles.css` holds all styles. `app.js` binds fixed DOM ids in `bindStatic()`, so new controls need markup plus binding.
- `js/app.js` owns boot, overview, session cards, group setup, live match view, operator panels, records, sync, history UI, and the 250 ms `appTick`.
- `js/state.js` owns defaults, `soccerbot-v3`/v2 migration, the four-session model, standings, auto-groups, backups, and the save/conflict path.
- `js/pane.js` is one live pane: camera, countdown timer, start/pause/reset. It intentionally knows nothing about scores or teams; do not add scores to panes.
- `js/keyboard.js` owns only `Space` (toggle), `O` (operator panel), and `Esc` (close/back). `Space`/`O` are ignored in fields and while a modal is open; `Esc` still closes overlays.
- `js/camera.js`, `js/audio.js`, `js/sync.js`, `js/history.js` are focused modules.
- `js/awards.js` owns the 頒獎 editor and fullscreen slideshow. Its order and team picks live only in memory (not in `db`, not synced); it reads `S3A` results/drafts for the ranking. Runner-up slides fire `launch()` bursts from `js/fireworks.js` (canvas `#awFx`) and ding. The champion slide spins team names for `BUILD_MS` (9 s) with `drumRoll()`, then `landChampion()` plays `fanfare()` and a longer burst show. A `next` press during that build jumps straight to the landing; `prev` or a re-render cancels it.
- `scoreboard.html` only redirects to `./`; `camtest.html` is a camera diagnostic page.
- `assets/` is the only deployed media: `logo.png` and `bgm.mp3` are used, `victory.mp3` is currently unreferenced. Root screenshots, MP3s, the PDF, and `logs/` are local-only and gitignored; do not reference the root copies.

## Run and verify

- GitHub Pages serves `main` / root: <https://embarrass9426.github.io/scoreboard/>. `.nojekyll` is committed. All paths are relative.
- Preview with any static HTTP server (e.g. VS Code Live Server) or the Pages URL. `file://` is blocked by ES-module CORS; cameras need HTTPS or `localhost`.
- Keep one origin for the whole event: `localhost`, `127.0.0.1`, and Pages have separate `localStorage` and history.
- Deep links: `/?session=S1` or `/?match=S3A`; both open the containing session (split sessions open both panes) and never autostart a match.
- Parse check: `node --check js/<file>.js` (Node 22 is available). It catches syntax only; there is no test or lint command.
- Manual smoke test: open S1, start both, type four scores, pause/reset, end one match, refresh, open S2, use `依積分自動填入`, enter S3 before S2 ends, enter S4 without S3, edit a record, then restore a history version and confirm other tabs reload.

## Write path, storage, and sync

- Nothing persists automatically: mutate `db`, then call `saveDb(action)` and `sync?.broadcast(action)`; `commit(action, mutate)` does this for control-panel edits, while pane callbacks save `draft`/`timer` actions. If `saveDb()` returns `false` (`db-conflict`), stop and let the app reload.
- `saveDb()` writes `localStorage["soccerbot-v3"]` and appends a full snapshot to the `soccerbot-history-v3` IndexedDB only when the serialized db changed or `force` is set; `remote` writes skip history. History is independent of localStorage and prunes oldest non-checkpoints at 800 commits / 24 MB.
- `soccerbot-v3-last-good` is written before reset/import/restore/record-delete and is the `還原上次備份` source. `soccerbot-v2` is the retired 19-match bracket and must stay untouched; `loadDb()` copies teams, colors, cameras, settings, and announcement from it only when no valid `soccerbot-v3` exists. `matchSec` is the length of one segment, default 120 (2:00); existing saved dbs keep their stored `matchSec` (e.g. 480) until changed in 控制台 or reset.
- Same-browser/origin tabs sync individual actions through `BroadcastChannel` (`js/sync.js`); `storage` is only a fallback when BroadcastChannel is unavailable. Receivers ignore the payload and call `setDb(loadDb())`, so do not live-merge whole databases. One operator should score a given match at a time.
- A stale tab must not clobber newer data: `saveDb()` compares the stored raw string with what this tab last saw and dispatches `db-conflict` instead of writing.
- `boot()` shows the recovery bar when `soccerbot-v3` is missing but IndexedDB history exists; in that state it deliberately skips init and URL routing. Keep that order or recovery data can be overwritten.
- History bundles are `format: soccerbot-history/v3` and import through `importHistory()`; plain db JSON imports through `importDb()`. Both backup first and replace the current db.
- Restoring history or importing a history bundle calls `neutralizeTimers()` first; timers must not resume from an old snapshot.

## Match model and invariants

- Sessions: `S1`/`S2` have `A+B` matches; `S3`/`S4` have one. Each match has four slots in `db.groups[matchId]`; empty slots are `null` and show as `待定`. Drafts and results may hold `null` slots (`cleanGroup()` keeps them).
- No locking: every button, shortcut, and edit works. Risky or inconsistent states (incomplete or duplicate groups, a finished match, stale results, a shared camera, reset, segment past 4) warn with `confirm()` and then proceed. The one exception is `db-conflict`, which still refuses to save so a stale tab cannot overwrite newer data.
- Display names: S3 is `冠軍賽` and S4 is `娛樂場`; the ids stay `S3`/`S4` in code and storage. Default team names are `一號隊`…`八號隊` (`label()`); `cleanTeam()` renames legacy `A 隊`-style names to these.
- Standings show `–` only when a team has no S3/S4 result (`null`); a real 0 must render as `0`.
- `revertResult(id)` (`撤銷結束`, from the record page, the operator panel's 撤銷結束, or any pane action on an ended match after a confirm) deletes the result and puts its points, segment, and time back into `db.drafts`; if the segment's time had fully run out it restarts that segment at full time. For stale results it rebuilds points by team against the current group (teams no longer in the group get 0).
- `assets/school-logo.png` is the 聖公會聖本德中學 crest and Chinese name, cropped from the skhsbs.edu.hk logo. The source's English line is clipped at the right edge, so it was removed; only the awards slideshow uses it.
- S1 default groups: 0–3 and 4–7. S1/S2 should use all 8 teams across their two matches; incomplete or duplicate groups only warn, and entering an incomplete session asks for confirmation.
- S2 auto formula sorts S1A and S1B by points and sets `S2A = A1 + A4 + B2 + B3`, `S2B = A2 + A3 + B1 + B4`. Sort direction does not change membership; ties are warned and editable.
- S3/S4 auto groups use `standings({ includeDrafts: true })`: top four by S1+S2 total and the rest. S3 and S4 are independent; neither blocks the other. Overlap warns but is allowed.
- `db.results[matchId] = { teams, points, duration, segment, finishedAt }`; `db.drafts[matchId]` holds live `{ teams, points, total, remaining, segment, started, running, endAt }`. Build drafts with `newDraft()`, not inline objects.
- Each match has `SEGMENT_COUNT` (4) segments of `matchSec` each, one per student. `draft.segment` is 1 or more (pressing `下一段` past 4 asks to add a segment). `下一段` and `上一段` (`pane.goSegment(±1)`) work at any time: a running clock pauses first, the leaving segment's remaining time is saved in `draft.segTimes[segment-1]`, and the target segment restores its saved time (or full time). Points are kept. `duration` on a result is total used across segments: `(segment-1)*total + (total-remaining)`. Typing a time on a pane only raises `total` if needed, so the formula stays valid.
- `stale` compares a result's `teams` with the current group slot-for-slot (`sameGroup`), not as a set. Reordering the same four teams makes a result stale; `migrate()` drops drafts whose teams no longer match but keeps stale results, and changing groups deletes the draft. Stale results stay in records and are excluded from standings; `撤銷結束` on a stale result works, and `結束` overwrites it.
- `standings()` totals S1+S2 only; S3/S4 are shown separately. Default `standings()` ignores drafts; the overview and auto-group suggestions pass `includeDrafts: true`. Invalid/stale results are ignored.
- Every start and resume goes through the 3-second countdown: `beginCountdown(panes)` → `finishCountdown()` calls `pane.startAt(endsAt)` on all counting panes at the same moment, then `pane.showGo()` shows `開始!` for `GO_MS` (1 s). The countdown is UI-only and not saved; beeps are scheduled up front with `countdownSound()` (`audio.js`) and stopped on cancel. Pause is immediate; pressing start/`取消`/Space again, `下一段`/`上一段`, `重設`, `結束`, or closing the session cancels it. `countdown` is a single module-level object in `app.js`. Starting an ended match first asks to reopen it (`reopenFinished()`), which revokes the result.
- Timers store absolute `endAt` epoch ms; `appTick()` (250 ms) drives the countdown and calls `pane.tick(now)`, and `buildCur()` recomputes remaining from `Date.now()`. Never decrement stored time in a tick. Timer range is 1s–99:59; `00:00` stops the clock and plays the buzzer but does not save a result — the operator must press `結束`.
- Scores clamp to 0–999. `結束` copies the draft's points and `total - remaining` into a result; it does not require the timer to reach zero.
- Camera assignment is per slot (`db.cameras.left/right`), not per match. Panes must not share a `deviceId`; split requests 720p first, single 1080p. `cameraForSlot()` matches saved `deviceId`, then saved label, then DroidCam/Iriun/iVCam/Camo/EpocCam labels, then any unused device. `initCameras()` starts the permission prompt without awaiting it so boot is not blocked.

## UI conventions

- Live panes show camera, timer, the `第 N / 4 段` label, a centered 3-2-1 countdown overlay (`.paneCount`), `開始／暫停`, `下一段`, `重設` only. No team names, scores, winners, banners, result overlays, fireworks, or victory sound. The match sounds are the last-30-second ticks, the time-up buzzer, the `segmentSound()` chime when `下一段` ends an interval, and the 3-2-1 / `開始!` countdown beeps (BGM is opt-in in the console). Countdown beeps follow the 音效 setting.
- The awards slideshow (`#awardsShow`) is the only place that shows team names with places; it is a fullscreen overlay opened from the overview `🏆 頒獎` button. Keys: `→`/Space/Enter next, `←` prev, click the left half of the screen for prev and the right half for next, Esc back to the editor, then Esc closes.
- Scores live in the operator panel: `合併` shows one panel for both matches; `分開` puts one under each pane. Both modes expose `開始兩場 / 暫停兩場 / 重設兩場`; the toolbar hides those controls for single-match sessions.
- Score inputs are direct text/number fields; commit on `Enter` or blur. `重設` clears the timer and all four scores after confirmation.
- Keep new copy in Traditional Chinese (`lang="zh-Hant"`), UTF-8 without BOM. Windows shells may render Chinese as mojibake; trust the Read tool rather than `Get-Content`/`rg` output and do not "fix" the encoding.
- Overview cards may show scores; projection/live panes must not.
