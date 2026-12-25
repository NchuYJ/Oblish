import { TFile, Vault } from "obsidian";
import { attachmentFile, attachmentPaths, ensureAttachmentFolder } from "./attachmentPaths";

export interface VocabularyWord {
  word: string;
  tags: string[];
  language?: string;
  referenceId?: string;
  pronunciation?: string;
  referenceKind?: "@web" | "local";
}
type VocabularyMetadata = Omit<VocabularyWord, "word" | "tags">;
export interface Vocabulary { tags: string[]; words: VocabularyWord[] }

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

export function parseVocabulary(text: string): Vocabulary {
  if (!text.trim()) return { tags: [], words: [] };
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.tags) || !Array.isArray(data.words)
    || data.tags.some((tag: unknown) => typeof tag !== "string")) {
    throw new Error("Invalid vocabulary JSON. Expected tags and words.");
  }
  const vocabulary: Vocabulary = { tags: parseTags(data.tags.join(" ")), words: [] };
  for (const entry of data.words) {
    if (!entry || typeof entry.word !== "string" || !entry.word.trim() || !Array.isArray(entry.tags)
      || entry.tags.some((tag: unknown) => typeof tag !== "string")) throw new Error("Invalid vocabulary word.");
    saveWord(vocabulary, entry.word, parseTags(entry.tags.join(" ")), {
      language: typeof entry.language === "string" && entry.language ? entry.language : undefined,
      referenceId: typeof entry.referenceId === "string" && /^[\da-f-]{36}$/i.test(entry.referenceId) ? entry.referenceId : undefined,
      pronunciation: typeof entry.pronunciation === "string" && entry.pronunciation ? entry.pronunciation : undefined,
      referenceKind: entry.referenceKind === "@web" || entry.referenceKind === "local" ? entry.referenceKind : undefined,
    });
  }
  return vocabulary;
}

export function vocabularyKey(word: string, language?: string): string {
  return `${language ?? ""}:\0${wordKey(word)}`;
}

export function saveWord(vocabulary: Vocabulary, word: string, tags: string[], metadata: VocabularyMetadata = {}): void {
  const key = vocabularyKey(word, metadata.language);
  const existing = vocabulary.words.find((entry) => vocabularyKey(entry.word, entry.language) === key);
  if (existing) {
    existing.tags = [...new Set([...existing.tags, ...tags])];
    if (metadata.referenceId) {
      if (existing.referenceId !== metadata.referenceId) existing.pronunciation = undefined;
      existing.referenceId = metadata.referenceId;
      if (metadata.referenceKind) existing.referenceKind = metadata.referenceKind;
    }
    if (metadata.pronunciation !== undefined) existing.pronunciation = metadata.pronunciation || undefined;
  } else vocabulary.words.push({ ...metadata, word: word.trim(), tags });
  vocabulary.tags = [...new Set([...vocabulary.tags, ...tags])];
}

export async function readVocabulary(vault: Vault): Promise<Vocabulary> {
  const file = attachmentFile(vault, attachmentPaths(vault).vocabulary);
  if (!file) return { tags: [], words: [] };
  if (!(file instanceof TFile)) throw new Error("Vocabulary path is not a file.");
  return parseVocabulary(await vault.read(file));
}

export async function updateVocabulary(vault: Vault, update: (data: Vocabulary) => void): Promise<void> {
  const { folder, vocabulary } = attachmentPaths(vault);
  await ensureAttachmentFolder(vault, folder);
  let file = vault.getAbstractFileByPath(vocabulary);
  if (!file) {
    try { file = await vault.create(vocabulary, serializeVocabulary({ tags: [], words: [] })); }
    catch (error) {
      file = vault.getAbstractFileByPath(vocabulary);
      if (!file) throw error;
    }
  }
  if (!(file instanceof TFile)) throw new Error("Vocabulary path is not a file.");
  await vault.process(file, (current) => {
    const data = parseVocabulary(current);
    update(data);
    return serializeVocabulary(data);
  });
}

export function serializeVocabulary(data: Vocabulary): string {
  return JSON.stringify(data, null, 2) + "\n";
}
