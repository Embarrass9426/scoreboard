export const KEYMAP = {
  // Left match.
  q: { slot: 0, action: 'toggle' },
  a: { slot: 0, action: 'score', side: 0, delta: 1 },
  z: { slot: 0, action: 'score', side: 0, delta: -1 },
  s: { slot: 0, action: 'score', side: 1, delta: 1 },
  x: { slot: 0, action: 'score', side: 1, delta: -1 },
  d: { slot: 0, action: 'score', side: 0, delta: 3 },
  f: { slot: 0, action: 'score', side: 1, delta: 3 },
  w: { slot: 0, action: 'win', side: 0 },
  e: { slot: 0, action: 'win', side: 1 },

  // Right match.
  p: { slot: 1, action: 'toggle' },
  k: { slot: 1, action: 'score', side: 0, delta: 1 },
  m: { slot: 1, action: 'score', side: 0, delta: -1 },
  l: { slot: 1, action: 'score', side: 1, delta: 1 },
  ',': { slot: 1, action: 'score', side: 1, delta: -1 },
  j: { slot: 1, action: 'score', side: 0, delta: 3 },
  ';': { slot: 1, action: 'score', side: 1, delta: 3 },
  o: { slot: 1, action: 'win', side: 0 },
  i: { slot: 1, action: 'win', side: 1 },

  ' ': { action: 'toggleAll' }
};

export const KEY_HINTS = {
  0: 'Q 開始／暫停 · A/Z 左隊 ±1 · S/X 右隊 ±1 · D/F 左／右 +3 · W/E 勝出',
  1: 'P 開始／暫停 · K/M 左隊 ±1 · L/, 右隊 ±1 · J/; 左／右 +3 · O/I 勝出'
};

function blockedByOverlay() {
  return ['control', 'splitSetup', 'records'].some(id => {
    const el = document.getElementById(id);
    return el && !el.classList.contains('hidden');
  });
}

function isTyping(target) {
  return target?.isContentEditable
    || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target?.tagName);
}

export function initKeyboard(handler) {
  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (isTyping(event.target) || blockedByOverlay()) return;

    const key = event.key === ' ' ? ' ' : event.key.toLowerCase();
    const command = KEYMAP[key];
    if (!command) return;
    if (handler(command) === false) return;
    event.preventDefault();
  });
}
