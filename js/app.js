import {
  db, model, DEFS, PALETTE, label, teamName, teamColor, KEY,
  isPlayable, readyMatches, saveDb, loadDb, setDb, exportDb, importDb, resetDb,
  backupDb, restoreBackup, hasBackup, lastSavedAt, clone, migrate,
  adoptStored, neutralizeTimers, recordCheckpoint
} from './state.js';
import * as historyStore from './history.js';
import { MatchPane } from './pane.js';
import { initAudio, refreshAudio } from './audio.js';
import {
  initCameras, refreshDevices, fillCameraSelect, findDevice, cameraForSlot
} from './camera.js';
import { createSync } from './sync.js';
import { initKeyboard, KEY_HINTS } from './keyboard.js';

const $ = selector => document.querySelector(selector);
const pad = n => String(n).padStart(2, '0');
const mmss = s => pad(Math.floor(Math.max(0, s) / 60)) + ':' + pad(Math.max(0, s) % 60);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

let session = { mode: null, panes: [], expanded: null };
let sync = null;
let recId = null;
let recDraft = null;
let recDirty = false;

/* ---------- boot ---------- */

async function boot() {
  initAudio();
  initKeyboard(handleKey);
  sync = createSync({
    onAction: applyRemote,
    onReload: () => { setDb(loadDb()); refreshEverything(); }
  });
  window.addEventListener('db-conflict', onDbConflict);
  historyStore.onHistoryChange(scheduleHistory);

  bindStatic();
  renderOverview();
  renderControl();
  updateLastSaved();
  updateMaster();

  try { await initCameras(); } catch {}
  fillAllCameraSelects();
  renderKeyHints();

  try { await navigator.storage?.persist?.(); } catch {}

  routeFromUrl();
  setInterval(appTick, 250);
  setInterval(updateClock, 1000);
  updateClock();
  checkRecovery();

  window.addEventListener('focus', () => refreshAudio(anyRunning()));
  window.addEventListener('blur', () => refreshAudio(false));
  document.addEventListener('cameras-changed', () => {
    fillAllCameraSelects();
    if (!$('#control').classList.contains('hidden')) renderControl();
    session.panes.forEach(pane => {
      if (!pane.stream) pane.setCamera(pane.cameraId || '');
    });
  });
}

function routeFromUrl() {
  const params = new URLSearchParams(location.search);
  const split = params.get('split');
  const match = params.get('match');
  if (split) {
    const ids = split.split(',').map(x => x.trim()).filter(Boolean).slice(0, 2);
    if (ids.length === 2 && openSplit(ids, [], { fromUrl: true })) return;
  }
  if (match) {
    openSingle(match, { fromUrl: true });
  }
}

/* ---------- persistence / sync ---------- */

function anyRunning() {
  return session.panes.some(p => p.cur?.running || p.cur?.pen?.running);
}

function onPaneSave(action) {
  if (saveDb(action) === false) return;
  sync?.broadcast(action);
  afterChange(action);
}

function commit(action, mutate) {
  mutate(db);
  if (saveDb(action) === false) return;
  sync?.broadcast(action);
  afterChange(action);
}

function afterChange(action) {
  updateLastSaved();
  renderOverview();
  updateMaster();
  refreshAudio(anyRunning());
  scheduleHistory();
  if (action?.type === 'settings' || action?.type === 'teams' || action?.type === 'cameras') {
    session.panes.forEach(p => p.render());
    if (!$('#control').classList.contains('hidden')) renderControl();
  }
}

function refreshEverything() {
  updateLastSaved();
  renderOverview();
  if (!$('#control').classList.contains('hidden')) renderControl();
  updateMaster();
  session.panes.forEach(p => p.render());
  scheduleHistory();
}

function onDbConflict() {
  closeSession(false);
  setDb(loadDb());
  $('#matchView').classList.add('hidden');
  $('#overview').classList.remove('hidden');
  window.history.replaceState(null, '', location.pathname);
  refreshEverything();
  alert('另一個視窗有較新的資料，這個視窗已重新載入。\n剛才在這個視窗做的變更沒有儲存，請重新操作一次。');
}

function onRemoteReload() {
  closeSession(false);
  setDb(loadDb());
  $('#matchView').classList.add('hidden');
  $('#overview').classList.remove('hidden');
  window.history.replaceState(null, '', location.pathname);
  refreshEverything();
  alert('另一個視窗還原了版本，這個視窗已重新載入。');
}

function applyRemote(action) {
  if (!action) return;
  if (action.type === 'reload') { onRemoteReload(); return; }
  adoptStored();
  switch (action.type) {
    case 'draft': {
      if (action.draft) db.drafts[action.id] = action.draft;
      else delete db.drafts[action.id];
      break;
    }
    case 'result': {
      db.results[action.id] = action.result;
      delete db.drafts[action.id];
      break;
    }
    case 'resultDelete': {
      delete db.results[action.id];
      break;
    }
    case 'teams': {
      db.teams = action.teams;
      break;
    }
    case 'announcement': {
      db.announcement = action.value;
      break;
    }
    case 'matchSec': {
      db.matchSec = action.value;
      break;
    }
    case 'semi': {
      db.semi = action.semi;
      break;
    }
    case 'settings': {
      db.settings = Object.assign({}, db.settings, action.settings);
      break;
    }
    case 'cameras': {
      db.cameras = action.cameras;
      break;
    }
    case 'all': {
      applyRemoteAll(action);
      break;
    }
    default:
      break;
  }

  saveDb({ remote: true });
  const pane = action.id ? session.panes.find(p => p.id === action.id) : null;
  if (action.type === 'draft') pane?.applyRemoteDraft(action.draft);
  if (action.type === 'result') pane?.applyRemoteResult(action.result);
  if (action.type === 'resultDelete') pane?.applyRemoteResultDelete();

  if (action.type === 'settings' || action.type === 'teams') {
    session.panes.forEach(p => p.render());
  }
  if (action.type === 'cameras') {
    const slot = action.slot;
    if (slot === 'left' || slot === 'right') {
      const index = slot === 'left' ? 0 : 1;
      session.panes.find(p => p.slot === index)?.setCamera(db.cameras[slot]?.deviceId || '');
    }
    fillAllCameraSelects();
  }
  if (action.type === 'cameras' || action.type === 'settings') {
    if (!$('#control').classList.contains('hidden')) renderControl();
  }

  afterChange(action);
}

function applyRemoteAll(action) {
  const at = Number(action.at) || Date.now();
  for (const pane of session.panes) {
    if (action.action === 'start') pane.startAt(at, true);
    if (action.action === 'pause') pane.pauseAt(at, true);
    if (action.action === 'reset') pane.reset(true);
  }
  saveDb({ remote: true });
  updateMaster();
  refreshAudio(anyRunning());
}

/* ---------- overview ---------- */

function card(m) {
  const draft = db.drafts[m.id];
  const ready = m.a !== null && m.b !== null;
  const cls = m.finished ? 'done' : m.stale ? 'stale' : draft ? 'live' : ready ? '' : 'waiting';
  const status = m.finished ? (m.winner === null ? '和局待定' : '已完成') : m.stale ? '需重新核對' : draft ? '進行中' : ready ? '可進行' : '待定';
  const showScore = side => m.finished
    ? (side === 'a' ? m.sa : m.sb)
    : (draft ? (side === 'a' ? draft.sa : draft.sb) : '–');
  const row = (team, side) => `<div class="mrow ${m.finished && m.winner === team && team !== null ? 'win' : ''}">
      <span class="nm"><i class="tdot" style="--c:${teamColor(team)}"></i>${esc(teamName(team))}</span>
      <b>${team === null ? '–' : showScore(side)}</b>
    </div>`;
  const foot = m.finished
    ? `用時 ${mmss(m.r.duration)}　${m.winner === null ? '和局' : '勝出：' + esc(teamName(m.winner))}`
    : (m.optional ? '可選' : '');
  return `<div class="mcard ${cls}" data-id="${m.id}">
    <div class="mhead"><span>${m.id} · ${esc(m.round)}</span><span class="pill">${status}</span></div>
    ${row(m.a, 'a')}${row(m.b, 'b')}
    <div class="mfoot">${foot}</div>
  </div>`;
}

function focusCard(m, kind) {
  const draft = db.drafts[m.id];
  const score = draft ? ` · ${draft.sa} : ${draft.sb}` : '';
  return `<div class="focusCard ${kind}" data-id="${m.id}">
    <div class="lbl">${kind === 'now' ? '● 現正比賽' : '下一場'} · ${m.id}</div>
    <div class="big">${esc(teamName(m.a))} vs ${esc(teamName(m.b))}</div>
    <div class="sub">${esc(m.round)}${score}</div>
  </div>`;
}

function focusEmpty(text) {
  return `<div class="focusCard empty"><div class="lbl">${esc(text)}</div></div>`;
}

function renderFocus(M) {
  const ids = DEFS.map(d => d.id);
  const live = ids.filter(id => db.drafts[id] && isPlayable(M[id])).slice(0, 2);
  const next = ids.find(id => isPlayable(M[id]) && !live.includes(id));
  let html = live.map(id => focusCard(M[id], 'now')).join('');
  if (live.length < 2 && next) html += focusCard(M[next], 'next');
  if (!html) {
    const allDone = ids.every(id => M[id].finished || M[id].optional);
    html = focusEmpty(allDone ? '全部比賽已完成' : '等待上一場結果');
  }
  $('#focus').innerHTML = html;
}

function renderOverview() {
  const M = model();
  const cols = [
    ['第一輪', ['M01', 'M02', 'M03', 'M04']],
    ['第二輪', ['M05', 'M06', 'M07', 'M08']],
    ['第三輪', ['M09', 'M10', 'M11', 'M12']],
    ['復活賽 · 四強', ['M13', 'M14', 'M15', 'M16', 'M17']],
    ['決賽 · 季軍', ['M18', 'M19']]
  ];
  $('#board').innerHTML = cols.map(([title, ids]) =>
    `<div class="col"><h2>${esc(title)}</h2>${ids.map(id => card(M[id])).join('')}</div>`
  ).join('');
  $('#champion').innerHTML = M.M18.winner !== null
    ? `<span class="champ">🏆 冠軍：${esc(teamName(M.M18.winner))}</span>`
    : '';
  $('#progress').textContent = `已完成 ${DEFS.filter(d => M[d.id].finished).length} / ${DEFS.length}`;
  $('#drawSemiBtn').disabled = !(M.M09.winner !== null && M.M13.winner !== null && M.M14.winner !== null && M.M15.winner !== null);
  $('#splitBtn').disabled = readyMatches().length < 2;
  $('#announceBar').textContent = db.announcement;
  renderFocus(M);
}

/* ---------- session / panes ---------- */

function makePane(slot, id, isSplit, cameraId = null) {
  return new MatchPane({
    slot,
    id,
    isSplit,
    cameraId,
    onSave: onPaneSave,
    onExpand: toggleExpand,
    onBack: backToOverview,
    onSplit: () => openSetup(id),
    onWindow: openMatchWindow,
    onCelebrate: celebrate
  });
}

function openSingle(id, { fromUrl = false } = {}) {
  const m = model()[id];
  if (!m || m.a === null || m.b === null) return false;
  closeSession(true);
  hideWin();

  session = { mode: 'single', panes: [], expanded: null };
  const view = $('#matchView');
  view.classList.remove('hidden', 'split', 'expanded');
  view.classList.add('single');
  $('#panes').innerHTML = '';
  $('#masterBar').classList.add('hidden');
  $('#overview').classList.add('hidden');

  const pane = makePane(0, id, false);
  session.panes = [pane];
  $('#panes').append(pane.el);
  pane.render();
  if (pane.cur?.done) pane.showResults();
  updateMaster();
  refreshAudio(anyRunning());

  if (!fromUrl) history.replaceState(null, '', `?match=${encodeURIComponent(id)}`);
  return true;
}

function openSplit(ids, camIds = [], { fromUrl = false } = {}) {
  if (!Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1]) return false;
  const M = model();
  if (!ids.every(id => M[id] && isPlayable(M[id]))) return false;

  const leftDevice = (camIds[0] && findDevice(camIds[0])) || cameraForSlot('left', 'right');
  let rightDevice = (camIds[1] && findDevice(camIds[1]))
    || cameraForSlot('right', 'left', leftDevice?.deviceId ? [leftDevice.deviceId] : []);
  if (leftDevice && rightDevice && leftDevice.deviceId === rightDevice.deviceId) {
    rightDevice = cameraForSlot('right', 'left', [leftDevice.deviceId]);
  }
  const resolvedCams = [leftDevice?.deviceId || '', rightDevice?.deviceId || ''];

  closeSession(true);
  hideWin();
  session = { mode: 'split', panes: [], expanded: null };
  const view = $('#matchView');
  view.classList.remove('hidden', 'single', 'expanded');
  view.classList.add('split');
  $('#panes').innerHTML = '';
  $('#overview').classList.add('hidden');
  $('#masterBar').classList.remove('hidden');

  ids.forEach((id, slot) => {
    const pane = makePane(slot, id, true, resolvedCams[slot] || null);
    session.panes.push(pane);
    $('#panes').append(pane.el);
  });
  session.panes.forEach(p => p.render());
  updateMaster();
  refreshAudio(false);

  if (!fromUrl) history.replaceState(null, '', `?split=${ids.map(encodeURIComponent).join(',')}`);
  return true;
}

function closeSession(pause = true) {
  if (!session.panes.length) return;
  if (pause) {
    const at = Date.now();
    const wasRunning = session.panes.some(p => p.cur?.running || p.cur?.pen?.running);
    session.panes.forEach(p => {
      if (p.cur?.running || p.cur?.pen?.running) p.pauseAt(at, false);
    });
    if (wasRunning) sync?.broadcast({ type: 'all', action: 'pause', at });
    saveDb();
  }
  session.panes.forEach(p => p.destroy());
  session = { mode: null, panes: [], expanded: null };
  $('#panes').innerHTML = '';
  $('#matchView').classList.add('hidden');
  $('#matchView').classList.remove('single', 'split', 'expanded');
  $('#masterBar').classList.add('hidden');
  refreshAudio(false);
}

function backToOverview() {
  closeSession(true);
  hideWin();
  $('#overview').classList.remove('hidden');
  renderOverview();
  history.replaceState(null, '', location.pathname);
}

function openMatchWindow(id) {
  const url = new URL(location.href);
  url.search = `?match=${encodeURIComponent(id)}`;
  window.open(url.toString(), '_blank', 'width=1280,height=800');
}

function toggleExpand(slot) {
  if (session.mode !== 'split') {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
    return;
  }
  const next = session.expanded === slot ? null : slot;
  session.expanded = next;
  const view = $('#matchView');
  view.classList.toggle('expanded', next !== null);
  session.panes.forEach(p => p.setExpanded(p.slot === next));
  updateMaster();
}

function celebrate(pane, text, color, fireworks) {
  if (session.mode === 'single' && fireworks) showWin(text, color, true);
}

/* ---------- split setup ---------- */

function openSetup(preselect = null) {
  const ready = readyMatches();
  if (ready.length < 2) {
    alert('至少需要兩場可進行的比賽才能使用並行模式。');
    return;
  }
  const left = ready.find(m => m.id === preselect) || ready[0];
  const right = ready.find(m => m.id !== left.id) || ready[1];

  fillMatchSelect($('#splitMatchL'), ready, left.id);
  fillMatchSelect($('#splitMatchR'), ready, right.id);
  fillCameraSelect($('#splitCamL'), db.cameras.left?.deviceId || '');
  fillCameraSelect($('#splitCamR'), db.cameras.right?.deviceId || '');
  validateSplit();
  $('#splitSetup').classList.remove('hidden');
}

function fillMatchSelect(select, matches, selectedId) {
  if (!select) return;
  select.innerHTML = '';
  for (const m of matches) {
    select.add(new Option(`${m.id} · ${m.round} — ${teamName(m.a)} vs ${teamName(m.b)}`, m.id));
  }
  select.value = selectedId || matches[0]?.id || '';
}

function validateSplit() {
  const l = $('#splitMatchL').value;
  const r = $('#splitMatchR').value;
  const cl = $('#splitCamL').value;
  const cr = $('#splitCamR').value;
  const ready = readyMatches();
  const validMatches = l && r && l !== r && ready.some(m => m.id === l) && ready.some(m => m.id === r);
  const sameCam = cl && cr && cl === cr;
  let message = '';
  if (!validMatches) message = '請選擇兩場不同的可進行比賽。';
  else if (sameCam) message = '左右場不能使用同一部攝影機。';
  else message = '兩場比賽會共用同一份賽果資料。';
  $('#splitMsg').textContent = message;
  $('#splitMsg').classList.toggle('warn', !validMatches || sameCam);
  $('#startSplit').disabled = !validMatches || !!sameCam;
}

function startSplitFromSetup() {
  const l = $('#splitMatchL').value;
  const r = $('#splitMatchR').value;
  const cl = $('#splitCamL').value;
  const cr = $('#splitCamR').value;
  if (l === r) return;

  const leftDevice = findDevice(cl);
  const rightDevice = findDevice(cr);
  db.cameras.left = leftDevice ? { deviceId: leftDevice.deviceId, label: leftDevice.label } : null;
  db.cameras.right = rightDevice ? { deviceId: rightDevice.deviceId, label: rightDevice.label } : null;
  saveDb({ type: 'cameras' });
  sync?.broadcast({ type: 'cameras', cameras: clone(db.cameras), slot: null });
  fillAllCameraSelects();
  afterChange({ type: 'cameras' });

  $('#splitSetup').classList.add('hidden');
  openSplit([l, r], [cl, cr]);
}

/* ---------- camera selects ---------- */

function fillAllCameraSelects() {
  fillCameraSelect($('#camLeft'), db.cameras.left?.deviceId || '');
  fillCameraSelect($('#camRight'), db.cameras.right?.deviceId || '');
  fillCameraSelect($('#splitCamL'), db.cameras.left?.deviceId || '');
  fillCameraSelect($('#splitCamR'), db.cameras.right?.deviceId || '');
  if (!$('#splitSetup').classList.contains('hidden')) validateSplit();
}

function onSlotCameraChange(slot, deviceId) {
  const device = findDevice(deviceId);
  db.cameras[slot] = device ? { deviceId: device.deviceId, label: device.label } : null;
  saveDb({ type: 'cameras' });
  sync?.broadcast({ type: 'cameras', cameras: clone(db.cameras), slot });
  const index = slot === 'left' ? 0 : 1;
  session.panes.find(p => p.slot === index)?.setCamera(device?.deviceId || '');
  fillAllCameraSelects();
  afterChange({ type: 'cameras' });
}

/* ---------- master bar ---------- */

function startAll() {
  const at = Date.now();
  session.panes.forEach(p => p.startAt(at, false));
  sync?.broadcast({ type: 'all', action: 'start', at });
  updateMaster();
  refreshAudio(anyRunning());
}

function pauseAll() {
  const at = Date.now();
  session.panes.forEach(p => p.pauseAt(at, false));
  sync?.broadcast({ type: 'all', action: 'pause', at });
  updateMaster();
  refreshAudio(anyRunning());
}

function resetAllTimers() {
  const at = Date.now();
  session.panes.forEach(p => p.reset(false));
  sync?.broadcast({ type: 'all', action: 'reset', at });
  updateMaster();
}

function masterToggle() {
  if (!session.panes.length) return;
  if (anyRunning()) pauseAll();
  else startAll();
}

function updateMaster() {
  const bar = $('#masterBar');
  if (!bar) return;
  if (session.mode !== 'split') {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  const running = anyRunning();
  $('#masterToggle').textContent = running ? '暫停兩場' : '開始兩場';
  $('#masterStatus').textContent = session.panes
    .map(p => `${p.id}${p.cur?.running || p.cur?.pen?.running ? ' ▶' : ''}`)
    .join(' · ');
  $('#bgmQuick').textContent = db.settings.bgm ? 'BGM 開' : 'BGM 關';
  $('#bgmQuick').classList.toggle('active', db.settings.bgm);
}

/* ---------- keyboard ---------- */

function handleKey(command) {
  if (!session.panes.length) return false;
  if (command.action === 'toggleAll') {
    masterToggle();
    return true;
  }
  const pane = session.panes.find(p => p.slot === command.slot);
  if (!pane) return false;
  if (command.action === 'toggle') pane.toggle();
  if (command.action === 'score') pane.addPoint(command.side, command.delta);
  if (command.action === 'win' && pane.cur && !pane.cur.done) {
    pane.finish('win', pane.teamAtSide(command.side));
  }
  updateMaster();
  refreshAudio(anyRunning());
  return true;
}

/* ---------- tick ---------- */

function appTick() {
  const now = Date.now();
  session.panes.forEach(p => p.tick(now));
  refreshAudio(anyRunning());
  updateMaster();
}

function updateClock() {
  const text = new Date().toLocaleTimeString('zh-HK', { hour: '2-digit', minute: '2-digit' });
  session.panes.forEach(p => p.updateClock(text));
}

/* ---------- records ---------- */

const recEl = () => $('#records');

function showRecords(id) {
  recId = id || null;
  recDraft = recId ? clone(db.results[recId]) : null;
  recDirty = false;
  recEl().classList.remove('hidden');
  renderRecords();
}

function closeRecords() {
  recEl().classList.add('hidden');
  recId = null;
  recDraft = null;
  renderOverview();
}

function renderRecords() {
  if (recId && db.results[recId] && recDraft) {
    $('#recList').classList.add('hidden');
    $('#recDetail').classList.remove('hidden');
    renderRecordDetail();
    return;
  }
  recId = null;
  recDraft = null;
  $('#recDetail').classList.add('hidden');
  $('#recList').classList.remove('hidden');
  renderRecordList();
}

function renderRecordList() {
  const M = model();
  const ids = DEFS.map(d => d.id).filter(id => db.results[id]);
  const rows = ids.map(id => {
    const r = db.results[id];
    const m = M[id];
    return `<tr data-rid="${id}"><td>${id}</td><td>${esc(m.round)}</td>
      <td style="color:${teamColor(r.a)}">${esc(teamName(r.a))}</td>
      <td class="num">${r.sa} : ${r.sb}</td>
      <td style="color:${teamColor(r.b)}">${esc(teamName(r.b))}</td>
      <td style="color:${r.winner === null ? '#ffc83d' : teamColor(r.winner)}">${esc(r.winner === null ? '和局' : teamName(r.winner))}</td>
      <td>${mmss(r.duration)}</td><td>${(r.events || []).length}</td>
      <td>${m.stale ? '<span class="pill">需重新核對</span>' : '<span class="pill">正常</span>'}</td></tr>`;
  }).join('');
  $('#recList').innerHTML = ids.length
    ? `<table class="tbl"><thead><tr><th>場次</th><th>階段</th><th>隊伍</th><th>比分</th><th>隊伍</th><th>勝方</th><th>用時</th><th>得分次數</th><th>狀態</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="hint">尚無比賽記錄。</p>';
}

function collectRecord() {
  const d = recDraft;
  d.sa = Math.max(0, parseInt($('#recSa').value, 10) || 0);
  d.sb = Math.max(0, parseInt($('#recSb').value, 10) || 0);
  const w = $('#recWin').value;
  d.winner = w === 'a' ? d.a : w === 'b' ? d.b : null;
  d.draw = d.winner === null;
  d.duration = parseTime($('#recDur').value) ?? d.duration;
  (d.events || []).forEach((event, i) => {
    event.t = parseTime($(`.ev-t[data-i="${i}"]`).value) ?? event.t;
    event.team = Number($(`.ev-team[data-i="${i}"]`).value);
    event.delta = Number($(`.ev-d[data-i="${i}"]`).value);
  });
}

function parseTime(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (text.includes(':')) {
    const [minutes, seconds] = text.split(':');
    return (+minutes.replace(/\D/g, '') || 0) * 60 + (+seconds.replace(/\D/g, '') || 0);
  }
  const digits = text.replace(/\D/g, '');
  return digits ? (+digits.slice(0, -2) || 0) * 60 + (+digits.slice(-2) || 0) : null;
}

function expectedWinner(d) {
  return d.sa > d.sb ? d.a : d.sb > d.sa ? d.b : null;
}

function updateWarn() {
  const expected = expectedWinner(recDraft);
  $('#recWarn').textContent = recDraft.winner === expected
    ? ''
    : `⚠ 按比分應由「${recDraft.winner === null ? '和局' : expected === null ? '和局' : teamName(expected)}」勝出，但勝方設為「${recDraft.winner === null ? '和局' : teamName(recDraft.winner)}」`;
}

function renderRecordDetail() {
  const d = recDraft;
  const m = model()[recId];
  const winVal = d.winner === null ? 'draw' : d.winner === d.a ? 'a' : 'b';
  const opt = (value, text) => `<option value="${value}" ${winVal === value ? 'selected' : ''}>${esc(text)}</option>`;
  const rows = (d.events || []).map((event, i) => `<tr>
      <td><input class="ev-t" data-i="${i}" value="${mmss(event.t)}" style="width:80px"></td>
      <td><select class="ev-team" data-i="${i}">${[d.a, d.b].map(t => `<option value="${t}" ${t === event.team ? 'selected' : ''}>${esc(teamName(t))}</option>`).join('')}</select></td>
      <td><select class="ev-d" data-i="${i}"><option value="1" ${event.delta > 0 && event.delta !== 3 ? 'selected' : ''}>+1</option><option value="3" ${event.delta === 3 ? 'selected' : ''}>+3</option><option value="-1" ${event.delta < 0 ? 'selected' : ''}>-1</option></select></td>
      <td class="num">${event.sa === undefined ? '–' : event.sa + ' : ' + event.sb}</td>
      <td><button class="ev-del" data-i="${i}">刪除</button></td>
    </tr>`).join('') || '<tr><td colspan="5" class="hint">沒有得分紀錄</td></tr>';

  $('#recDetail').innerHTML = `
    <div class="row"><button id="recBack">← 記錄列表</button><b>${recId} · ${esc(m.round)}</b></div>
    ${m.stale ? '<div class="warn">此場的對戰隊伍因前面賽果改變而不同，記錄已保留，請核對。</div>' : ''}
    <div class="recForm">
      <span>隊伍</span><span><b style="color:${teamColor(d.a)}">${esc(teamName(d.a))}</b> vs <b style="color:${teamColor(d.b)}">${esc(teamName(d.b))}</b></span>
      <span>比分</span><span class="row"><input id="recSa" type="number" min="0" value="${d.sa}" style="width:80px"> : <input id="recSb" type="number" min="0" value="${d.sb}" style="width:80px"></span>
      <span>勝方</span><select id="recWin">${opt('a', teamName(d.a))}${opt('b', teamName(d.b))}${opt('draw', '和局')}</select>
      <span>用時</span><span class="row"><input id="recDur" value="${mmss(d.duration)}" style="width:100px"> <span class="hint">分:秒</span></span>
      <span>結束方式</span><span>${d.endedBy === 'time' ? '時間到' : d.endedBy === 'penalty' ? '十二碼' : '裁判按下勝出'}</span>
    </div>
    <div id="recWarn" class="warn"></div>
    <h3>得分紀錄</h3>
    <table class="tbl"><thead><tr><th>時間</th><th>隊伍</th><th>加減</th><th>當時比分</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    <div class="row" style="margin-top:10px"><button id="recAddEv">+ 新增得分</button></div>
    <div class="row" style="margin-top:16px"><button id="recSave" class="primary">儲存變更</button><span id="recMsg"></span></div>
    <div class="danger"><div class="row"><b>危險操作</b></div><div class="hint">刪除後無法復原，之後場次可能受影響。</div><div class="row"><button id="recDel">刪除此記錄</button></div></div>`;
  updateWarn();
  setRecMsg(recDirty ? 'dirty' : '');
}

function setRecMsg(state) {
  const el = $('#recMsg');
  el.className = state;
  el.textContent = state === 'dirty' ? '● 尚未儲存' : state === 'saved' ? '已儲存' : '';
}

function saveRecord() {
  collectRecord();
  const expected = expectedWinner(recDraft);
  if (recDraft.winner !== expected && !confirm(`分數與勝方不符（按比分應由「${expected === null ? '和局' : teamName(expected)}」勝出），仍要儲存？`)) return;
  recDraft.events.sort((a, b) => a.t - b.t);
  const result = clone(recDraft);
  commit({ type: 'result', id: recId, result }, () => { db.results[recId] = result; });
  recDraft = clone(result);
  recDirty = false;
  renderRecordDetail();
  setRecMsg('saved');
  renderOverview();
}

function deleteRecord() {
  if (!confirm(`確定刪除 ${recId} 的比賽記錄？之後場次可能受影響。`)) return;
  if (!confirm('最後確認：此記錄會被永久刪除。')) return;
  backupDb();
  commit({ type: 'resultDelete', id: recId }, () => { delete db.results[recId]; });
  recId = null;
  recDraft = null;
  renderOverview();
  renderRecords();
}

/* ---------- control panel ---------- */

function renderControl() {
  if (!$('#control')) return;
  $('#teamsEdit').innerHTML = db.teams.map((team, i) => `<div class="trow">
    <span>${String.fromCharCode(65 + i)}</span>
    <input data-tn="${i}" value="${esc(team.name)}" maxlength="32">
    <select data-tc="${i}">${PALETTE.map(([key, name]) => `<option value="${key}" ${key === team.color ? 'selected' : ''}>${name}</option>`).join('')}</select>
  </div>`).join('');
  $('#annInput').value = db.announcement;
  $('#minIn').value = Math.floor(db.matchSec / 60);
  $('#secIn').value = db.matchSec % 60;
  fillCameraSelect($('#camLeft'), db.cameras.left?.deviceId || '');
  fillCameraSelect($('#camRight'), db.cameras.right?.deviceId || '');
  $('#bgmToggle').checked = db.settings.bgm;
  $('#sfxToggle').checked = db.settings.sfx;
  $('#keyHintsToggle').checked = db.settings.showKeys;
  renderKeyHints();
  $('#restoreBackupBtn').disabled = !hasBackup();
  updateLastSaved();
  renderHistory();
}

function renderKeyHints() {
  $('#keyHints').innerHTML = `<div>左場：${esc(KEY_HINTS[0])}</div><div>右場：${esc(KEY_HINTS[1])}</div><div>Space：開始／暫停兩場</div><div>十二碼：時間到和局時自動出現，Q/P（或 Space）每球開始 5 秒</div>`;
}

function updateLastSaved() {
  const el = $('#lastSaved');
  if (!el) return;
  const raw = lastSavedAt();
  el.textContent = raw
    ? `最後儲存：${new Date(raw).toLocaleString('zh-HK')}`
    : '尚未儲存';
}

/* ---------- version history ---------- */

let historyRows = [];
let historyTimer = null;
let recoverId = null;

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

const formatBytes = bytes => bytes < 1024
  ? `${bytes} B`
  : bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(0)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const formatWhen = t => new Date(t).toLocaleString('zh-HK', {
  month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
});

function scheduleHistory() {
  clearTimeout(historyTimer);
  historyTimer = setTimeout(() => {
    if (!$('#control').classList.contains('hidden')) renderHistory();
  }, 250);
}

async function renderHistory() {
  const listEl = $('#histList');
  const statsEl = $('#histStats');
  if (!listEl || !statsEl) return;
  if (!historyStore.isAvailable()) {
    statsEl.textContent = '此瀏覽器無法使用版本記錄。';
    listEl.innerHTML = '';
    return;
  }
  const rows = await historyStore.list();
  historyRows = rows;
  const bytes = rows.reduce((sum, row) => sum + (row.bytes || 0), 0);
  statsEl.textContent = rows.length
    ? `共 ${rows.length} 個版本 · 約 ${formatBytes(bytes)} · 保存在此瀏覽器，關閉頁面後仍在`
    : '尚未有版本記錄；之後每次計分、開始／暫停、匯入或重設都會自動記錄。';
  const undo = $('#histUndo');
  if (undo) undo.disabled = rows.length < 2;
  if (!rows.length) {
    listEl.innerHTML = '<p class="hint" style="padding:10px 12px">尚無記錄。</p>';
    return;
  }
  const shown = rows.slice(0, 120);
  listEl.innerHTML = `<table class="tbl histTable">
    <thead><tr><th>時間</th><th>變更</th><th>進度</th><th></th></tr></thead>
    <tbody>${shown.map((row, i) => `<tr class="${i === 0 ? 'isNow' : ''}">
      <td class="hTime">${formatWhen(row.t)}</td>
      <td class="hLabel">${esc(row.label)}${i === 0 ? ' <span class="pill now">目前</span>' : ''}${row.checkpoint ? ' <span class="pill">還原點</span>' : ''}</td>
      <td class="num">${row.n} / ${DEFS.length}</td>
      <td><button class="hbtn" data-hrestore="${row.id}" ${i === 0 ? 'disabled' : ''}>還原</button></td>
    </tr>`).join('')}</tbody>
  </table>${rows.length > shown.length ? `<p class="hint" style="padding:8px 12px">只顯示最近 ${shown.length} 個版本。</p>` : ''}`;
}

function countChanged(current, next) {
  let count = 0;
  for (const [id, result] of Object.entries(current || {})) {
    const other = next?.[id];
    if (!other || other.a !== result.a || other.b !== result.b
      || other.sa !== result.sa || other.sb !== result.sb || other.winner !== result.winner) count++;
  }
  return count;
}

function closeToOverview() {
  $('#matchView').classList.add('hidden');
  $('#overview').classList.remove('hidden');
  window.history.replaceState(null, '', location.pathname);
  $('#recoverBar').classList.add('hidden');
}

async function restoreHistory(id) {
  if (!id) return;
  const raw = await historyStore.read(id);
  if (!raw) {
    alert('找不到這個版本的內容。');
    return;
  }
  let target;
  try {
    target = neutralizeTimers(migrate(JSON.parse(raw)));
  } catch {
    alert('這個版本無法讀取。');
    return;
  }

  const rows = await historyStore.list();
  const row = rows.find(entry => entry.id === id);
  const when = row ? formatWhen(row.t) : '舊版本';
  const label = row ? row.label : '版本';
  const nowCount = Object.keys(db.results).length;
  const thenCount = Object.keys(target.results).length;
  const affected = countChanged(db.results, target.results);
  const lines = [
    `還原到 ${when}「${label}」？`,
    '',
    `該版本有 ${thenCount} 場賽果，目前有 ${nowCount} 場。`
  ];
  if (affected) lines.push(`還原後，之後的 ${affected} 場賽果會被標記為需重新核對。`);
  lines.push('', '目前的資料會先存到「上次備份」，進行中的計時器會暫停。');
  if (!confirm(lines.join('\n'))) return;

  closeSession(true);
  hideWin();
  backupDb();
  setDb(target);
  const note = label.startsWith('還原') ? `還原到 ${when}` : `還原 ${when}「${label}」`;
  saveDb({ type: 'restore', force: true, note });
  sync?.broadcast({ type: 'reload' });
  closeToOverview();
  refreshEverything();
  renderHistory();
  alert('已還原。');
}

function downloadJson(name, value) {
  const blob = new Blob([JSON.stringify(value)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function exportHistory() {
  const bundle = await historyStore.exportAll(clone(db));
  if (!bundle.commits.length && !bundle.current) {
    alert('目前還沒有版本記錄可以匯出。');
    return;
  }
  downloadJson(`SoccerBot_歷史_${stamp()}.json`, bundle);
  alert(`已匯出 ${bundle.commits.length} 個版本。`);
}

const isHistoryBundle = parsed => !!parsed && parsed.format === historyStore.FORMAT;

async function importHistory(bundle) {
  const commits = (Array.isArray(bundle.commits) ? bundle.commits : [])
    .filter(entry => entry && entry.db && typeof entry.db === 'object');
  if (!confirm(`這是含版本記錄的備份（${commits.length} 個版本）。\n\n匯入會取代目前資料，並把這些版本加入版本記錄。確定？`)) return;

  closeSession(true);
  hideWin();
  backupDb();
  const added = await historyStore.importAll(commits);
  const source = bundle.current && typeof bundle.current === 'object'
    ? bundle.current
    : commits[0]?.db || {};
  setDb(neutralizeTimers(migrate(source)));
  saveDb({ type: 'import', force: true, note: `匯入歷史備份（${added} 個版本）` });
  closeToOverview();
  refreshEverything();
  renderHistory();
  alert(`匯入完成，已加入 ${added} 個版本。`);
}

async function checkRecovery() {
  const bar = $('#recoverBar');
  if (!bar) return;
  let hasCurrent = false;
  try { hasCurrent = !!localStorage.getItem(KEY); } catch {}
  if (hasCurrent) return;
  const rows = await historyStore.list();
  if (!rows.length) return;
  const newest = rows[0];
  recoverId = newest.id;
  $('#recoverText').textContent = `找不到目前的資料，但在此瀏覽器找到 ${rows.length} 個版本（最新：${formatWhen(newest.t)}「${newest.label}」· ${newest.n} 場賽果）。`;
  bar.classList.remove('hidden');
}

function setMatchTime() {
  const minutes = Math.min(99, Math.max(0, +$('#minIn').value || 0));
  const seconds = Math.min(59, Math.max(0, +$('#secIn').value || 0));
  const value = Math.max(1, minutes * 60 + seconds);
  commit({ type: 'matchSec', value }, () => { db.matchSec = value; });
}

/* ---------- global win effect ---------- */

const winLayer = () => $('#winLayer');
const winCanvas = () => $('#fx');
let particles = [];
let fwEnd = 0;
let fwTimer = null;
let rafId = null;
let bannerTimeout = null;

function hideWin() {
  winLayer().classList.add('hidden');
  particles = [];
  clearInterval(fwTimer);
  clearTimeout(bannerTimeout);
}

function showWin(text, color, fireworks) {
  const layer = winLayer();
  const canvas = winCanvas();
  const ctx = canvas.getContext('2d');
  $('#winText').textContent = text;
  layer.style.setProperty('--c', color);
  layer.classList.toggle('draw', !fireworks);
  layer.classList.remove('hidden');
  clearInterval(fwTimer);
  clearTimeout(bannerTimeout);
  particles = [];
  canvas.width = innerWidth;
  canvas.height = innerHeight;

  if (fireworks) {
    fwEnd = Date.now() + 5000;
    burst(innerWidth / 2, innerHeight / 2, color);
    fwTimer = setInterval(() => {
      if (Date.now() > fwEnd) { clearInterval(fwTimer); return; }
      burst(Math.random() * innerWidth, Math.random() * innerHeight * 0.7, color);
    }, 400);
    if (!rafId) rafId = requestAnimationFrame(() => frame(ctx, canvas));
  }
  bannerTimeout = setTimeout(() => layer.classList.add('hidden'), 4000);
}

function burst(x, y, color) {
  for (let i = 0; i < 70; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 2 + Math.random() * 5;
    particles.push({
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 1,
      decay: 0.012 + Math.random() * 0.012,
      color: Math.random() < 0.2 ? '#fff' : color,
      r: 1.5 + Math.random() * 2
    });
  }
}

function frame(ctx, canvas) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  particles.forEach(p => {
    p.vx *= 0.99;
    p.vy += 0.06;
    p.x += p.vx;
    p.y += p.vy;
    p.life -= p.decay;
  });
  particles = particles.filter(p => p.life > 0);
  particles.forEach(p => {
    ctx.globalAlpha = Math.max(p.life, 0);
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.globalAlpha = 1;
  if (particles.length || Date.now() < fwEnd) rafId = requestAnimationFrame(() => frame(ctx, canvas));
  else rafId = null;
}

/* ---------- events ---------- */

function bindStatic() {
  $('#board').addEventListener('click', event => {
    const cardEl = event.target.closest('.mcard');
    if (!cardEl || cardEl.classList.contains('waiting')) return;
    if (cardEl.classList.contains('stale')) { showRecords(cardEl.dataset.id); return; }
    openSingle(cardEl.dataset.id);
  });

  $('#focus').addEventListener('click', event => {
    const cardEl = event.target.closest('.focusCard[data-id]');
    if (cardEl) openSingle(cardEl.dataset.id);
  });

  $('#splitBtn').onclick = () => openSetup();
  $('#drawSemiBtn').onclick = drawSemi;
  $('#recordsBtn').onclick = () => showRecords(null);
  $('#openControl').onclick = () => { renderControl(); $('#control').classList.remove('hidden'); };
  $('#closeControl').onclick = () => $('#control').classList.add('hidden');
  $('#closeSplit').onclick = () => $('#splitSetup').classList.add('hidden');
  $('#startSplit').onclick = startSplitFromSetup;
  $('#splitMatchL').onchange = validateSplit;
  $('#splitMatchR').onchange = validateSplit;
  $('#splitCamL').onchange = validateSplit;
  $('#splitCamR').onchange = validateSplit;

  $('#masterToggle').onclick = masterToggle;
  $('#masterReset').onclick = resetAllTimers;
  $('#backBtn').onclick = backToOverview;
  $('#bgmQuick').onclick = () => {
    commit({ type: 'settings', settings: { bgm: !db.settings.bgm } }, () => {
      db.settings.bgm = !db.settings.bgm;
    });
    refreshAudio(anyRunning());
  };

  $('#teamsEdit').addEventListener('change', event => {
    const input = event.target;
    const nameIndex = input.dataset.tn;
    const colorIndex = input.dataset.tc;
    if (nameIndex !== undefined) {
      const i = Number(nameIndex);
      db.teams[i].name = input.value.trim() || label(i);
      saveDb({ type: 'teams' });
      sync?.broadcast({ type: 'teams', teams: clone(db.teams) });
      afterChange({ type: 'teams' });
    }
    if (colorIndex !== undefined) {
      db.teams[Number(colorIndex)].color = input.value;
      saveDb({ type: 'teams' });
      sync?.broadcast({ type: 'teams', teams: clone(db.teams) });
      afterChange({ type: 'teams' });
    }
  });

  $('#annInput').addEventListener('change', event => {
    const value = event.target.value.slice(0, 100);
    commit({ type: 'announcement', value }, () => { db.announcement = value; });
  });
  $('#minIn').addEventListener('change', setMatchTime);
  $('#secIn').addEventListener('change', setMatchTime);
  $('#camLeft').addEventListener('change', event => onSlotCameraChange('left', event.target.value));
  $('#camRight').addEventListener('change', event => onSlotCameraChange('right', event.target.value));
  $('#camRescan').onclick = async () => {
    await refreshDevices();
    fillAllCameraSelects();
    renderControl();
  };

  $('#bgmToggle').addEventListener('change', event => {
    const value = event.target.checked;
    commit({ type: 'settings', settings: { bgm: value } }, () => { db.settings.bgm = value; });
    refreshAudio(anyRunning());
  });
  $('#sfxToggle').addEventListener('change', event => {
    const value = event.target.checked;
    commit({ type: 'settings', settings: { sfx: value } }, () => { db.settings.sfx = value; });
  });
  $('#keyHintsToggle').addEventListener('change', event => {
    const value = event.target.checked;
    commit({ type: 'settings', settings: { showKeys: value } }, () => { db.settings.showKeys = value; });
  });

  $('#exportBtn').onclick = exportDb;
  $('#importBtn').onclick = () => $('#importFile').click();
  $('#importFile').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (isHistoryBundle(parsed)) {
        await importHistory(parsed);
      } else {
        if (!confirm('匯入會取代目前所有資料，確定？')) { event.target.value = ''; return; }
        closeSession(true);
        importDb(text);
        refreshEverything();
        alert('匯入完成。');
      }
    } catch (error) {
      alert('檔案無法讀取：' + error.message);
    }
    event.target.value = '';
  });

  $('#histCheckpoint').onclick = async () => {
    await recordCheckpoint('手動還原點');
    renderHistory();
    alert('已建立還原點。');
  };
  $('#histUndo').onclick = () => {
    if (historyRows[1]) restoreHistory(historyRows[1].id);
    else alert('沒有可還原的上一步。');
  };
  $('#histExport').onclick = exportHistory;
  $('#histList').addEventListener('click', event => {
    const button = event.target.closest('button[data-hrestore]');
    if (button && !button.disabled) restoreHistory(button.dataset.hrestore);
  });
  $('#recoverRestore').onclick = () => restoreHistory(recoverId);
  $('#recoverImport').onclick = () => {
    $('#recoverBar').classList.add('hidden');
    $('#control').classList.remove('hidden');
    renderControl();
    $('#importFile').click();
  };
  $('#recoverDismiss').onclick = () => $('#recoverBar').classList.add('hidden');

  $('#restoreBackupBtn').onclick = () => {
    if (!hasBackup()) return;
    if (!confirm('還原上次備份會取代目前資料，確定？')) return;
    closeSession(true);
    if (restoreBackup()) {
      renderControl();
      renderOverview();
      updateLastSaved();
      alert('已還原上次備份。');
    }
  };

  $('#resetAllBtn').onclick = () => {
    if (!confirm('確定要清除全部賽果、隊名及抽籤記錄？此操作不可撤銷！')) return;
    if (!confirm('最後確認：全部資料會被清除。')) return;
    closeSession(true);
    resetDb();
    renderControl();
    renderOverview();
    updateLastSaved();
  };

  $('#recClose').onclick = closeRecords;
  $('#recList').addEventListener('click', event => {
    const row = event.target.closest('tr[data-rid]');
    if (row) showRecords(row.dataset.rid);
  });
  $('#recDetail').addEventListener('input', () => { collectRecord(); updateWarn(); recDirty = true; setRecMsg('dirty'); });
  $('#recDetail').addEventListener('change', () => { collectRecord(); updateWarn(); recDirty = true; setRecMsg('dirty'); });
  $('#recDetail').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.id === 'recBack') return showRecords(null);
    if (button.id === 'recAddEv') {
      collectRecord();
      recDraft.events.push({ t: 0, team: recDraft.a, delta: 1, sa: recDraft.sa, sb: recDraft.sb });
      recDirty = true;
      return renderRecordDetail();
    }
    if (button.classList.contains('ev-del')) {
      collectRecord();
      recDraft.events.splice(+button.dataset.i, 1);
      recDirty = true;
      return renderRecordDetail();
    }
    if (button.id === 'recSave') return saveRecord();
    if (button.id === 'recDel') return deleteRecord();
  });

  document.addEventListener('db-saved', updateLastSaved);
}

function drawSemi() {
  const M = model();
  const qualifiers = [M.M09.winner, M.M13.winner, M.M14.winner, M.M15.winner];
  if (qualifiers.some(x => x === null)) return;
  if (db.semi.length === 4 && !confirm('重新抽籤會令已完成的四強及之後的賽果失效，確定？')) return;
  for (let i = qualifiers.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [qualifiers[i], qualifiers[j]] = [qualifiers[j], qualifiers[i]];
  }
  commit({ type: 'semi', semi: qualifiers }, () => { db.semi = qualifiers; });
}

/* ---------- start ---------- */

boot();
