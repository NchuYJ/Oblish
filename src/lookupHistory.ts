import type { App } from "obsidian";
import { normalizeQuery, MAX_QUERY_LENGTH } from "./lookupSelection";
import { isYouGlishLanguage, MAX_HISTORY } from "./settings";
import type { YouGlishLanguage } from "./settings";
import { vocabularyKey } from "./vocabulary";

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

import { isRecord } from "./jsonValues";
