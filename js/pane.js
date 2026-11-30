import { db, model, teamName, teamColor, clone, PENALTY_SEC } from './state.js';
import { unlockAudio, beep, tickSound, buzzer, victory } from './audio.js';
import { attachCamera, stopStream, cameraForSlot } from './camera.js';
import { KEY_HINTS } from './keyboard.js';

const pad = n => String(n).padStart(2, '0');
const mmss = s => pad(Math.floor(Math.max(0, s) / 60)) + ':' + pad(Math.max(0, s) % 60);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

function paneTemplate() {
  return `
    <div class="paneDock">
      <div class="paneTeam left">
        <div class="tname"></div>
        <div class="score"></div>
        <div class="pts">
          <button data-act="plus" title="+1">+1</button>
          <button data-act="plus3" title="+3">+3</button>
          <button data-act="minus" title="-1">−1</button>
          <button data-act="win" class="winBtn">勝出</button>
        </div>
      </div>
      <div class="paneCenter">
        <div class="matchTag"></div>
        <div class="paneTimer" contenteditable="true" spellcheck="false" title="點擊後輸入時間">${mmss(db.matchSec)}</div>
        <div class="panePen hidden">
          <div class="penTimer">${mmss(PENALTY_SEC)}</div>
          <div class="penMeta">
            <span class="penTurn" title="點擊可切換射門隊伍"></span>
            <span class="penLabel">十二碼 · 5 秒</span>
            <button data-act="drawDone" class="penSkip">和局完結</button>
          </div>
        </div>
        <div class="paneCtrls">
          <button data-act="start" class="primary">開始</button>
          <button data-act="reset">重設</button>
          <button data-act="swap">交換</button>
          <button data-act="split" class="splitBtn">並行</button>
          <button data-act="window" class="windowBtn">視窗</button>
          <button data-act="expand" class="expandBtn">全屏</button>
          <button data-act="back" class="backBtn">返回</button>
        </div>
        <div class="keyHint"></div>
      </div>
      <div class="paneTeam right">
        <div class="tname"></div>
        <div class="score"></div>
        <div class="pts">
          <button data-act="plus" title="+1">+1</button>
          <button data-act="plus3" title="+3">+3</button>
          <button data-act="minus" title="-1">−1</button>
          <button data-act="win" class="winBtn">勝出</button>
        </div>
      </div>
    </div>
    <div class="paneStage">
      <video class="paneCam" autoplay playsinline muted></video>
      <div class="liveBadge"><span class="dot"></span><span class="liveText">LIVE</span><span class="clock"></span></div>
      <div class="subtitle"><div class="subtitleText"></div></div>
      <div class="edgeFx"></div>
      <div class="finalTag">最後 30 秒</div>
      <div class="paneNotice"></div>
      <div class="camMsg"></div>
      <div class="paneBanner"></div>
      <div class="paneResults hidden"></div>
    </div>`;
}

export class MatchPane {
  constructor({ slot, id, isSplit, onSave, onExpand, onBack, onCelebrate, onSplit, onWindow, cameraId }) {
    this.slot = slot;
    this.id = id;
    this.isSplit = !!isSplit;
    this.onSave = onSave;
    this.onExpand = onExpand;
    this.onBack = onBack;
    this.onCelebrate = onCelebrate;
    this.onSplit = onSplit;
    this.onWindow = onWindow;
    this.expanded = false;
    this.stream = null;
    this.cameraId = cameraId || null;
    this.destroyed = false;
    this.bannerTimer = null;
    this.resultTimer = null;

    this.el = document.createElement('section');
    this.el.className = 'matchPane';
    this.el.dataset.slot = String(slot);
    this.el.innerHTML = paneTemplate();

    const r = this.el;
    this.refs = {
      dock: r.querySelector('.paneDock'),
      teams: [...r.querySelectorAll('.paneTeam')],
      names: [...r.querySelectorAll('.tname')],
      scores: [...r.querySelectorAll('.score')],
      pts: [...r.querySelectorAll('.pts')],
      timer: r.querySelector('.paneTimer'),
      pen: r.querySelector('.panePen'),
      penTimer: r.querySelector('.penTimer'),
      penTurn: r.querySelector('.penTurn'),
      matchTag: r.querySelector('.matchTag'),
      start: r.querySelector('[data-act="start"]'),
      reset: r.querySelector('[data-act="reset"]'),
      expand: r.querySelector('[data-act="expand"]'),
      back: r.querySelector('[data-act="back"]'),
      keyHint: r.querySelector('.keyHint'),
      stage: r.querySelector('.paneStage'),
      video: r.querySelector('.paneCam'),
      liveBadge: r.querySelector('.liveBadge'),
      liveText: r.querySelector('.liveText'),
      clock: r.querySelector('.clock'),
      subtitle: r.querySelector('.subtitleText'),
      finalTag: r.querySelector('.finalTag'),
      notice: r.querySelector('.paneNotice'),
      camMsg: r.querySelector('.camMsg'),
      banner: r.querySelector('.paneBanner'),
      results: r.querySelector('.paneResults')
    };

    this.cur = this.buildCur();
    this.bind();
    if (this.isSplit) this.refs.back.classList.add('hidden');
    this.render();
    this.watchWidth();
    this.connectCamera();

    if (this.cur && !this.cur.done && this.cur.phase !== 'penalty' && this.cur.started && this.cur.remaining <= 0) {
      setTimeout(() => {
        if (this.destroyed || !this.cur || this.cur.done || this.cur.phase === 'penalty') return;
        if (this.cur.sa === this.cur.sb) this.enterPenalty();
        else this.finish('time');
      }, 0);
    }
  }

  buildCur() {
    const m = model()[this.id];
    if (!m) return null;
    if (m.finished) {
      return {
        id: this.id,
        flipped: false,
        done: true,
        stale: false,
        sa: m.sa,
        sb: m.sb,
        events: clone(m.r.events || []),
        total: db.matchSec,
        remaining: 0,
        running: false,
        started: true,
        endAt: null,
        duration: m.r.duration || 0,
        phase: 'match',
        pen: null,
        teams: { a: m.a, b: m.b }
      };
    }

    let draft = db.drafts[this.id];
    if (draft && draft.a !== undefined && (draft.a !== m.a || draft.b !== m.b)) draft = null;
    const total = draft?.total || db.matchSec;
    const savedRemaining = draft?.remaining ?? total;
    const now = Date.now();
    const timedOut = !!(draft?.running && draft.endAt && draft.endAt <= now);
    const running = !!(draft?.running && draft.endAt && draft.endAt > now);
    const remaining = timedOut
      ? 0
      : running
        ? Math.max(0, Math.ceil((draft.endAt - now) / 1000))
        : savedRemaining;

    const phase = draft?.phase === 'penalty' ? 'penalty' : 'match';
    const savedPen = draft?.pen || null;
    const penTimedOut = !!(phase === 'penalty' && savedPen?.running && savedPen.endAt && savedPen.endAt <= now);
    const penRunning = !!(phase === 'penalty' && savedPen?.running && savedPen.endAt && savedPen.endAt > now);
    const penRemaining = phase !== 'penalty'
      ? PENALTY_SEC
      : penTimedOut
        ? 0
        : penRunning
          ? Math.max(0, Math.ceil((savedPen.endAt - now) / 1000))
          : Math.max(0, Number(savedPen?.remaining ?? PENALTY_SEC) || 0);

    return {
      id: this.id,
      flipped: false,
      done: false,
      stale: false,
      sa: draft?.sa || 0,
      sb: draft?.sb || 0,
      events: clone(draft?.events || []),
      total,
      remaining,
      running,
      started: !!draft?.started,
      endAt: running ? draft.endAt : null,
      duration: 0,
      phase,
      pen: phase === 'penalty'
        ? {
            total: PENALTY_SEC,
            remaining: penRemaining,
            running: penRunning,
            endAt: penRunning ? Number(savedPen.endAt) : null,
            turn: Number(savedPen?.turn) === 1 ? 1 : 0,
            used: penRunning || !!savedPen?.used
          }
        : null,
      teams: { a: m.a, b: m.b }
    };
  }

  bind() {
    this.refs.dock.addEventListener('click', event => {
      const button = event.target.closest('button[data-act]');
      if (!button || button.disabled) return;
      const act = button.dataset.act;
      if (act === 'plus' || act === 'plus3' || act === 'minus' || act === 'win') {
        const side = button.closest('.paneTeam').classList.contains('left') ? 0 : 1;
        if (act === 'win') {
          if (this.cur && !this.cur.done) this.finish('win', this.teamAtSide(side));
        } else {
          this.addPoint(side, act === 'plus' ? 1 : act === 'plus3' ? 3 : -1);
        }
        return;
      }
      if (act === 'drawDone') { this.finish('time'); return; }
      if (act === 'start') { unlockAudio(); this.toggle(); }
      if (act === 'reset') this.reset();
      if (act === 'swap') this.swap();
      if (act === 'split') this.onSplit?.(this.slot);
      if (act === 'window') this.onWindow?.(this.id);
      if (act === 'expand') this.onExpand?.(this.slot);
      if (act === 'back') this.onBack?.();
    });

    this.refs.timer.addEventListener('focus', () => {
      const range = document.createRange();
      range.selectNodeContents(this.refs.timer);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });

    this.refs.timer.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.refs.timer.blur();
        return;
      }
      if (event.key.length === 1 && !/[0-9:]/.test(event.key)) event.preventDefault();
    });

    this.refs.timer.addEventListener('blur', () => {
      if (!this.cur || this.cur.started || this.cur.done || this.cur.phase === 'penalty') { this.renderTimer(); return; }
      const parts = this.refs.timer.textContent.split(':').map(p => p.replace(/\D/g, ''));
      let minutes;
      let seconds;
      if (parts.length >= 2) {
        minutes = +parts[0] || 0;
        seconds = +parts[1] || 0;
      } else {
        const digits = parts[0] || '';
        minutes = +digits.slice(0, -2) || 0;
        seconds = +digits.slice(-2) || 0;
      }
      this.cur.total = this.cur.remaining = Math.max(1, Math.min(99, minutes) * 60 + Math.min(59, seconds));
      this.persistDraft();
      this.commitDraft();
      this.render();
    });

    this.refs.penTurn.addEventListener('click', () => {
      if (!this.cur || this.cur.done || this.cur.stale || this.cur.phase !== 'penalty') return;
      this.cur.pen.turn = this.cur.pen.turn === 0 ? 1 : 0;
      this.persistDraft();
      this.onSave?.({ type: 'draft', id: this.id, draft: db.drafts[this.id] || null });
      this.render();
    });
  }

  watchWidth() {
    this.widthObserver = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect?.width || this.el.clientWidth;
      this.el.classList.toggle('narrow', width < 540);
    });
    this.widthObserver.observe(this.el);
  }

  async connectCamera() {
    if (!this.refs.video) return;
    const otherSlot = this.slot === 0 ? 'right' : 'left';
    const device = this.cameraId
      ? null
      : cameraForSlot(this.slot === 0 ? 'left' : 'right', otherSlot);
    const deviceId = this.cameraId || device?.deviceId || '';
    if (!deviceId) {
      this.refs.camMsg.textContent = '找不到攝影機 — 請連接 DroidCam 後在控制台選擇';
      return;
    }
    this.refs.camMsg.textContent = '正在連接攝影機…';
    const result = await attachCamera(this.refs.video, deviceId, { dual: this.isSplit });
    if (this.destroyed) { stopStream(result.stream); return; }
    if (result.error) {
      this.refs.camMsg.textContent = '無法開啟攝影機（' + result.error.name + '）— 請在控制台選擇其他攝影機';
      return;
    }
    this.stream = result.stream;
    this.cameraId = result.deviceId || deviceId;
    this.refs.camMsg.textContent = '';
  }

  async setCamera(deviceId) {
    stopStream(this.stream);
    this.stream = null;
    this.cameraId = deviceId || null;
    if (!this.cameraId) {
      const otherSlot = this.slot === 0 ? 'right' : 'left';
      this.cameraId = cameraForSlot(this.slot === 0 ? 'left' : 'right', otherSlot)?.deviceId || null;
    }
    await this.connectCamera();
  }

  teamAtSide(side) {
    if (!this.cur) return null;
    const { a, b } = this.cur.teams;
    const left = this.cur.flipped ? b : a;
    const right = this.cur.flipped ? a : b;
    return side === 0 ? left : right;
  }

  scoreOf(team) {
    if (!this.cur) return 0;
    return team === this.cur.teams.a ? this.cur.sa : this.cur.sb;
  }

  elapsed() {
    return Math.max(0, this.cur.total - this.cur.remaining);
  }

  renderTimer() {
    if (!this.cur) return;
    const c = this.cur;
    const pen = c.phase === 'penalty' && !c.done;
    this.refs.timer.classList.toggle('hidden', pen);
    this.refs.pen.classList.toggle('hidden', !pen);

    if (pen) {
      this.refs.penTimer.textContent = mmss(c.pen.remaining);
      this.refs.penTimer.classList.toggle('over', c.pen.remaining === 0 && !c.pen.running);
      const team = this.teamAtSide(c.pen.turn);
      this.refs.penTurn.textContent = teamName(team);
      this.refs.penTurn.style.setProperty('--c', teamColor(team));
      this.refs.stage.classList.remove('final', 'urgent');
      this.refs.start.textContent = c.pen.running ? '暫停' : (c.pen.remaining === 0 ? '下一球' : '開始十二碼');
      this.refs.start.disabled = c.done || c.stale;
      this.refs.reset.disabled = c.done || c.stale;
      return;
    }

    this.refs.timer.textContent = mmss(c.done ? c.duration : c.remaining);
    this.refs.timer.contentEditable = (c.started || c.done) ? 'false' : 'true';
    const final = c.started && !c.done && c.remaining > 0 && c.remaining <= 30;
    this.refs.stage.classList.toggle('final', final);
    this.refs.stage.classList.toggle('urgent', final && c.remaining <= 10);
    this.refs.timer.classList.toggle('over', !c.done && c.started && c.remaining === 0);
    this.refs.start.textContent = c.running ? '暫停' : (c.remaining === 0 && !c.done ? '重新開始' : '開始');
    this.refs.start.disabled = c.done || c.stale;
    this.refs.reset.disabled = c.done || c.stale;
  }

  render() {
    if (!this.cur) return;
    const m = model()[this.id];
    if (!m) return;

    if (!this.cur.done && !this.cur.stale && (m.a !== this.cur.teams.a || m.b !== this.cur.teams.b)) {
      this.markStale();
    }

    const t = [this.teamAtSide(0), this.teamAtSide(1)];
    this.refs.teams.forEach((el, side) => {
      const team = t[side];
      el.style.setProperty('--c', teamColor(team));
      this.refs.names[side].textContent = teamName(team);
      this.refs.scores[side].textContent = this.cur[team === this.cur.teams.a ? 'sa' : 'sb'];
      this.refs.pts[side].querySelectorAll('button').forEach(b => {
        b.disabled = this.cur.done || this.cur.stale;
      });
    });

    this.refs.liveBadge.classList.toggle('done', this.cur.done);
    this.refs.liveText.textContent = this.cur.done ? '已完結' : 'LIVE';
    this.refs.matchTag.textContent = this.cur.phase === 'penalty'
      ? `${m.id} · ${m.round} · 十二碼`
      : `${m.id} · ${m.round}`;
    const line = `${db.announcement}　　⚽ ${m.id} · ${m.round}　${teamName(m.a)} vs ${teamName(m.b)}　　W = 勝　L = 負　　　　`;
    this.refs.subtitle.textContent = line + line;
    this.refs.keyHint.textContent = db.settings.showKeys ? (KEY_HINTS[this.slot] || '') : '';
    this.el.classList.toggle('done', this.cur.done);
    this.el.classList.toggle('stale', this.cur.stale);
    this.refs.notice.textContent = this.cur.stale ? '賽程已變更，請返回總覽重新開始此場' : '';
    this.refs.notice.classList.toggle('show', this.cur.stale);
    this.renderTimer();
  }

  markStale() {
    if (!this.cur || this.cur.done) return;
    this.cur.stale = true;
    this.cur.running = false;
    this.cur.endAt = null;
    if (this.cur.pen) {
      this.cur.pen.running = false;
      this.cur.pen.endAt = null;
    }
    this.persistDraft(true);
    this.render();
    this.commitDraft(true);
  }

  persistDraft(force = false) {
    if (!this.cur || this.cur.done || (this.cur.stale && !force)) return null;
    const c = this.cur;
    const untouched = c.phase !== 'penalty' && !c.started && c.events.length === 0
      && c.remaining === c.total && c.sa === 0 && c.sb === 0;
    if (untouched) {
      delete db.drafts[this.id];
      return null;
    }
    const draft = {
      a: c.teams.a,
      b: c.teams.b,
      sa: c.sa,
      sb: c.sb,
      events: c.events,
      total: c.total,
      remaining: c.remaining,
      started: c.started,
      running: c.running,
      endAt: c.running ? c.endAt : null,
      phase: c.phase === 'penalty' ? 'penalty' : 'match'
    };
    if (c.phase === 'penalty' && c.pen) {
      draft.pen = {
        remaining: c.pen.remaining,
        running: c.pen.running,
        endAt: c.pen.running ? c.pen.endAt : null,
        turn: c.pen.turn,
        used: !!c.pen.used
      };
    }
    db.drafts[this.id] = draft;
    return draft;
  }

  commitDraft(force = false) {
    const draft = this.persistDraft(force);
    this.onSave?.({ type: 'draft', id: this.id, draft });
  }

  startAt(at = Date.now(), silent = false) {
    if (!this.cur || this.cur.done || this.cur.stale) return false;
    if (this.cur.phase === 'penalty') return this.startPenaltyAt(at, silent);
    if (this.cur.running) return false;
    if (this.cur.remaining <= 0) this.cur.remaining = this.cur.total;
    this.cur.running = true;
    this.cur.started = true;
    this.cur.endAt = at + this.cur.remaining * 1000;
    this.persistDraft();
    if (!silent) this.onSave?.({ type: 'draft', id: this.id, draft: db.drafts[this.id] || null });
    this.render();
    return true;
  }

  pauseAt(at = Date.now(), silent = false) {
    if (!this.cur || this.cur.done || this.cur.stale) return false;
    if (this.cur.phase === 'penalty') return this.pausePenaltyAt(at, silent);
    if (!this.cur.running) return false;
    this.cur.remaining = Math.max(0, Math.ceil((this.cur.endAt - at) / 1000));
    this.cur.running = false;
    this.cur.endAt = null;
    this.persistDraft();
    if (!silent) this.onSave?.({ type: 'draft', id: this.id, draft: db.drafts[this.id] || null });
    this.render();
    return true;
  }

  startPenaltyAt(at = Date.now(), silent = false) {
    const c = this.cur;
    if (!c || c.done || c.stale || c.phase !== 'penalty' || !c.pen || c.pen.running) return false;
    if (c.pen.remaining <= 0) c.pen.remaining = c.pen.total;
    c.pen.running = true;
    c.pen.used = true;
    c.pen.endAt = at + c.pen.remaining * 1000;
    this.persistDraft();
    if (!silent) this.onSave?.({ type: 'draft', id: this.id, draft: db.drafts[this.id] || null });
    this.render();
    return true;
  }

  pausePenaltyAt(at = Date.now(), silent = false) {
    const c = this.cur;
    if (!c || c.phase !== 'penalty' || !c.pen || !c.pen.running) return false;
    c.pen.remaining = Math.max(0, Math.ceil((c.pen.endAt - at) / 1000));
    c.pen.running = false;
    c.pen.endAt = null;
    this.persistDraft();
    if (!silent) this.onSave?.({ type: 'draft', id: this.id, draft: db.drafts[this.id] || null });
    this.render();
    return true;
  }

  resetPenalty(silent = false) {
    const c = this.cur;
    if (!c || c.done || c.stale || c.phase !== 'penalty' || !c.pen) return;
    if (c.pen.used) {
      c.pen.turn = c.pen.turn === 0 ? 1 : 0;
      c.pen.used = false;
    }
    c.pen.running = false;
    c.pen.endAt = null;
    c.pen.remaining = c.pen.total;
    this.persistDraft();
    if (!silent) this.onSave?.({ type: 'draft', id: this.id, draft: db.drafts[this.id] || null });
    this.render();
  }

  enterPenalty() {
    if (!this.cur || this.cur.done || this.cur.stale || this.cur.phase === 'penalty') return;
    this.cur.phase = 'penalty';
    this.cur.running = false;
    this.cur.endAt = null;
    this.cur.pen = {
      total: PENALTY_SEC,
      remaining: PENALTY_SEC,
      running: false,
      endAt: null,
      turn: 0,
      used: false
    };
    buzzer();
    this.showBanner('和局 · 十二碼', '#ffc83d', false);
    this.persistDraft();
    this.onSave?.({ type: 'draft', id: this.id, draft: db.drafts[this.id] || null });
    this.render();
  }

  toggle() {
    if (!this.cur || this.cur.done || this.cur.stale) return;
    unlockAudio();
    if (this.cur.phase === 'penalty') {
      if (this.cur.pen.running) this.pausePenaltyAt();
      else this.startPenaltyAt();
      return;
    }
    if (this.cur.running) this.pauseAt();
    else this.startAt();
  }
  reset(silent = false) {
    if (!this.cur || this.cur.done || this.cur.stale) return;
    if (this.cur.phase === 'penalty') { this.resetPenalty(silent); return; }
    this.cur.running = false;
    this.cur.endAt = null;
    this.cur.started = false;
    this.cur.remaining = this.cur.total;
    this.persistDraft();
    if (!silent) this.onSave?.({ type: 'draft', id: this.id, draft: db.drafts[this.id] || null });
    this.render();
  }

  swap() {
    if (!this.cur || this.cur.done || this.cur.stale) return;
    this.cur.flipped = !this.cur.flipped;
    this.render();
  }

  addPoint(side, delta) {
    if (!this.cur || this.cur.done || this.cur.stale) return;
    const m = model()[this.id];
    if (!m || m.a !== this.cur.teams.a || m.b !== this.cur.teams.b) { this.markStale(); return; }
    unlockAudio();
    const team = this.teamAtSide(side);
    if (team === null) return;
    const key = team === m.a ? 'sa' : 'sb';
    const next = Math.max(0, Math.min(99, this.cur[key] + delta));
    if (next === this.cur[key]) return;
    this.cur[key] = next;
    this.cur.events.push({ t: this.elapsed(), team, delta, sa: this.cur.sa, sb: this.cur.sb });
    beep(delta > 0 ? 660 : 330, 0.08, 'sine', 0.15);
    this.render();
    this.bump(side);
    this.commitDraft();
  }

  bump(side) {
    const score = this.refs.scores[side];
    score.classList.remove('bump');
    void score.offsetWidth;
    score.classList.add('bump');
  }

  finish(endedBy, winnerTeam = null) {
    if (!this.cur || this.cur.done || this.cur.stale) return;
    const m = model()[this.id];
    if (!m || m.a !== this.cur.teams.a || m.b !== this.cur.teams.b) { this.markStale(); return; }

    const endKind = endedBy === 'win' && this.cur.phase === 'penalty' ? 'penalty' : endedBy;
    let winner = null;
    let draw = false;
    if (endedBy === 'win') winner = winnerTeam;
    else if (this.cur.sa > this.cur.sb) winner = m.a;
    else if (this.cur.sb > this.cur.sa) winner = m.b;
    else draw = true;

    const duration = endedBy === 'time' ? this.cur.total : this.elapsed();
    const result = {
      a: m.a,
      b: m.b,
      sa: this.cur.sa,
      sb: this.cur.sb,
      winner,
      draw,
      duration,
      endedBy: endKind,
      events: clone(this.cur.events)
    };

    db.results[this.id] = result;
    delete db.drafts[this.id];
    this.cur.done = true;
    this.cur.running = false;
    this.cur.endAt = null;
    this.cur.duration = duration;
    this.cur.remaining = 0;
    if (this.cur.pen) this.cur.pen.running = false;
    this.onSave?.({ type: 'result', id: this.id, result });
    this.render();

    if (winner !== null) {
      const text = `${teamName(winner)} 勝出`;
      const color = teamColor(winner);
      if (this.isSplit) this.showBanner(text, color, true);
      this.onCelebrate?.(this, text, color, true);
      victory();
    } else {
      if (this.isSplit) this.showBanner('和局', '#ffc83d', false);
      this.onCelebrate?.(this, '和局', '#ffc83d', false);
    }

    clearTimeout(this.resultTimer);
    this.resultTimer = setTimeout(() => {
      if (!this.destroyed && this.cur?.done) this.showResults();
    }, this.isSplit ? 2600 : 4500);
  }

  showBanner(text, color, fireworks) {
    clearTimeout(this.bannerTimer);
    this.refs.banner.textContent = text;
    this.refs.banner.style.setProperty('--c', color);
    this.refs.banner.classList.toggle('draw', !fireworks);
    this.refs.banner.classList.add('show');
    this.bannerTimer = setTimeout(() => this.refs.banner.classList.remove('show'), 4000);
  }

  showResults() {
    if (!this.cur?.done) return;
    const result = db.results[this.id];
    if (!result) return;
    const m = model()[this.id];
    const panel = this.refs.results;
    const winLine = result.winner !== null
      ? `勝出：<b style="color:${teamColor(result.winner)}">${esc(teamName(result.winner))}</b>`
      : '和局：尚未指定晉級隊伍（可選擇，也可以跳過）';
    const setButtons = result.winner === null
      ? `<div class="row"><button data-set="${m.a}">${esc(teamName(m.a))} 晉級</button><button data-set="${m.b}">${esc(teamName(m.b))} 晉級</button></div>`
      : '';
    const events = result.events.length
      ? result.events.map(e => `<div class="ev">${mmss(e.t)} · <span style="color:${teamColor(e.team)}">${esc(teamName(e.team))}</span> ${e.delta > 0 ? '+' + e.delta : e.delta} <span>(${e.sa} : ${e.sb})</span></div>`).join('')
      : '<div class="ev">沒有得分紀錄</div>';

    panel.innerHTML = `<div class="rcard">
      <div class="rhead">${m.id} · ${esc(m.round)}</div>
      <div class="rscore"><span style="color:${teamColor(m.a)}">${esc(teamName(m.a))}</span><b>${result.sa} : ${result.sb}</b><span style="color:${teamColor(m.b)}">${esc(teamName(m.b))}</span></div>
      <div class="rwin">${winLine}</div>
      ${setButtons}
      <div class="rdur">用時 ${mmss(result.duration)} · ${result.endedBy === 'time' ? '時間到' : result.endedBy === 'penalty' ? '十二碼' : '裁判按下勝出'}</div>
      <h3>得分紀錄</h3>
      <div class="timeline">${events}</div>
      <div class="row" style="margin-top:12px"><button data-r="back">返回總覽</button><button data-r="restart">重新開始此場</button></div>
    </div>`;
    panel.classList.remove('hidden');

    panel.querySelectorAll('[data-set]').forEach(button => {
      button.onclick = () => {
        result.winner = Number(button.dataset.set);
        result.draw = false;
        this.onSave?.({ type: 'result', id: this.id, result });
        this.showResults();
        this.render();
      };
    });
    panel.querySelector('[data-r="back"]').onclick = () => this.onBack?.();
    panel.querySelector('[data-r="restart"]').onclick = () => {
      if (!confirm('重新開始會清除此場賽果，後續場次可能受影響。確定？')) return;
      delete db.results[this.id];
      this.onSave?.({ type: 'resultDelete', id: this.id });
      this.hideResults();
      this.cur = this.buildCur();
      this.render();
    };
  }

  hideResults() {
    this.refs.results.classList.add('hidden');
    this.refs.results.innerHTML = '';
  }

  applyRemoteDraft(draft) {
    if (!this.cur || this.cur.done) return;
    if (!draft) {
      this.hideResults();
      this.cur.sa = 0;
      this.cur.sb = 0;
      this.cur.events = [];
      this.cur.remaining = this.cur.total;
      this.cur.started = false;
      this.cur.running = false;
      this.cur.endAt = null;
      this.cur.phase = 'match';
      this.cur.pen = null;
      this.render();
      return;
    }
    if (draft.a !== undefined && (draft.a !== this.cur.teams.a || draft.b !== this.cur.teams.b)) return;
    this.cur.sa = draft.sa || 0;
    this.cur.sb = draft.sb || 0;
    this.cur.events = clone(draft.events || []);
    this.cur.total = draft.total || this.cur.total;
    this.cur.remaining = draft.remaining ?? this.cur.remaining;
    this.cur.started = !!draft.started;
    this.cur.running = !!draft.running && Number.isFinite(Number(draft.endAt));
    this.cur.endAt = this.cur.running ? Number(draft.endAt) : null;
    if (this.cur.running) {
      this.cur.remaining = Math.max(0, Math.ceil((this.cur.endAt - Date.now()) / 1000));
    }
    this.cur.phase = draft.phase === 'penalty' ? 'penalty' : 'match';
    const pen = draft.pen;
    if (this.cur.phase === 'penalty' && pen) {
      this.cur.pen = {
        total: PENALTY_SEC,
        remaining: Math.max(0, Number(pen.remaining ?? PENALTY_SEC) || 0),
        running: !!pen.running && Number.isFinite(Number(pen.endAt)),
        endAt: null,
        turn: Number(pen.turn) === 1 ? 1 : 0,
        used: !!pen.used || (!!pen.running && Number.isFinite(Number(pen.endAt)))
      };
      if (this.cur.pen.running) {
        this.cur.pen.endAt = Number(pen.endAt);
        this.cur.pen.remaining = Math.max(0, Math.ceil((this.cur.pen.endAt - Date.now()) / 1000));
      }
    } else {
      this.cur.phase = 'match';
      this.cur.pen = null;
    }
    this.render();
  }

  applyRemoteResult(result) {
    if (!this.cur || !result) return;
    if (result.a !== undefined && (result.a !== this.cur.teams.a || result.b !== this.cur.teams.b)) {
      this.markStale();
      return;
    }
    this.cur.done = true;
    this.cur.stale = false;
    this.cur.sa = result.sa;
    this.cur.sb = result.sb;
    this.cur.events = clone(result.events || []);
    this.cur.duration = result.duration || 0;
    this.cur.running = false;
    this.cur.endAt = null;
    this.cur.remaining = 0;
    if (this.cur.pen) this.cur.pen.running = false;
    this.render();
    clearTimeout(this.resultTimer);
    this.resultTimer = setTimeout(() => {
      if (!this.destroyed) this.showResults();
    }, 500);
  }

  applyRemoteResultDelete() {
    this.hideResults();
    this.cur = this.buildCur();
    this.render();
  }

  tick(now = Date.now()) {
    if (!this.cur || this.cur.done) return false;
    if (this.cur.phase === 'penalty') return this.tickPenalty(now);
    if (!this.cur.running) return false;
    const next = Math.max(0, Math.ceil((this.cur.endAt - now) / 1000));
    if (next === this.cur.remaining) return false;
    this.cur.remaining = next;
    if (next <= 0) {
      this.cur.remaining = 0;
      this.cur.running = false;
      this.cur.endAt = null;
      if (this.cur.sa === this.cur.sb) {
        this.enterPenalty();
        return true;
      }
      buzzer();
      this.finish('time');
      return true;
    }
    if (next <= 30) tickSound();
    this.renderTimer();
    return true;
  }

  tickPenalty(now = Date.now()) {
    const c = this.cur;
    if (!c?.pen || !c.pen.running) return false;
    const next = Math.max(0, Math.ceil((c.pen.endAt - now) / 1000));
    if (next === c.pen.remaining) return false;
    c.pen.remaining = next;
    if (next <= 0) {
      c.pen.remaining = 0;
      c.pen.running = false;
      c.pen.endAt = null;
      c.pen.used = false;
      c.pen.turn = c.pen.turn === 0 ? 1 : 0;
      buzzer();
      this.persistDraft();
      this.onSave?.({ type: 'draft', id: this.id, draft: db.drafts[this.id] || null });
      this.render();
      return true;
    }
    if (next <= 3) tickSound();
    this.renderTimer();
    return true;
  }

  setExpanded(value) {
    this.expanded = !!value;
    this.el.classList.toggle('expanded', this.expanded);
    if (this.refs.expand) this.refs.expand.textContent = this.expanded ? '返回並行' : '全屏';
    if (this.refs.back) this.refs.back.classList.toggle('hidden', this.isSplit && !this.expanded);
  }

  updateClock(text) {
    this.refs.clock.textContent = text;
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.bannerTimer);
    clearTimeout(this.resultTimer);
    this.widthObserver?.disconnect();
    stopStream(this.stream);
    this.stream = null;
    this.el.remove();
  }
}
