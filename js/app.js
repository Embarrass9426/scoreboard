import {
  db, model, SESSIONS, MATCHES, MATCH_BY_ID, SESSION_BY_ID, PALETTE, SEGMENT_COUNT,
  label, teamName, teamColor, KEY, saveDb, loadDb, setDb, exportDb, exportMarkdown, importDb,
  resetDb, backupDb, restoreBackup, hasBackup, lastSavedAt, clone, migrate,
  neutralizeTimers, recordCheckpoint, autoGroups, autoGroupWarnings, groupIssues,
  standings, isCompleteGroup, sameGroup, sameTeamSet, cleanGroup, newDraft
} from './state.js';
import { initAwards, openAwards, closeAwards, isAwardsOpen } from './awards.js';
import * as historyStore from './history.js';
import { MatchPane } from './pane.js';
import { initAudio, refreshAudio, unlockAudio, countdownSound, segmentSound } from './audio.js';
import { initCameras, refreshDevices, fillCameraSelect, findDevice, cameraForSlot } from './camera.js';
import { createSync } from './sync.js';
import { initKeyboard, KEY_HINTS } from './keyboard.js';

const $ = selector => document.querySelector(selector);
const pad = n => String(n).padStart(2, '0');
const mmss = s => pad(Math.floor(Math.max(0, s) / 60)) + ':' + pad(Math.max(0, s) % 60);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

let session = { id: null, ids: [], panes: [], panelOpen: true };
let panelMode = 'combined';
let sync = null;
let recId = null;
let recDraft = null;
let recDirty = false;
let groupSessionId = null;
let groupDraft = null;

/* ---------- boot ---------- */

async function boot() {
  initAudio();
  initKeyboard(handleKey);
  initAwards();
  sync = createSync({
    onAction: applyRemote,
    onReload: onRemoteReload
  });
  window.addEventListener('db-conflict', onDbConflict);
  historyStore.onHistoryChange(scheduleHistory);

  bindStatic();
  renderOverview();
  renderControl();
  updateLastSaved();

  try { await initCameras(); } catch {}
  fillAllCameraSelects();
  renderKeyHints();

  try { await navigator.storage?.persist?.(); } catch {}

  setInterval(appTick, 250);
  await checkRecovery();
  const recovering = !$('#recoverBar').classList.contains('hidden');
  if (!recovering) {
    if (!localStorage.getItem(KEY)) saveDb({ type: 'init', force: true });
    routeFromUrl();
  }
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
  const sessionId = params.get('session');
  if (sessionId && SESSION_BY_ID[sessionId]) {
    openSession(sessionId, { fromUrl: true });
    return;
  }
  const matchId = params.get('match');
  if (matchId && MATCH_BY_ID[matchId]) {
    openSession(MATCH_BY_ID[matchId].session, { fromUrl: true });
  }
}

/* ---------- persistence / sync ---------- */

function anyRunning() {
  return session.panes.some(p => p.cur?.running);
}

function commit(action, mutate) {
  mutate(db);
  if (saveDb(action) === false) return false;
  sync?.broadcast(action);
  afterChange(action);
  return true;
}

function afterChange(action = {}) {
  updateLastSaved();
  renderOverview();
  updateMatchToolbar();
  refreshAudio(anyRunning());
  scheduleHistory();
  if (['teams', 'settings', 'cameras', 'result', 'resultDelete', 'resultRevert', 'timer', 'all', 'groups'].includes(action.type)) {
    session.panes.forEach(p => p.reload());
    renderOperatorPanels();
  }
}

function applyRemote(action) {
  if (!action) return;
  if (action.type === 'reload') { onRemoteReload(); return; }
  setDb(loadDb());
  session.panes.forEach(p => p.reload());
  renderOperatorPanels();
  updateMatchToolbar();
  renderOverview();
  updateLastSaved();
  refreshAudio(anyRunning());
  scheduleHistory();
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

function onDbConflict() {
  closeSession(false);
  setDb(loadDb());
  $('#matchView').classList.add('hidden');
  $('#overview').classList.remove('hidden');
  window.history.replaceState(null, '', location.pathname);
  refreshEverything();
  alert('另一個視窗有較新的資料，這個視窗已重新載入。\n剛才在這個視窗做的變更沒有儲存，請重新操作一次。');
}

function refreshEverything() {
  updateLastSaved();
  renderOverview();
  renderControl();
  session.panes.forEach(p => p.reload());
  renderOperatorPanels();
  updateMatchToolbar();
}

/* ---------- overview ---------- */

function statusOf(m) {
  if (m.finished) return '已完成';
  if (m.draft?.running) return '進行中';
  if (m.draft && m.draft.remaining === 0) return '時間到';
  if (m.draft?.started) return '已暫停';
  if (m.stale) return '需重新核對';
  if (m.draft) return '待開始';
  if (m.complete) return '待開始';
  return '未分組';
}

function matchCard(m) {
  const status = statusOf(m);
  const live = m.draft?.running || m.draft?.started;
  const cls = m.finished ? 'done' : m.stale ? 'stale' : live ? 'live' : m.complete ? '' : 'waiting';
  const rows = m.slots.map((team, i) => {
    const name = Number.isInteger(team) ? esc(teamName(team)) : '—';
    const points = m.finished || m.draft ? m.points[i] : '–';
    return `<div class="mrow">
      <span class="nm"><i class="tdot" style="--c:${teamColor(team)}"></i>${name}</span>
      <b>${points}</b>
    </div>`;
  }).join('');
  const foot = m.finished
    ? `用時 ${mmss(m.duration)}`
    : m.stale
      ? '分組已改變，原本賽果保留在記錄中'
      : '';
  return `<div class="mcard ${cls}" data-match="${m.id}">
    <div class="mhead"><span>${m.id} · ${esc(m.label)}</span><span class="pill">${status}</span></div>
    ${rows}
    <div class="mfoot">${foot}</div>
  </div>`;
}

function sessionCard(def) {
  const M = model();
  const matches = def.matches.map(id => M[id]);
  const complete = matches.every(m => m.complete);
  const finished = matches.every(m => m.finished);
  const stale = matches.some(m => m.stale);
  const live = matches.some(m => m.draft?.running || m.draft?.started);
  const status = !complete ? '未完成分組' : finished ? '已完成' : stale ? '需重新核對' : live ? '進行中' : '待開始';
  return `<section class="sessionCard ${finished ? 'done' : live ? 'live' : ''}" data-session="${def.id}">
    <div class="sessionHead">
      <div>
        <h2>${def.label}</h2>
        <span class="hint">${def.matches.length} 場 · ${status}</span>
      </div>
      <div class="sessionActions">
        <button data-group="${def.id}">分組設定</button>
        <button data-open="${def.id}" class="primary">進入</button>
      </div>
    </div>
    <div class="matchCards ${matches.length === 1 ? 'one' : ''}">${matches.map(matchCard).join('')}</div>
  </section>`;
}

function renderOverview() {
  const M = model();
  const finished = MATCHES.filter(m => M[m.id].finished).length;
  $('#progress').textContent = `已完成 ${finished} / ${MATCHES.length}`;
  $('#announceBar').textContent = db.announcement;
  $('#sessionBoard').innerHTML = SESSIONS.map(sessionCard).join('');
  renderStandings();
}

function renderStandings() {
  const rows = standings({ includeDrafts: true });
  const body = rows.map((row, index) => `<tr class="${row.live ? 'liveRow' : ''}">
    <td class="num">${index + 1}</td>
    <td><span class="tdot" style="--c:${teamColor(row.team)}"></span> ${esc(teamName(row.team))}${row.live ? ' *' : ''}</td>
    <td class="num">${row.s1}</td>
    <td class="num">${row.s2}</td>
    <td class="num total">${row.total}</td>
    <td class="num">${row.s3 ?? '–'}</td>
    <td class="num">${row.s4 ?? '–'}</td>
  </tr>`).join('');
  $('#standings').innerHTML = `<table class="tbl">
    <thead><tr><th>#</th><th>隊伍</th><th>第一階段</th><th>第二階段</th><th>合計</th><th>冠軍賽</th><th>娛樂場</th></tr></thead>
    <tbody>${body}</tbody>
  </table>`;
}

/* ---------- session / panes ---------- */

function makePane(matchId, slot, isSplit, cameraId = null) {
  return new MatchPane({
    matchId,
    slot,
    isSplit,
    cameraId,
    onToggle: onPaneToggle,
    onSegment: onPaneSegment,
    onReset: onPaneReset,
    onChange: onPaneChange,
    onTimeUp: onPaneTimeUp,
    onOpen: pane => reopenFinished([pane])
  });
}

function openSession(sessionId, { fromUrl = false } = {}) {
  const def = SESSION_BY_ID[sessionId];
  if (!def) return false;
  if (def.matches.some(id => !isCompleteGroup(db.groups[id])) && !confirm('分組尚未完整，沒有填的位置會顯示為「待定」。\n\n仍要進入這個階段？')) return false;

  closeSession(false);
  session = {
    id: sessionId,
    ids: [...def.matches],
    panes: [],
    panelOpen: true
  };

  const view = $('#matchView');
  view.classList.remove('hidden', 'single', 'split');
  view.classList.add(def.matches.length === 2 ? 'split' : 'single');
  $('#overview').classList.add('hidden');
  $('#matchTitle').textContent = `${def.label} · ${def.matches.join(' / ')}`;
  $('#panes').innerHTML = '';

  const usedCameras = [];
  def.matches.forEach((matchId, index) => {
    const column = document.createElement('div');
    column.className = 'matchColumn';
    column.dataset.match = matchId;
    const slotName = index === 0 ? 'left' : 'right';
    const otherSlot = index === 0 ? 'right' : 'left';
    const device = cameraForSlot(slotName, otherSlot, usedCameras);
    const cameraId = device?.deviceId || '';
    usedCameras.push(cameraId);
    const pane = makePane(matchId, index, def.matches.length === 2, cameraId);
    session.panes.push(pane);
    column.append(pane.el);
    $('#panes').append(column);
  });

  renderOperatorPanels();
  updateMatchToolbar();
  refreshAudio(anyRunning());
  if (!fromUrl) window.history.replaceState(null, '', `?session=${encodeURIComponent(sessionId)}`);
  return true;
}

function closeSession(showOverview = true) {
  countdown = null;
  session.panes.forEach(p => p.destroy());
  session = { id: null, ids: [], panes: [], panelOpen: true };
  $('#panes').innerHTML = '';
  $('#operatorPanel').innerHTML = '';
  $('#operatorPanel').classList.add('hidden');
  if (showOverview) {
    $('#matchView').classList.add('hidden');
    $('#overview').classList.remove('hidden');
  }
}

function backToOverview() {
  closeSession();
  window.history.replaceState(null, '', location.pathname);
  renderOverview();
}

function onPaneToggle(pane) {
  unlockAudio();
  if (countdown?.panes.includes(pane)) {
    cancelCountdown([pane]);
    return;
  }
  if (!pane.cur?.running) {
    beginCountdown([pane]);
    return;
  }
  if (!pane.pauseAt()) return;
  if (saveDb({ type: 'timer', id: pane.matchId, action: 'pause' }) === false) return;
  sync?.broadcast({ type: 'timer', id: pane.matchId });
  afterChange({ type: 'timer' });
}

function onPaneSegment(pane, delta) {
  const segment = pane.cur?.segment || 1;
  if (delta < 0 && segment <= 1) {
    alert('已經是第一段。');
    return;
  }
  if (delta > 0 && segment >= SEGMENT_COUNT && !confirm(`已經是第 ${SEGMENT_COUNT} 段，要新增第 ${segment + 1} 段嗎？`)) return;
  if (!reopenFinished([pane])) return;
  cancelCountdown([pane]);
  if (!pane.goSegment(delta)) return;
  if (delta > 0) segmentSound();
  if (saveDb({ type: 'timer', id: pane.matchId, action: 'segment' }) === false) return;
  sync?.broadcast({ type: 'timer', id: pane.matchId });
  afterChange({ type: 'timer' });
}

function onPaneReset(pane) {
  resetMatches([pane.matchId]);
}

function onPaneChange(pane) {
  if (saveDb({ type: 'draft', id: pane.matchId }) === false) return;
  sync?.broadcast({ type: 'draft', id: pane.matchId });
  afterChange({ type: 'timer' });
}

function onPaneTimeUp(pane) {
  if (saveDb({ type: 'timer', id: pane.matchId, action: 'end' }) === false) return;
  sync?.broadcast({ type: 'timer', id: pane.matchId });
  afterChange({ type: 'timer' });
}

function resetMatches(ids) {
  const labelText = ids.join('、');
  const M = model();
  const finished = ids.filter(id => M[id]?.finished);
  const extra = finished.length ? `\n${finished.join('、')} 已記錄的賽果也會刪除。` : '';
  if (!confirm(`重設 ${labelText}？計時器與四隊分數會歸零。${extra}`)) return;
  cancelCountdown(session.panes.filter(p => ids.includes(p.matchId)));
  backupDb();
  for (const id of ids) {
    const m = M[id];
    if (!m) continue;
    if (m.finished) delete db.results[id];
    db.drafts[id] = newDraft(m.slots);
  }
  if (saveDb({ type: 'all', action: 'reset', note: `重設 ${labelText}` }) === false) return;
  sync?.broadcast({ type: 'all', action: 'reset', ids });
  afterChange({ type: 'all' });
  renderOperatorPanels();
}

function masterToggle() {
  if (!session.panes.length) return;
  unlockAudio();
  if (countdown) {
    cancelCountdown();
    return;
  }
  const at = Date.now();
  const shouldPause = anyRunning();
  if (!shouldPause) {
    beginCountdown(session.panes);
    return;
  }
  session.panes.forEach(pane => pane.pauseAt(at));
  if (saveDb({ type: 'all', action: 'pause' }) === false) return;
  sync?.broadcast({ type: 'all', action: 'pause', at });
  afterChange({ type: 'all' });
}

const COUNTDOWN_MS = 3000;
const GO_MS = 1000;
let countdown = null;

function beginCountdown(panes) {
  if (countdown) cancelCountdown();
  if (!reopenFinished(panes)) return;
  const ready = panes.filter(pane => pane.canStart());
  if (!ready.length) return;
  countdown = { endsAt: Date.now() + COUNTDOWN_MS, panes: ready, sound: countdownSound() };
  updateCountdown(Date.now());
  updateMatchToolbar();
}

function cancelCountdown(panes = null) {
  if (!countdown) return;
  const targets = panes ? countdown.panes.filter(pane => panes.includes(pane)) : countdown.panes;
  if (!targets.length) return;
  targets.forEach(pane => pane.setCountdown(null));
  countdown.panes = countdown.panes.filter(pane => !targets.includes(pane));
  if (!countdown.panes.length) {
    countdown.sound.stop();
    countdown = null;
  }
  updateMatchToolbar();
}

function updateCountdown(now) {
  if (!countdown) return;
  const value = Math.ceil((countdown.endsAt - now) / 1000);
  countdown.panes.forEach(pane => pane.setCountdown(value));
}

function finishCountdown() {
  const { endsAt, panes } = countdown;
  countdown = null;
  const started = panes.filter(pane => {
    pane.setCountdown(null);
    if (!pane.startAt(endsAt)) return false;
    pane.showGo(endsAt + GO_MS);
    return true;
  });
  if (!started.length) {
    updateMatchToolbar();
    return;
  }
  if (session.panes.length === 2) {
    if (saveDb({ type: 'all', action: 'start' }) === false) return;
    sync?.broadcast({ type: 'all', action: 'start', at: endsAt });
    afterChange({ type: 'all' });
    return;
  }
  const id = started[0].matchId;
  if (saveDb({ type: 'timer', id, action: 'start' }) === false) return;
  sync?.broadcast({ type: 'timer', id });
  afterChange({ type: 'timer' });
}

function masterReset() {
  resetMatches(session.ids);
}

function togglePanel() {
  session.panelOpen = !session.panelOpen;
  renderOperatorPanels();
  updateMatchToolbar();
}

function togglePanelMode() {
  panelMode = panelMode === 'combined' ? 'separate' : 'combined';
  renderOperatorPanels();
  updateMatchToolbar();
}

function renderOperatorPanels() {
  const combined = $('#operatorPanel');
  combined.innerHTML = '';
  document.querySelectorAll('#panes .operatorSlot').forEach(el => el.remove());
  if (!session.id) {
    combined.classList.add('hidden');
    return;
  }
  if (!session.panelOpen) {
    combined.classList.add('hidden');
    return;
  }

  if (panelMode === 'separate' && session.ids.length === 2) {
    combined.classList.add('hidden');
    session.ids.forEach(id => {
      const column = document.querySelector(`#panes .matchColumn[data-match="${id}"]`);
      if (!column) return;
      const slot = document.createElement('div');
      slot.className = 'operatorSlot';
      slot.innerHTML = operatorSection(id);
      column.append(slot);
    });
    return;
  }

  combined.classList.remove('hidden');
  combined.classList.toggle('split', session.ids.length === 2);
  combined.innerHTML = session.ids.map(operatorSection).join('');
}

function operatorSection(id) {
  const m = model()[id];
  if (!m) return '';
  const status = statusOf(m);
  const points = m.finished ? m.result.points : m.draft?.points || [0, 0, 0, 0];
  const rows = m.slots.map((team, i) => `<label class="opRow" style="--c:${teamColor(team)}">
    <span class="nm"><i class="tdot" style="--c:${teamColor(team)}"></i>${esc(teamName(team))}</span>
    <input type="number" min="0" max="999" step="1" data-score="${id}" data-slot="${i}"
      value="${points[i]}" aria-label="${esc(teamName(team))} 分數">
  </label>`).join('');
  return `<div class="opMatch" data-op="${id}">
    <div class="opHead">
      <b>${id} · ${esc(m.label)}</b>
      <span class="pill">${status}</span>
      <button data-end="${id}" class="primary">${m.finished ? '撤銷結束' : '結束'}</button>
    </div>
    <div class="opRows">${rows}</div>
    ${m.finished ? `<div class="hint">已記錄：用時 ${mmss(m.duration)}。改分數會直接更新賽果，撤銷結束則回到計時。</div>` : ''}
  </div>`;
}

function ensureDraft(id) {
  const m = model()[id];
  if (!m) return null;
  let draft = db.drafts[id];
  if (!draft || !sameGroup(draft.teams, m.slots)) {
    draft = newDraft(m.slots);
    db.drafts[id] = draft;
  }
  return draft;
}

function setScore(id, slot, value) {
  const m = model()[id];
  if (!m) return;
  let points;
  if (m.finished) {
    points = db.results[id].points;
  } else {
    const draft = ensureDraft(id);
    if (!draft) return;
    points = draft.points;
  }
  const next = Math.max(0, Math.min(999, Math.round(Number(value) || 0)));
  if (points[slot] === next) return;
  points[slot] = next;
  if (saveDb({ type: 'points', id }) === false) return;
  sync?.broadcast({ type: 'points', id });
  afterChange({ type: 'points' });
}

function reopenFinished(panes) {
  const done = panes.filter(pane => pane.cur?.done);
  if (!done.length) return true;
  const ids = done.map(pane => pane.matchId).join('、');
  if (!confirm(`${ids} 已結束並記錄。\n繼續會撤銷結束：賽果會刪除，比分與已用時間回到計時。\n\n確定？`)) return false;
  backupDb();
  done.forEach(pane => revertResult(pane.matchId));
  return true;
}

function revertResult(id) {
  const result = db.results[id];
  const m = model()[id];
  if (!result || !m) return false;
  const points = m.slots.map(team => {
    const i = team === null ? -1 : result.teams.indexOf(team);
    return i >= 0 ? result.points[i] : 0;
  });
  const total = db.matchSec;
  const segment = result.segment || 1;
  const used = Math.max(0, result.duration || 0);
  const usedInSegment = Math.min(total, Math.max(0, used - (segment - 1) * total));
  const remaining = total - usedInSegment > 0 ? total - usedInSegment : total;
  return commit({ type: 'resultRevert', id }, () => {
    delete db.results[id];
    db.drafts[id] = {
      ...newDraft(m.slots, points),
      total,
      remaining,
      segment,
      started: used > 0
    };
  });
}

function endMatch(id) {
  const m = model()[id];
  if (!m) return;
  if (m.finished) {
    if (!confirm(`${id} 已結束。要撤銷結束，回到計時嗎？\n此賽果會刪除。`)) return;
    backupDb();
    revertResult(id);
    return;
  }
  if (!confirm(`結束 ${id} 並記錄目前四隊分數？`)) return;
  cancelCountdown(session.panes.filter(p => p.matchId === id));
  const draft = m.draft || ensureDraft(id);
  const points = draft?.points ? [...draft.points] : [0, 0, 0, 0];
  let duration = 0;
  let segment = 1;
  if (draft) {
    const remaining = draft.running && draft.endAt
      ? Math.max(0, Math.ceil((draft.endAt - Date.now()) / 1000))
      : draft.remaining;
    segment = draft.segment || 1;
    duration = Math.max(0, (segment - 1) * draft.total + (draft.total - remaining));
  }
  const result = {
    teams: [...m.slots],
    points,
    duration,
    segment,
    finishedAt: Date.now()
  };
  db.results[id] = result;
  delete db.drafts[id];
  if (saveDb({ type: 'result', id, result }) === false) return;
  sync?.broadcast({ type: 'result', id, result });
  const pane = session.panes.find(p => p.matchId === id);
  if (pane) pane.reload();
  afterChange({ type: 'result' });
  renderOperatorPanels();
}

function updateMatchToolbar() {
  const split = session.ids.length === 2;
  $('#panelMode').classList.toggle('hidden', !split);
  $('#masterToggle').classList.toggle('hidden', !split);
  $('#masterReset').classList.toggle('hidden', !split);
  $('#panelToggle').textContent = session.panelOpen ? '隱藏分數' : '顯示分數';
  $('#panelMode').textContent = panelMode === 'combined' ? '面板：合併' : '面板：分開';
  $('#masterToggle').textContent = countdown ? '取消倒數' : anyRunning() ? '暫停兩場' : '開始兩場';
  const status = session.ids.map(id => {
    const m = model()[id];
    return `${id} ${statusOf(m)}`;
  }).join(' · ');
  $('#masterStatus').textContent = status;
}

/* ---------- group setup ---------- */

function openGroupModal(sessionId) {
  const def = SESSION_BY_ID[sessionId];
  if (!def) return;
  groupSessionId = sessionId;
  groupDraft = {};
  const suggestion = autoGroups(sessionId);
  for (const id of def.matches) {
    const current = cleanGroup(db.groups[id]);
    groupDraft[id] = isCompleteGroup(current)
      ? [...current]
      : cleanGroup(suggestion[id] || current);
  }
  $('#groupTitle').textContent = `${def.label} · 分組設定`;
  $('#groupHint').textContent = sessionId === 'S1'
    ? '預設一至四號隊在 A 場；五至八號隊在 B 場。每場四隊，兩場不可重複。'
    : sessionId === 'S2'
      ? '預設依第一階段分數交換：S2A = S1A 第 1/4 名 + S1B 第 2/3 名；S2B 為其餘隊伍。所有欄位都可手動改。'
      : '預設依第一、二階段總分選出前四隊（冠軍賽）與其餘四隊（娛樂場）。兩場可獨立開始，不必等另一場完成。';
  renderGroupFields();
  $('#groupModal').classList.remove('hidden');
}

function renderGroupFields() {
  const def = SESSION_BY_ID[groupSessionId];
  if (!def) return;
  $('#groupFields').innerHTML = def.matches.map(id => {
    const match = MATCH_BY_ID[id];
    const slots = groupDraft[id] || cleanGroup([]);
    const selects = slots.map((team, i) => {
      const options = [`<option value="">—</option>`]
        .concat(db.teams.map((_, index) => `<option value="${index}" ${team === index ? 'selected' : ''}>${esc(teamName(index))}</option>`))
        .join('');
      return `<label>第 ${i + 1} 隊<select data-group-match="${id}" data-group-slot="${i}">${options}</select></label>`;
    }).join('');
    return `<div class="groupCol">
      <h3>${id} · ${esc(match.label)}</h3>
      <div class="groupSlots">${selects}</div>
    </div>`;
  }).join('');
  updateGroupWarnings();
}

function readGroupFields() {
  document.querySelectorAll('#groupFields select[data-group-match]').forEach(select => {
    const id = select.dataset.groupMatch;
    const slot = Number(select.dataset.groupSlot);
    if (!groupDraft[id]) groupDraft[id] = cleanGroup([]);
    groupDraft[id][slot] = select.value === '' ? null : Number(select.value);
  });
}

function updateGroupWarnings() {
  const issues = groupIssues(groupSessionId, groupDraft);
  const autoWarnings = autoGroupWarnings(groupSessionId).map(text => ({ level: 'warn', text }));
  const all = [...issues, ...autoWarnings];
  $('#groupWarn').innerHTML = all.length
    ? all.map(issue => `<div class="${issue.level === 'error' ? 'errorText' : 'warnText'}">${issue.level === 'error' ? '✕' : '⚠'} ${esc(issue.text)}</div>`).join('')
    : '';
}

function saveGroup() {
  readGroupFields();
  const issues = groupIssues(groupSessionId, groupDraft);
  if (issues.length && !confirm(issues.map(issue => issue.text).join('\n') + '\n\n仍要儲存？')) return;

  const def = SESSION_BY_ID[groupSessionId];
  for (const id of def.matches) {
    const next = cleanGroup(groupDraft[id]);
    if (sameGroup(db.groups[id], next)) continue;
    if (db.drafts[id] && !sameGroup(db.drafts[id].teams, next)) delete db.drafts[id];
    db.groups[id] = next;
  }
  commit({ type: 'groups', session: groupSessionId }, () => {});
  $('#groupModal').classList.add('hidden');
  renderOverview();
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
  const ids = MATCHES.map(m => m.id).filter(id => db.results[id]);
  const rows = ids.map(id => {
    const r = db.results[id];
    const m = M[id];
    const teams = r.teams.map((team, i) => `${esc(teamName(team))} ${r.points[i]}`).join(' · ');
    return `<tr data-rid="${id}"><td>${id}</td><td>${esc(SESSION_BY_ID[m.session].label)}</td>
      <td>${teams}</td>
      <td>${mmss(r.duration)}</td>
      <td>${m.stale ? '<span class="pill">需重新核對</span>' : '<span class="pill">正常</span>'}</td></tr>`;
  }).join('');
  $('#recList').innerHTML = ids.length
    ? `<table class="tbl"><thead><tr><th>場次</th><th>階段</th><th>四隊分數</th><th>用時</th><th>狀態</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="hint">尚無比賽記錄。</p>';
}

function collectRecord() {
  const d = recDraft;
  d.points = [0, 1, 2, 3].map(i => Math.max(0, Math.min(999, parseInt($(`#recP${i}`).value, 10) || 0)));
  d.duration = parseTime($('#recDur').value) ?? d.duration;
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

function renderRecordDetail() {
  const d = recDraft;
  const m = model()[recId];
  const rows = d.teams.map((team, i) => `<div class="recTeam">
    <span><i class="tdot" style="--c:${teamColor(team)}"></i>${esc(teamName(team))}</span>
    <input id="recP${i}" type="number" min="0" max="999" value="${d.points[i]}">
  </div>`).join('');
  $('#recDetail').innerHTML = `
    <div class="row"><button id="recBack">← 記錄列表</button><b>${recId} · ${esc(SESSION_BY_ID[m.session].label)} · ${esc(m.label)}</b></div>
    ${m.stale ? '<div class="warn">此場目前的隊伍與已記錄的不同，記錄已保留，請核對或刪除後重賽。</div>' : ''}
    <div class="recForm">
      <span>四隊分數</span><span class="recTeams">${rows}</span>
      <span>用時</span><span class="row"><input id="recDur" value="${mmss(d.duration)}" style="width:100px"> <span class="hint">分:秒</span></span>
    </div>
    <div class="row" style="margin-top:16px"><button id="recSave" class="primary">儲存變更</button><button id="recRevert">撤銷結束（回到計時）</button><span id="recMsg"></span></div>
    <div class="hint">撤銷會刪除此賽果，比分與已用時間回到計時畫面，可以繼續比賽。</div>
    <div class="danger"><div class="row"><b>危險操作</b></div><div class="hint">刪除後無法復原。</div><div class="row"><button id="recDel">刪除此記錄</button></div></div>`;
  setRecMsg(recDirty ? 'dirty' : '');
}

function setRecMsg(state) {
  const el = $('#recMsg');
  if (!el) return;
  el.className = state;
  el.textContent = state === 'dirty' ? '● 尚未儲存' : state === 'saved' ? '已儲存' : '';
}

function saveRecord() {
  collectRecord();
  const result = clone(recDraft);
  commit({ type: 'result', id: recId, result }, () => { db.results[recId] = result; });
  recDraft = clone(result);
  recDirty = false;
  renderRecordDetail();
  setRecMsg('saved');
  renderOverview();
}

function revertRecord() {
  const id = recId;
  if (!db.results[id]) return;
  if (!confirm(`撤銷 ${id} 的結束？\n此賽果會刪除，比分回到計時畫面，可以重新比賽。`)) return;
  backupDb();
  revertResult(id);
  recId = null;
  recDraft = null;
  recDirty = false;
  renderRecords();
  renderOverview();
}

function deleteRecord() {
  if (!confirm(`確定刪除 ${recId} 的比賽記錄？`)) return;
  if (!confirm('最後確認：此記錄會被永久刪除。')) return;
  backupDb();
  commit({ type: 'resultDelete', id: recId }, () => { delete db.results[recId]; });
  recId = null;
  recDraft = null;
  renderRecords();
}

/* ---------- control panel ---------- */

function renderControl() {
  if (!$('#control')) return;
  $('#teamsEdit').innerHTML = db.teams.map((team, i) => `<div class="trow">
    <span>${i + 1}</span>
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
  renderKeyHints();
  updateLastSaved();
  renderHistory();
}

function renderKeyHints() {
  $('#keyHints').innerHTML = KEY_HINTS.map(line => `<div>${esc(line)}</div>`).join('');
}

function updateLastSaved() {
  const el = $('#lastSaved');
  if (!el) return;
  const raw = lastSavedAt();
  el.textContent = raw
    ? `最後儲存：${new Date(raw).toLocaleString('zh-HK')}`
    : '尚未儲存';
}

function setMatchTime() {
  const minutes = Math.min(99, Math.max(0, +$('#minIn').value || 0));
  const seconds = Math.min(59, Math.max(0, +$('#secIn').value || 0));
  const value = Math.max(1, minutes * 60 + seconds);
  commit({ type: 'matchSec', value }, () => { db.matchSec = value; });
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
      <td class="num">${row.n} / ${MATCHES.length}</td>
      <td><button class="hbtn" data-hrestore="${row.id}">還原</button></td>
    </tr>`).join('')}</tbody>
  </table>${rows.length > shown.length ? `<p class="hint" style="padding:8px 12px">只顯示最近 ${shown.length} 個版本。</p>` : ''}`;
}

function countChanged(current, next) {
  let count = 0;
  const ids = new Set([...Object.keys(current || {}), ...Object.keys(next || {})]);
  for (const id of ids) {
    const a = current?.[id];
    const b = next?.[id];
    if (!a || !b) { count++; continue; }
    if (!sameTeamSet(a.teams, b.teams)) { count++; continue; }
    if (a.points.some((value, i) => value !== b.points[i])) count++;
  }
  return count;
}

function closeToOverview() {
  $('#matchView').classList.add('hidden');
  $('#overview').classList.remove('hidden');
  $('#control').classList.add('hidden');
  $('#records').classList.add('hidden');
  $('#groupModal').classList.add('hidden');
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
  if (affected) lines.push(`還原後，有 ${affected} 場賽果與目前不同。`);
  lines.push('', '目前的資料會先存到「上次備份」，進行中的計時器會暫停。');
  if (!confirm(lines.join('\n'))) return;

  closeSession(false);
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

  closeSession(false);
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

/* ---------- events ---------- */

function bindStatic() {
  $('#sessionBoard').addEventListener('click', event => {
    const group = event.target.closest('button[data-group]');
    if (group) { openGroupModal(group.dataset.group); return; }
    const open = event.target.closest('button[data-open]');
    if (open && !open.disabled) openSession(open.dataset.open);
  });

  $('#recordsBtn').onclick = () => showRecords(null);
  $('#awardsBtn').onclick = openAwards;
  $('#openControl').onclick = () => { renderControl(); $('#control').classList.remove('hidden'); };
  $('#closeControl').onclick = () => $('#control').classList.add('hidden');

  $('#backBtn').onclick = backToOverview;
  $('#panelToggle').onclick = togglePanel;
  $('#panelMode').onclick = togglePanelMode;
  $('#masterToggle').onclick = masterToggle;
  $('#masterReset').onclick = masterReset;

  $('#matchView').addEventListener('change', event => {
    const input = event.target.closest('input[data-score]');
    if (input) setScore(input.dataset.score, Number(input.dataset.slot), input.value);
  });
  $('#matchView').addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.closest('input[data-score]')) {
      event.preventDefault();
      event.target.blur();
    }
  });
  $('#matchView').addEventListener('click', event => {
    const end = event.target.closest('button[data-end]');
    if (end && !end.disabled) endMatch(end.dataset.end);
  });

  $('#groupFields').addEventListener('change', event => {
    if (!event.target.closest('select[data-group-match]')) return;
    readGroupFields();
    updateGroupWarnings();
  });
  $('#autoGroup').onclick = () => {
    const suggestion = autoGroups(groupSessionId);
    for (const id of SESSION_BY_ID[groupSessionId].matches) {
      groupDraft[id] = cleanGroup(suggestion[id] || []);
    }
    renderGroupFields();
  };
  $('#saveGroup').onclick = saveGroup;
  $('#closeGroup').onclick = () => $('#groupModal').classList.add('hidden');

  $('#teamsEdit').addEventListener('change', event => {
    const input = event.target;
    const nameIndex = input.dataset.tn;
    const colorIndex = input.dataset.tc;
    if (nameIndex !== undefined) {
      const i = Number(nameIndex);
      db.teams[i].name = input.value.trim() || label(i);
      if (saveDb({ type: 'teams' }) === false) return;
      sync?.broadcast({ type: 'teams', teams: clone(db.teams) });
      afterChange({ type: 'teams' });
    }
    if (colorIndex !== undefined) {
      db.teams[Number(colorIndex)].color = input.value;
      if (saveDb({ type: 'teams' }) === false) return;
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

  $('#exportBtn').onclick = exportDb;
  $('#exportMdBtn').onclick = exportMarkdown;
  $('#importBtn').onclick = () => $('#importFile').click();
  $('#importFile').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed.format && !isHistoryBundle(parsed)) {
        alert('這是舊版或不相容的歷史備份，不能匯入這個版本。');
      } else if (isHistoryBundle(parsed)) {
        await importHistory(parsed);
      } else {
        if (!confirm('匯入會取代目前所有資料，確定？')) { event.target.value = ''; return; }
        closeSession(false);
        importDb(text);
        closeToOverview();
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
    if (!hasBackup()) {
      alert('還沒有上次備份。');
      return;
    }
    if (!confirm('還原上次備份會取代目前資料，確定？')) return;
    closeSession(false);
    if (restoreBackup()) {
      renderControl();
      renderOverview();
      updateLastSaved();
      alert('已還原上次備份。');
    }
  };

  $('#resetAllBtn').onclick = () => {
    if (!confirm('確定要清除全部賽果、分組及隊名？此操作不可撤銷！')) return;
    if (!confirm('最後確認：全部資料會被清除。')) return;
    backToOverview();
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
  $('#recDetail').addEventListener('input', () => { collectRecord(); recDirty = true; setRecMsg('dirty'); });
  $('#recDetail').addEventListener('change', () => { collectRecord(); recDirty = true; setRecMsg('dirty'); });
  $('#recDetail').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.id === 'recBack') return showRecords(null);
    if (button.id === 'recSave') return saveRecord();
    if (button.id === 'recRevert') return revertRecord();
    if (button.id === 'recDel') return deleteRecord();
  });

  document.addEventListener('db-saved', updateLastSaved);
}

function onSlotCameraChange(slot, deviceId) {
  const device = findDevice(deviceId);
  const otherSlot = slot === 'left' ? 'right' : 'left';
  if (device && db.cameras[otherSlot]?.deviceId === device.deviceId && !confirm('左右場使用同一部攝影機，兩邊畫面會相同。仍要套用？')) {
    renderControl();
    return;
  }
  db.cameras[slot] = device ? { deviceId: device.deviceId, label: device.label } : null;
  if (saveDb({ type: 'cameras' }) === false) return;
  sync?.broadcast({ type: 'cameras', cameras: clone(db.cameras), slot });
  const index = slot === 'left' ? 0 : 1;
  session.panes.find(p => p.slot === index)?.setCamera(device?.deviceId || '');
  fillAllCameraSelects();
  afterChange({ type: 'cameras' });
}

function fillAllCameraSelects() {
  fillCameraSelect($('#camLeft'), db.cameras.left?.deviceId || '');
  fillCameraSelect($('#camRight'), db.cameras.right?.deviceId || '');
}

/* ---------- keyboard / tick ---------- */

function handleKey(command) {
  if (command.action === 'escape') {
    if (isAwardsOpen()) {
      closeAwards();
      return true;
    }
    const openModal = ['groupModal', 'control', 'records'].find(id => {
      const el = document.getElementById(id);
      return el && !el.classList.contains('hidden');
    });
    if (openModal) {
      if (openModal === 'records') closeRecords();
      else document.getElementById(openModal).classList.add('hidden');
      return true;
    }
    if (session.id) {
      backToOverview();
      return true;
    }
    return false;
  }
  if (!session.id) return false;
  if (command.action === 'panel') {
    togglePanel();
    return true;
  }
  if (command.action === 'toggleAll') {
    if (session.ids.length === 2) masterToggle();
    else if (session.panes[0]) onPaneToggle(session.panes[0]);
    return true;
  }
  return false;
}

function appTick() {
  const now = Date.now();
  if (countdown) {
    if (now >= countdown.endsAt) finishCountdown();
    else updateCountdown(now);
  }
  session.panes.forEach(p => p.tick(now));
  refreshAudio(anyRunning());
}

boot();
