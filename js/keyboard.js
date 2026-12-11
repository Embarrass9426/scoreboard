export const KEY_HINTS = [
  'Space：開始／暫停目前場次（並行時兩場一起）',
  'O：顯示／隱藏操作面板',
  'Esc：關閉視窗或返回總覽'
];

function blockedByOverlay() {
  return ['control', 'groupModal', 'records', 'awards', 'awardsShow'].some(id => {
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

    if (event.key === 'Escape') {
      if (handler({ action: 'escape' }) === false) return;
      event.preventDefault();
      return;
    }

    if (isTyping(event.target) || blockedByOverlay()) return;

    const key = event.key === ' ' ? ' ' : event.key.toLowerCase();
    if (key === ' ') {
      if (handler({ action: 'toggleAll' }) === false) return;
      event.preventDefault();
      return;
    }
    if (key === 'o') {
      if (handler({ action: 'panel' }) === false) return;
      event.preventDefault();
    }
  });
}
