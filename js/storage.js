/**
 * 100% Local-only persistence layer (zero cloud sync, zero API keys):
 * - IndexedDB for recorded videos & still photos
 * - localStorage for user preferences & activity timeline
 */

const DB_NAME = 'littlevoice_media_db';
const DB_VERSION = 1;
const STORE_NAME = 'clips';
const SETTINGS_KEY = 'littlevoice_settings_v1';
const TIMELINE_KEY = 'littlevoice_timeline_v1';
const MAX_TIMELINE_ITEMS = 100;

const DEFAULT_SETTINGS = {
  sensitivity: 3,
  autoRecord: true,
};

function sanitizeSettings(rawObj) {
  const sensitivity = Math.min(5, Math.max(1, Number(rawObj?.sensitivity) || DEFAULT_SETTINGS.sensitivity));
  const autoRecord =
    typeof rawObj?.autoRecord === 'boolean' ? rawObj.autoRecord : DEFAULT_SETTINGS.autoRecord;
  return { sensitivity, autoRecord };
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    const clean = sanitizeSettings(parsed);
    // Auto-purge any legacy cloud fields (e.g. old geminiApiKey / speechLang)
    if (
      parsed &&
      ('geminiApiKey' in parsed ||
        'geminiModel' in parsed ||
        'autoGeminiOnCry' in parsed ||
        'speechLang' in parsed)
    ) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(clean));
    }
    return clean;
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(sanitizeSettings(settings)));
  } catch (_) {
    // ignore storage quota / private mode issues
  }
}

export function loadTimeline() {
  try {
    const raw = localStorage.getItem(TIMELINE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_TIMELINE_ITEMS) : [];
  } catch (_) {
    return [];
  }
}

export function saveTimeline(items) {
  try {
    const trimmed = Array.isArray(items) ? items.slice(0, MAX_TIMELINE_ITEMS) : [];
    localStorage.setItem(TIMELINE_KEY, JSON.stringify(trimmed));
  } catch (_) {
    // ignore storage quota / private mode issues
  }
}

export function clearTimelineStorage() {
  try {
    localStorage.removeItem(TIMELINE_KEY);
  } catch (_) {
    // ignore
  }
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB not supported'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveClip(clip) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(clip);
    tx.oncomplete = () => resolve(clip);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllClips() {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = req.result || [];
        items.sort((a, b) => b.createdAt - a.createdAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch (_) {
    return [];
  }
}

export async function deleteClip(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllClips() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
