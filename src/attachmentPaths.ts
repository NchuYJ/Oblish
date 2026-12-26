import { TFile, TFolder } from "obsidian";
import type { Vault } from "obsidian";

export const ATTACHMENTS_FOLDER = "attachments";
const LEGACY_ATTACHMENTS_FOLDER = "YouGlish attachments";
export const ATTACHMENT_FILES = [
  ["Vocabulary", "vocabulary.json"],
  ["Dictionary references", "dictionary-references.json"],
  ["Reference recovery", "dictionary-reference-recovery.json"],
] as const;

const EXPORT_PREFIX = "vocabulary-export-";
const pathsByVault = new WeakMap<Vault, string>();
const movingByVault = new WeakMap<Vault, Map<string, TFile>>();

export function parseAttachmentsFolder(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const path = value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  const valid = path.split("/").every((part) => part && !part.startsWith(".") && !/[. ]$/.test(part)
    && !/[<>:"|?*]/.test(part) && !Array.from(part).some((character) => character.charCodeAt(0) < 32)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
  return valid ? path : undefined;
}

export function setAttachmentsFolder(vault: Vault, folder: string): void {
  pathsByVault.set(vault, folder);
}

export function initialAttachmentsFolder(vault: Vault, configured: unknown): string {
  const folder = parseAttachmentsFolder(configured);
  if (folder) return folder;
  const legacy = vault.getAbstractFileByPath(LEGACY_ATTACHMENTS_FOLDER);
  return legacy instanceof TFolder && legacy.children.some(isManagedAttachment)
    ? LEGACY_ATTACHMENTS_FOLDER : ATTACHMENTS_FOLDER;
}

export function attachmentPaths(vault: Vault) {
  const folder = pathsByVault.get(vault) ?? ATTACHMENTS_FOLDER;
  return {
    folder,
    vocabulary: `${folder}/${ATTACHMENT_FILES[0][1]}`,
    dictionaryIndex: `${folder}/${ATTACHMENT_FILES[1][1]}`,
    recovery: `${folder}/${ATTACHMENT_FILES[2][1]}`,
    exportPrefix: `${folder}/${EXPORT_PREFIX}`,
  };
}

export function attachmentFile(vault: Vault, path: string) {
  return movingByVault.get(vault)?.get(path) ?? vault.getAbstractFileByPath(path);
}

export async function ensureAttachmentFolder(vault: Vault, folder: string): Promise<void> {
  let path = "";
  for (const part of folder.split("/")) {
    path = path ? `${path}/${part}` : part;
    const existing = vault.getAbstractFileByPath(path);
    if (existing instanceof TFolder) continue;
    if (existing) throw new Error(`Folder path conflicts with a file: ${path}`);
    try {
      await vault.createFolder(path);
    } catch (error) {
      if (!(vault.getAbstractFileByPath(path) instanceof TFolder)) throw error;
    }
  }
}

function isManagedAttachment(file: unknown): file is TFile {
  return file instanceof TFile && (ATTACHMENT_FILES.some(([, name]) => file.name === name)
    || /^vocabulary-export-\d+\.(?:csv|tsv|json|txt)$/i.test(file.name));
}

export async function moveAttachments(vault: Vault, destination: string, commit: () => Promise<void>): Promise<void> {
  const { folder } = attachmentPaths(vault);
  if (folder === destination) return;
  if (folder.toLowerCase() === destination.toLowerCase()) {
    throw new Error("Choose a path that differs by more than letter case.");
  }
  const source = vault.getAbstractFileByPath(folder);
  if (source && !(source instanceof TFolder)) throw new Error("The current attachment path is not a folder.");
  const files = source?.children.filter(isManagedAttachment) ?? [];
  const target = vault.getAbstractFileByPath(destination);
  if (target instanceof TFolder && target.children.some((file) =>
    ATTACHMENT_FILES.some(([, name]) => file.name.toLowerCase() === name)
    || files.some((sourceFile) => sourceFile.name.toLowerCase() === file.name.toLowerCase()))) {
    throw new Error("The destination already contains vocablab data or a matching export. Choose another folder.");
  }
  await ensureAttachmentFolder(vault, destination);

  const originalPaths = new Map(files.map((file) => [file.path, file]));
  movingByVault.set(vault, originalPaths);
  try {
    for (const file of files) {
      const path = `${destination}/${file.name}`;
      if (vault.getAbstractFileByPath(path)) throw new Error(`A file already exists at ${path}.`);
      await vault.rename(file, path);
    }
    await commit();
    setAttachmentsFolder(vault, destination);
  } catch (error) {
    const failedPaths: string[] = [];
    for (const [path, file] of [...originalPaths].reverse()) {
      if (file.path === path) continue;
      try {
        if (vault.getAbstractFileByPath(path)) throw new Error("Original path is occupied.");
        await vault.rename(file, path);
      } catch {
        failedPaths.push(file.path);
      }
    }
    if (failedPaths.length) throw new Error(`The move failed and these files could not be moved back: ${failedPaths.join(", ")}`);
    throw error;
  } finally {
    movingByVault.delete(vault);
  }
}
