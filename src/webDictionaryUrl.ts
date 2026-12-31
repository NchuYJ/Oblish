import type { DictionaryDevice } from "./dictionaryPaths";
import { sourceLocation, sourceMatches } from "./dictionarySettings";
import type { DictionarySource, WebOpenMode } from "./dictionarySettings";

const QUERY_KEYS = new Set(["w", "q", "query", "word", "term", "search", "searchword", "keyword", "text"]);

export function dictionaryTargets(
  sources: DictionarySource[], word: string, language: string, profile: DictionaryDevice, mode: WebOpenMode,
): { id: string; url: string }[] {
  const targets = new Map<string, { id: string; url: string }>();
  for (const source of sources) {
    if (source.kind !== "web" || (source.openMode ?? "iframe") !== mode || !sourceMatches(source, language, profile)) continue;
    try {
      const url = webDictionaryUrl(sourceLocation(source, profile), word).href;
      if (!targets.has(url)) targets.set(url, { id: source.id, url });
    } catch {
      // The result card displays the configuration error.
    }
  }
  return [...targets.values()];
}

export function webDictionaryUrl(address: string, word: string): URL {
  const template = address.trim();
  const url = new URL(template.replaceAll("{query}", encodeURIComponent(word)));
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Use an HTTPS dictionary address without embedded credentials.");
  }
  if (!template.includes("{query}")) {
    const keys: string[] = [];
    url.searchParams.forEach((_value, key) => keys.push(key));
    const key = keys.find((name) => QUERY_KEYS.has(name.toLowerCase()));
    if (key) url.searchParams.set(key, word);
  }
  return url;
}
