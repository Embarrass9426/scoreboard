// 版本記錄：每一次資料變更都留下一份完整快照。
// 快照存在 IndexedDB（與 soccerbot-v2 的 localStorage 分開），
// 關閉頁面或重新開機後仍在；只有清除瀏覽器的網站資料才會一起消失。
//
// 這個模組刻意不 import state.js：快照以 JSON 字串傳入，
// 由呼叫端負責序列化，避免兩邊互相依賴。

export const FORMAT = 'soccerbot-history/v1';

const DB_NAME = 'soccerbot-history';
const DB_VERSION = 1;
const META_STORE = 'commits';
const SNAP_STORE = 'snapshots';

// 保留上限：一場比賽約 20–40 個動作，整個活動遠低於這個數量。
const MAX_COMMITS = 800;
const MAX_BYTES = 24 * 1024 * 1024;
const PRUNE_EVERY = 25;

let opening = null;
let available = true;
let writesSincePrune = 0;
const listeners = new Set();

export function isAvailable() {
  return available;
}

export function onHistoryChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  for (const fn of listeners) {
    try { fn(); } catch (error) { console.warn('版本記錄通知失敗：', error); }
  }
}

function reqP(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('版本記錄交易被中止'));
  });
}

function newId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function open() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('這個瀏覽器不支援 IndexedDB'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const idb = request.result;
      if (!idb.objectStoreNames.contains(META_STORE)) {
        const store = idb.createObjectStore(META_STORE, { keyPath: 'id' });
        store.createIndex('t', 't');
      }
      if (!idb.objectStoreNames.contains(SNAP_STORE)) {
        idb.createObjectStore(SNAP_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('無法開啟版本記錄'));
    request.onblocked = () => reject(new Error('版本記錄資料庫正被其他視窗使用'));
  }).catch(error => {
    available = false;
    console.warn('版本記錄無法使用：', error);
    throw error;
  });
  return opening;
}

// 寫入一個版本。raw 是「這次變更之後」的完整 JSON，
// 所以最新的一筆永遠等於目前狀態，列表讀起來就像 git log。
export async function record({ t = Date.now(), label = '變更', kind = 'change', n = 0, checkpoint = false, raw }) {
  if (!raw) return null;
  try {
    const idb = await open();
    const id = newId();
    const tx = idb.transaction([META_STORE, SNAP_STORE], 'readwrite');
    tx.objectStore(META_STORE).put({
      id,
      t,
      label: String(label).slice(0, 80),
      kind,
      n,
      checkpoint: !!checkpoint,
      bytes: raw.length
    });
    tx.objectStore(SNAP_STORE).put({ id, raw });
    await done(tx);
    writesSincePrune++;
    if (writesSincePrune >= PRUNE_EVERY) {
      writesSincePrune = 0;
      prune().catch(() => {});
    }
    notify();
    return id;
  } catch (error) {
    console.warn('無法寫入版本記錄：', error);
    return null;
  }
}

export async function list() {
  try {
    const idb = await open();
    const store = idb.transaction(META_STORE, 'readonly').objectStore(META_STORE);
    const rows = await reqP(store.getAll());
    return rows.sort((a, b) => (b.t - a.t) || (a.id < b.id ? 1 : -1));
  } catch {
    return [];
  }
}

export async function read(id) {
  if (!id) return null;
  try {
    const idb = await open();
    const store = idb.transaction(SNAP_STORE, 'readonly').objectStore(SNAP_STORE);
    const row = await reqP(store.get(id));
    return row?.raw || null;
  } catch {
    return null;
  }
}

export async function stats() {
  const rows = await list();
  return {
    count: rows.length,
    bytes: rows.reduce((sum, row) => sum + (row.bytes || 0), 0),
    checkpoints: rows.filter(row => row.checkpoint).length
  };
}

// 只刪除最舊、而且不是還原點的版本。
export async function prune() {
  const rows = await list();
  let count = rows.length;
  let bytes = rows.reduce((sum, row) => sum + (row.bytes || 0), 0);
  if (count <= MAX_COMMITS && bytes <= MAX_BYTES) return 0;

  const victims = [];
  for (let i = rows.length - 1; i >= 0 && (count > MAX_COMMITS || bytes > MAX_BYTES); i--) {
    const row = rows[i];
    if (row.checkpoint) continue;
    victims.push(row.id);
    count--;
    bytes -= row.bytes || 0;
  }
  if (!victims.length) return 0;

  try {
    const idb = await open();
    const tx = idb.transaction([META_STORE, SNAP_STORE], 'readwrite');
    for (const id of victims) {
      tx.objectStore(META_STORE).delete(id);
      tx.objectStore(SNAP_STORE).delete(id);
    }
    await done(tx);
    notify();
    return victims.length;
  } catch (error) {
    console.warn('無法精簡版本記錄：', error);
    return 0;
  }
}

export async function exportAll(current) {
  const rows = await list();
  const bundle = {
    format: FORMAT,
    exportedAt: new Date().toISOString(),
    current: current || null,
    commits: []
  };
  if (!rows.length) return bundle;

  try {
    const idb = await open();
    const store = idb.transaction(SNAP_STORE, 'readonly').objectStore(SNAP_STORE);
    const snaps = await reqP(store.getAll());
    const byId = new Map(snaps.map(snap => [snap.id, snap.raw]));
    for (const row of rows) {
      const raw = byId.get(row.id);
      if (!raw) continue;
      let db = null;
      try { db = JSON.parse(raw); } catch { continue; }
      bundle.commits.push({
        t: row.t,
        label: row.label,
        kind: row.kind,
        n: row.n,
        checkpoint: !!row.checkpoint,
        db
      });
    }
  } catch (error) {
    console.warn('無法匯出版本記錄：', error);
  }
  return bundle;
}

// 把外部的版本加進本機記錄；不取代目前資料（呼叫端負責）。
export async function importAll(entries) {
  if (!Array.isArray(entries) || !entries.length) return 0;
  try {
    const idb = await open();
    const tx = idb.transaction([META_STORE, SNAP_STORE], 'readwrite');
    const metas = tx.objectStore(META_STORE);
    const snaps = tx.objectStore(SNAP_STORE);
    let added = 0;
    for (const entry of entries) {
      if (!entry || typeof entry.db !== 'object' || !entry.db) continue;
      const raw = JSON.stringify(entry.db);
      const id = newId();
      metas.put({
        id,
        t: Number(entry.t) || Date.now(),
        label: String(entry.label || '匯入版本').slice(0, 80),
        kind: entry.kind || 'import',
        n: Number(entry.n) || 0,
        checkpoint: !!entry.checkpoint,
        bytes: raw.length,
        imported: true
      });
      snaps.put({ id, raw });
      added++;
    }
    await done(tx);
    if (added) {
      await prune();
      notify();
    }
    return added;
  } catch (error) {
    console.warn('無法匯入版本記錄：', error);
    return 0;
  }
}

export async function clearAll() {
  try {
    const idb = await open();
    const tx = idb.transaction([META_STORE, SNAP_STORE], 'readwrite');
    tx.objectStore(META_STORE).clear();
    tx.objectStore(SNAP_STORE).clear();
    await done(tx);
    notify();
    return true;
  } catch {
    return false;
  }
}
