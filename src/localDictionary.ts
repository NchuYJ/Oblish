import type { Vault } from "obsidian";
import type { MDX } from "js-mdict";
import { dictionaryFiles, fileName } from "./localDictionaryFiles";
import { describeAudio } from "./dictionaryAudio";
import type { DictionaryAudio } from "./dictionaryAudio";

export interface LocalEntry {
  dictionary: string;
  headword?: string;
  text: string;
  html: string;
  css: string;
  pronunciations?: DictionaryAudio[];
  loadAudio: (resource: string) => string | undefined | Promise<string | undefined>;
}

export async function reverseLookupLocal(
  vault: Vault, location: string, query: string, signal: AbortSignal, limit: number,
  addMatch: (word: string) => void,
): Promise<void> {
  const access = dictionaryFiles(vault, location);
  const needle = query.normalize("NFKC").toLowerCase();
  const template = document.createElement("template");
  const matched = new Set<string>();
  for (const file of access.files) {
    if (signal.aborted || matched.size >= limit) return;
    const dictionary = await access.openMdx(file);
    try {
      let sliceStart = performance.now();
      for (const key of dictionary.keywordList) {
        if (signal.aborted || matched.size >= limit) return;
        if (performance.now() - sliceStart >= 12) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
          if (signal.aborted) return;
          sliceStart = performance.now();
        }
        if (matched.has(key.keyText)) continue;
        const bytes = dictionary.lookupRecordByKeyBlock(key);
        const html = dictionary.meta.decoder.decode(bytes);
        if (html.startsWith("@@@LINK=")) continue;
        template.innerHTML = html;
        template.content.querySelectorAll("script, style").forEach((element) => element.remove());
        const definition = template.content.textContent?.normalize("NFKC").toLowerCase();
        if (definition?.includes(needle)) {
          matched.add(key.keyText);
          addMatch(key.keyText);
        }
      }
    } finally {
      dictionary.close();
    }
  }
}

export async function lookupLocal(
  vault: Vault, location: string, word: string, dictionaryName?: string,
): Promise<{ entries: LocalEntry[]; errors: string[] }> {
  const access = dictionaryFiles(vault, location);
  const files = access.files;
  const paths = dictionaryName && !/\.mdx$/i.test(location)
    ? files.filter((file) => fileName(file).normalize("NFC").toLowerCase() === dictionaryName.normalize("NFC").toLowerCase())
    : files;
  const entries: LocalEntry[] = [];
  const errors: string[] = [];
  for (const file of paths) {
    const name = fileName(file);
    let dict: MDX | undefined;
    try {
      dict = await access.openMdx(file);
      const headword = dict.lookupKeyBlockByWord(word)?.keyText ?? word;
      let html = dict.lookup(word).definition;
      const visited = new Set([word]);
      while (html?.startsWith("@@@LINK=")) {
        const key = html.slice(8).replace(/\0/g, "").trim();
        if (!key || visited.has(key) || visited.size >= 16) {
          html = null;
          break;
        }
        visited.add(key);
        html = dict.lookup(key).definition;
      }
      if (!html) continue;

      const template = document.createElement("template");
      template.innerHTML = html;
      const content = template.content;
      const cssParts = await Promise.all(Array.from(content.querySelectorAll('link[rel="stylesheet"], style')).map(async (element) => {
        if (element.tagName === "STYLE") return element.textContent ?? "";
        try {
          const href = relativeAsset(element.getAttribute("href") ?? "");
          if (!href || !/\.css$/i.test(href)) return "";
          const bytes = await access.readAsset(file, href, 1_000_000);
          return bytes ? new TextDecoder().decode(bytes) : "";
        } catch {
          return "";
        }
      }));
      const css = cssParts.join("\n");
      content.querySelectorAll(
        "script, style, link, meta, base, iframe, frame, object, embed, template, svg, form, input, button",
      ).forEach((el) => el.remove());
      const base = name.replace(/\.mdx$/i, "").toLowerCase();
      const pronunciations = new Map<string, DictionaryAudio>();
      for (const element of Array.from(content.querySelectorAll("*"))) {
        const resource = element.getAttribute("href") ?? element.getAttribute("src") ?? "";
        for (const attribute of Array.from(element.attributes)) {
          if (/^on/i.test(attribute.name) || /^(href|src|srcset|target|action|formaction|ping|poster|background|data-lookup-audio)$/i.test(attribute.name)) {
            element.removeAttribute(attribute.name);
          }
        }
        if (element.tagName === "A" && (/^sound:\/\//i.test(resource) || /\.(mp3|wav|ogg|m4a|aac|flac|opus)$/i.test(resource))) {
          const audio = describeAudio(resource, element, headword);
          if (!pronunciations.has(resource)) pronunciations.set(resource, audio);
          element.setAttribute("data-lookup-audio", resource);
          element.setAttribute("href", "#");
        }
      }
      const audioCache = new Map<string, string>();
      const loadAudio = async (resource: string): Promise<string | undefined> => {
        const cached = audioCache.get(resource);
        if (cached) return cached;
        const asset = relativeAsset(resource.replace(/^sound:\/\//i, "").replace(/^[/\\]+/, ""));
        if (!asset) return undefined;
        const extension = /\.[^.\/]+$/.exec(asset)?.[0]?.toLowerCase() ?? "";
        const mime = AUDIO_MIME[extension];
        if (!mime) return undefined;
        const loose = await access.readAsset(file, asset, 5_000_000);
        let data = loose ? encodeBase64(loose) : undefined;
        let archiveError: unknown;
        if (!data) {
          const key = "\\" + asset.replace(/\//g, "\\");
          for (const companion of access.companions(file)) {
            const name = fileName(companion).toLowerCase();
            const stem = name.replace(/\.mdd$/, "");
            const splitArchive = stem.startsWith(base + ".") && /^\d+$/.test(stem.slice(base.length + 1));
            if (!name.endsWith(".mdd") || (stem !== base && !splitArchive)) continue;
            try {
              const archive = await access.openMdd(companion);
              try {
                data = archive.locate(key).definition ?? archive.locate(asset).definition ?? undefined;
                if (data) break;
              } finally {
                archive.close();
              }
            } catch (error) {
              archiveError ??= error;
            }
          }
        }
        if (!data && archiveError) throw archiveError;
        if (!data || data.length > 7_000_000 || !/^[A-Za-z0-9+/]+=*$/.test(data)) return undefined;
        const url = `data:${mime};base64,${data}`;
        if (audioCache.size < 8) audioCache.set(resource, url);
        return url;
      };
      const formatted = template.innerHTML;
      content.querySelectorAll("br, p, div, li, tr, h1, h2, h3").forEach((el) => el.after("\n"));
      const text = (content.textContent ?? "").split(/\r?\n/)
        .map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
      if (text || content.querySelector("[data-lookup-audio]")) {
        entries.push({ dictionary: name, headword, text, html: formatted, css,
          pronunciations: [...pronunciations.values()], loadAudio });
      }
    } catch (error) {
      errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      dict?.close();
    }
  }
  return { entries, errors };
}

const AUDIO_MIME: Record<string, string> = {
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".opus": "audio/ogg",
  ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac",
};

function relativeAsset(value: string): string | undefined {
  try {
    const path = decodeURIComponent(value).replace(/\\/g, "/");
    return path && !path.startsWith("/") && !/[:\0]/.test(path) && !path.split("/").includes("..") ? path : undefined;
  } catch {
    return undefined;
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let result = "";
  for (let offset = 0; offset < bytes.length; offset += 12_288) {
    result += btoa(String.fromCharCode(...bytes.subarray(offset, offset + 12_288)));
  }
  return result;
}
