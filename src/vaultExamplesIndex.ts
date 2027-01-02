import { TFile } from "obsidian";
import type { App, Plugin, TAbstractFile } from "obsidian";
import { extractVaultTextAsync } from "./vaultText";
import type { TextLocation } from "./vaultText";
import { phraseRanges, words } from "./textIndex";
import { VaultCache } from "./vaultCache";
import type { CachedNote, NoteCache } from "./vaultCache";

export interface VaultExamplesOptions { include: string[]; exclude: string[]; }
export function readVaultExamplesOptions(value: unknown): VaultExamplesOptions {
  const record = value && typeof value === "object" ? value as Partial<VaultExamplesOptions> : {};
  const paths = (input: unknown) => Array.isArray(input) ? input.filter((v): v is string => typeof v === "string")
    .map(v => v.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")).filter(Boolean) : [];
  return { include: paths(record.include), exclude: paths(record.exclude) };
}
export function inScope(path: string, options: VaultExamplesOptions): boolean {
  const matches = (rule: string) => path === rule || path.startsWith(rule + "/");
  return (!options.include.length || options.include.some(matches)) && !options.exclude.some(matches);
}
interface IndexedNote extends CachedNote { tokens: Set<string>; postings: Map<string, number[]>; characters: number; }
export interface VaultMatch {
  text: string;
  ranges: Array<[number, number]>;
  sources: Array<TextLocation & { path: string; title: string; document: string }>;
}
export interface IndexStatus {
  running: boolean;
  complete: boolean;
  done: number;
  total: number;
  indexed: number;
  sentences: number;
  skipped: Map<string, string>;
  cacheWarning: string;
}
const VERSION = 4;
const pause = () => new Promise<void>(resolve => window.setTimeout(resolve, 0));
const stampOf = (file: TFile) => `${VERSION}:${file.stat.mtime}:${file.stat.size}`;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export class VaultExamplesIndex {
  readonly status: IndexStatus = { running: false, complete: false, done: 0, total: 0, indexed: 0, sentences: 0, skipped: new Map(), cacheWarning: "" };
  private notes = new Map<string, IndexedNote>();
  private postings = new Map<string, Set<string>>();
  private dirty = new Set<string>();
  private revisions = new Map<string, number>();
  private listeners = new Set<() => void>();
  private active?: Promise<void>;
  private controller?: AbortController;
  private timer?: number;
  private characters = 0;
  private optionsKey = "";
  private reconciled = false;
  private knownPaths = new Set<string>();
  private needsPrune = true;
  private started = false;
  private paused = false;
  private closed = false;
  private cache: NoteCache;

  constructor(private app: App, private options: () => VaultExamplesOptions, cache?: NoteCache) {
    if (cache) this.cache = cache;
    else {
      // App local storage is vault-specific; IndexedDB is device-local and never synced.
      const stored: unknown = app.loadLocalStorage("vocablab-vault-index-id");
      const id = typeof stored === "string" && stored ? stored : crypto.randomUUID();
      if (stored !== id) app.saveLocalStorage("vocablab-vault-index-id", id);
      this.cache = new VaultCache(id);
    }
  }
  watch(plugin: Plugin): void {
    plugin.registerEvent(this.app.vault.on("create", file => this.changed(file)));
    plugin.registerEvent(this.app.vault.on("modify", file => this.changed(file)));
    plugin.registerEvent(this.app.vault.on("delete", file => this.changed(file)));
    plugin.registerEvent(this.app.vault.on("rename", (file, old) => { this.removeTree(old); this.changed(file); }));
    plugin.register(() => this.close());
  }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private emit(): void { for (const listener of this.listeners) listener(); }
  private changed(file: TAbstractFile): void {
    if (!this.started || this.closed) return;
    if (file instanceof TFile) {
      this.revisions.set(file.path, (this.revisions.get(file.path) || 0) + 1);
      this.dirty.add(file.path); this.remove(file.path);
      if (file.extension === "md" && this.app.vault.getAbstractFileByPath(file.path) && inScope(file.path, this.options())) this.knownPaths.add(file.path);
      else { this.knownPaths.delete(file.path); this.needsPrune = true; }
    } else { this.removeTree(file.path); this.reconciled = false; }
    this.status.complete = false;
    this.schedule();
    this.emit();
  }
  private schedule(): void {
    if (this.timer) window.clearTimeout(this.timer);
    if (this.paused || this.closed || !this.started) return;
    this.timer = window.setTimeout(() => { void this.ensure().catch(error => { this.status.cacheWarning = message(error); this.emit(); }); }, 500);
  }
  settingsChanged(): void {
    this.status.complete = false; this.optionsKey = "";
    const options = this.options();
    for (const path of this.notes.keys()) if (!inScope(path, options)) this.remove(path);
    if (this.started) this.schedule();
    this.emit();
  }
  cancel(): void {
    this.paused = true; this.controller?.abort();
    if (this.timer) window.clearTimeout(this.timer);
  }
  ensure(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.paused = false;
    if (this.active && this.controller?.signal.aborted) return this.active.then(() => this.ensure());
    if (this.active) return this.active;
    const key = JSON.stringify(this.options());
    if (this.status.complete && this.optionsKey === key && !this.dirty.size) return Promise.resolve();
    this.started = true;
    this.controller = new AbortController();
    this.active = this.build(this.controller.signal).finally(() => { this.active = undefined; this.status.running = false; this.emit(); });
    return this.active;
  }
  async clear(): Promise<void> {
    this.cancel(); await this.active;
    if (this.timer) window.clearTimeout(this.timer);
    this.notes.clear(); this.postings.clear(); this.dirty.clear(); this.revisions.clear(); this.optionsKey = "";
    this.knownPaths.clear(); this.reconciled = false; this.needsPrune = true; this.started = false;
    this.characters = 0;
    Object.assign(this.status, { complete: false, done: 0, total: 0, indexed: 0, sentences: 0, cacheWarning: "" });
    this.status.skipped.clear();
    try { await this.cache.clear(); } catch (error) { this.status.cacheWarning = message(error); }
    this.emit();
  }
  async rebuild(): Promise<void> { await this.clear(); await this.ensure(); }
  close(): void {
    this.closed = true; this.cancel(); if (this.timer) window.clearTimeout(this.timer);
    this.cache.close(); this.notes.clear(); this.postings.clear(); this.listeners.clear();
  }
  private removeTree(path: string): void {
    for (const key of new Set([...this.knownPaths, ...this.notes.keys()])) if (key === path || key.startsWith(path + "/")) {
      this.remove(key); this.knownPaths.delete(key); this.dirty.delete(key); this.revisions.set(key, (this.revisions.get(key) || 0) + 1);
    }
    this.needsPrune = true;
  }
  private remove(path: string): void {
    const entry = this.notes.get(path);
    if (!entry) return;
    for (const token of entry.tokens) { const files = this.postings.get(token); files?.delete(path); if (!files?.size) this.postings.delete(token); }
    this.notes.delete(path); this.characters -= entry.characters; this.status.sentences -= entry.note.sentences.length; this.status.indexed = this.notes.size;
  }
  private async add(path: string, record: CachedNote, signal: AbortSignal, revision: number): Promise<boolean> {
    this.remove(path);
    if (record.note.skipped) { this.status.skipped.set(path, record.note.skipped); return true; }
    const postings = record.postings || new Map<string, number[]>();
    let deadline = performance.now() + 8, characters = 0;
    for (const [i, sentence] of record.note.sentences.entries()) {
      characters += sentence.text.length;
      if (!record.postings) for (const token of new Set(words(sentence.text).map(word => word.value))) {
          const positions = postings.get(token); if (positions) positions.push(i); else postings.set(token, [i]);
        }
      if (performance.now() >= deadline) { await pause(); if (signal.aborted || this.closed) return false; deadline = performance.now() + 8; }
    }
    if ((this.revisions.get(path) || 0) !== revision || !this.app.vault.getAbstractFileByPath(path) || !inScope(path, this.options())) return false;
    if (this.characters + characters > 32_000_000) throw new Error("Device index reached its text memory limit; narrow the source folders.");
    const tokens = new Set(postings.keys());
    for (const token of tokens) { const files = this.postings.get(token); if (files) files.add(path); else this.postings.set(token, new Set([path])); }
    this.notes.set(path, { ...record, tokens, postings, characters }); this.characters += characters;
    record.postings = postings;
    this.status.sentences += record.note.sentences.length; this.status.indexed = this.notes.size;
    return true;
  }
  private async build(signal: AbortSignal): Promise<void> {
    const options = this.options(), key = JSON.stringify(options);
    const full = !this.reconciled || this.optionsKey !== key;
    this.optionsKey = key;
    const files = full ? this.app.vault.getMarkdownFiles().filter(file => inScope(file.path, options))
      : [...this.dirty].map(path => this.app.vault.getAbstractFileByPath(path)).filter((file): file is TFile => file instanceof TFile && file.extension === "md" && inScope(file.path, options));
    if (full) {
      this.knownPaths = new Set(files.map(file => file.path)); this.needsPrune = true;
      for (const path of this.notes.keys()) if (!this.knownPaths.has(path)) this.remove(path);
    }
    for (const path of this.status.skipped.keys()) if (!this.knownPaths.has(path)) this.status.skipped.delete(path);
    this.status.running = true; this.status.complete = false; this.status.done = 0; this.status.total = files.length;
    this.emit();
    let cacheAvailable = true;
    for (let start = 0; start < files.length; start += 32) {
      if (signal.aborted || this.closed) return;
      const batch = files.slice(start, start + 32), writes = new Map<string, CachedNote>();
      let deadline = performance.now() + 8;
      let saved = new Map<string, CachedNote>();
      if (cacheAvailable) {
        const needed = batch.filter(file => !this.notes.has(file.path) && !this.dirty.has(file.path)).map(file => file.path);
        try { if (needed.length) saved = await this.cache.get(needed); }
        catch (error) { this.status.cacheWarning = message(error); cacheAvailable = false; }
      }
      for (const file of batch) {
        if (signal.aborted || this.closed) return;
        const path = file.path, stamp = stampOf(file);
        const memory = this.notes.get(path);
        if (memory?.stamp === stamp && !this.dirty.has(path)) { this.status.done++; continue; }
        const cached = saved.get(path);
        this.status.skipped.delete(path);
        try {
          if (file.stat.size > 2 * 1024 * 1024) throw new Error("Note exceeds the 2 MiB per-file index limit. Split it into chapters.");
          if (this.status.sentences >= 250_000) throw new Error("Device index reached 250,000 sentences; narrow the source folders.");
          const wasDirty = this.dirty.has(path), revision = this.revisions.get(path) || 0;
          const note = !wasDirty && cached?.stamp === stamp ? cached.note : await extractVaultTextAsync(await this.app.vault.cachedRead(file), file.basename, signal);
          if (note.sentences.length > 25_000) throw new Error("Note exceeds the 25,000 sentence limit. Split it into chapters.");
          if (this.status.sentences + note.sentences.length > 250_000) throw new Error("Device index reached 250,000 sentences; narrow the source folders.");
          if (signal.aborted || this.closed) return;
          if (file.path !== path || stampOf(file) !== stamp || (this.revisions.get(path) || 0) !== revision || !this.app.vault.getAbstractFileByPath(path)) { this.dirty.add(file.path); continue; }
          const record: CachedNote = { stamp, note, postings: !wasDirty && cached?.stamp === stamp ? cached.postings : undefined };
          const added = await this.add(path, record, signal, revision);
          if (!added || (this.revisions.get(path) || 0) !== revision) continue;
          this.dirty.delete(path);
          if (cached?.stamp !== stamp || wasDirty || !cached.postings) writes.set(path, record);
        } catch (error) {
          if (signal.aborted) return;
          this.remove(path); this.dirty.delete(path); this.status.skipped.set(path, message(error));
        }
        this.status.done++;
        if (performance.now() >= deadline) { await pause(); deadline = performance.now() + 8; }
      }
      if (cacheAvailable && writes.size) {
        try { await this.cache.put(writes); } catch (error) { this.status.cacheWarning = message(error); cacheAvailable = false; }
      }
      this.emit(); await pause();
    }
    if (signal.aborted || this.closed) return;
    for (const path of this.dirty) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile) || file.extension !== "md" || !inScope(path, this.options())) this.dirty.delete(path);
    }
    if (cacheAvailable && this.needsPrune) {
      try { await this.cache.prune(this.knownPaths); this.needsPrune = false; } catch (error) { this.status.cacheWarning = message(error); }
    }
    if (full && key === JSON.stringify(this.options())) this.reconciled = true;
    this.status.complete = !this.dirty.size && this.optionsKey === JSON.stringify(this.options());
    // Files created/changed during a batch get a second pass through the same incremental path.
    if (!this.status.complete && !signal.aborted) {
      this.schedule();
    }
  }
  search(query: string, currentPath = "", language = "", limit = 30): VaultMatch[] {
    const phrase = words(query).map(word => word.value);
    if (!phrase.length || limit <= 0) return [];
    const lists = phrase.map(token => this.postings.get(token) ?? new Set<string>());
    const shortest = lists.reduce((a, b) => a.size < b.size ? a : b);
    const currentDocument = this.notes.get(currentPath)?.note.document;
    const scope = this.options();
    const rank = (path: string) => path === currentPath ? 0 : currentDocument && this.notes.get(path)?.note.document === currentDocument ? 1 : 2;
    const paths = [...shortest].filter(path => inScope(path, scope) && lists.every(list => list.has(path))).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    const results = new Map<string, VaultMatch>();
    const checked = new Map<string, Array<[number, number]>>();
    for (const path of paths) {
      const entry = this.notes.get(path)!;
      if (language && entry.note.language && entry.note.language.toLowerCase().split(/[-_]/)[0] !== language) continue;
      const sentenceLists = phrase.map(token => entry.postings.get(token) ?? []);
      const candidates = sentenceLists.reduce((a, b) => a.length < b.length ? a : b);
      for (const id of candidates) {
        const source = entry.note.sentences[id]!;
        const key = source.text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
        const prior = results.get(key);
        if (!prior && results.size >= limit || prior && prior.sources.length >= 20) continue;
        let ranges = checked.get(source.text);
        if (!ranges) { ranges = phraseRanges(source.text, phrase); if (checked.size < 5000) checked.set(source.text, ranges); }
        if (!ranges.length) continue;
        const location = { ...source, path, title: entry.note.title, document: entry.note.document };
        if (prior) { if (prior.sources.length < 20) prior.sources.push(location); }
        else if (results.size < limit) results.set(key, { text: source.text, ranges, sources: [location] });
      }
    }
    return [...results.values()];
  }
}
