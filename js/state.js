import { record as recordHistory } from './history.js';

export const KEY = 'soccerbot-v3';
export const OLD_KEY = 'soccerbot-v2';
export const BACKUP_KEY = 'soccerbot-v3-last-good';
export const SAVED_KEY = 'soccerbot-v3-saved-at';
export const DEFAULT_MATCH_SEC = 2 * 60;
export const SEGMENT_COUNT = 4;
export const MAX_POINTS = 999;

// 這些變更會標成還原點，不會被自動精簡。
const CHECKPOINT_TYPES = new Set(['result', 'resultDelete', 'resultRevert', 'groups', 'import', 'restore', 'reset', 'manual']);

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
const TEAM_NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八'];
export const label = i => `${TEAM_NUMERALS[i] ?? i + 1}號隊`;

export const SESSIONS = [
  { id: 'S1', label: '第一階段', matches: ['S1A', 'S1B'] },
  { id: 'S2', label: '第二階段', matches: ['S2A', 'S2B'] },
  { id: 'S3', label: '冠軍賽', matches: ['S3A'] },
  { id: 'S4', label: '娛樂場', matches: ['S4A'] }
];

export const MATCHES = [
  { id: 'S1A', session: 'S1', label: 'A 場' },
  { id: 'S1B', session: 'S1', label: 'B 場' },
  { id: 'S2A', session: 'S2', label: 'A 場' },
  { id: 'S2B', session: 'S2', label: 'B 場' },
  { id: 'S3A', session: 'S3', label: '冠軍賽' },
  { id: 'S4A', session: 'S4', label: '娛樂場' }
];

export const MATCH_IDS = MATCHES.map(match => match.id);
export const MATCH_BY_ID = Object.fromEntries(MATCHES.map(match => [match.id, match]));
export const SESSION_BY_ID = Object.fromEntries(SESSIONS.map(session => [session.id, session]));

const emptyGroup = () => [null, null, null, null];

export function defaultGroups() {
  return {
    S1A: [0, 1, 2, 3],
    S1B: [4, 5, 6, 7],
    S2A: emptyGroup(),
    S2B: emptyGroup(),
    S3A: emptyGroup(),
    S4A: emptyGroup()
  };
}

export function defaultDb() {
  return {
    teams: DEF_COLORS.map((color, i) => ({ name: label(i), color })),
    announcement: 'STEAM 未來工程師特訓營 · 足球機械人挑戰賽',
    matchSec: DEFAULT_MATCH_SEC,
    groups: defaultGroups(),
    results: {},
    drafts: {},
    cameras: { left: null, right: null },
    settings: { bgm: false, sfx: true }
  };
}

function cleanTeam(team, i) {
  const raw = String(team?.name || '').trim();
  const name = (/^[A-H] 隊$/.test(raw) ? label(i) : raw).slice(0, 32) || label(i);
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

export function cleanGroup(value) {
  const slots = emptyGroup();
  if (Array.isArray(value)) {
    for (let i = 0; i < 4; i++) {
      const raw = value[i];
      const team = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
      slots[i] = Number.isInteger(team) && team >= 0 && team < 8 ? team : null;
    }
  }
  return slots;
}

export function groupTeams(id) {
  return cleanGroup(db.groups[id]).filter(Number.isInteger);
}

export function isCompleteGroup(value) {
  const slots = Array.isArray(value) ? value : [];
  if (slots.length !== 4 || slots.some(team => !Number.isInteger(team))) return false;
  return new Set(slots).size === 4;
}

export function sameGroup(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== 4 || b.length !== 4) return false;
  return a.every((team, i) => team === b[i]);
}

function cleanPoints(value) {
  return [0, 1, 2, 3].map(i => Math.max(0, Math.min(MAX_POINTS, Math.round(Number(value?.[i]) || 0))));
}

const cleanSegment = value => Math.max(1, Math.min(99, Number(value) || 1));

function cleanResult(result) {
  if (!result || typeof result !== 'object') return null;
  if (!Array.isArray(result.teams) || result.teams.length !== 4) return null;
  return {
    teams: cleanGroup(result.teams),
    points: cleanPoints(result.points),
    duration: Math.max(0, Number(result.duration) || 0),
    segment: cleanSegment(result.segment),
    finishedAt: Number(result.finishedAt) || Date.now()
  };
}

function cleanDraft(draft, db) {
  if (!draft || typeof draft !== 'object') return null;
  if (!Array.isArray(draft.teams) || draft.teams.length !== 4) return null;
  const total = Math.max(1, Number(draft.total) || db.matchSec);
  const remaining = Math.max(0, Number(draft.remaining ?? total) || 0);
  const running = !!draft.running && Number.isFinite(Number(draft.endAt));
  const segTimes = Array.isArray(draft.segTimes)
    ? draft.segTimes.slice(0, 99).map(value => value === null || value === undefined ? null : Math.max(0, Number(value) || 0))
    : [];
  return {
    teams: cleanGroup(draft.teams),
    points: cleanPoints(draft.points),
    total,
    remaining,
    segment: cleanSegment(draft.segment),
    segTimes,
    started: !!draft.started,
    running,
    endAt: running ? Number(draft.endAt) : null
  };
}

export function newDraft(teams, points = [0, 0, 0, 0]) {
  return {
    teams: [...teams],
    points: [...points],
    total: db.matchSec,
    remaining: db.matchSec,
    segment: 1,
    segTimes: [],
    started: false,
    running: false,
    endAt: null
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

  db.groups = {};
  for (const id of MATCH_IDS) {
    db.groups[id] = cleanGroup(raw?.groups?.[id] ?? base.groups[id]);
  }

  db.results = db.results && typeof db.results === 'object' ? db.results : {};
  for (const id of Object.keys(db.results)) {
    if (!MATCH_BY_ID[id]) { delete db.results[id]; continue; }
    const clean = cleanResult(db.results[id]);
    if (clean) db.results[id] = clean;
    else delete db.results[id];
  }

  db.drafts = db.drafts && typeof db.drafts === 'object' ? db.drafts : {};
  for (const id of Object.keys(db.drafts)) {
    if (!MATCH_BY_ID[id]) { delete db.drafts[id]; continue; }
    const clean = cleanDraft(db.drafts[id], db);
    if (clean && sameGroup(clean.teams, db.groups[id])) db.drafts[id] = clean;
    else delete db.drafts[id];
  }

  db.cameras = {
    left: cleanCam(db.cameras?.left),
    right: cleanCam(db.cameras?.right)
  };

  db.settings = Object.assign({ bgm: false, sfx: true }, db.settings || {});
  db.settings.bgm = !!db.settings.bgm;
  db.settings.sfx = !!db.settings.sfx;
  return db;
}

// 舊版是 19 場 1 對 1 賽程。新賽制只保留隊伍、顏色、攝影機與設定。
export function migrateV2(raw) {
  const base = defaultDb();
  const old = raw && typeof raw === 'object' ? raw : {};
  base.teams = Array.isArray(old.teams) && old.teams.length === 8
    ? old.teams.map(cleanTeam)
    : base.teams;
  base.announcement = String(old.announcement ?? base.announcement).slice(0, 100);
  base.cameras = {
    left: cleanCam(old.cameras?.left),
    right: cleanCam(old.cameras?.right)
  };
  base.settings = Object.assign({ bgm: false, sfx: true }, old.settings || {});
  base.settings.bgm = !!base.settings.bgm;
  base.settings.sfx = !!base.settings.sfx;
  return base;
}

export function migrateAny(raw) {
  if (!raw || typeof raw !== 'object') return defaultDb();
  const looksV2 = !!raw.semi || Object.keys(raw.results || {}).some(id => /^M\d/.test(id));
  return looksV2 ? migrateV2(raw) : migrate(raw);
}

export function loadDb() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return migrate(JSON.parse(raw));
  } catch (error) {
    console.warn('Could not load saved scoreboard data:', error);
  }
  try {
    const old = localStorage.getItem(OLD_KEY);
    if (old) return migrateV2(JSON.parse(old));
  } catch (error) {
    console.warn('Could not migrate old scoreboard data:', error);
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
    case 'resultRevert': return `${action.id} 撤銷結束`;
    case 'draft': return `${action.id} 比分`;
    case 'points': return `${action.id} 比分`;
    case 'timer': return `${action.id} ${({ start: '開始', pause: '暫停', segment: '下一段' })[action.action] || '重設'}`;
    case 'groups': return `${action.session} 分組`;
    case 'teams': return '隊伍名稱／顏色';
    case 'announcement': return '字幕';
    case 'matchSec': return '每段時間';
    case 'settings': return '設定';
    case 'cameras': return '攝影機';
    case 'all':
      if (action.action === 'start') return '兩場開始';
      if (action.action === 'pause') return '兩場暫停';
      return '兩場重設';
    case 'init': return '建立新賽制資料';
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

// 還原舊版本時，進行中的計時器要停住；時間已到 0 的也要補回。
export function neutralizeTimers(next) {
  for (const draft of Object.values(next?.drafts || {})) {
    draft.running = false;
    draft.endAt = null;
    if (!(draft.remaining > 0)) draft.remaining = draft.total || defaultDb().matchSec;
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

const fileStamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function exportDb() {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
  download(`SoccerBot_備份_${fileStamp()}.json`, blob);
}

const mdCell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
const clock = s => {
  const sec = Math.max(0, Math.round(s));
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
};

export function buildMarkdown() {
  const M = model();
  const out = [];
  out.push('# SoccerBot 賽事資料', '');
  out.push(`匯出時間：${new Date().toLocaleString('zh-HK')}`);
  out.push(`每段時間：${clock(db.matchSec)}（每場 ${SEGMENT_COUNT} 段）`, '');

  out.push('## 隊伍', '', '| 編號 | 隊名 | 顏色 |', '| --- | --- | --- |');
  db.teams.forEach((team, i) => {
    const color = PALETTE.find(([key]) => key === team.color)?.[1] || team.color;
    out.push(`| ${i + 1} | ${mdCell(team.name)} | ${color} |`);
  });
  out.push('');

  out.push('## 積分榜', '', '| 名次 | 隊伍 | 第一階段 | 第二階段 | 合計 | 冠軍賽 | 娛樂場 |', '| --- | --- | --- | --- | --- | --- | --- |');
  standings({ includeDrafts: true }).forEach((row, index) => {
    out.push(`| ${index + 1} | ${mdCell(teamName(row.team))}${row.live ? ' *' : ''} | ${row.s1} | ${row.s2} | ${row.total} | ${row.s3 ?? '–'} | ${row.s4 ?? '–'} |`);
  });
  out.push('', '`*` 表示進行中的暫計分數。', '');

  out.push('## 分組', '', '| 場次 | 階段 | 第 1 隊 | 第 2 隊 | 第 3 隊 | 第 4 隊 |', '| --- | --- | --- | --- | --- | --- |');
  for (const def of MATCHES) {
    const teams = M[def.id].slots.map(team => mdCell(teamName(team))).join(' | ');
    out.push(`| ${def.id} · ${def.label} | ${SESSION_BY_ID[def.session].label} | ${teams} |`);
  }
  out.push('');

  out.push('## 比賽記錄', '');
  const recorded = MATCHES.filter(def => db.results[def.id]);
  if (!recorded.length) out.push('尚無比賽記錄。', '');
  for (const def of recorded) {
    const result = db.results[def.id];
    out.push(`### ${def.id} · ${SESSION_BY_ID[def.session].label} · ${def.label}`, '');
    out.push(`- 狀態：${M[def.id].stale ? '需重新核對（分組已改變）' : '正常'}`);
    out.push(`- 用時：${clock(result.duration)}`);
    out.push(`- 段數：第 ${result.segment} 段`, '');
    out.push('| 隊伍 | 分數 |', '| --- | --- |');
    result.teams.forEach((team, i) => out.push(`| ${mdCell(teamName(team))} | ${result.points[i]} |`));
    out.push('');
  }

  out.push('## 進行中的計時', '');
  const live = MATCHES.filter(def => M[def.id].draft && !M[def.id].finished);
  if (!live.length) out.push('目前沒有進行中的場次。', '');
  for (const def of live) {
    const draft = M[def.id].draft;
    const remaining = draft.running && draft.endAt
      ? Math.max(0, Math.ceil((draft.endAt - Date.now()) / 1000))
      : draft.remaining;
    const status = draft.running ? '計時中' : draft.started ? '已暫停' : '未開始';
    out.push(`### ${def.id} · ${SESSION_BY_ID[def.session].label} · ${def.label}`, '');
    out.push(`- 狀態：${status}`);
    out.push(`- 段數：第 ${draft.segment} 段，剩餘 ${clock(remaining)}`, '');
    out.push('| 隊伍 | 分數 |', '| --- | --- |');
    draft.teams.forEach((team, i) => out.push(`| ${mdCell(teamName(team))} | ${draft.points[i]} |`));
    out.push('');
  }
  return out.join('\n');
}

export function exportMarkdown() {
  const blob = new Blob(['\uFEFF' + buildMarkdown()], { type: 'text/markdown;charset=utf-8' });
  download(`SoccerBot_賽事資料_${fileStamp()}.md`, blob);
}

export function importDb(text) {
  const parsed = JSON.parse(text);
  backupDb();
  db = migrateAny(parsed);
  saveDb({ type: 'import', force: true });
  return db;
}

export function resetDb() {
  backupDb();
  db = defaultDb();
  saveDb({ type: 'reset', force: true });
  return db;
}

export function sameTeamSet(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== 4 || b.length !== 4) return false;
  return [...a].sort((x, y) => x - y).join(',') === [...b].sort((x, y) => x - y).join(',');
}

function validResult(id) {
  const result = db.results[id];
  return result && sameGroup(result.teams, db.groups[id]) ? result : null;
}

function validDraft(id) {
  const draft = db.drafts[id];
  return draft && sameGroup(draft.teams, db.groups[id]) ? draft : null;
}

export function matchPoints(id, { includeDrafts = false } = {}) {
  const result = validResult(id);
  if (result) return { teams: result.teams, points: result.points, source: 'result' };
  const draft = includeDrafts ? validDraft(id) : null;
  if (draft) return { teams: draft.teams, points: draft.points, source: 'draft' };
  return null;
}

export function model() {
  const out = {};
  for (const def of MATCHES) {
    const slots = cleanGroup(db.groups[def.id]);
    const teams = slots.filter(Number.isInteger);
    const result = db.results[def.id] || null;
    const finished = !!result && sameGroup(result.teams, slots);
    const stale = !!result && !finished;
    const draft = validDraft(def.id);
    const points = finished
      ? result.points
      : draft
        ? draft.points
        : [0, 0, 0, 0];
    out[def.id] = {
      ...def,
      slots,
      teams,
      complete: isCompleteGroup(slots),
      finished,
      stale,
      result: finished ? result : null,
      draft,
      points,
      duration: finished ? result.duration : 0
    };
  }
  return out;
}

function addPoints(rows, id, score, sessionId) {
  if (!score) return;
  score.teams.forEach((team, i) => {
    const row = rows[team];
    if (!row) return;
    const value = score.points[i] || 0;
    if (sessionId === 'S1') row.s1 += value;
    if (sessionId === 'S2') row.s2 += value;
    if (sessionId === 'S3') row.s3 = (row.s3 ?? 0) + value;
    if (sessionId === 'S4') row.s4 = (row.s4 ?? 0) + value;
    if (sessionId === 'S1' || sessionId === 'S2') {
      row.total += value;
      row.played += 1;
    }
    if (score.source === 'draft') row.live = true;
  });
}

export function standings({ includeDrafts = false } = {}) {
  const rows = db.teams.map((team, i) => ({
    team: i,
    s1: 0,
    s2: 0,
    s3: null,
    s4: null,
    total: 0,
    played: 0,
    live: false
  }));
  for (const session of SESSIONS) {
    for (const id of session.matches) {
      addPoints(rows, id, matchPoints(id, { includeDrafts }), session.id);
    }
  }
  return rows.sort((a, b) => (b.total - a.total) || (a.team - b.team));
}

function orderByPoints(teams, pointsByTeam) {
  return [...teams].sort((a, b) => (pointsByTeam[b] - pointsByTeam[a]) || (a - b));
}

function pointsByTeamForSession(sessionId) {
  const map = {};
  for (const id of SESSION_BY_ID[sessionId].matches) {
    const score = matchPoints(id, { includeDrafts: true });
    const teams = score?.teams || groupTeams(id);
    teams.forEach((team, i) => {
      map[team] = (map[team] || 0) + (score?.points[i] || 0);
    });
  }
  return map;
}

export function autoGroups(sessionId) {
  const def = SESSION_BY_ID[sessionId];
  if (!def) return {};
  if (sessionId === 'S1') {
    return { S1A: [0, 1, 2, 3], S1B: [4, 5, 6, 7] };
  }
  if (sessionId === 'S2') {
    const a = isCompleteGroup(db.groups.S1A) ? cleanGroup(db.groups.S1A) : [0, 1, 2, 3];
    const b = isCompleteGroup(db.groups.S1B) ? cleanGroup(db.groups.S1B) : [4, 5, 6, 7];
    const points = pointsByTeamForSession('S1');
    const orderA = orderByPoints(a, points);
    const orderB = orderByPoints(b, points);
    return {
      S2A: [orderA[0], orderA[3], orderB[1], orderB[2]],
      S2B: [orderA[1], orderA[2], orderB[0], orderB[3]]
    };
  }
  const order = standings({ includeDrafts: true }).map(row => row.team);
  return {
    S3A: order.slice(0, 4),
    S4A: order.slice(4, 8)
  };
}

export function autoGroupWarnings(sessionId) {
  const warnings = [];
  if (sessionId === 'S2') {
    for (const id of ['S1A', 'S1B']) {
      if (!isCompleteGroup(db.groups[id])) {
        warnings.push(`${id} 尚未完成分組，第二階段只能作 provisional 建議。`);
        continue;
      }
      const score = matchPoints(id, { includeDrafts: true });
      const values = score ? score.points : [0, 0, 0, 0];
      if (new Set(values).size !== values.length) warnings.push(`${id} 有同分隊伍，交換名單可能有多種排法，請手動確認。`);
    }
    if (!getSessionFinished('S1')) warnings.push('第一階段尚未全部結束，第二階段名單仍是暫定。');
  }
  if (sessionId === 'S3' || sessionId === 'S4') {
    const sorted = standings({ includeDrafts: true });
    if (sorted[3] && sorted[4] && sorted[3].total === sorted[4].total) {
      warnings.push('第四名與第五名同分，請手動確認冠軍賽／娛樂場名單。');
    }
    if (!getSessionFinished('S2')) warnings.push('第二階段尚未全部結束，冠軍賽／娛樂場名單仍是暫定。');
  }
  return warnings;
}

export function getSessionFinished(sessionId) {
  const def = SESSION_BY_ID[sessionId];
  if (!def) return false;
  const M = model();
  return def.matches.every(id => M[id].finished);
}

export function groupIssues(sessionId, groups = db.groups) {
  const def = SESSION_BY_ID[sessionId];
  const issues = [];
  if (!def) return issues;
  const owners = new Map();
  for (const id of def.matches) {
    const slots = cleanGroup(groups[id]);
    const teams = slots.filter(Number.isInteger);
    if (teams.length !== 4) {
      issues.push({ level: 'error', text: `${id} 需要剛好 4 隊。` });
    }
    const duplicates = teams.filter((team, i) => teams.indexOf(team) !== i);
    if (duplicates.length) {
      issues.push({ level: 'error', text: `${id} 有重複隊伍。` });
    }
    for (const team of teams) {
      if (owners.has(team)) {
        if (owners.get(team) !== id) {
          issues.push({ level: 'error', text: `${teamName(team)} 同時出現在 ${owners.get(team)} 與 ${id}。` });
        }
      } else {
        owners.set(team, id);
      }
    }
  }
  if ((sessionId === 'S1' || sessionId === 'S2') && owners.size !== 8) {
    issues.push({ level: 'warn', text: '兩個場地應使用全部 8 隊，目前不是。' });
  }
  if (sessionId === 'S3' || sessionId === 'S4') {
    const otherId = sessionId === 'S3' ? 'S4' : 'S3';
    const otherTeams = new Set(groupTeams(`${otherId}A`));
    const overlap = [...owners.keys()].filter(team => otherTeams.has(team));
    if (overlap.length) {
      issues.push({ level: 'warn', text: `${overlap.map(teamName).join('、')} 同時在冠軍賽與娛樂場；仍可儲存。` });
    }
  }
  return issues;
}

export function isPlayable(m) {
  return !!m && m.complete && !m.finished;
}

export const teamName = i => (i === null || i === undefined ? '待定' : db.teams[i]?.name || label(i));
export const teamColor = i => (i === null || i === undefined ? '#8a7a5a' : HEX[db.teams[i]?.color] || '#8a7a5a');

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
