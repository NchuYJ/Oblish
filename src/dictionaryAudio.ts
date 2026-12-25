export interface DictionaryAudio {
  resource: string;
  kind: "word" | "example" | "other";
  accent?: "UK" | "US";
  transcript?: string;
}

export function exampleTranscript(link: Element): string | undefined {
  const group = link.closest("rx-g, .example, .example-sentence, .ex-sent, [data-example]")
    ?? link.parentElement;
  const sentence = group?.querySelector("x-wr x, x, .example-text, .sentence, .x")
    ?? (group?.matches(".example-sentence, .ex-sent, [data-example]") ? group : null);
  if (!sentence) return undefined;
  const clean = sentence.cloneNode(true) as Element;
  clean.querySelectorAll("chn, .translation, .trans, [data-translation], audio, source, a[data-lookup-audio], a[href^='sound:']")
    .forEach((el) => el.remove());
  return clean.textContent?.replace(/[\s\u200b]+/g, " ").trim() || undefined;
}

export function describeAudio(resource: string, context?: Element, headword?: string): DictionaryAudio {
  const accent = /(?:^|[_./-])(?:gb|uk|brs|gbs)(?:[_./-]|$)/i.test(resource) ? "UK"
    : /(?:^|[_./-])(?:us|uss|ams)(?:[_./-]|$)/i.test(resource) ? "US" : undefined;
  const filename = resource.split(/[\\/]/).pop() ?? resource;
  const name = filename.replace(/\.[^.]+$/, "");
  const example = /__(?:brs|uss|gbs|ams)(?:_|$)/i.test(name)
    || Boolean(context?.closest("rx-g, .x, .examples, .example, .example-sentence, .ex-sent, [data-example]"));
  const matchesHeadword = Boolean(headword && name.normalize("NFC").toLowerCase() === headword.normalize("NFC").toLowerCase());
  const word = /__(?:gb|uk|us)(?:_|$)/i.test(name) || matchesHeadword
    || Boolean(context?.closest(".pron, .phonetics, .pronunciation, .pron-g"));
  return { resource, kind: example ? "example" : word ? "word" : "other", accent,
    transcript: example && context ? exampleTranscript(context) : undefined };
}

export function audioLabel(audio: DictionaryAudio): string {
  const type = audio.kind === "example" ? "Example audio" : audio.kind === "word" ? "Word pronunciation" : "Audio";
  return audio.accent ? `${type} · ${audio.accent}` : type;
}
