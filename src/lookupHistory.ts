import type { App, Vault } from "obsidian";
import { findLocalEntryReference, saveEntryReference } from "./noteDictionaryEntry";
import { withReferenceMutation } from "./noteReferenceBlocks";
import { normalizeQuery, MAX_QUERY_LENGTH } from "./lookupSelection";
import { isYouGlishLanguage, MAX_HISTORY } from "./settings";
import type { OblishSettings, YouGlishLanguage } from "./settings";
import { readVocabulary, saveWord, updateVocabulary, vocabularyKey } from "./vocabulary";

export const LOOKUP_HISTORY_KEY = "oblish-lookup-history";

export interface LookupRecord {
  query: string;
  language: YouGlishLanguage;
  reverse: boolean;
}

export function lookupKey(record: LookupRecord): string {
  return `${record.reverse}:${vocabularyKey(record.query, record.language)}`;
}

export function rememberLookup(history: LookupRecord[], record: LookupRecord, limit = MAX_HISTORY): LookupRecord[] {
  const key = lookupKey(record);
  return [record, ...history.filter((entry) => lookupKey(entry) !== key)].slice(0, limit);
}

export function readLookupHistory(value: unknown, limit = MAX_HISTORY): LookupRecord[] {
  if (!Array.isArray(value)) return [];
  const records = new Map<string, LookupRecord>();
  for (const item of value as unknown[]) {
    if (!isRecord(item) || typeof item.query !== "string" || !isYouGlishLanguage(item.language)) continue;
    const query = normalizeQuery(item.query);
    if (!query || query.length > MAX_QUERY_LENGTH) continue;
    const record = { query, language: item.language, reverse: item.reverse === true };
    const key = lookupKey(record);
    if (!records.has(key)) records.set(key, record);
    if (records.size >= limit) break;
  }
  return [...records.values()];
}

export function trimLookupHistory(app: App, limit: number): void {
  const saved: unknown = app.loadLocalStorage(LOOKUP_HISTORY_KEY);
  if (!Array.isArray(saved) || saved.length <= limit) return;
  app.saveLocalStorage(LOOKUP_HISTORY_KEY, readLookupHistory(saved, limit));
}

export async function saveLookupWords(
  vault: Vault, history: LookupRecord[], tags: string[], settings: OblishSettings, profile: string,
): Promise<{ total: number; unlinked: number }> {
  const words = [...new Map(history.map((record) => [vocabularyKey(record.query, record.language), record])).values()];
  return withReferenceMutation(vault, async () => {
    const existing = new Map((await readVocabulary(vault)).words.map((word) => [vocabularyKey(word.word, word.language), word]));
    const references = new Map<string, string>();
    for (const { query, language } of words) {
      const key = vocabularyKey(query, language);
      const saved = existing.get(key);
      if (saved?.referenceId) continue;
      const reference = await findLocalEntryReference(vault, settings.dictionaries, profile, language, query);
      if (reference) references.set(key, (await saveEntryReference(vault, reference)).id);
    }

    let unlinked = 0;
    await updateVocabulary(vault, (data) => {
      const savedWords = new Map(data.words.map((word) => [vocabularyKey(word.word, word.language), word]));
      for (const { query, language } of words) {
        const key = vocabularyKey(query, language);
        const existingWord = savedWords.get(key);
        const referenceId = existingWord?.referenceId ? undefined : references.get(key);
        if (!referenceId && !existingWord?.referenceId) unlinked++;
        saveWord(data, query, tags, { language, referenceId, referenceKind: referenceId ? "local" : undefined });
      }
    });
    return { total: words.length, unlinked };
  });
}
import { isRecord } from "./jsonValues";
