import type { DictionaryAudio } from '../dictionaryAudio';

export interface DictationLetter {
  kind: "correct" | "wrong" | "missing" | "extra";
  actual?: string;
  expected?: string;
}

export function compareDictation(answer: string, correct: string): DictationLetter[] {
  const letters = (text: string) => Array.from(text.normalize("NFC").trim().replace(/\s+/gu, " "));
  const actual = letters(answer);
  const expected = letters(correct);
  const a = actual.map((letter) => letter.toLowerCase());
  const e = expected.map((letter) => letter.toLowerCase());
  const rows = Array.from({ length: actual.length + 1 }, () => new Uint32Array(expected.length + 1));
  for (let i = 0; i <= actual.length; i++) rows[i]![0] = i;
  for (let j = 0; j <= expected.length; j++) rows[0]![j] = j;
  for (let i = 1; i <= actual.length; i++) {
    for (let j = 1; j <= expected.length; j++) {
      rows[i]![j] = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1,
        rows[i - 1]![j - 1]! + Number(a[i - 1] !== e[j - 1]));
    }
  }
  const changes: DictationLetter[] = [];
  let i = actual.length;
  let j = expected.length;
  while (i || j) {
    if (i && j && rows[i]![j] === rows[i - 1]![j - 1]! + Number(a[i - 1] !== e[j - 1])) {
      changes.push({ kind: a[i - 1] === e[j - 1] ? "correct" : "wrong", actual: actual[i - 1], expected: expected[j - 1] });
      i--;
      j--;
    } else if (j && rows[i]![j] === rows[i]![j - 1]! + 1) {
      changes.push({ kind: "missing", expected: expected[--j] });
    } else {
      changes.push({ kind: "extra", actual: actual[--i] });
    }
  }
  return changes.reverse();
}

export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let remaining = result.length; remaining > 1; remaining--) {
    const last = remaining - 1;
    const selected = Math.floor(random() * remaining);
    [result[last], result[selected]] = [result[selected]!, result[last]!];
  }
  return result;
}

export function exampleTracks(tracks: DictionaryAudio[], id: string, accent?: DictionaryAudio["accent"]): DictionaryAudio[] {
  const sentences = new Map<string, DictionaryAudio[]>();
  for (const track of tracks) {
    if (track.kind !== "example" || !track.transcript) continue;
    const key = track.transcript.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
    const variants = sentences.get(key) ?? [];
    variants.push(track);
    sentences.set(key, variants);
  }
  // The random exercise ID keeps Play, Check and reopening the same exercise on the same sentence.
  let state = Number.parseInt(id.slice(0, 8), 16) >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  return shuffled([...sentences.values()], random).flatMap((variants) =>
    accent ? [...variants.filter((track) => track.accent === accent),
      ...variants.filter((track) => track.accent !== accent)] : variants);
}
