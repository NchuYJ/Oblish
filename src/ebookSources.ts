import { normalizePath, TFile, TFolder } from "obsidian";
import type { Vault } from "obsidian";
import { isRecord } from "./jsonValues";
import { isYouGlishLanguage } from "./settings";
import type { YouGlishLanguage } from "./settings";

export interface EbookSource {
  path: string;
  language: YouGlishLanguage;
}

export const BOOK_LOCALES: Partial<Record<YouGlishLanguage, string>> = {
  arabic: "ar", chinese: "zh", czech: "cs", dutch: "nl", english: "en", french: "fr",
  german: "de", greek: "el", hebrew: "he", hindi: "hi", indonesian: "id", italian: "it",
  japanese: "ja", korean: "ko", persian: "fa", polish: "pl", portuguese: "pt",
  romanian: "ro", russian: "ru", spanish: "es", swedish: "sv", thai: "th", turkish: "tr",
  ukrainian: "uk", vietnamese: "vi",
};

export function ebookPath(value: string): string | undefined {
  const path = value.trim().replace(/\\/g, "/");
  if (!path || path.startsWith("/") || path.includes(":") || path.split("/").some((part) => part === "..")) {
    return undefined;
  }
  const normalized = normalizePath(path);
  return normalized === "/" || normalized === "." ? undefined : normalized;
}

export function readEbookSources(value: unknown): EbookSource[] {
  if (!Array.isArray(value)) return [];
  const sources: EbookSource[] = [];
  for (const entry of value as unknown[]) {
    if (!isRecord(entry) || typeof entry.path !== "string" || !isYouGlishLanguage(entry.language)
      || !BOOK_LOCALES[entry.language]) continue;
    const path = ebookPath(entry.path);
    if (path && !sources.some((source) => source.path === path && source.language === entry.language)) {
      sources.push({ path, language: entry.language });
    }
  }
  return sources;
}

export function ebookFiles(vault: Vault, path: string): TFile[] | undefined {
  const root = vault.getAbstractFileByPath(path);
  if (!root) return undefined;
  const pending = [root];
  const files: TFile[] = [];
  while (pending.length) {
    const item = pending.pop();
    if (item instanceof TFolder) pending.push(...item.children);
    else if (item instanceof TFile && item.extension.toLowerCase() === "epub") files.push(item);
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
