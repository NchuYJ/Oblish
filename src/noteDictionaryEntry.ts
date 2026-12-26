import { asyncUi } from "./asyncUi";
import { App, TFile, Vault } from "obsidian";
import { renderDictionaryEntry } from "./dictionaryEntryView";
import { lookupLocal } from "./localDictionary";
import type { LocalEntry } from "./localDictionary";
import { sourceLocation, sourceMatches } from "./dictionarySettings";
import type { DictionarySource } from "./dictionarySettings";
import { collectReferenceCounts, withReferenceMutation } from "./noteReferenceBlocks";
import type { ReferenceScanCache } from "./noteReferenceBlocks";
import { readVocabulary } from "./vocabulary";
import { attachmentFile, attachmentPaths, ensureAttachmentFolder } from "./attachmentPaths";

export const ENTRY_BLOCK = "youglish-entry";
const SINGLE_DICTIONARY = "@source";
export const WEB_DICTIONARY = "@web";

export interface EntryReference {
  sourceId: string;
  dictionary: string;
  word: string;
}

export function localEntryReference(
  sourceId: string, location: string, entry: LocalEntry, query: string,
): EntryReference {
  return {
    sourceId,
    dictionary: /\.mdx$/i.test(location) ? SINGLE_DICTIONARY : entry.dictionary,
    word: entry.headword ?? query,
  };
}

export async function findLocalEntryReference(
  vault: Vault, sources: DictionarySource[], profile: string, language: string, query: string,
): Promise<EntryReference | undefined> {
  for (const source of sources) {
    if (source.kind !== "local" || !sourceMatches(source, language, profile)) continue;
    const location = sourceLocation(source, profile);
    try {
      const entry = (await lookupLocal(vault, location, query)).entries[0];
      if (entry) return localEntryReference(source.id, location, entry, query);
    } catch {
      // A configured dictionary can be unavailable on this device.
    }
  }
  return undefined;
}

interface IndexedReference extends EntryReference { id: string; referenceCount?: number }

function readIndex(text: string): IndexedReference[] {
  const index: unknown = JSON.parse(text);
  if (!Array.isArray(index) || !index.every((item: unknown): item is IndexedReference => isRecord(item) &&
    ["id", "sourceId", "dictionary", "word"].every((key) => typeof item[key] === "string" && item[key]))) {
    throw new Error("The shared dictionary reference index is invalid.");
  }
  return index;
}

async function ensureIndex(vault: Vault, path: string): Promise<TFile> {
  await ensureAttachmentFolder(vault, attachmentPaths(vault).folder);
  let file = vault.getAbstractFileByPath(path);
  if (!file) {
    try {
      file = await vault.create(path, "[]\n");
    } catch (error) {
      file = vault.getAbstractFileByPath(path);
      if (!file) throw error;
    }
  }
  if (!(file instanceof TFile)) throw new Error("The dictionary reference index is not a file.");
  return file;
}

async function readReferences(vault: Vault, path: string): Promise<IndexedReference[]> {
  const file = attachmentFile(vault, path);
  if (!file) return [];
  if (!(file instanceof TFile)) throw new Error("The dictionary reference index is not a file.");
  return readIndex(await vault.cachedRead(file));
}

async function preserveReferences(vault: Vault, retiring: IndexedReference[]): Promise<void> {
  if (!retiring.length) return;
  const file = await ensureIndex(vault, attachmentPaths(vault).recovery);
  await vault.process(file, (current) => {
    const archive = readIndex(current);
    const known = new Set(archive.map(({ id }) => id));
    const additions = retiring.filter(({ id }) => !known.has(id));
    if (!additions.length) return current;
    for (const { id, sourceId, dictionary, word } of additions) {
      archive.push({ id, sourceId, dictionary, word });
    }
    return JSON.stringify(archive, null, 2) + "\n";
  });
}

export async function saveEntryReference(vault: Vault, reference: EntryReference): Promise<{ id: string; source: string; markdown: string }> {
  const paths = attachmentPaths(vault);
  const file = await ensureIndex(vault, paths.dictionaryIndex);
  const archived = await readReferences(vault, paths.recovery);
  const matches = (entry: IndexedReference) => entry.sourceId === reference.sourceId
    && entry.dictionary.normalize("NFC").toLowerCase() === reference.dictionary.normalize("NFC").toLowerCase()
    && entry.word.normalize("NFC") === reference.word.normalize("NFC");
  let id = "";
  await vault.process(file, (current) => {
    const index = readIndex(current);
    const existing = index.find(matches);
    if (existing) {
      id = existing.id;
      return current;
    }
    id = archived.find(matches)?.id ?? crypto.randomUUID();
    index.push({ id, ...reference, referenceCount: 0 });
    return JSON.stringify(index, null, 2) + "\n";
  });
  const source = `ref:${id}`;
  return { id, source, markdown: `\`\`\`${ENTRY_BLOCK}\n${source}\n\`\`\`\n` };
}

export async function updateEntryReferenceCount(vault: Vault, source: string, count: number): Promise<void> {
  const id = /^ref:([\da-f-]{36})$/i.exec(source)?.[1];
  const file = vault.getAbstractFileByPath(attachmentPaths(vault).dictionaryIndex);
  if (!id || !(file instanceof TFile)) return;
  await vault.process(file, (current) => {
    const index = readIndex(current);
    const entry = index.find((candidate) => candidate.id === id);
    if (!entry || entry.referenceCount === count) return current;
    entry.referenceCount = count;
    return JSON.stringify(index, null, 2) + "\n";
  });
}

export async function reconcileEntryReferences(
  app: App, cache: ReferenceScanCache, isCurrent: () => boolean,
): Promise<void> {
  await withReferenceMutation(app.vault, async () => {
    if (!isCurrent()) return;
    const { vault } = app;
    const paths = attachmentPaths(vault);
    const index = vault.getAbstractFileByPath(paths.dictionaryIndex);
    const original = index instanceof TFile ? await vault.cachedRead(index) : "[]\n";
    const active = readIndex(original);
    const recovery = await readReferences(vault, paths.recovery);
    if (!active.length && !recovery.length) return;
    const counts = await collectReferenceCounts(app, cache);
    for (const word of (await readVocabulary(vault)).words) {
      if (!word.referenceId) continue;
      const source = `ref:${word.referenceId}`;
      counts.set(source, (counts.get(source) ?? 0) + 1);
    }
    if (!isCurrent()) return;
    const activeIds = new Set(active.map(({ id }) => id));
    const retiring = active.filter(({ id }) => !counts.get(`ref:${id}`));
    const restoring = recovery.filter(({ id }) => !activeIds.has(id) && counts.get(`ref:${id}`));
    const next = [...active, ...restoring].flatMap((entry) => {
      const count = counts.get(`ref:${entry.id}`);
      return count ? [{ ...entry, referenceCount: count }] : [];
    });
    const changed = retiring.length || restoring.length
      || active.some(({ id, referenceCount }) => referenceCount !== counts.get(`ref:${id}`));
    if (!changed) return;
    await preserveReferences(vault, retiring);
    if (!isCurrent()) return;
    const file = index instanceof TFile ? index : await ensureIndex(vault, paths.dictionaryIndex);
    await vault.process(file, (current) =>
      isCurrent() && current === original ? JSON.stringify(next, null, 2) + "\n" : current);
  });
}

async function findReference(vault: Vault, id: string): Promise<IndexedReference | undefined> {
  const active = await readReferences(vault, attachmentPaths(vault).dictionaryIndex);
  return active.find((item) => item.id === id)
    ?? (await readReferences(vault, attachmentPaths(vault).recovery)).find((item) => item.id === id);
}

async function resolveReference(vault: Vault, reference: IndexedReference, dictionaries: DictionarySource[], profile: string) {
  if (reference.dictionary === WEB_DICTIONARY) throw new Error("This word was saved from a web dictionary.");
  const dictionary = dictionaries.find((item) => item.id === reference.sourceId && item.kind === "local");
  const location = dictionary && sourceLocation(dictionary, profile);
  if (!location) throw new Error("Configure the referenced dictionary on this device.");
  const { entries, errors } = await lookupLocal(vault, location, reference.word,
    reference.dictionary === SINGLE_DICTIONARY ? undefined : reference.dictionary);
  const entry = entries[0];
  if (!entry) throw new Error(errors[0] ?? "The referenced dictionary entry was not found.");
  return entry;
}

export async function resolveVocabularyEntry(vault: Vault, id: string, dictionaries: DictionarySource[], profile: string) {
  const reference = await findReference(vault, id);
  if (!reference) throw new Error("This dictionary reference was not found.");
  return resolveReference(vault, reference, dictionaries, profile);
}

export async function renderNoteEntry(
  vault: Vault, source: string, container: HTMLElement,
  dictionaries: DictionarySource[], profile: string,
): Promise<void> {
  const path = source.trim();
  const card = container.createEl("details", { cls: "youglish-note-entry youglish-dictionary-result" });
  const title = card.createEl("summary", { text: "Dictionary entry" });
  const content = card.createDiv({ cls: "youglish-note-entry-content" });
  const renderWhenOpen = (render: () => void) => {
    if (card.open) render();
    else card.addEventListener("toggle", () => { if (card.open) render(); }, { once: true });
  };
  try {
    const id = /^ref:([\da-f-]{36})$/i.exec(path)?.[1];
    if (id) {
      const reference = await findReference(vault, id);
      if (!reference) throw new Error("This dictionary reference was not found.");
      const dictionary = dictionaries.find((item) => item.id === reference.sourceId);
      const filename = dictionary && sourceLocation(dictionary, profile).split(/[\\/]/).filter(Boolean).pop();
      const dictionaryName = dictionary?.name.trim() || (reference.dictionary === SINGLE_DICTIONARY
        ? filename : reference.dictionary);
      title.textContent = `${reference.word} · ${dictionaryName?.replace(/\.mdx$/i, "") || "Dictionary"}`;
      renderWhenOpen(asyncUi(async () => {
        try {
          const entry = await resolveReference(vault, reference, dictionaries, profile);
          if (card.isConnected) renderDictionaryEntry(content, entry, true);
        } catch (error) {
          content.createEl("p", { text: error instanceof Error ? error.message : String(error) });
        }
      }));
      return;
    }

    // Older notes retain their original snapshot format.
    if (!/^YouGlish attachments\/[\da-f-]{36}\.json$/i.test(path)) throw new Error("Invalid dictionary attachment.");
    const file = vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error("Dictionary attachment is missing.");
    const snapshot: unknown = JSON.parse(await vault.cachedRead(file));
    if (!isRecord(snapshot) || typeof snapshot.html !== "string" || typeof snapshot.css !== "string") {
      throw new Error("Dictionary attachment is invalid.");
    }
    const { html, css, audio } = snapshot;
    renderWhenOpen(() => renderDictionaryEntry(content, {
      dictionary: "Dictionary entry",
      html,
      css,
      text: "",
      loadAudio: (resource) => {
        const url = isRecord(audio) ? audio[resource] : undefined;
        return typeof url === "string" && /^data:audio\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+=*$/i.test(url)
          ? url : undefined;
      },
    }, true));
  } catch (error) {
    content.createEl("p", { text: error instanceof Error ? error.message : String(error) });
  }
}
import { isRecord } from "./jsonValues";
