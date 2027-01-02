import type { VaultText } from "./vaultText";

export interface CachedNote { stamp: string; note: VaultText; postings?: Map<string, number[]>; }
export interface NoteCache {
  get(paths: string[]): Promise<Map<string, CachedNote>>;
  put(notes: Map<string, CachedNote>): Promise<void>;
  prune(paths: Set<string>): Promise<void>;
  clear(): Promise<void>;
  close(): void;
}

export class VaultCache implements NoteCache {
  private database?: Promise<IDBDatabase>;
  private closed = false;
  constructor(private id: string) {}
  private db(): Promise<IDBDatabase> {
    if (this.closed) return Promise.reject(new Error("Index cache is closed."));
    return this.database ??= new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") { reject(new Error("Device storage is unavailable; this index lasts until restart.")); return; }
      const request = indexedDB.open(`vocablab-vault-examples-${this.id}`, 1);
      let failed = false;
      request.onupgradeneeded = () => request.result.createObjectStore("notes");
      request.onerror = request.onblocked = () => { failed = true; reject(new Error("Device index storage is unavailable or blocked.")); };
      request.onsuccess = () => {
        const db = request.result;
        if (this.closed || failed) { db.close(); reject(new Error("Index cache is closed or blocked.")); return; }
        db.onversionchange = () => db.close(); resolve(db);
      };
    });
  }
  async get(paths: string[]): Promise<Map<string, CachedNote>> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("notes"), store = transaction.objectStore("notes");
      const values = new Map<string, CachedNote>();
      for (const path of paths) {
        const request = store.get(path);
        request.onsuccess = () => { if (request.result) values.set(path, request.result as CachedNote); };
      }
      transaction.oncomplete = () => resolve(values);
      transaction.onabort = transaction.onerror = () => reject(new Error("Could not read the device index cache."));
    });
  }
  async put(notes: Map<string, CachedNote>): Promise<void> {
    await this.mutate(store => { for (const [path, note] of notes) store.put(note, path); });
  }
  async prune(paths: Set<string>): Promise<void> {
    await this.mutate(store => {
      const request = store.openKeyCursor();
      request.onsuccess = () => { const cursor = request.result; if (cursor) { if (typeof cursor.key !== "string" || !paths.has(cursor.key)) store.delete(cursor.key); cursor.continue(); } };
    });
  }
  async clear(): Promise<void> { await this.mutate(store => { store.clear(); }); }
  private async mutate(change: (store: IDBObjectStore) => void): Promise<void> {
    const db = await this.db();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("notes", "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () => reject(new Error("Could not save the device index; storage may be full. Results are available until restart."));
      change(transaction.objectStore("notes"));
    });
  }
  close(): void { this.closed = true; void this.database?.then(db => db.close(), () => undefined); }
}
