import { model, groupTeams, matchPoints, teamName, teamColor } from './state.js';

const PLACES = [
  { rank: 1, name: '冠軍', en: 'Champion' },
  { rank: 2, name: '亞軍', en: '1st Runner-up' },
  { rank: 3, name: '季軍', en: '2nd Runner-up' },
  { rank: 4, name: '殿軍', en: '3rd Runner-up' }
];

const $ = selector => document.querySelector(selector);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

let order = null;
let step = 0;
let showing = false;

function rankedFinal() {
  const score = matchPoints('S3A', { includeDrafts: true });
  if (!score) return [];
  return score.teams
    .map((team, i) => ({ team, points: score.points[i] || 0 }))
    .sort((a, b) => b.points - a.points);
}

// 預設播放順序由殿軍到冠軍，最後才揭曉冠軍。
function defaultOrder() {
  const ranked = rankedFinal();
  return [4, 3, 2, 1].map(rank => ({ rank, team: ranked[rank - 1]?.team ?? null }));
}

function syncOrder() {
  const teams = groupTeams('S3A');
  if (!order || order.some(row => row.team !== null && !teams.includes(row.team))) {
    order = defaultOrder();
  }
}

function warnings() {
  const issues = [];
  if (!model().S3A.complete) issues.push('請先在冠軍賽設定四隊名單。');
  if (!model().S3A.finished) issues.push('冠軍賽尚未按「結束」，名次為目前的暫計分數。');
  if (order.some(row => row.team === null)) issues.push('有名次還沒有隊伍。');
  const chosen = order.map(row => row.team).filter(team => team !== null);
  if (new Set(chosen).size !== chosen.length) issues.push('同一隊被選了兩次，請改選。');
  const ranked = rankedFinal();
  if (ranked.length === 4 && new Set(ranked.map(row => row.points)).size !== 4) {
    issues.push('冠軍賽有同分，預設名次可能有多種排法，請手動確認。');
  }
  return issues;
}

function renderEditor() {
  syncOrder();
  const teams = groupTeams('S3A');
  const points = new Map(rankedFinal().map(row => [row.team, row.points]));
  $('#awardsRows').innerHTML = order.map((row, i) => {
    const place = PLACES.find(p => p.rank === row.rank);
    const options = ['<option value="">待定</option>']
      .concat(teams.map(team => `<option value="${team}" ${row.team === team ? 'selected' : ''}>${esc(teamName(team))}</option>`))
      .join('');
    const pts = points.has(row.team) ? `${points.get(row.team)} 分` : '';
    return `<div class="awRow">
      <span class="awNo">${i + 1}</span>
      <b class="awPlace">${place.name}</b>
      <select data-aw-team="${i}">${options}</select>
      <span class="awPts">${pts}</span>
      <button data-aw-up="${i}" ${i === 0 ? 'disabled' : ''}>▲</button>
      <button data-aw-down="${i}" ${i === order.length - 1 ? 'disabled' : ''}>▼</button>
    </div>`;
  }).join('');
  $('#awardsWarn').innerHTML = warnings().map(text => `<div class="warnText">⚠ ${esc(text)}</div>`).join('');
  $('#awardsPlay').disabled = !model().S3A.complete;
}

function slideHTML(slide) {
  if (slide.kind === 'title') {
    return `<div class="awIn">
      <div class="awKicker">SoccerBot 冠軍賽</div>
      <h1 class="awMain">頒獎典禮</h1>
      <div class="awHint">點擊畫面或按 → 開始</div>
    </div>`;
  }
  const place = PLACES.find(p => p.rank === slide.rank);
  const points = rankedFinal().find(row => row.team === slide.team)?.points;
  return `<div class="awIn">
      <div class="awRank">${place.name}</div>
      <div class="awEn">${place.en}</div>
    </div>
    <div class="awLate">
      <div class="awTeam"><i class="tdot" style="--c:${teamColor(slide.team)}"></i>${esc(teamName(slide.team))}</div>
      ${points === undefined ? '' : `<div class="awPtsBig">冠軍賽 ${points} 分</div>`}
    </div>`;
}

function slides() {
  return [{ kind: 'title' }, ...order.map(row => ({ kind: 'place', ...row }))];
}

function renderStage() {
  const list = slides();
  step = Math.max(0, Math.min(step, list.length - 1));
  $('#awardsStage').innerHTML = slideHTML(list[step]);
  $('#awardsCount').textContent = `${step + 1} / ${list.length}`;
}

function next() {
  if (!showing) return;
  if (step < slides().length - 1) step += 1;
  renderStage();
}

function prev() {
  if (!showing) return;
  if (step > 0) step -= 1;
  renderStage();
}

function startShow() {
  syncOrder();
  step = 0;
  showing = true;
  $('#awards').classList.add('hidden');
  $('#awardsShow').classList.remove('hidden');
  renderStage();
}

function stopShow() {
  showing = false;
  $('#awardsShow').classList.add('hidden');
  openAwards();
}

export function isAwardsOpen() {
  return showing || !$('#awards').classList.contains('hidden');
}

export function openAwards() {
  syncOrder();
  renderEditor();
  $('#awards').classList.remove('hidden');
}

export function closeAwards() {
  if (showing) {
    stopShow();
    return;
  }
  $('#awards').classList.add('hidden');
}

export function initAwards() {
  $('#awardsRows').addEventListener('change', event => {
    const select = event.target.closest('select[data-aw-team]');
    if (!select) return;
    order[Number(select.dataset.awTeam)].team = select.value === '' ? null : Number(select.value);
    renderEditor();
  });
  $('#awardsRows').addEventListener('click', event => {
    const button = event.target.closest('button[data-aw-up], button[data-aw-down]');
    if (!button || button.disabled) return;
    const up = button.hasAttribute('data-aw-up');
    const i = Number(button.dataset[up ? 'awUp' : 'awDown']);
    const j = up ? i - 1 : i + 1;
    [order[i], order[j]] = [order[j], order[i]];
    renderEditor();
  });
  $('#awardsReset').onclick = () => { order = defaultOrder(); renderEditor(); };
  $('#awardsPlay').onclick = startShow;
  $('#awardsClose').onclick = closeAwards;
  $('#awardsExit').onclick = stopShow;
  $('#awardsFull').onclick = () => {
    const request = document.documentElement.requestFullscreen;
    if (request) request.call(document.documentElement).catch(() => {});
  };
  $('#awardsShow').addEventListener('click', event => {
    if (event.target.closest('button')) return;
    next();
  });
  document.addEventListener('keydown', event => {
    if (!showing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(event.key)) {
      event.preventDefault();
      next();
    } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(event.key)) {
      event.preventDefault();
      prev();
    }
  });
}
