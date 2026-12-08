/**
 * Kalici depolama.
 *
 * Iki ayri is var:
 *   TranslationCache — ceviri metinleri (IndexedDB, anahtar/deger)
 *   RecentStore      — son acilan belgeler (baytlar IndexedDB'de, kisa
 *                      liste localStorage'da; boylece listeyi gostermek
 *                      icin 30 MB'lik dosyalari belleğe almak gerekmez)
 *
 * IndexedDB yoksa (gizli sekme, kilitli tarayici) bellek ici Map'e duser:
 * uygulama calismaya devam eder, yalnizca oturum kapaninca kaybolur.
 */

const DB_NAME = "transread";
const DB_VERSION = 2;
const TRANSLATIONS = "translations";
const DOCUMENTS = "documents";
const RECENT_KEY = "transread.recent";
const ESKI_RECENT_KEY = "pdftranslator.recent";
export const PAGES_KEY = "transread.pages";
export const PAGES_LIMIT = 60;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(TRANSLATIONS)) db.createObjectStore(TRANSLATIONS);
      if (!db.objectStoreNames.contains(DOCUMENTS)) db.createObjectStore(DOCUMENTS);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });

  return dbPromise;
}

function promisify(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export class TranslationCache {
  constructor() {
    this._mem = new Map();
    this.persistent = false;
  }

  async open() {
    const db = await openDb();
    this.persistent = Boolean(db);
    return this.persistent;
  }

  async get(key) {
    const db = await openDb();
    if (!db) return this._mem.get(key) ?? null;
    try {
      const store = db.transaction(TRANSLATIONS, "readonly").objectStore(TRANSLATIONS);
      const value = await promisify(store.get(key));
      return typeof value === "string" ? value : null;
    } catch {
      return this._mem.get(key) ?? null;
    }
  }

  async set(key, value) {
    const db = await openDb();
    if (!db) {
      this._mem.set(key, value);
      return;
    }
    try {
      const store = db.transaction(TRANSLATIONS, "readwrite").objectStore(TRANSLATIONS);
      await promisify(store.put(value, key));
    } catch {
      this._mem.set(key, value);
    }
  }

  async clear() {
    this._mem.clear();
    const db = await openDb();
    if (!db) return;
    try {
      const store = db.transaction(TRANSLATIONS, "readwrite").objectStore(TRANSLATIONS);
      await promisify(store.clear());
    } catch {
      /* yoksay */
    }
  }

  async count() {
    const db = await openDb();
    if (!db) return this._mem.size;
    try {
      const store = db.transaction(TRANSLATIONS, "readonly").objectStore(TRANSLATIONS);
      return await promisify(store.count());
    } catch {
      return this._mem.size;
    }
  }
}

export class RecentStore {
  constructor({ maxItems = 5, maxBytes = 30 * 1024 * 1024 } = {}) {
    this.maxItems = maxItems;
    this.maxBytes = maxBytes;
    this._memMeta = [];
    this._memBytes = new Map();
  }

  _readMeta() {
    try {
      // Eski adla yazilmis liste: bir kez yeni anahtara tasinir.
      let raw = localStorage.getItem(RECENT_KEY);
      if (!raw) {
        const eski = localStorage.getItem(ESKI_RECENT_KEY);
        if (eski) {
          raw = eski;
          try {
            localStorage.setItem(RECENT_KEY, eski);
            localStorage.removeItem(ESKI_RECENT_KEY);
          } catch {
            /* tasima basarisizsa okumaya devam */
          }
        }
      }
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  _writeMeta(list) {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    } catch {
      this._memMeta = list;
    }
  }

  list() {
    return this._readMeta();
  }

  async put({ name, size, bytes }) {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const meta = { id, name, size, added: Date.now() };

    const db = await openDb();
    if (!db) {
      this._memBytes.set(id, bytes);
    } else {
      try {
        const store = db.transaction(DOCUMENTS, "readwrite").objectStore(DOCUMENTS);
        await promisify(store.put(bytes, id));
      } catch {
        this._memBytes.set(id, bytes);
      }
    }

    const list = [meta, ...this._readMeta()];
    this._writeMeta(list);
    await this.prune();
    return meta;
  }

  async get(id) {
    const db = await openDb();
    if (!db) return this._memBytes.get(id) ?? null;
    try {
      const store = db.transaction(DOCUMENTS, "readonly").objectStore(DOCUMENTS);
      return (await promisify(store.get(id))) ?? this._memBytes.get(id) ?? null;
    } catch {
      return this._memBytes.get(id) ?? null;
    }
  }

  async remove(id) {
    const db = await openDb();
    if (db) {
      try {
        const store = db.transaction(DOCUMENTS, "readwrite").objectStore(DOCUMENTS);
        await promisify(store.delete(id));
      } catch {
        /* yoksay */
      }
    }
    this._memBytes.delete(id);
    this._writeMeta(this._readMeta().filter((item) => item.id !== id));
  }

  async prune() {
    let list = this._readMeta();
    const removed = [];
    while (list.length > this.maxItems) removed.push(list.pop());

    let total = list.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
    while (total > this.maxBytes && list.length > 1) {
      const dropped = list.pop();
      total -= Number(dropped.size) || 0;
      removed.push(dropped);
    }

    this._writeMeta(list);
    for (const item of removed) await this.remove(item.id);
  }

  async clear() {
    const list = this._readMeta();
    this._writeMeta([]);
    for (const item of list) await this.remove(item.id);
    this._memBytes.clear();
  }
}

/**
 * Belge basina son goruntulenen sayfa.
 *
 * Anahtar belgenin kimligidir (`name|size`): ayni dosya yeniden acildiginda
 * kaldigi sayfadan devam edilir. `RecentStore` her acilista yeni kimlik
 * urettigi icin oraya baglanamaz; burada ayri ve kucuk bir kayit tutulur
 * (yalnizca sayi, dosya baytlari degil).
 *
 * `localStorage` yoksa sessizce devre disi kalir: sayfa hatirlama bir
 * kolayliktir, uygulamayi durdurmamali.
 */
export class PageMemory {
  _read() {
    try {
      const raw = localStorage.getItem(PAGES_KEY);
      const map = raw ? JSON.parse(raw) : {};
      return map && typeof map === "object" ? map : {};
    } catch {
      return {};
    }
  }

  _write(map) {
    try {
      localStorage.setItem(PAGES_KEY, JSON.stringify(map));
    } catch {
      /* depolama dolu ya da kapali */
    }
  }

  /** @returns {number|null} kayitli sayfa indeksi (0 tabanli) */
  get(key) {
    if (!key) return null;
    const kayit = this._read()[key];
    const page = Number(kayit?.page);
    return Number.isFinite(page) && page >= 0 ? page : null;
  }

  set(key, page, total = 0) {
    if (!key) return;
    const indeks = Math.max(0, Math.round(Number(page) || 0));
    const map = this._read();
    const eski = map[key];
    if (eski && eski.page === indeks && eski.total === total) return;

    map[key] = { page: indeks, total, at: Date.now() };

    // En eski kayitlar dusurulur (sinirsiz buyumesin).
    const anahtarlar = Object.keys(map);
    if (anahtarlar.length > PAGES_LIMIT) {
      anahtarlar.sort((a, b) => (map[a]?.at || 0) - (map[b]?.at || 0));
      for (const k of anahtarlar.slice(0, anahtarlar.length - PAGES_LIMIT)) delete map[k];
    }
    this._write(map);
  }

  forget(key) {
    if (!key) return;
    const map = this._read();
    if (key in map) {
      delete map[key];
      this._write(map);
    }
  }

  clear() {
    this._write({});
  }
}
