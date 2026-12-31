import { TFile, Vault } from "obsidian";
import { attachmentFile, attachmentPaths } from "./attachmentPaths";
import { isRecord, isStringArray } from "./jsonValues";

export function wordKey(word: string): string {
  return word.trim().normalize("NFKC").toLowerCase();
}

export function parseTags(value: string): string[] {
  const tags = value.split(/[\s,，]+/).filter(Boolean).map((tag) => tag.replace(/^#/, ""));
  if (tags.some((tag) => !/^[\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*$/u.test(tag) || /^\d+$/.test(tag))) {
    throw new Error("Use letters, numbers, underscores, hyphens or / for tags.");
  }
  return [...new Set(tags)];
}

export function vocabularyKey(word: string, language?: string): string {
  return `${language ?? ""}:\0${wordKey(word)}`;
}

// Legacy JSON is read only to keep dictionary references in use. As in earlier
// versions, the last valid reference wins for each normalized word and language.
export function parseLegacyReferenceIds(text: string): string[] {
  if (!text.trim()) return [];
  const data: unknown = JSON.parse(text);
  if (!isRecord(data) || !isStringArray(data.tags) || !Array.isArray(data.words)) {
    throw new Error("Invalid vocabulary JSON. Expected tags and words.");
  }
  parseTags(data.tags.join(" "));
  const ids = new Map<string, string>();
  for (const entry of data.words as unknown[]) {
    if (!isRecord(entry) || typeof entry.word !== "string" || !entry.word.trim() || !isStringArray(entry.tags)) {
      throw new Error("Invalid vocabulary word.");
    }
    parseTags(entry.tags.join(" "));
    if (typeof entry.referenceId === "string" && /^[\da-f-]{36}$/i.test(entry.referenceId)) {
      const language = typeof entry.language === "string" ? entry.language : undefined;
      ids.set(vocabularyKey(entry.word, language), entry.referenceId);
    }
  }
  return [...ids.values()];
}

export async function legacyReferenceIds(vault: Vault): Promise<string[]> {
  const file = attachmentFile(vault, attachmentPaths(vault).vocabulary);
  if (!file) return [];
  if (!(file instanceof TFile)) throw new Error("Vocabulary path is not a file.");
  return parseLegacyReferenceIds(await vault.read(file));
}
