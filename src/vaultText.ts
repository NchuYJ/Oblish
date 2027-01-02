import { parseYaml } from "obsidian";
import { sentences } from "./textIndex";
import { withoutReadingNoteRegions } from "./readingNotes";

export interface TextLocation {
  text: string;
  line: number;
  heading: string;
  block?: string;
  page?: string;
  time?: number;
  media?: string;
  mediaLink?: string;
}
export interface VaultText {
  title: string;
  language: string;
  document: string;
  source: string;
  sentences: TextLocation[];
  skipped?: string;
}

export function cleanMarkdown(text: string): string {
  return text.replace(/!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, _path: string, label: string | undefined) => label && !/^\d+(?:x\d+)?$/.test(label) ? label : "")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, path: string, label: string | undefined) => label || path.split("/").pop()?.replace(/\.md$/, "") || "")
    .replace(/!?\[([^\]]*)\]\((?:<[^>]*>|[^)]*)\)/g, "$1")
    .replace(/\[\^[^\]]+\]/g, "")
    .replace(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp);|&#(?:x[\da-f]+|\d+);/gi, entity => {
      const named: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&nbsp;": " " };
      if (named[entity]) return named[entity];
      const n = entity.slice(2, -1), point = n[0]?.toLowerCase() === "x" ? parseInt(n.slice(1), 16) : Number(n);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : " ";
    })
    .replace(/(?:\*\*|__|~~|==|`+)|[*_]/g, "")
    .replace(/\\([\\`*{}[\]()#+.!_>~-])/g, "$1")
    .replace(/\s+\^[\w-]+\s*$/, "")
    .replace(/\s+/g, " ").trim();
}

function yamlFields(text: string): Record<string, unknown> {
  try { const data: unknown = parseYaml(text); return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {}; }
  catch { return {}; }
}
const stringField = (data: Record<string, unknown>, ...keys: string[]) => {
  for (const key of keys) if (typeof data[key] === "string") return data[key];
  return "";
};
const timestamp = (value: string) => value.replace(",", ".").split(":").reduce((total, part) => total * 60 + Number(part), 0);

function* extractText(markdown: string, fallbackTitle: string): Generator<void, VaultText> {
  // Blank removed ranges instead of deleting lines: locations remain in source coordinates.
  let input = markdown.replace(/^\uFEFF/, "");
  const frontmatter = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(input);
  const meta = yamlFields(frontmatter?.[1] || "");
  const result: VaultText = {
    title: stringField(meta, "smn-title", "title") || fallbackTitle,
    language: stringField(meta, "smn-language", "language", "lang"),
    document: stringField(meta, "smn-document-id"), source: stringField(meta, "smn-source"), sentences: [],
  };
  if (meta["smn-role"] === "index" || meta["vocablab-exclude"] === true || meta["vocablab-role"] === "word-list") {
    result.skipped = "Navigation, word list or explicitly excluded note"; return result;
  }
  if (frontmatter) input = frontmatter[0].replace(/[^\n]/g, " ") + input.slice(frontmatter[0].length);
  input = withoutReadingNoteRegions(input);
  input = input.replace(/%%smn-navigation%%[\s\S]*?(?:%%\/smn-navigation%%|$)|%%vocablab-reading%%[\s\S]*?(?:%%\/vocablab-reading%%|$)|%%vl-card[^\n]*%%[\s\S]*?(?:%%\/vl-card%%|$)/g, match => match.replace(/[^\n]/g, " "));
  // Keep publisher page markers, then strip other comments and non-prose HTML/math.
  input = input.replace(/%%[\s\S]*?(?:%%|$)|<!--[\s\S]*?(?:-->|$)|<(script|style|math)\b[^>]*>[\s\S]*?<\/\1>|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]/gi,
    match => /^%%smn-page:[^%]+%%$/.test(match) ? match : match.replace(/[^\n]/g, " "));
  const lines = input.split(/\r?\n/);
  let heading = stringField(meta, "smn-chapter"), page = "";
  let paragraph: { text: string; line: number; time?: number; media?: string; mediaLink?: string }[] = [];
  let fence: { marker: string; count: number; transcript: boolean } | undefined;
  let media = "", table = false, annotation = false;
  let lastSpan: [number, number] = [0, 0];
  const flush = (block?: string) => {
    if (!paragraph.length) return;
    let text = "";
    const boundaries: Array<{ start: number; part: typeof paragraph[number] }> = [];
    for (const part of paragraph) {
      const separator = !text || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(text) && /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(part.text) || /^[,.;!?，。！？；：]/.test(part.text) ? "" : " ";
      text += separator; boundaries.push({ start: text.length, part }); text += part.text;
    }
    const first = result.sentences.length;
    for (const sentence of sentences(text)) {
      if (!sentence.text) continue;
      const part = boundaries.filter(boundary => boundary.start <= sentence.offset).pop()?.part || paragraph[0]!;
      result.sentences.push({ text: sentence.text, heading, page: page || undefined, block, line: part.line, time: part.time, media: part.media, mediaLink: part.mediaLink });
    }
    lastSpan = [first, result.sentences.length];
    paragraph = [];
  };
  const legacyLinks = (raw: string, line: number): boolean => {
    const pattern = /\[((?:\\.|[^\]\\])*)\]\((obsidian:\/\/smart-media-notes\?[^\s)]+)\)/g;
    const matches = [...raw.matchAll(pattern)];
    if (!matches.length) return false;
    let end = 0;
    for (const match of matches) {
      const before = cleanMarkdown(raw.slice(end, match.index));
      if (before) paragraph.push({ text: before, line });
      const text = cleanMarkdown(match[1]!);
      const url = new URL(match[2]!);
      const time = Number(url.searchParams.get("time"));
      if (text) paragraph.push({ text, line, mediaLink: match[2], media: url.searchParams.get("source") || undefined, time: Number.isFinite(time) && url.searchParams.has("time") ? time : undefined });
      end = match.index + match[0].length;
    }
    const after = cleanMarkdown(raw.slice(end));
    if (after) paragraph.push({ text: after, line });
    return true;
  };
  for (const [line, raw] of lines.entries()) {
    yield;
    if (raw.length > 65_536) throw new Error('A source line exceeds 64 KiB; split the paragraph before indexing.');
    if (paragraph.length >= 64) flush();
    const opening = /^\s*(`{3,}|~{3,})([^`]*)$/.exec(raw);
    if (opening) {
      if (!fence) { flush(); fence = { marker: opening[1]![0]!, count: opening[1]!.length, transcript: opening[2]!.trim() === "smn-transcript" }; media = ""; }
      else if (opening[1]![0] === fence.marker && opening[1]!.length >= fence.count && !opening[2]!.trim()) { flush(); fence = undefined; }
      continue;
    }
    if (fence && !fence.transcript) continue;
    if (!fence) {
      if (annotation && /^\s{0,3}>/.test(raw)) continue;
      annotation = false;
      if (/^\s{0,3}>\s*\[!smn-note\][+-]?(?:\s|$)/i.test(raw)) { flush(); lastSpan = [0, 0]; annotation = true; continue; }
    }
    const block = /(?:^|\s)\^([\w-]+)\s*$/.exec(raw)?.[1];
    if (block && /^\s*\^[\w-]+\s*$/.test(raw)) {
      if (paragraph.length) flush(block);
      else { // Obsidian allows a blank line before a block identifier.
        for (let i = lastSpan[0]; i < lastSpan[1]; i++) result.sentences[i]!.block = block;
      }
      continue;
    }
    const pageMarker = /^\s*%%smn-page:([^%]+)%%\s*$/.exec(raw);
    if (pageMarker) { flush(); page = pageMarker[1]!; continue; }
    if (!raw.trim()) { flush(); table = false; continue; }
    if (fence?.transcript) {
      const config = /^(source|title|language|layout|version):\s*(.*)$/.exec(raw.trim());
      if (config) { if (config[1] === "source") media = stringField(yamlFields(`source: ${config[2]}`), "source"); continue; }
      if (legacyLinks(raw, line)) continue;
      const cue = /^\s*\[((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)(?:\s*-->[^\]]+)?\]\s*(.*)$/.exec(raw);
      const text = cleanMarkdown(cue?.[2] ?? raw);
      if (text) paragraph.push({ text, line, time: cue ? timestamp(cue[1]!) : paragraph[paragraph.length - 1]?.time, media });
      continue;
    }
    const title = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(raw);
    if (title) { flush(); lastSpan = [0, 0]; heading = cleanMarkdown(title[1]!); continue; }
    // Both generated tables and legacy VocabLab cards must stay out of examples.
    if (/^\s*\|?\s*Word\s*\|\s*Meaning\s*\|/i.test(raw)) { flush(); table = true; }
    if (table || /^\s*\[[^\]]+\]:\s/.test(raw) || /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(raw)) continue;
    if (legacyLinks(raw, line)) continue;
    const listItem = /^\s*(?:[-*+]\s|\d+[.)]\s)/.test(raw);
    if (listItem) flush();
    if (/^(?: {4}|\t)/.test(raw) && !paragraph.length && !listItem) continue;
    const text = cleanMarkdown(raw.replace(/^\s*(?:>\s*)*(?:[-*+]\s+(?:\[[ xX]\]\s*)?|\d+[.)]\s+)?/, ""));
    if (text) paragraph.push({ text, line });
    if (block) flush(block);
  }
  flush();
  return result;
}

export function extractVaultText(markdown: string, fallbackTitle: string): VaultText {
  const reader = extractText(markdown, fallbackTitle);
  let step = reader.next();
  while (!step.done) step = reader.next();
  return step.value;
}

export async function extractVaultTextAsync(markdown: string, fallbackTitle: string, signal: AbortSignal): Promise<VaultText> {
  const reader = extractText(markdown, fallbackTitle);
  let step = reader.next(), deadline = performance.now() + 8;
  while (!step.done) {
    if (signal.aborted) throw new Error('Indexing paused.');
    if (performance.now() >= deadline) { await new Promise<void>(resolve => window.setTimeout(resolve, 0)); deadline = performance.now() + 8; }
    step = reader.next();
  }
  return step.value;
}
