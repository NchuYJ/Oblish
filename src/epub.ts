import { unzipSync } from "fflate";

export const MAX_EPUB_SIZE = 48 * 1024 * 1024;
const MAX_ENTRY_SIZE = 4 * 1024 * 1024;
const MAX_TEXT_SIZE = 16 * 1024 * 1024;

export interface EpubChapter {
  title: string;
  paragraphs: string[];
}

const blocks = new Set(["address", "article", "aside", "blockquote", "br", "dd", "div", "dt",
  "figcaption", "h1", "h2", "h3", "h4", "h5", "h6", "li", "p", "section", "td", "th"]);
const ignored = new Set(["audio", "canvas", "footer", "iframe", "math", "nav", "noscript",
  "object", "rp", "rt", "script", "style", "svg", "video"]);
const xmlEntities = new Set(["&amp;", "&lt;", "&gt;", "&apos;", "&quot;"]);

function parseXml(bytes: Uint8Array | undefined): Document | undefined {
  if (!bytes) return undefined;
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
    : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  const source = new TextDecoder(encoding).decode(bytes);
  // Drop external DTD declarations. EPUB XHTML only needs local document text.
  const xml = source.replace(/<!DOCTYPE[^>[\]]*(?:\[[\s\S]*?\]\s*)?>/i, "");
  if (/<!DOCTYPE/i.test(xml)) return undefined;
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, "application/xml");
  if (!doc.getElementsByTagNameNS("*", "parsererror").length) return doc;
  // Some EPUB 2 chapters use XHTML named entities from the removed DTD.
  const entities = new Map<string, string>();
  const converted = xml.replace(/&[a-z][a-z0-9]*;/gi, (entity) => {
    if (xmlEntities.has(entity)) return entity;
    const known = entities.get(entity);
    if (known) return known;
    const decoded = parser.parseFromString(entity, "text/html").body.textContent ?? entity;
    const replacement = Array.from(decoded, (character) => "&#" + character.codePointAt(0) + ";").join("");
    entities.set(entity, replacement);
    return replacement;
  });
  if (converted === xml) return undefined;
  const fallback = parser.parseFromString(converted, "application/xml");
  return fallback.getElementsByTagNameNS("*", "parsererror").length ? undefined : fallback;
}

function resolveEntry(base: string, href: string): string | undefined {
  try {
    const path = decodeURIComponent(href.split(/[?#]/, 1)[0] ?? "");
    if (!path || path.startsWith("/") || /[:\\\0]/.test(path)) return undefined;
    const parts = base.split("/").slice(0, -1);
    for (const part of path.split("/")) {
      if (part === "..") {
        if (!parts.length) return undefined;
        parts.pop();
      } else if (part && part !== ".") parts.push(part);
    }
    return parts.join("/");
  } catch {
    return undefined;
  }
}

function extract(bytes: Uint8Array, names: Set<string>): Record<string, Uint8Array> {
  let remaining = MAX_TEXT_SIZE;
  return unzipSync(bytes, {
    filter: ({ name, originalSize, size, compression }) => {
      if (!names.has(name)) return false;
      const length = compression === 0 ? size : originalSize;
      if (length > MAX_ENTRY_SIZE || length > remaining) {
        throw new Error("The EPUB exceeds the chapter or text size limit.");
      }
      remaining -= length;
      return true;
    },
  });
}

function chapterParagraphs(body: Element): string[] {
  const paragraphs: string[] = [];
  let text = "";
  const flush = () => {
    const paragraph = text.replace(/\s+/g, " ").trim();
    if (paragraph) paragraphs.push(paragraph);
    text = "";
  };
  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      text += node.nodeValue ?? "";
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const name = element.localName.toLowerCase();
    const type = element.getAttributeNS("http://www.idpf.org/2007/ops", "type") ?? "";
    if (ignored.has(name) || element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true"
      || /(?:^|\s)(?:footnote|endnote|noteref|toc)(?:\s|$)/.test(type)) return;
    const block = blocks.has(name);
    if (block) flush();
    for (const child of Array.from(node.childNodes)) visit(child);
    if (block) flush();
  };
  visit(body);
  flush();
  return paragraphs;
}

export function readEpub(buffer: ArrayBuffer, fallbackTitle: string): {
  title: string; chapters(): Iterable<EpubChapter>;
} {
  if (buffer.byteLength > MAX_EPUB_SIZE) throw new Error("EPUB exceeds the 48 MiB file limit.");
  const bytes = new Uint8Array(buffer);
  const containerPath = "META-INF/container.xml";
  const container = parseXml(extract(bytes, new Set([containerPath]))[containerPath]);
  const rootfile = container?.getElementsByTagNameNS("*", "rootfile")[0]?.getAttribute("full-path");
  const packagePath = rootfile && resolveEntry("", rootfile);
  if (!packagePath) throw new Error("EPUB package path is missing or invalid.");
  const book = parseXml(extract(bytes, new Set([packagePath]))[packagePath]);
  if (!book) throw new Error("EPUB package could not be read.");

  const title = book.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", "title")[0]
    ?.textContent?.trim() || fallbackTitle;
  const manifest = new Map<string, string>();
  for (const item of Array.from(book.getElementsByTagNameNS("*", "item"))) {
    const id = item.getAttribute("id");
    const href = item.getAttribute("href");
    if (!id || !href || item.getAttribute("media-type") !== "application/xhtml+xml"
      || item.getAttribute("properties")?.split(/\s+/).includes("nav")) continue;
    const path = resolveEntry(packagePath, href);
    if (path) manifest.set(id, path);
  }
  const order = Array.from(book.getElementsByTagNameNS("*", "itemref")).flatMap((item) => {
    const path = manifest.get(item.getAttribute("idref") ?? "");
    return path && item.getAttribute("linear") !== "no" ? [path] : [];
  });
  const chapterPaths = [...new Set(order)];
  const files = extract(bytes, new Set(chapterPaths));
  return {
    title,
    *chapters() {
      for (const [index, path] of chapterPaths.entries()) {
        const doc = parseXml(files[path]);
        const body = doc?.getElementsByTagNameNS("*", "body")[0];
        if (!body) continue;
        const heading = Array.from(body.getElementsByTagName("*"))
          .find((element) => /^h[1-6]$/i.test(element.localName));
        const chapterTitle = heading?.textContent?.trim()
          || doc?.getElementsByTagNameNS("*", "title")[0]?.textContent?.trim()
          || `Chapter ${index + 1}`;
        yield { title: chapterTitle, paragraphs: chapterParagraphs(body) };
      }
    },
  };
}
