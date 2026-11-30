import { record as recordHistory } from './history.js';

export const KEY = 'soccerbot-v2';
export const BACKUP_KEY = 'soccerbot-v2-last-good';
export const SAVED_KEY = 'soccerbot-v2-saved-at';
export const PENALTY_SEC = 5;

// 這些變更會標成還原點，不會被自動精簡。
const CHECKPOINT_TYPES = new Set(['result', 'resultDelete', 'semi', 'import', 'restore', 'reset', 'manual']);

export const PALETTE = [
  ['blue', '藍', '#1e90ff'],
  ['red', '紅', '#ff2d3d'],
  ['green', '綠', '#39ff14'],
  ['yellow', '黃', '#ffe600'],
  ['purple', '紫', '#b44dff'],
  ['orange', '橙', '#ff8a00'],
  ['pink', '粉紅', '#ff3ec8'],
  ['cyan', '青', '#00f0ff'],
  ['white', '白', '#f2f2f2']
];

export const HEX = Object.fromEntries(PALETTE.map(([key, , color]) => [key, color]));
export const DEF_COLORS = ['blue', 'red', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan'];
export const label = i => String.fromCharCode(65 + i) + ' 隊';

export const DEFS = [
  { id: 'M01', round: '第一輪', a: { t: 0 }, b: { t: 1 } },
  { id: 'M02', round: '第一輪', a: { t: 2 }, b: { t: 3 } },
  { id: 'M03', round: '第一輪', a: { t: 4 }, b: { t: 5 } },
  { id: 'M04', round: '第一輪', a: { t: 6 }, b: { t: 7 } },
  { id: 'M05', round: '第二輪', a: { m: 'M01', w: 'W' }, b: { m: 'M02', w: 'W' } },
  { id: 'M06', round: '第二輪', a: { m: 'M03', w: 'W' }, b: { m: 'M04', w: 'W' } },
  { id: 'M07', round: '第二輪', a: { m: 'M01', w: 'L' }, b: { m: 'M02', w: 'L' } },
  { id: 'M08', round: '第二輪', a: { m: 'M03', w: 'L' }, b: { m: 'M04', w: 'L' } },
  { id: 'M09', round: '第三輪 · WWW／WWL', a: { m: 'M05', w: 'W' }, b: { m: 'M06', w: 'W' } },
  { id: 'M10', round: '第三輪 · WLW／WLL', a: { m: 'M05', w: 'L' }, b: { m: 'M06', w: 'L' } },
  { id: 'M11', round: '第三輪 · LWW／LWL', a: { m: 'M07', w: 'W' }, b: { m: 'M08', w: 'W' } },
  { id: 'M12', round: '第三輪 · LLW／LLL', a: { m: 'M07', w: 'L' }, b: { m: 'M08', w: 'L' } },
  { id: 'M13', round: '復活賽① · WWL vs LWL', a: { m: 'M09', w: 'L' }, b: { m: 'M11', w: 'L' } },
  { id: 'M14', round: '復活賽② · WLW vs LLW', a: { m: 'M10', w: 'W' }, b: { m: 'M12', w: 'W' } },
  { id: 'M15', round: '復活賽③ · LWW vs WLL', a: { m: 'M11', w: 'W' }, b: { m: 'M10', w: 'L' } },
  { id: 'M16', round: '四強①', a: { s: 0 }, b: { s: 1 } },
  { id: 'M17', round: '四強②', a: { s: 2 }, b: { s: 3 } },
  { id: 'M18', round: '冠軍戰', a: { m: 'M16', w: 'W' }, b: { m: 'M17', w: 'W' } },
  { id: 'M19', round: '季軍戰（可選）', a: { m: 'M16', w: 'L' }, b: { m: 'M17', w: 'L' }, optional: true }
];

export function defaultDb() {
  return {
    teams: DEF_COLORS.map((color, i) => ({ name: label(i), color })),
    announcement: 'STEAM 未來工程師特訓營 · 足球機械人挑戰賽',
    matchSec: 180,
    results: {},
    drafts: {},
    semi: [],
    cameras: { left: null, right: null },
    settings: { bgm: false, sfx: true, showKeys: true }
  };
}

function cleanTeam(team, i) {
  const name = String(team?.name || label(i)).trim().slice(0, 32) || label(i);
  const color = PALETTE.some(([key]) => key === team?.color) ? team.color : DEF_COLORS[i];
  return { name, color };
}

function cleanCam(cam) {
  if (!cam) return null;
  if (typeof cam === 'string') return { deviceId: '', label: cam };
  const deviceId = String(cam.deviceId || '');
  const camLabel = String(cam.label || '');
  if (!deviceId && !camLabel) return null;
  return { deviceId, label: camLabel };
}

function cleanResult(result) {
  if (!result || typeof result !== 'object') return null;
  const sa = Math.max(0, Math.min(99, Number(result.sa) || 0));
  const sb = Math.max(0, Math.min(99, Number(result.sb) || 0));
  const a = Number.isInteger(result.a) ? result.a : null;
  const b = Number.isInteger(result.b) ? result.b : null;
  const winner = Number.isInteger(result.winner) ? result.winner : null;
  return {
    a,
    b,
    sa,
    sb,
    winner,
    draw: winner === null,
    duration: Math.max(0, Number(result.duration) || 0),
    endedBy: ['time', 'win', 'penalty'].includes(result.endedBy) ? result.endedBy : 'win',
    events: Array.isArray(result.events) ? result.events.map(cleanEvent).filter(Boolean) : []
  };
}

function cleanEvent(event) {
  if (!event || typeof event !== 'object') return null;
  const delta = Number(event.delta);
  return {
    t: Math.max(0, Number(event.t) || 0),
    team: Number.isInteger(event.team) ? event.team : null,
    delta: delta < 0 ? -1 : delta === 3 ? 3 : 1,
    sa: Math.max(0, Number(event.sa) || 0),
    sb: Math.max(0, Number(event.sb) || 0)
  };
}

export function migrate(raw) {
  const base = defaultDb();
  const db = Object.assign(base, raw && typeof raw === 'object' ? raw : {});
  db.teams = Array.isArray(db.teams) && db.teams.length === 8
    ? db.teams.map(cleanTeam)
    : base.teams;
  db.announcement = String(db.announcement ?? base.announcement).slice(0, 100);
  db.matchSec = Math.max(1, Math.min(99 * 60 + 59, Number(db.matchSec) || base.matchSec));
  db.semi = Array.isArray(db.semi) ? db.semi.filter(Number.isInteger).slice(0, 4) : [];

  db.results = db.results && typeof db.results === 'object' ? db.results : {};
  for (const [id, result] of Object.entries(db.results)) {
    const clean = cleanResult(result);
    if (clean) db.results[id] = clean;
    else delete db.results[id];
  }

  db.drafts = db.drafts && typeof db.drafts === 'object' ? db.drafts : {};
  for (const [id, draft] of Object.entries(db.drafts)) {
    if (!draft || typeof draft !== 'object') { delete db.drafts[id]; continue; }
    draft.sa = Math.max(0, Number(draft.sa) || 0);
    draft.sb = Math.max(0, Number(draft.sb) || 0);
    draft.events = Array.isArray(draft.events) ? draft.events.map(cleanEvent).filter(Boolean) : [];
    draft.total = Math.max(1, Number(draft.total) || db.matchSec);
    draft.remaining = Math.max(0, Number(draft.remaining ?? draft.total) || 0);
    draft.started = !!draft.started;
    draft.running = !!draft.running && Number.isFinite(Number(draft.endAt));
    draft.endAt = draft.running ? Number(draft.endAt) : null;
    draft.phase = draft.phase === 'penalty' ? 'penalty' : 'match';
    if (draft.phase === 'penalty') {
      const pen = draft.pen && typeof draft.pen === 'object' ? draft.pen : {};
      draft.pen = {
        remaining: Math.max(0, Number(pen.remaining ?? PENALTY_SEC) || 0),
        running: !!pen.running && Number.isFinite(Number(pen.endAt)),
        endAt: Number(pen.endAt) || null,
        turn: Number(pen.turn) === 1 ? 1 : 0,
        used: !!pen.used
      };
      if (!draft.pen.running) draft.pen.endAt = null;
    } else {
      delete draft.pen;
    }
  }

  db.cameras = {
    left: cleanCam(db.cameras?.left),
    right: cleanCam(db.cameras?.right)
  };
  if (!db.cameras.left && raw?.camLabel) db.cameras.left = { deviceId: '', label: String(raw.camLabel) };

  db.settings = Object.assign({ bgm: false, sfx: true, showKeys: true }, db.settings || {});
  db.settings.bgm = !!db.settings.bgm;
  db.settings.sfx = !!db.settings.sfx;
  db.settings.showKeys = !!db.settings.showKeys;
  return db;
}

export function loadDb() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return migrate(JSON.parse(raw));
  } catch (error) {
    console.warn('Could not load saved scoreboard data:', error);
  }
  return defaultDb();
}

export let db = loadDb();

// 這個視窗最後一次看到／寫入的原始字串，用來偵測其他視窗的寫入。
let lastStoredRaw = null;
let lastValueRaw = JSON.stringify(db);
try { lastStoredRaw = localStorage.getItem(KEY); } catch {}

export function setDb(next) {
  db = migrate(next);
  lastValueRaw = JSON.stringify(db);
  adoptStored();
}

// 收到其他視窗的廣播後，承認儲存空間已經被更新，
// 避免把正常同步誤判成「未同步的舊視窗」。
export function adoptStored() {
  try { lastStoredRaw = localStorage.getItem(KEY); } catch {}
}

export function saveDb(action = {}) {
  const nextRaw = JSON.stringify(db);
  try {
    const stored = localStorage.getItem(KEY);
    if (!action.remote && lastStoredRaw !== null && stored !== null && stored !== lastStoredRaw) {
      // 等這次呼叫結束後才重新載入，避免在計分／計時流程中途拆掉面板。
      setTimeout(() => window.dispatchEvent(new CustomEvent('db-conflict')), 0);
      return false;
    }
    localStorage.setItem(KEY, nextRaw);
    localStorage.setItem(SAVED_KEY, new Date().toISOString());
    lastStoredRaw = nextRaw;
    const changed = !!action.force || nextRaw !== lastValueRaw;
    lastValueRaw = nextRaw;
    if (changed && !action.remote) {
      recordHistory({
        t: Date.now(),
        label: actionLabel(action),
        kind: action.type || 'change',
        n: Object.keys(db.results).length,
        checkpoint: !!action.checkpoint || CHECKPOINT_TYPES.has(action.type),
        raw: nextRaw
      });
    }
    window.dispatchEvent(new CustomEvent('db-saved'));
    return true;
  } catch (error) {
    alert('無法儲存：' + error.message);
    return false;
  }
}

export function actionLabel(action) {
  if (!action) return '變更';
  if (action.note) return String(action.note);
  switch (action.type) {
    case 'result': return `${action.id} 賽果`;
    case 'resultDelete': return `${action.id} 刪除賽果`;
    case 'draft':
      if (!action.draft) return `${action.id} 清除`;
      return `${action.id} ${action.draft.sa}:${action.draft.sb}`;
    case 'teams': return '隊伍名稱／顏色';
    case 'announcement': return '字幕';
    case 'matchSec': return '比賽時間';
    case 'semi': return '抽籤四強';
    case 'settings': return '設定';
    case 'cameras': return '攝影機';
    case 'all':
      if (action.action === 'start') return '兩場開始';
      if (action.action === 'pause') return '兩場暫停';
      return '兩場重設';
    case 'import': return '匯入備份';
    case 'restore': return '還原版本';
    case 'reset': return '重設全部';
    default: return '變更';
  }
}

export function recordCheckpoint(label = '手動還原點') {
  return recordHistory({
    t: Date.now(),
    label,
    kind: 'manual',
    n: Object.keys(db.results).length,
    checkpoint: true,
    raw: JSON.stringify(db)
  });
}

// 還原舊版本時，進行中的計時器要停住；時間已到 0 的也要補回，
// 否則開啟時會立刻判定比賽結束並寫入賽果。
export function neutralizeTimers(next) {
  for (const draft of Object.values(next?.drafts || {})) {
    draft.running = false;
    draft.endAt = null;
    if (!(draft.remaining > 0)) draft.remaining = draft.total || defaultDb().matchSec;
    if (draft.pen) {
      draft.pen.running = false;
      draft.pen.endAt = null;
      if (!(draft.pen.remaining > 0)) draft.pen.remaining = PENALTY_SEC;
    }
  }
  return next;
}

export function lastSavedAt() {
  return localStorage.getItem(SAVED_KEY) || '';
}

export function backupDb() {
  try {
    localStorage.setItem(BACKUP_KEY, JSON.stringify(db));
    return true;
  } catch {
    return false;
  }
}

export function hasBackup() {
  return !!localStorage.getItem(BACKUP_KEY);
}

export function restoreBackup() {
  try {
    const raw = localStorage.getItem(BACKUP_KEY);
    if (!raw) return false;
    db = migrate(JSON.parse(raw));
    saveDb({ type: 'restore', note: '還原上次備份', force: true });
    return true;
  } catch {
    return false;
  }
}

export function exportDb() {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  a.href = URL.createObjectURL(blob);
  a.download = `SoccerBot_備份_${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function importDb(text) {
  const parsed = JSON.parse(text);
  backupDb();
  db = migrate(parsed);
  saveDb({ type: 'import', force: true });
  return db;
}

export function resetDb() {
  backupDb();
  db = defaultDb();
  saveDb({ type: 'reset', force: true });
  return db;
}

export function model() {
  const out = {};
  const resolve = ref => {
    if (ref.t !== undefined) return ref.t;
    if (ref.s !== undefined) {
      const qualifiers = [out.M09?.winner, out.M13?.winner, out.M14?.winner, out.M15?.winner];
      if (db.semi.length !== 4 || qualifiers.some(x => x === null || x === undefined)) return null;
      const a = [...qualifiers].sort((x, y) => x - y).join(',');
      const b = [...db.semi].sort((x, y) => x - y).join(',');
      if (a !== b) return null;
      return db.semi[ref.s] ?? null;
    }
    const match = out[ref.m];
    if (!match || !match.finished) return null;
    return ref.w === 'W' ? match.winner : match.loser;
  };

  for (const def of DEFS) {
    const a = resolve(def.a);
    const b = resolve(def.b);
    const raw = db.results[def.id];
    const finished = !!raw && a !== null && b !== null && raw.a === a && raw.b === b;
    const winner = finished ? raw.winner : null;
    out[def.id] = {
      ...def,
      a,
      b,
      finished,
      stale: !!raw && !finished,
      r: finished ? raw : null,
      winner,
      loser: winner === null ? null : (winner === a ? b : a),
      sa: finished ? raw.sa : 0,
      sb: finished ? raw.sb : 0
    };
  }
  return out;
}

export const teamName = i => i === null || i === undefined ? '待定' : db.teams[i]?.name || label(i);
export const teamColor = i => i === null || i === undefined ? '#8a7a5a' : HEX[db.teams[i]?.color] || '#8a7a5a';

export function isPlayable(m) {
  return !!m && !m.finished && !m.stale && m.a !== null && m.b !== null;
}

export function readyMatches() {
  const M = model();
  return DEFS.map(d => M[d.id]).filter(isPlayable);
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
