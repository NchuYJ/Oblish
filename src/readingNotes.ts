/* Portable SMN note-region contract; no runtime dependency on Smart Media Notes. */
const NOTE_START = '%%smn-note:start%%';
export function annotationRanges(markdown: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  let start = -1, depth = 0, fence = '', count = 0, comment = false, yaml = false;
  const lines = markdown.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (i === 0 && /^\uFEFF?---\s*$/.test(line)) { yaml = true; continue; }
    if (yaml) { if (/^(---|\.\.\.)\s*$/.test(line)) yaml = false; continue; }
    if (!fence && !comment && /^\s*%%smn-note:(start|end)%%\s*$/.test(line)) {
      if (line.trim() === NOTE_START) { if (!depth++) start = i; }
      else if (depth && !--depth) ranges.push({ start, end: i });
      continue;
    }
    const marker = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!comment && marker) {
      if (!fence) { fence = marker[1]![0]!; count = marker[1]!.length; }
      else if (marker[1]![0] === fence && marker[1]!.length >= count && !marker[2]!.trim()) fence = '';
    }
    if (!fence && (line.match(/%%/g)?.length ?? 0) % 2) comment = !comment;
  }
  // An unfinished region must never hide the rest of the book.
  return ranges;
}


export function withoutReadingNoteRegions(markdown: string): string {
  const ranges = annotationRanges(markdown); let range = 0;
  return markdown.split('\n').map((line, i) => {
    while (ranges[range] && ranges[range]!.end < i) range++;
    return ranges[range] && ranges[range]!.start <= i ? '' : line;
  }).join('\n');
}
