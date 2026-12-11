import { db, model, SEGMENT_COUNT } from './state.js';
import { unlockAudio, tickSound, buzzer } from './audio.js';
import { attachCamera, stopStream, cameraForSlot } from './camera.js';

const pad = n => String(n).padStart(2, '0');
const mmss = s => pad(Math.floor(Math.max(0, s) / 60)) + ':' + pad(Math.max(0, s) % 60);
const clampTime = s => Math.max(1, Math.min(99 * 60 + 59, s));

function paneTemplate() {
  return `
    <div class="paneStage">
      <video class="paneCam" autoplay playsinline muted></video>
      <div class="paneTimerWrap">
        <div class="paneTimer" contenteditable="true" spellcheck="false" title="點擊後輸入時間">08:00</div>
        <div class="paneSeg"></div>
      </div>
      <div class="paneCount"></div>
      <div class="paneControls">
        <button data-act="start" class="primary">開始</button>
        <button data-act="next">下一段</button>
        <button data-act="reset">重設</button>
      </div>
      <div class="camMsg"></div>
    </div>`;
}

export class MatchPane {
  constructor({ matchId, slot, isSplit, cameraId, onToggle, onNext, onReset, onChange, onTimeUp }) {
    this.matchId = matchId;
    this.slot = slot;
    this.isSplit = !!isSplit;
    this.cameraId = cameraId || null;
    this.stream = null;
    this.destroyed = false;
    this.counting = false;
    this.countShown = '';
    this.onToggle = onToggle;
    this.onNext = onNext;
    this.onReset = onReset;
    this.onChange = onChange;
    this.onTimeUp = onTimeUp;

    this.el = document.createElement('section');
    this.el.className = 'matchPane';
    this.el.dataset.slot = String(slot);
    this.el.dataset.match = matchId;
    this.el.innerHTML = paneTemplate();

    const r = this.el;
    this.refs = {
      stage: r.querySelector('.paneStage'),
      timer: r.querySelector('.paneTimer'),
      seg: r.querySelector('.paneSeg'),
      start: r.querySelector('[data-act="start"]'),
      next: r.querySelector('[data-act="next"]'),
      reset: r.querySelector('[data-act="reset"]'),
      video: r.querySelector('.paneCam'),
      count: r.querySelector('.paneCount'),
      camMsg: r.querySelector('.camMsg')
    };

    this.cur = this.buildCur();
    this.bind();
    this.render();
    this.connectCamera();
  }

  buildCur() {
    const m = model()[this.matchId];
    if (!m) return null;
    if (m.finished) {
      return {
        done: true,
        total: db.matchSec,
        remaining: 0,
        segment: m.result?.segment || 1,
        running: false,
        started: true,
        endAt: null,
        duration: m.result?.duration || 0
      };
    }
    const draft = m.draft;
    const total = draft?.total || db.matchSec;
    const saved = draft?.remaining ?? total;
    const now = Date.now();
    const timedOut = !!(draft?.running && draft.endAt && draft.endAt <= now);
    const running = !!(draft?.running && draft.endAt && draft.endAt > now);
    return {
      done: false,
      total,
      segment: draft?.segment || 1,
      remaining: timedOut ? 0 : running ? Math.max(0, Math.ceil((draft.endAt - now) / 1000)) : saved,
      running,
      started: !!draft?.started,
      endAt: running ? draft.endAt : null,
      duration: 0
    };
  }

  bind() {
    this.refs.start.addEventListener('click', () => {
      unlockAudio();
      this.onToggle?.(this);
    });
    this.refs.next.addEventListener('click', () => this.onNext?.(this));
    this.refs.reset.addEventListener('click', () => this.onReset?.(this));

    this.refs.timer.addEventListener('focus', () => {
      if (this.refs.timer.contentEditable !== 'true') return;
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
      if (!this.cur || this.cur.started || this.cur.done) {
        this.renderTimer();
        return;
      }
      const parts = this.refs.timer.textContent.split(':').map(part => part.replace(/\D/g, ''));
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
      const value = clampTime(Math.min(99, minutes) * 60 + Math.min(59, seconds));
      this.cur.total = value;
      this.cur.remaining = value;
      this.persistDraft();
      this.render();
      this.onChange?.(this);
    });
  }

  async connectCamera() {
    if (!this.refs.video) return;
    const otherSlot = this.slot === 0 ? 'right' : 'left';
    const device = this.cameraId
      ? null
      : cameraForSlot(this.slot === 0 ? 'left' : 'right', otherSlot);
    const deviceId = this.cameraId || device?.deviceId || '';
    if (!deviceId) {
      this.refs.camMsg.textContent = '找不到攝影機 — 請連接後在控制台選擇';
      return;
    }
    this.refs.camMsg.textContent = '正在連接攝影機…';
    const result = await attachCamera(this.refs.video, deviceId, { dual: this.isSplit });
    if (this.destroyed) {
      stopStream(result.stream);
      return;
    }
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

  persistDraft() {
    if (!this.cur || this.cur.done) return null;
    const m = model()[this.matchId];
    if (!m || !m.complete) return null;
    const old = db.drafts[this.matchId];
    const points = old && Array.isArray(old.points) && old.points.length === 4
      ? old.points
      : [0, 0, 0, 0];
    db.drafts[this.matchId] = {
      teams: [...m.teams],
      points: [...points],
      total: this.cur.total,
      remaining: this.cur.remaining,
      segment: this.cur.segment,
      started: this.cur.started,
      running: this.cur.running,
      endAt: this.cur.running ? this.cur.endAt : null
    };
    return db.drafts[this.matchId];
  }

  canStart() {
    return !!this.cur && !this.cur.done && !this.cur.running && this.cur.remaining > 0;
  }

  setCountdown(value) {
    this.counting = value !== null;
    const shown = this.counting ? String(value) : '';
    if (shown !== this.countShown) {
      this.countShown = shown;
      this.refs.count.innerHTML = shown ? `<span class="paneCountNum">${shown}</span>` : '';
    }
    this.renderTimer();
  }

  nextSegment() {
    if (!this.cur || this.cur.done || this.cur.running || this.cur.segment >= SEGMENT_COUNT) return false;
    this.cur.segment += 1;
    this.cur.total = db.matchSec;
    this.cur.remaining = db.matchSec;
    this.cur.started = false;
    this.persistDraft();
    this.render();
    return true;
  }

  startAt(at = Date.now()) {
    if (!this.cur || this.cur.done || this.cur.running || this.cur.remaining <= 0) return false;
    this.cur.started = true;
    this.cur.running = true;
    this.cur.endAt = at + this.cur.remaining * 1000;
    this.persistDraft();
    this.render();
    return true;
  }

  pauseAt(at = Date.now()) {
    if (!this.cur || this.cur.done || !this.cur.running) return false;
    this.cur.remaining = Math.max(0, Math.ceil((this.cur.endAt - at) / 1000));
    this.cur.running = false;
    this.cur.endAt = null;
    this.persistDraft();
    this.render();
    return true;
  }

  toggle() {
    if (!this.cur || this.cur.done) return false;
    return this.cur.running ? this.pauseAt() : this.startAt();
  }

  resetTimer() {
    if (!this.cur || this.cur.done) return null;
    this.cur.total = db.matchSec;
    this.cur.remaining = db.matchSec;
    this.cur.segment = 1;
    this.cur.running = false;
    this.cur.endAt = null;
    this.cur.started = false;
    this.persistDraft();
    this.render();
    return this.persistDraft();
  }

  tick(now = Date.now()) {
    if (!this.cur || this.cur.done || !this.cur.running) return false;
    const next = Math.max(0, Math.ceil((this.cur.endAt - now) / 1000));
    if (next === this.cur.remaining) return false;
    this.cur.remaining = next;
    if (next <= 0) {
      this.cur.remaining = 0;
      this.cur.running = false;
      this.cur.endAt = null;
      this.persistDraft();
      buzzer();
      this.render();
      this.onTimeUp?.(this);
      return true;
    }
    if (next <= 30) tickSound();
    this.renderTimer();
    return true;
  }

  renderTimer() {
    if (!this.cur) return;
    const c = this.cur;
    this.refs.timer.textContent = mmss(c.done ? 0 : c.remaining);
    this.refs.timer.contentEditable = c.done || c.started || this.counting ? 'false' : 'true';
    this.refs.timer.classList.toggle('over', c.done || (!c.running && c.remaining === 0));
    this.refs.timer.classList.toggle('final', !c.done && c.started && c.remaining > 0 && c.remaining <= 30);
    this.refs.seg.textContent = `第 ${c.segment} / ${SEGMENT_COUNT} 段`;
    this.refs.start.textContent = c.done ? '已結束' : this.counting ? '取消' : c.running ? '暫停' : '開始';
    this.refs.start.disabled = c.done || (!this.counting && !c.running && c.remaining <= 0);
    this.refs.next.disabled = c.done || c.running || this.counting || c.segment >= SEGMENT_COUNT;
    this.refs.reset.disabled = c.done;
  }

  render() {
    if (!this.cur) return;
    this.el.classList.toggle('done', this.cur.done);
    this.el.classList.toggle('stale', !!model()[this.matchId]?.stale);
    this.renderTimer();
  }

  reload() {
    this.cur = this.buildCur();
    this.render();
  }

  destroy() {
    this.destroyed = true;
    stopStream(this.stream);
    this.stream = null;
    this.el.remove();
  }
}
