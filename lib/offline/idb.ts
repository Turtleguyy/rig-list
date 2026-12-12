// A tiny promise wrapper over IndexedDB for what the phone keeps between
// launches: the last list seen (store "kv") and changes waiting for signal
// (store "outbox"). IndexedDB rather than localStorage: a big list can pass
// localStorage's few MB, and it survives the app being force-quit.
// Every call resolves even when IndexedDB is missing or blocked (old Safari
// private mode): reads give nothing, writes do nothing.

const DB_NAME = "rig-list";
const VERSION = 1;

let opening: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "key" });
      };
      req.onsuccess = () => {
        const db = req.result;
        // Another tab upgrading: let it, and reopen next time.
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

type StoreName = "kv" | "outbox";

async function run<T>(store: StoreName, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, mode);
      const req = op(tx.objectStore(store));
      let result: T | undefined;
      if (req) req.onsuccess = () => (result = req.result);
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => resolve(undefined);
      tx.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

export const kv = {
  get: <T>(key: string) => run<T>("kv", "readonly", (s) => s.get(key) as IDBRequest<T>),
  set: (key: string, value: unknown) => run("kv", "readwrite", (s) => void s.put(value, key)),
  delete: (key: string) => run("kv", "readwrite", (s) => void s.delete(key)),
};

export const outboxDb = {
  all: <T>() => run<T[]>("outbox", "readonly", (s) => s.getAll() as IDBRequest<T[]>),
  put: (item: { key: string }) => run("outbox", "readwrite", (s) => void s.put(item)),
  delete: (key: string) => run("outbox", "readwrite", (s) => void s.delete(key)),
  clear: () => run("outbox", "readwrite", (s) => void s.clear()),
};
