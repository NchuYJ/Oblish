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
