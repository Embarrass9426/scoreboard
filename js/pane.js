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
        <button data-act="prev">上一段</button>
        <button data-act="next">下一段</button>
        <button data-act="reset">重設</button>
      </div>
      <div class="camMsg"></div>
    </div>`;
}

export class MatchPane {
  constructor({ matchId, slot, isSplit, cameraId, onToggle, onSegment, onReset, onChange, onTimeUp, onOpen }) {
    this.matchId = matchId;
    this.slot = slot;
    this.isSplit = !!isSplit;
    this.cameraId = cameraId || null;
    this.stream = null;
    this.destroyed = false;
    this.counting = false;
    this.countShown = '';
    this.goUntil = 0;
    this.onToggle = onToggle;
    this.onSegment = onSegment;
    this.onReset = onReset;
    this.onChange = onChange;
    this.onTimeUp = onTimeUp;
    this.onOpen = onOpen;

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
      prev: r.querySelector('[data-act="prev"]'),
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
        segTimes: [],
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
      segTimes: Array.isArray(draft?.segTimes) ? [...draft.segTimes] : [],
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
    this.refs.prev.addEventListener('click', () => this.onSegment?.(this, -1));
    this.refs.next.addEventListener('click', () => this.onSegment?.(this, 1));
    this.refs.reset.addEventListener('click', () => this.onReset?.(this));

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

    this.refs.timer.addEventListener('blur', () => this.applyTimeEdit());
  }

  applyTimeEdit() {
    if (!this.cur) {
      this.renderTimer();
      return;
    }
    if (this.cur.done && !this.onOpen?.(this)) {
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
    const c = this.cur;
    c.total = Math.max(c.total, value);
    c.remaining = value;
    if (c.running) c.endAt = Date.now() + value * 1000;
    this.persistDraft();
    this.render();
    this.onChange?.(this);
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
    if (!m) return null;
    const old = db.drafts[this.matchId];
    const points = old && Array.isArray(old.points) && old.points.length === 4
      ? old.points
      : [0, 0, 0, 0];
    db.drafts[this.matchId] = {
      teams: [...m.slots],
      points: [...points],
      total: this.cur.total,
      remaining: this.cur.remaining,
      segment: this.cur.segment,
      segTimes: [...this.cur.segTimes],
      started: this.cur.started,
      running: this.cur.running,
      endAt: this.cur.running ? this.cur.endAt : null
    };
    return db.drafts[this.matchId];
  }

  canStart() {
    return !!this.cur && !this.cur.done && !this.cur.running;
  }

  paintCount(key, html) {
    if (key === this.countShown) return;
    this.countShown = key;
    this.refs.count.innerHTML = html;
  }

  setCountdown(value) {
    this.counting = value !== null;
    this.goUntil = 0;
    if (value === null) this.paintCount('', '');
    else this.paintCount(String(value), `<span class="paneCountNum">${value}</span>`);
    this.renderTimer();
  }

  showGo(until) {
    this.counting = false;
    this.goUntil = until;
    this.paintCount('GO', '<span class="paneCountNum paneCountGo">開始!</span>');
    this.renderTimer();
  }

  goSegment(delta) {
    const c = this.cur;
    if (!c || c.done) return false;
    const target = c.segment + delta;
    if (target < 1) return false;
    const leaving = c.running ? Math.max(0, Math.ceil((c.endAt - Date.now()) / 1000)) : c.remaining;
    const segTimes = [...c.segTimes];
    segTimes[c.segment - 1] = leaving;
    const total = db.matchSec;
    const saved = segTimes[target - 1];
    const remaining = Number.isFinite(saved) && saved > 0 ? Math.min(saved, total) : total;
    c.segTimes = segTimes;
    c.segment = target;
    c.total = total;
    c.remaining = remaining;
    c.running = false;
    c.endAt = null;
    c.started = remaining < total;
    this.persistDraft();
    this.render();
    return true;
  }

  startAt(at = Date.now()) {
    if (!this.cur || this.cur.done || this.cur.running) return false;
    if (this.cur.remaining <= 0) this.cur.remaining = this.cur.total;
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

  tick(now = Date.now()) {
    if (this.goUntil && now >= this.goUntil) {
      this.goUntil = 0;
      this.paintCount('', '');
    }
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
    if (document.activeElement !== this.refs.timer) this.refs.timer.textContent = mmss(c.done ? 0 : c.remaining);
    this.refs.timer.classList.toggle('over', c.done || (!c.running && c.remaining === 0));
    this.refs.timer.classList.toggle('final', !c.done && c.started && c.remaining > 0 && c.remaining <= 30);
    this.refs.seg.textContent = c.segment <= SEGMENT_COUNT
      ? `第 ${c.segment} / ${SEGMENT_COUNT} 段`
      : `第 ${c.segment} 段`;
    this.refs.start.textContent = c.done ? '已結束' : this.counting ? '取消' : c.running ? '暫停' : '開始';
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
