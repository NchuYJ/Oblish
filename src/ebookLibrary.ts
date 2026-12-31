import type { App, TFile } from "obsidian";
import { buildEbookIndex } from "./ebookIndex";
import type { EbookIndex } from "./ebookIndex";
import { MAX_EPUB_SIZE } from "./epub";

interface CachedBook {
  stamp: string;
  index: EbookIndex;
}

const CACHE_VERSION = 1;
const STORE = "books";

export class EbookLibrary {
  private database?: Promise<IDBDatabase | undefined>;
  private vaultKey?: string;
  private readonly recent = new Map<string, { stamp: string; index: Promise<EbookIndex> }>();

  constructor(private readonly app: App) {}

  get(file: TFile, locale: string): Promise<EbookIndex> {
    const key = JSON.stringify([file.path, locale]);
    const stamp = `${CACHE_VERSION}:${file.stat.size}:${file.stat.mtime}`;
    const saved = this.recent.get(key);
    this.recent.delete(key);
    const index = saved?.stamp === stamp ? saved.index : this.load(file, locale, key, stamp).catch((error: unknown) => {
      if (this.recent.get(key)?.index === index) this.recent.delete(key);
      throw error;
    });
    this.recent.set(key, { stamp, index });
    if (this.recent.size > 3) {
      const oldest = this.recent.keys().next().value;
      if (oldest !== undefined) this.recent.delete(oldest);
    }
    return index;
  }

  close(): void {
    this.recent.clear();
    void this.database?.then((db) => db?.close());
  }

  private async load(file: TFile, locale: string, key: string, stamp: string): Promise<EbookIndex> {
    if (file.stat.size > MAX_EPUB_SIZE) throw new Error("EPUB exceeds the 48 MiB file limit.");
    if (!this.vaultKey) {
      const stored: unknown = this.app.loadLocalStorage("vocablab-ebook-cache-id");
      this.vaultKey = typeof stored === "string" && stored ? stored : crypto.randomUUID();
      if (stored !== this.vaultKey) this.app.saveLocalStorage("vocablab-ebook-cache-id", this.vaultKey);
    }
    const cacheKey = `${this.vaultKey}:${key}`;
    const db = await (this.database ??= openCache());
    const stored = db ? await readCache(db, cacheKey) : undefined;
    if (stored?.stamp === stamp) return stored.index;
    const index = await buildEbookIndex(await this.app.vault.readBinary(file), file.basename, locale);
    const currentStamp = `${CACHE_VERSION}:${file.stat.size}:${file.stat.mtime}`;
    if (db && currentStamp === stamp) await writeCache(db, cacheKey, { stamp, index });
    return index;
  }
}

function openCache(): Promise<IDBDatabase | undefined> {
  return new Promise<IDBDatabase | undefined>((resolve) => {
    const request = indexedDB.open("vocablab-epub-index", 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = request.onblocked = () => resolve(undefined);
  }).catch(() => undefined);
}

function readCache(db: IDBDatabase, key: string): Promise<CachedBook | undefined> {
  return new Promise<CachedBook | undefined>((resolve) => {
    const request = db.transaction(STORE).objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result as CachedBook | undefined);
    request.onerror = () => resolve(undefined);
  }).catch(() => undefined);
}

function writeCache(db: IDBDatabase, key: string, value: CachedBook): Promise<void> {
  return new Promise<void>((resolve) => {
    const transaction = db.transaction(STORE, "readwrite");
    transaction.oncomplete = transaction.onabort = transaction.onerror = () => resolve();
    transaction.objectStore(STORE).put(value, key);
  }).catch(() => undefined);
}
