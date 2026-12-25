import { App, MarkdownView, TFile, Vault } from "obsidian";

const pending = new WeakMap<Vault, Promise<unknown>>();

export function withReferenceMutation<T>(vault: Vault, action: () => Promise<T>): Promise<T> {
  const task = (pending.get(vault) ?? Promise.resolve()).catch(() => undefined).then(action);
  pending.set(vault, task);
  return task.finally(() => {
    if (pending.get(vault) === task) pending.delete(vault);
  });
}

function entryBlocks(text: string): { start: number; source: string }[] {
  if (!text.includes("youglish-entry")) return [];
  const lines = text.split(/\r?\n/);
  const matches: { start: number; source: string }[] = [];
  let fence: { line: number; marker: string; info: string; prefix: string } | undefined;
  for (const [line, value] of lines.entries()) {
    const prefix = /^(?:[ \t]*>[ \t]?)+/.exec(value)?.[0] ?? "";
    const quote = prefix.replace(/[ \t]/g, "");
    if (fence?.prefix && fence.prefix !== quote) fence = undefined;
    const marker = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(value.slice(prefix.length));
    if (!marker?.[1]) continue;
    if (!fence) {
      fence = { line, marker: marker[1], info: marker[2]?.trim() ?? "", prefix: quote };
    } else if (quote === fence.prefix && marker[1][0] === fence.marker[0]
      && marker[1].length >= fence.marker.length && !marker[2]?.trim()) {
      if (fence.info === "youglish-entry") {
        const source = lines.slice(fence.line + 1, line)
          .map((part) => quote ? part.replace(/^(?:[ \t]*>[ \t]?)+/, "") : part)
          .join("\n").trim();
        if (source) matches.push({ start: fence.line, source });
      }
      fence = undefined;
    }
  }
  return matches;
}

export function entryBlockLines(text: string, source: string): number[] {
  return entryBlocks(text).filter((block) => block.source === source).map((block) => block.start);
}

export type ReferenceScanCache = WeakMap<TFile, { mtime: number; size: number; sources: string[] }>;

export async function collectReferenceCounts(app: App, cache: ReferenceScanCache): Promise<Map<string, number>> {
  const files = app.vault.getMarkdownFiles();
  const editors = sourceEditorTexts(app);
  const counts = new Map<string, number>();
  const sourcesIn = (text: string) => entryBlocks(text).map(({ source }) => source)
    .filter((source) => /^ref:[\da-f-]{36}$/i.test(source));
  for (let offset = 0; offset < files.length; offset += 16) {
    const batch = await Promise.all(files.slice(offset, offset + 16).map(async (file) => {
      const current = editors.get(file.path);
      if (current !== undefined) return sourcesIn(current);
      const { mtime, size } = file.stat;
      const saved = cache.get(file);
      if (saved?.mtime === mtime && saved.size === size) return saved.sources;
      const sources = sourcesIn(await app.vault.cachedRead(file));
      cache.set(file, { mtime, size, sources });
      return sources;
    }));
    for (const sources of batch) {
      for (const source of sources) counts.set(source, (counts.get(source) ?? 0) + 1);
    }
  }
  return counts;
}

function sourceEditorTexts(app: App): Map<string, string> {
  const openNotes = new Map<string, string>();
  for (const { view } of app.workspace.getLeavesOfType("markdown")) {
    if (view instanceof MarkdownView && view.file && view.getMode() === "source") {
      openNotes.set(view.file.path, view.editor.getValue());
    }
  }
  return openNotes;
}

export async function countEntryBlocks(app: App, source: string): Promise<number> {
  const openNotes = sourceEditorTexts(app);
  const files = app.vault.getMarkdownFiles();
  let count = 0;
  for (let index = 0; index < files.length; index += 16) {
    const counts = await Promise.all(files.slice(index, index + 16).map(async (file) =>
      entryBlockLines(openNotes.get(file.path) ?? await app.vault.cachedRead(file), source).length));
    count += counts.reduce((total, value) => total + value, 0);
  }
  return count;
}
