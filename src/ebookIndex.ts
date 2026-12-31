import { MAX_EPUB_SIZE, readEpub } from "./epub";

interface Sentence {
  text: string;
  chapter: number;
}

export interface EbookIndex {
  title: string;
  chapters: string[];
  sentences: Sentence[];
  postings: Map<string, number[]>;
}

export interface EbookMatch {
  text: string;
  chapter: string;
  ranges: Array<[number, number]>;
}

const segmenters = new Map<string, Intl.Segmenter>();

function segmenter(locale: string, granularity: "word" | "sentence"): Intl.Segmenter | undefined {
  if (typeof Intl.Segmenter !== "function") return undefined;
  const key = `${locale}:${granularity}`;
  let value = segmenters.get(key);
  if (!value) {
    value = new Intl.Segmenter(locale, { granularity });
    segmenters.set(key, value);
  }
  return value;
}

function words(text: string, locale: string): Array<{ value: string; start: number; end: number }> {
  const normalise = (word: string) => word.normalize("NFKC").replace(/’/g, "'").toLocaleLowerCase(locale);
  const result: Array<{ value: string; start: number; end: number }> = [];
  const add = (word: string, start: number) => {
    result.push({ value: normalise(word), start, end: start + word.length });
  };
  const intl = segmenter(locale, "word");
  if (intl) {
    for (const part of intl.segment(text)) {
      if (!part.isWordLike) continue;
      if (/^(?:zh|ja)$/.test(locale)) {
        // Match CJK terms across segmentation boundaries without splitting Latin words.
        for (const match of part.segment.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu)) {
          add(match[0], part.index + match.index);
        }
      } else add(part.segment, part.index);
    }
  } else {
    for (const match of text.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{N}\p{M}])+(?:['’][\p{L}\p{M}]+)?/gu)) {
      add(match[0], match.index);
    }
  }
  return result;
}

export async function buildEbookIndex(bytes: ArrayBuffer, fallbackTitle: string, locale: string): Promise<EbookIndex> {
  if (bytes.byteLength > MAX_EPUB_SIZE) throw new Error("EPUB exceeds the 48 MiB file limit.");
  const book = readEpub(bytes, fallbackTitle);
  const index: EbookIndex = { title: book.title, chapters: [], sentences: [], postings: new Map() };
  const intl = segmenter(locale, "sentence");
  let resume = performance.now() + 16;
  for (const { title, paragraphs } of book.chapters()) {
    const chapter = index.chapters.push(title) - 1;
    for (const paragraph of paragraphs) {
      const segments = intl
        ? Array.from(intl.segment(paragraph), (part) => part.segment)
        : paragraph.match(/[^.!?。！？]+(?:[.!?。！？]+|$)/gu) ?? [paragraph];
      for (const segment of segments) {
        if (performance.now() >= resume) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
          resume = performance.now() + 16;
        }
        const text = segment.trim();
        if (!text) continue;
        const values = new Set(words(text, locale).map(({ value }) => value));
        if (!values.size) continue;
        if (index.sentences.length >= 100_000) throw new Error("EPUB exceeds the 100,000 sentence limit.");
        const id = index.sentences.push({ text, chapter }) - 1;
        for (const value of values) {
          const entries = index.postings.get(value);
          if (entries) entries.push(id);
          else index.postings.set(value, [id]);
        }
      }
    }
  }
  if (!index.sentences.length) throw new Error("No readable text was found in the EPUB.");
  return index;
}

export function searchEbookIndex(index: EbookIndex, query: string, locale: string, limit: number): EbookMatch[] {
  const phrase = words(query, locale).map(({ value }) => value);
  if (!phrase.length || limit <= 0) return [];
  const postings = phrase.map((value) => index.postings.get(value) ?? []);
  const shortest = postings.reduce((current, list) => list.length < current.length ? list : current);
  const results: EbookMatch[] = [];
  for (const id of shortest) {
    const { text, chapter } = index.sentences[id]!;
    const tokens = words(text, locale);
    const ranges: EbookMatch["ranges"] = [];
    for (let offset = 0; offset <= tokens.length - phrase.length; offset++) {
      if (!phrase.every((word, relative) => tokens[offset + relative]?.value === word)) continue;
      ranges.push([tokens[offset]!.start, tokens[offset + phrase.length - 1]!.end]);
      offset += phrase.length - 1;
    }
    if (!ranges.length) continue;
    results.push({ text, chapter: index.chapters[chapter] ?? "", ranges });
    if (results.length >= limit) break;
  }
  return results;
}
