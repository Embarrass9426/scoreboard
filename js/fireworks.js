import { launchSound, boomSound } from './audio.js';

const COLORS = ['#ffd166', '#ff6b6b', '#4ecdc4', '#5dade2', '#f78fb3', '#9be564', '#ffb27a'];
const GRAVITY = 220;
const ROCKET_SECONDS = 0.7;

let canvas = null;
let ctx = null;
let particles = [];
let rockets = [];
let raf = 0;
let last = 0;

const pick = () => COLORS[Math.floor(Math.random() * COLORS.length)];

function fit() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}

export function initFireworks(el) {
  canvas = el;
  ctx = canvas.getContext('2d');
  fit();
  window.addEventListener('resize', fit);
}

export function launch(xFrac, yFrac) {
  if (!ctx) return;
  launchSound();
  const targetY = yFrac * canvas.height;
  rockets.push({
    x: xFrac * canvas.width,
    y: canvas.height,
    targetY,
    speed: (canvas.height - targetY) / ROCKET_SECONDS,
    color: pick()
  });
  kick();
}

function burst(x, y, color) {
  boomSound();
  const count = 70 + Math.floor(Math.random() * 30);
  const offset = Math.random() * 0.2;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + offset;
    const speed = 120 + Math.random() * 240;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0,
      max: 1.1 + Math.random() * 0.7,
      color: Math.random() < 0.2 ? '#ffffff' : color
    });
  }
}

function step(dt) {
  rockets = rockets.filter(rocket => {
    rocket.y -= rocket.speed * dt;
    if (rocket.y > rocket.targetY) return true;
    burst(rocket.x, rocket.targetY, rocket.color);
    return false;
  });
  const drag = Math.pow(0.45, dt);
  particles = particles.filter(p => {
    p.life += dt;
    p.vx *= drag;
    p.vy = p.vy * drag + GRAVITY * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    return p.life < p.max;
  });
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#ffffff';
  for (const r of rockets) {
    ctx.beginPath();
    ctx.arc(r.x, r.y, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function frame(now) {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
  last = now;
  step(dt);
  draw();
  raf = particles.length || rockets.length ? requestAnimationFrame(frame) : 0;
}

function kick() {
  if (raf) return;
  last = performance.now();
  raf = requestAnimationFrame(frame);
}

export function clearFireworks() {
  particles = [];
  rockets = [];
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
}
