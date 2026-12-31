import { TFile, TFolder } from "obsidian";
import type { Vault } from "obsidian";

export const ATTACHMENTS_FOLDER = "attachments";
const LEGACY_ATTACHMENTS_FOLDER = "YouGlish attachments";
export const ATTACHMENT_FILES = [
  ["Vocabulary", "vocabulary.json"],
  ["Dictionary references", "dictionary-references.json"],
  ["Reference recovery", "dictionary-reference-recovery.json"],
] as const;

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
  if (folder) return canonicalFolderPath(vault, folder);
  const legacy = vault.getAbstractFileByPath(LEGACY_ATTACHMENTS_FOLDER);
  return legacy instanceof TFolder && legacy.children.some(isManagedAttachment)
    ? LEGACY_ATTACHMENTS_FOLDER : canonicalFolderPath(vault, ATTACHMENTS_FOLDER);
}

export function attachmentPaths(vault: Vault) {
  const folder = canonicalFolderPath(vault, pathsByVault.get(vault) ?? ATTACHMENTS_FOLDER);
  return {
    folder,
    vocabulary: `${folder}/${ATTACHMENT_FILES[0][1]}`,
    dictionaryIndex: `${folder}/${ATTACHMENT_FILES[1][1]}`,
    recovery: `${folder}/${ATTACHMENT_FILES[2][1]}`,
  };
}

export function attachmentFile(vault: Vault, path: string) {
  return movingByVault.get(vault)?.get(path) ?? vault.getAbstractFileByPath(path);
}

function childPath(parent: TFolder, name: string): string {
  return parent.isRoot() ? name : `${parent.path}/${name}`;
}

function matchingChildren(parent: TFolder, name: string) {
  const exact = parent.children.find((child) => child.name === name);
  if (exact) return [exact];
  const key = name.normalize("NFC").toLowerCase();
  return parent.children.filter((child) => child.name.normalize("NFC").toLowerCase() === key);
}

function canonicalFolderPath(vault: Vault, folder: string): string {
  if (vault.getAbstractFileByPath(folder) instanceof TFolder) return folder;
  let parent = vault.getRoot();
  const parts = folder.split("/");
  for (const [index, part] of parts.entries()) {
    const matches = matchingChildren(parent, part);
    const match = matches[0];
    if (matches.length !== 1 || !(match instanceof TFolder)) {
      return childPath(parent, parts.slice(index).join("/"));
    }
    parent = match;
  }
  return parent.path;
}

export async function ensureAttachmentFolder(vault: Vault, folder: string): Promise<TFolder> {
  let parent = vault.getRoot();
  for (const name of folder.split("/")) {
    const path = childPath(parent, name);
    const matches = matchingChildren(parent, name);
    const existing = matches[0];
    if (matches.length > 1) throw new Error(`More than one folder matches ${path}. Enter the exact path.`);
    if (existing instanceof TFolder) {
      parent = existing;
      continue;
    }
    if (existing) throw new Error(`Folder path conflicts with a file: ${path}`);
    try {
      parent = await vault.createFolder(path);
    } catch (error) {
      const created = matchingChildren(parent, name);
      if (created.length !== 1 || !(created[0] instanceof TFolder)) throw error;
      parent = created[0];
    }
  }
  return parent;
}

function isManagedAttachment(file: unknown): file is TFile {
  return file instanceof TFile && (ATTACHMENT_FILES.some(([, name]) => file.name === name)
    || /^vocabulary-export-\d+\.(?:csv|tsv|json|txt|xml)$/i.test(file.name));
}

export async function moveAttachments(
  vault: Vault, destination: string, commit: (path: string) => Promise<void>,
): Promise<void> {
  const { folder } = attachmentPaths(vault);
  const source = vault.getAbstractFileByPath(folder);
  if (source && !(source instanceof TFolder)) throw new Error("The current attachment path is not a folder.");
  const target = await ensureAttachmentFolder(vault, destination);
  if (source === target) {
    await commit(target.path);
    setAttachmentsFolder(vault, target.path);
    return;
  }
  const files = source?.children.filter(isManagedAttachment) ?? [];
  const conflict = files.find((file) => matchingChildren(target, file.name).length);
  if (conflict) throw new Error(`The destination already contains ${conflict.name}. Choose another folder to avoid overwriting it.`);

  const originalPaths = new Map(files.map((file) => [file.path, file]));
  movingByVault.set(vault, originalPaths);
  try {
    for (const file of files) {
      const path = childPath(target, file.name);
      if (matchingChildren(target, file.name).length) throw new Error(`A file already exists at ${path}.`);
      await vault.rename(file, path);
    }
    await commit(target.path);
    setAttachmentsFolder(vault, target.path);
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
