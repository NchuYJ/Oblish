const segmenters = new Map<string, Intl.Segmenter>();

export function segmenter(locale: string, granularity: "word" | "sentence"): Intl.Segmenter | undefined {
  if (typeof Intl.Segmenter !== "function") return undefined;
  const key = `${locale}:${granularity}`;
  let value = segmenters.get(key);
  if (!value) {
    try { value = new Intl.Segmenter(locale, { granularity }); }
    catch { value = new Intl.Segmenter(undefined, { granularity }); }
    segmenters.set(key, value);
  }
  return value;
}

export function words(text: string, locale = "und"): Array<{ value: string; start: number; end: number }> {
  const result: Array<{ value: string; start: number; end: number }> = [];
  const add = (word: string, start: number) => {
    result.push({ value: word.normalize("NFKC").replace(/’/g, "'").toLocaleLowerCase(locale), start, end: start + word.length });
  };
  const intl = segmenter(locale, "word");
  if (intl) {
    for (const part of intl.segment(text)) {
      if (!part.isWordLike) continue;
      // CJK queries also work in unlabelled or mixed-language notes.
      for (const match of part.segment.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu)) {
        add(match[0], part.index + match.index);
      }
    }
  } else {
    for (const match of text.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{N}\p{M}])+(?:['’][\p{L}\p{M}]+)?/gu)) add(match[0], match.index);
  }
  return result;
}

export function sentences(text: string, locale = "und"): Array<{ text: string; offset: number }> {
  const intl = segmenter(locale, "sentence");
  if (intl) return Array.from(intl.segment(text), part => ({ text: part.segment.trim(), offset: part.index }));
  return Array.from(text.matchAll(/[^.!?。！？]+(?:[.!?。！？]+|$)/gu), match => ({ text: match[0].trim(), offset: match.index }));
}

export function phraseRanges(text: string, phrase: string[], locale = "und"): Array<[number, number]> {
  const tokens = words(text, locale);
  const ranges: Array<[number, number]> = [];
  if (!phrase.length) return ranges;
  for (let offset = 0; offset <= tokens.length - phrase.length; offset++) {
    if (!phrase.every((word, relative) => tokens[offset + relative]?.value === word)) continue;
    ranges.push([tokens[offset]!.start, tokens[offset + phrase.length - 1]!.end]);
    offset += phrase.length - 1;
  }
  return ranges;
}
