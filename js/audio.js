import { db } from './state.js';

let ctx = null;
let bgmEl = null;
let victoryEl = null;
let lastTick = 0;
let lastVictory = 0;

export function initAudio() {
  bgmEl = document.getElementById('bgm');
  victoryEl = document.getElementById('victory');
  if (bgmEl) bgmEl.volume = 0.3;
  if (victoryEl) victoryEl.volume = 0.8;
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

export function tickSound() {
  const now = Date.now();
  if (now - lastTick < 800) return;
  lastTick = now;
  beep(1200, 0.05, 'square', 0.06);
}

export function buzzer() {
  beep(180, 1.2, 'sawtooth', 0.25);
}

export function victory() {
  if (!db.settings.sfx || !canHear() || !victoryEl) return;
  const now = Date.now();
  const delay = Math.max(0, 500 - (now - lastVictory));
  lastVictory = now + delay;
  setTimeout(() => {
    try {
      victoryEl.currentTime = 0;
      victoryEl.play().catch(() => {});
    } catch {}
  }, delay);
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
