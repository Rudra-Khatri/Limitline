import type {
  AudioSettings,
  ControlSettings,
  DriverAssists,
  GraphicsSettings,
  LapRecord,
  VehicleSetup,
} from './types';

const DB_NAME = 'limitline_db';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_LAPS = 'laps';

export interface StoredProfile {
  graphics?: GraphicsSettings;
  controls?: ControlSettings;
  assists?: DriverAssists;
  audio?: AudioSettings;
  activeSetup?: VehicleSetup;
  savedSetups?: VehicleSetup[];
}

class StorageService {
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private memoryFallback = new Map<string, unknown>();
  private memoryLaps: LapRecord[] = [];

  private openDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;

    if (typeof indexedDB === 'undefined') {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }

    this.dbPromise = new Promise((resolve) => {
      let settled = false;
      const done = (db: IDBDatabase | null) => {
        if (!settled) {
          settled = true;
          resolve(db);
        }
      };
      const timer = setTimeout(() => done(null), 800);
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_KV)) {
            db.createObjectStore(STORE_KV);
          }
          if (!db.objectStoreNames.contains(STORE_LAPS)) {
            const store = db.createObjectStore(STORE_LAPS, { keyPath: 'id' });
            store.createIndex('lapTimeMs', 'lapTimeMs', { unique: false });
          }
        };
        req.onsuccess = () => {
          clearTimeout(timer);
          done(req.result);
        };
        req.onerror = () => {
          clearTimeout(timer);
          done(null);
        };
        req.onblocked = () => {
          clearTimeout(timer);
          done(null);
        };
      } catch {
        clearTimeout(timer);
        done(null);
      }
    });

    return this.dbPromise;
  }

  async getKV<T>(key: string): Promise<T | null> {
    const db = await this.openDb();
    if (!db) {
      this.dbPromise = null;
      if (typeof localStorage !== 'undefined') {
        try {
          const raw = localStorage.getItem(`limitline:${key}`);
          if (raw) return JSON.parse(raw) as T;
        } catch {
          // ignore
        }
      }
      return (this.memoryFallback.get(key) as T) ?? null;
    }

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    });
  }

  async setKV<T>(key: string, value: T, requireIndexedDb = false): Promise<void> {
    if (!requireIndexedDb) this.memoryFallback.set(key, value);
    const db = await this.openDb();
    if (!db) {
      this.dbPromise = null;
      if (requireIndexedDb) throw new Error('Browser storage is unavailable. Allow site storage and try again.');
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(`limitline:${key}`, JSON.stringify(value));
        } catch {
          // ignore quota error
        }
      }
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => {
        if (requireIndexedDb) reject(new Error('The browser could not save the project. Check available site storage.'));
        else resolve();
      };
    });
  }

  async saveLap(lap: LapRecord): Promise<void> {
    this.memoryLaps.push(lap);
    const db = await this.openDb();
    if (!db) {
      this.dbPromise = null;
      if (typeof localStorage !== 'undefined') {
        const saved = this.readLocalLaps();
        const next = [...saved.filter((item) => item.id !== lap.id), lap];
        try {
          localStorage.setItem('limitline:laps', JSON.stringify(next));
        } catch {
          const compact = next
            .map((item) => ({ ...item, samples: undefined, ghost: undefined }))
            .sort((a, b) => a.lapTimeMs - b.lapTimeMs)
            .slice(0, 60);
          try { localStorage.setItem('limitline:laps', JSON.stringify(compact)); } catch { /* ignore */ }
        }
      }
      return;
    }

    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_LAPS, 'readwrite');
      tx.objectStore(STORE_LAPS).put(lap);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  private readLocalLaps(): LapRecord[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem('limitline:laps');
      return raw ? (JSON.parse(raw) as LapRecord[]) : [];
    } catch {
      return [];
    }
  }

  async getAllLaps(trackId?: string, vehicleId?: string): Promise<LapRecord[]> {
    const prepare = (laps: LapRecord[]) => laps
      .filter((lap) => this.matchesLap(lap, trackId, vehicleId))
      .sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    const db = await this.openDb();
    if (!db) {
      this.dbPromise = null;
      const merged = new Map<string, LapRecord>();
      for (const lap of this.readLocalLaps()) merged.set(lap.id, lap);
      for (const lap of this.memoryLaps) merged.set(lap.id, lap);
      return prepare([...merged.values()]);
    }

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_LAPS, 'readonly');
      const req = tx.objectStore(STORE_LAPS).getAll();
      req.onsuccess = () => {
        const list = (req.result as LapRecord[]) || [];
        resolve(prepare(list));
      };
      req.onerror = () => resolve([]);
    });
  }

  private matchesLap(lap: LapRecord, trackId?: string, vehicleId?: string): boolean {
    return (!trackId || (lap.trackId ?? 'valdoro-gp') === trackId)
      && (!vehicleId || lap.vehicleId === vehicleId);
  }

  async clearLaps(trackId?: string, vehicleId?: string): Promise<void> {
    const matches = (lap: LapRecord) => this.matchesLap(lap, trackId, vehicleId);
    this.memoryLaps = this.memoryLaps.filter((lap) => !matches(lap));
    const db = await this.openDb();
    if (!db) {
      this.dbPromise = null;
      if (typeof localStorage !== 'undefined') {
        const remaining = this.readLocalLaps().filter((lap) => !matches(lap));
        try { localStorage.setItem('limitline:laps', JSON.stringify(remaining)); } catch { /* ignore */ }
      }
      return;
    }
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_LAPS, 'readwrite');
      const laps = tx.objectStore(STORE_LAPS);
      if (!trackId && !vehicleId) {
        laps.clear();
      } else {
        const request = laps.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          if (matches(cursor.value as LapRecord)) cursor.delete();
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }
}

export const storage = new StorageService();
