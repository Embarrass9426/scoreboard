import { db, saveDb } from './state.js';

const PHONE = /droidcam|iriun|ivcam|camo|epoccam/i;
let devices = [];
let started = false;

export const isPhone = label => PHONE.test(label || '');

export async function refreshDevices() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    devices = all.filter(d => d.kind === 'videoinput');
  } catch {
    devices = [];
  }
  return devices;
}

export async function initCameras() {
  if (!navigator.mediaDevices?.getUserMedia) return [];
  await refreshDevices();
  if (!started) {
    started = true;
    navigator.mediaDevices.addEventListener('devicechange', async () => {
      await refreshDevices();
      document.dispatchEvent(new CustomEvent('cameras-changed'));
    });
  }

  // Do not block app startup on the permission prompt. Labels usually become
  // available after the user answers, so refresh and announce when that happens.
  navigator.mediaDevices.getUserMedia({ video: true })
    .then(stream => {
      stream.getTracks().forEach(t => t.stop());
      return refreshDevices();
    })
    .catch(() => {})
    .finally(() => {
      refreshDevices().then(() => {
        document.dispatchEvent(new CustomEvent('cameras-changed'));
      });
    });

  return devices;
}

export function getDevices() {
  return devices;
}

export function deviceName(device) {
  if (!device) return '';
  if (device.label) return device.label;
  const i = devices.findIndex(d => d.deviceId === device.deviceId);
  return `攝影機 ${i >= 0 ? i + 1 : '?'}`;
}

export function displayName(device) {
  const base = deviceName(device);
  if (!device?.label) return base;
  const same = devices.filter(d => d.label === device.label);
  if (same.length < 2) return base;
  return `${base} (${same.findIndex(d => d.deviceId === device.deviceId) + 1})`;
}

export function fillCameraSelect(select, selectedId = '', { auto = true } = {}) {
  if (!select) return;
  select.innerHTML = '';
  if (auto) select.add(new Option('自動選擇', ''));
  for (const device of devices) {
    select.add(new Option(displayName(device), device.deviceId));
  }
  if (selectedId && !devices.some(d => d.deviceId === selectedId)) {
    select.add(new Option('已記住的攝影機（未連接）', selectedId));
  }
  select.value = selectedId || '';
}

export function findDevice(deviceId) {
  return devices.find(d => d.deviceId === deviceId) || null;
}

export function cameraForSlot(slot, otherSlot = null, usedIds = null) {
  const saved = db.cameras?.[slot];
  const other = otherSlot ? db.cameras?.[otherSlot] : null;
  const used = usedIds
    ? new Set(usedIds)
    : other?.deviceId ? new Set([other.deviceId]) : new Set();

  if (saved?.deviceId) {
    const exact = devices.find(d => d.deviceId === saved.deviceId);
    if (exact && !used.has(exact.deviceId)) return exact;
  }
  if (saved?.label) {
    const byLabel = devices.find(d => d.label === saved.label && !used.has(d.deviceId));
    if (byLabel) return byLabel;
  }
  const phone = devices.find(d => isPhone(d.label) && !used.has(d.deviceId));
  if (phone) return phone;
  return devices.find(d => !used.has(d.deviceId)) || devices[0] || null;
}

export function setSlotCamera(slot, device) {
  db.cameras = db.cameras || { left: null, right: null };
  db.cameras[slot] = device
    ? { deviceId: device.deviceId || '', label: device.label || '' }
    : null;
  saveDb({ type: 'cameras' });
}

export function stopStream(stream) {
  if (stream) stream.getTracks().forEach(t => t.stop());
}

export async function attachCamera(video, deviceId, { dual = false } = {}) {
  if (!video || !navigator.mediaDevices?.getUserMedia) {
    return { stream: null, error: new Error('此瀏覽器不支援攝影機') };
  }

  const sizes = dual
    ? [[1280, 720], [960, 540], [640, 480]]
    : [[1920, 1080], [1280, 720], [640, 480]];
  const attempts = [];

  if (deviceId) {
    for (const [width, height] of sizes) {
      attempts.push({ deviceId: { exact: deviceId }, width: { ideal: width }, height: { ideal: height } });
    }
    for (const [width, height] of sizes) {
      attempts.push({ deviceId: { ideal: deviceId }, width: { ideal: width }, height: { ideal: height } });
    }
  } else {
    for (const [width, height] of sizes) {
      attempts.push({ width: { ideal: width }, height: { ideal: height } });
    }
    attempts.push(true);
  }

  let lastError = null;
  for (const videoConstraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints });
      video.srcObject = stream;
      try { await video.play(); } catch {}
      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() || {};
      return {
        stream,
        deviceId: settings.deviceId || deviceId || '',
        label: track?.label || '',
        error: null
      };
    } catch (error) {
      lastError = error;
    }
  }
  return { stream: null, error: lastError || new Error('無法開啟攝影機') };
}
