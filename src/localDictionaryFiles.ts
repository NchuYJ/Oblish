import { FileSystemAdapter, normalizePath, Platform, TFile } from "obsidian";
import type { Vault } from "obsidian";
import type { MDX, MDD } from "js-mdict";
import { relativePath } from "./dictionaryPaths";
import { withMdictInput } from "./mobileMdictScanner";

export interface DictionaryFiles {
  files: string[];
  openMdx: (file: string) => Promise<MDX>;
  openMdd: (file: string) => Promise<MDD>;
  companions: (file: string) => Promise<string[]>;
  size: (file: string) => Promise<number>;
  readAsset: (file: string, asset: string, maxSize: number) => Promise<Uint8Array | undefined>;
}

export const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? "";
const parentPath = (path: string): string => path.slice(0, path.length - fileName(path).length).replace(/\/$/, "");
export const MOBILE_FILE_LIMIT = 128 * 1024 * 1024;
const MOBILE_CACHE_LIMIT = 48 * 1024 * 1024;
type CachedRead<T> = { path: string; size: number; mtime: number; bytes: T };
const mobileCache = new WeakMap<Vault, CachedRead<ArrayBuffer>>();
const pendingReads = new WeakMap<Vault, Map<string, CachedRead<Promise<ArrayBuffer>>>>();

export async function dictionaryFiles(vault: Vault, location: string): Promise<DictionaryFiles> {
  if (!location.trim()) throw new Error("Choose a dictionary location.");
  const files = Platform.isDesktopApp && vault.adapter instanceof FileSystemAdapter
    ? desktopFiles(vault.adapter.getBasePath(), location)
    : await mobileFiles(vault, location);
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
    size: async (file) => fs.statSync(file).size,
    companions: async (file) => children(fs.realpathSync(path.dirname(file))),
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

async function mobileFiles(vault: Vault, location: string): Promise<DictionaryFiles> {
  const input = relativePath(location);
  if (!input) throw new Error("On mobile, choose a file or folder inside this vault.");
  const path = input === "." ? "/" : normalizePath(input);
  const target = path === "/" ? vault.getRoot() : vault.getAbstractFileByPath(path);
  const type = target ? (target instanceof TFile ? "file" : "folder") : (await vault.adapter.stat(path))?.type;
  if (!type) throw new Error(`Not found in this vault: ${path}. Check the folder and download a local copy.`);
  // Include MDX and MDD files even when the vault index omits their extensions.
  const children = async (folder: string) => (await vault.adapter.list(folder || "/")).files.sort();
  const files = type === "folder" ? (await children(path)).filter(file => /\.mdx$/i.test(file)) : [path];

  async function info(path: string) {
    const file = vault.getAbstractFileByPath(path);
    if (file instanceof TFile) return { ...file.stat, read: () => vault.readBinary(file) };
    const stat = await vault.adapter.stat(path);
    if (stat?.type === "file") return { ...stat, read: () => vault.adapter.readBinary(path) };
    return undefined;
  }

  async function open<K extends "MDX" | "MDD">(path: string, mode: K): Promise<InstanceType<(typeof import("js-mdict"))[K]>> {
    const file = await info(path);
    if (!file) throw new Error(`Dictionary file is missing: ${path}`);
    const { size, mtime } = file;
    const tooLarge = `${fileName(path)} exceeds the mobile dictionary limit (128 MiB).`;
    if (size > MOBILE_FILE_LIMIT) throw new Error(tooLarge);
    const cached = mobileCache.get(vault);
    let bytes: ArrayBuffer;
    if (cached?.path === path && cached.size === size && cached.mtime === mtime) {
      bytes = cached.bytes;
    } else {
      if (size > MOBILE_CACHE_LIMIT) mobileCache.delete(vault);
      const reads = pendingReads.get(vault) ?? new Map<string, CachedRead<Promise<ArrayBuffer>>>();
      pendingReads.set(vault, reads);
      let pending = reads.get(path);
      if (!pending || pending.size !== size || pending.mtime !== mtime) {
        const bytes = file.read().finally(() => {
          if (reads.get(path)?.bytes === bytes) reads.delete(path);
        });
        pending = { path, size, mtime, bytes };
        reads.set(path, pending);
      }
      bytes = await pending.bytes;
    }
    if (bytes.byteLength > MOBILE_FILE_LIMIT) throw new Error(tooLarge);
    if (bytes.byteLength <= MOBILE_CACHE_LIMIT) mobileCache.set(vault, { path, size, mtime, bytes });
    const parser = await import("js-mdict");
    const Dictionary = parser[mode];
    return withMdictInput(path, bytes, () => new Dictionary(path)) as InstanceType<(typeof parser)[K]>;
  }

  return {
    files,
    openMdx: (file) => open(file, "MDX"),
    openMdd: (file) => open(file, "MDD"),
    size: async (file) => {
      const stat = await info(file);
      if (!stat) throw new Error(`Dictionary file is missing: ${file}`);
      return stat.size;
    },
    companions: (file) => children(parentPath(file)),
    readAsset: async (file, asset, maxSize) => {
      const parent = parentPath(file);
      const path = normalizePath(parent ? `${parent}/${asset}` : asset);
      const match = await info(path);
      if (!match || match.size > maxSize) return undefined;
      const bytes = await match.read();
      return bytes.byteLength <= maxSize ? new Uint8Array(bytes) : undefined;
    },
  };
}

export function isCompanion(mdx: string, file: string): boolean {
  const base = fileName(mdx).replace(/\.mdx$/i, "").toLowerCase();
  const name = fileName(file).toLowerCase();
  if (!name.endsWith(".mdd")) return false;
  const stem = name.slice(0, -4);
  return stem === base || (stem.startsWith(base + ".") && /^\d+$/.test(stem.slice(base.length + 1)));
}
