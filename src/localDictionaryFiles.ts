import { FileSystemAdapter, normalizePath, Platform, TFile, TFolder } from "obsidian";
import type { Vault } from "obsidian";
import type { MDX, MDD } from "js-mdict";
import { withMdictInput } from "./mobileMdictScanner";

export interface DictionaryFiles {
  files: string[];
  openMdx: (file: string) => Promise<MDX>;
  openMdd: (file: string) => Promise<MDD>;
  companions: (file: string) => string[];
  readAsset: (file: string, asset: string, maxSize: number) => Promise<Uint8Array | undefined>;
}

export const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? "";
const parentPath = (path: string): string => path.slice(0, path.length - fileName(path).length).replace(/\/$/, "");
const MOBILE_FILE_LIMIT = 128 * 1024 * 1024;
const MOBILE_CACHE_LIMIT = 48 * 1024 * 1024;
const mobileCache = new WeakMap<Vault, { file: TFile; size: number; mtime: number; bytes: ArrayBuffer }>();
const pendingReads = new WeakMap<TFile, { size: number; mtime: number; bytes: Promise<ArrayBuffer> }>();

export function dictionaryFiles(vault: Vault, location: string): DictionaryFiles {
  const files = Platform.isDesktopApp && vault.adapter instanceof FileSystemAdapter
    ? desktopFiles(vault.adapter.getBasePath(), location)
    : mobileFiles(vault, location);
  if (!files.files.length || files.files.some((file) => !/\.mdx$/i.test(file))) {
    throw new Error("Choose an MDX file or a folder containing MDX files.");
  }
  return files;
}

function desktopFiles(base: string, location: string): DictionaryFiles {
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");
  const { MDX, MDD } = require("js-mdict") as typeof import("js-mdict");
  let target = path.resolve(base, location);
  if (!fs.existsSync(target)) {
    const parent = path.dirname(target);
    if (fs.existsSync(parent)) {
      const expected = path.basename(target).normalize("NFKC");
      const matches = fs.readdirSync(parent).filter((entry) => entry.normalize("NFKC") === expected);
      if (matches.length === 1 && matches[0]) target = path.join(parent, matches[0]);
    }
  }
  const children = (directory: string) => fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => path.join(directory, entry.name)).sort();
  const files = fs.statSync(target).isDirectory()
    ? children(target).filter((entry) => /\.mdx$/i.test(entry)) : [target];
  return {
    files,
    openMdx: async (file) => new MDX(file),
    openMdd: async (file) => new MDD(file),
    companions: (file) => children(fs.realpathSync(path.dirname(file))),
    readAsset: async (file, asset, maxSize) => {
      const directory = fs.realpathSync(path.dirname(file));
      const candidate = path.resolve(directory, asset);
      if (!fs.existsSync(candidate)) return undefined;
      const resolved = fs.realpathSync(candidate);
      const relative = path.relative(directory, resolved);
      if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined;
      const stat = fs.statSync(resolved);
      return stat.isFile() && stat.size <= maxSize ? fs.readFileSync(resolved) : undefined;
    },
  };
}

function mobileFiles(vault: Vault, location: string): DictionaryFiles {
  const input = location.replace(/\\/g, "/");
  if (!input || input.startsWith("/") || /^[a-z]:/i.test(input) || input.split("/").includes("..")) {
    throw new Error("On mobile, use a dictionary file or folder path relative to the vault.");
  }
  const path = normalizePath(input);
  const target = vault.getAbstractFileByPath(path);
  if (!target) throw new Error(`Dictionary path was not found in this vault: ${path}`);
  const files = target instanceof TFolder
    ? target.children.filter((entry) => entry instanceof TFile && /\.mdx$/i.test(entry.name)).map((entry) => entry.path).sort()
    : [target.path];

  async function open<K extends "MDX" | "MDD">(path: string, mode: K): Promise<InstanceType<(typeof import("js-mdict"))[K]>> {
    const file = vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(`Dictionary file is missing: ${path}`);
    const { size, mtime } = file.stat;
    if (size > MOBILE_FILE_LIMIT) throw new Error(`${file.name} exceeds the mobile dictionary limit (128 MiB).`);
    const cached = mobileCache.get(vault);
    let bytes: ArrayBuffer;
    if (cached?.file === file && cached.size === size && cached.mtime === mtime) {
      bytes = cached.bytes;
    } else {
      if (size > MOBILE_CACHE_LIMIT) mobileCache.delete(vault);
      let pending = pendingReads.get(file);
      if (!pending || pending.size !== size || pending.mtime !== mtime) {
        const bytes = vault.readBinary(file).finally(() => {
          if (pendingReads.get(file)?.bytes === bytes) pendingReads.delete(file);
        });
        pending = { size, mtime, bytes };
        pendingReads.set(file, pending);
      }
      bytes = await pending.bytes;
    }
    if (bytes.byteLength > MOBILE_FILE_LIMIT) throw new Error(`${file.name} exceeds the mobile dictionary limit (128 MiB).`);
    if (bytes.byteLength <= MOBILE_CACHE_LIMIT) mobileCache.set(vault, { file, size, mtime, bytes });
    const parser = await import("js-mdict");
    const Dictionary = parser[mode];
    return withMdictInput(path, bytes, () => new Dictionary(path)) as InstanceType<(typeof parser)[K]>;
  }

  return {
    files,
    openMdx: (file) => open(file, "MDX"),
    openMdd: (file) => open(file, "MDD"),
    companions: (file) => {
      const parent = parentPath(file);
      const folder = parent ? vault.getAbstractFileByPath(parent) : vault.getRoot();
      return folder instanceof TFolder
        ? folder.children.filter((entry) => entry instanceof TFile).map((entry) => entry.path).sort() : [];
    },
    readAsset: async (file, asset, maxSize) => {
      const parent = parentPath(file);
      const path = normalizePath(parent ? `${parent}/${asset}` : asset);
      const match = vault.getAbstractFileByPath(path);
      if (!(match instanceof TFile) || match.stat.size > maxSize) return undefined;
      const bytes = await vault.readBinary(match);
      return bytes.byteLength <= maxSize ? new Uint8Array(bytes) : undefined;
    },
  };
}
