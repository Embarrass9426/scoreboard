import { db } from './state.js';

let ctx = null;
let bgmEl = null;
let lastTick = 0;
let lastBuzz = 0;

export function initAudio() {
  bgmEl = document.getElementById('bgm');
  if (bgmEl) bgmEl.volume = 0.3;
}

export function unlockAudio() {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {
    ctx = null;
  }
}

function canHear() {
  return document.hasFocus();
}

export function beep(freq, duration, type = 'sine', volume = 0.15) {
  if (!ctx || !db.settings.sfx || !canHear()) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function countdownSound() {
  const silent = { stop() {} };
  if (!ctx || !db.settings.sfx || !canHear()) return silent;
  const t0 = ctx.currentTime;
  const nodes = [];
  for (let i = 0; i < 4; i++) {
    const go = i === 3;
    const when = t0 + i;
    const duration = go ? 0.5 : 0.15;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = go ? 880 : 660;
    gain.gain.setValueAtTime(0.18, when);
    gain.gain.exponentialRampToValueAtTime(0.001, when + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + duration + 0.02);
    nodes.push({ osc, gain });
  }
  return {
    stop() {
      const now = ctx.currentTime;
      nodes.forEach(({ osc, gain }) => {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(0, now);
        try { osc.stop(now); } catch {}
      });
    }
  };
}

export function tickSound() {
  const now = Date.now();
  if (now - lastTick < 800) return;
  lastTick = now;
  beep(1200, 0.05, 'square', 0.06);
}

function tones(notes) {
  if (!ctx || !db.settings.sfx || !canHear()) return;
  const t0 = ctx.currentTime;
  notes.forEach(([freq, start, duration]) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.2, t0 + start);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + start + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0 + start);
    osc.stop(t0 + start + duration + 0.02);
  });
}

export function segmentSound() {
  tones([[784, 0, 0.18], [1046, 0.16, 0.35]]);
}

export function buzzer() {
  const now = Date.now();
  if (now - lastBuzz < 200) return;
  lastBuzz = now;
  beep(180, 1.2, 'sawtooth', 0.25);
}

let noiseBuf = null;

function noiseSource() {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  return src;
}

export function launchSound() {
  if (!ctx || !db.settings.sfx || !canHear()) return;
  const t0 = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(260, t0);
  osc.frequency.exponentialRampToValueAtTime(1400, t0 + 0.5);
  gain.gain.setValueAtTime(0.08, t0);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.55);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + 0.6);
}

export function boomSound() {
  if (!ctx || !db.settings.sfx || !canHear()) return;
  const t0 = ctx.currentTime;
  const src = noiseSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(1200, t0);
  filter.frequency.exponentialRampToValueAtTime(90, t0 + 0.9);
  gain.gain.setValueAtTime(0.5, t0);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + 1);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(t0, 0, 1);
}

export function ding() {
  tones([[784, 0, 0.12], [988, 0.12, 0.12], [1175, 0.24, 0.5]]);
}

export function fanfare() {
  tones([[523, 0, 0.18], [659, 0.16, 0.18], [784, 0.32, 0.18], [1046, 0.48, 1.2], [784, 0.48, 1.2], [1318, 0.48, 1.2]]);
}

export function drumRoll(seconds) {
  const silent = { stop() {} };
  if (!ctx || !db.settings.sfx || !canHear()) return silent;
  const t0 = ctx.currentTime;
  const hits = [];
  for (let t = 0; t < seconds;) {
    const p = t / seconds;
    const src = noiseSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    filter.type = 'bandpass';
    filter.frequency.value = 1800;
    filter.Q.value = 0.8;
    gain.gain.setValueAtTime(0.03 + 0.12 * p, t0 + t);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + t + 0.07);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t0 + t, 0, 0.08);
    hits.push(src);
    t += 0.12 - 0.09 * p;
  }
  return {
    stop() {
      const now = ctx.currentTime;
      hits.forEach(src => {
        try { src.stop(now); } catch {}
      });
    }
  };
}

export function updateBgm(running) {
  if (!bgmEl) return;
  if (db.settings.bgm && running && canHear()) {
    if (bgmEl.paused) bgmEl.play().catch(() => {});
  } else {
    bgmEl.pause();
  }
}

export function refreshAudio(running) {
  updateBgm(running);
}
