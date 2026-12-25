import type { DictionaryAudio } from "./dictionaryAudio";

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
