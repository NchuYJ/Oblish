import { parseTags, parseVocabulary, serializeVocabulary } from "./vocabulary";
import type { Vocabulary, VocabularyWord } from "./vocabulary";

type Format = "json" | "csv" | "tsv" | "custom" | "anki";
type Field = keyof VocabularyWord;
type Column = { field: Field; heading: string };

export interface VocabularyTransfer {
  format: Format;
  delimiter: string;
  columns: string;
  header: boolean;
  tagSeparator: string;
  defaultLanguage: string;
}

export const DEFAULT_TRANSFER: VocabularyTransfer = {
  format: "json",
  delimiter: ";",
  columns: "word, language, tags, referenceId, pronunciation, referenceKind",
  header: true,
  tagSeparator: "|",
  defaultLanguage: "",
};

const FIELDS = new Set<Field>(["word", "language", "tags", "referenceId", "pronunciation", "referenceKind"]);

export function readTransfer(value?: Partial<VocabularyTransfer>): VocabularyTransfer {
  return {
    format: value?.format === "csv" || value?.format === "tsv" || value?.format === "custom" || value?.format === "anki"
      ? value.format : "json",
    delimiter: typeof value?.delimiter === "string" ? value.delimiter : DEFAULT_TRANSFER.delimiter,
    columns: typeof value?.columns === "string" ? value.columns : DEFAULT_TRANSFER.columns,
    header: typeof value?.header === "boolean" ? value.header : DEFAULT_TRANSFER.header,
    tagSeparator: typeof value?.tagSeparator === "string" ? value.tagSeparator : DEFAULT_TRANSFER.tagSeparator,
    defaultLanguage: typeof value?.defaultLanguage === "string" ? value.defaultLanguage : "",
  };
}

function delimiterOptions(options: VocabularyTransfer): { delimiter: string; columns: Column[] } {
  const delimiter = options.format === "csv" ? "," : options.format === "tsv" || options.format === "anki" ? "\t"
    : options.delimiter === "\\t" ? "\t" : options.delimiter;
  if (delimiter.length !== 1 || /["\r\n]/.test(delimiter)) throw new Error("Use one delimiter character, or \\t for a tab.");
  if (options.format !== "anki" && (!options.tagSeparator || /[\p{L}\p{M}\p{N}_/#-]/u.test(options.tagSeparator)
    || /[\r\n]/.test(options.tagSeparator))) throw new Error("Use a tag separator such as | or ;.");
  const columns = options.columns.split(",").map((part): Column => {
    const [key, ...label] = part.trim().split("=");
    const field = key?.trim() as Field;
    if (!FIELDS.has(field)) throw new Error(`Unknown vocabulary column: ${key?.trim() || "(empty)"}.`);
    const heading = label.length ? label.join("=").trim() : field;
    if (!heading) throw new Error(`Enter a heading for ${field}.`);
    return { field, heading };
  });
  if (!columns.some(({ field }) => field === "word") || new Set(columns.map(({ field }) => field)).size !== columns.length
    || new Set(columns.map(({ heading }) => heading.toLowerCase())).size !== columns.length) {
    throw new Error("Include word once and use unique columns and headings.");
  }
  return { delimiter, columns };
}

export function exportVocabulary(data: Vocabulary, options: VocabularyTransfer): { extension: string; text: string } {
  if (options.format === "json") return { extension: "json", text: serializeVocabulary(data) };
  const { columns, delimiter } = delimiterOptions(options);
  const encode = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value)
    ? `"${value.replace(/"/g, '""')}"` : value;
  const tagSeparator = options.format === "anki" ? " " : options.tagSeparator;
  const rows = data.words.map((word) => columns.map(({ field }) =>
    field === "tags" ? word.tags.join(tagSeparator) : word[field] ?? ""));
  if (options.header && options.format !== "anki") rows.unshift(columns.map(({ heading }) => heading));
  const extension = delimiter === "," ? "csv" : delimiter === "\t" ? "tsv" : "txt";
  const tagsColumn = columns.findIndex(({ field }) => field === "tags") + 1;
  const preamble = options.format === "anki"
    ? `#separator:Tab\r\n#columns:${columns.map(({ heading }) => heading.replace(/[\t\r\n]/g, " ")).join("\t")}\r\n`
      + (tagsColumn ? `#tags column:${tagsColumn}\r\n` : "")
    : "";
  return { extension, text: preamble + rows.map((row) => row.map(encode).join(delimiter)).join("\r\n") + (rows.length ? "\r\n" : "") };
}

export type VocabularyImportPreview = { data: Vocabulary; mapping: { field: string; source: string }[] };

export function previewVocabularyImport(text: string, options: VocabularyTransfer): VocabularyImportPreview {
  const input = text.replace(/^\uFEFF/, "");
  if (options.format === "json") {
    return {
      data: parseVocabulary(input),
      mapping: ["word", "language", "tags"].map((field) => ({ field, source: `JSON · ${field}` })),
    };
  }
  const { columns, delimiter } = delimiterOptions(options);
  const rows = readDelimited(input, delimiter);
  const header = options.header ? rows.shift() : undefined;
  if (options.header && !header) throw new Error("The import file has no header row.");
  const positions = columns.map(({ heading }, index) => {
    if (/^[1-9]\d*$/.test(heading)) {
      const position = Number(heading) - 1;
      if (!Number.isSafeInteger(position) || header && position >= header.length) {
        throw new Error(`Column ${heading} is outside the import file.`);
      }
      return position;
    }
    if (!header) return index;
    const matches = header.flatMap((cell, position) => cell.trim().toLowerCase() === heading.toLowerCase() ? [position] : []);
    if (matches.length !== 1 || matches[0] === undefined) throw new Error(`Expected one column named "${heading}".`);
    return matches[0];
  });
  if (new Set(positions).size !== positions.length) throw new Error("Map each field to a different source column.");
  const words = rows.map((row, index) => {
    if (positions.some((position) => position >= row.length)) {
      throw new Error(`Row ${index + (header ? 2 : 1)} is missing a vocabulary field.`);
    }
    const fields = Object.fromEntries(columns.map(({ field }, position) => [field, row[positions[position]!] ?? ""]));
    const tags = parseTags((fields.tags ?? "").split(options.tagSeparator).join(" "));
    return { ...fields, tags, language: fields.language?.trim() || options.defaultLanguage };
  });
  const mapping = columns.map(({ field }, index) => {
    const position = positions[index]!;
    const heading = header?.[position]?.trim();
    return { field, source: `Column ${position + 1}${heading ? ` · ${heading}` : ""}` };
  });
  if (!columns.some(({ field }) => field === "language")) {
    mapping.push({ field: "language", source: options.defaultLanguage ? `Default · ${options.defaultLanguage}` : "Unspecified" });
  }
  if (!columns.some(({ field }) => field === "tags")) mapping.push({ field: "tags", source: "No tags" });
  return { data: parseVocabulary(JSON.stringify({ tags: [], words })), mapping };
}

function readDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let state: "plain" | "quoted" | "closed" = "plain";
  const finishCell = () => { row.push(cell); cell = ""; state = "plain"; };
  const finishRow = () => {
    finishCell();
    if (row.some((value) => value.trim())) rows.push(row);
    row = [];
  };
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    if (state === "quoted") {
      if (character !== '"') cell += character;
      else if (text[index + 1] === '"') { cell += '"'; index++; }
      else state = "closed";
    } else if (character === delimiter) finishCell();
    else if (character === "\r" || character === "\n") {
      if (character === "\r" && text[index + 1] === "\n") index++;
      finishRow();
    } else if (state === "closed") throw new Error("Unexpected text after a quoted field.");
    else if (character === '"' && !cell) state = "quoted";
    else if (character === '"') throw new Error("A quotation mark inside a field must be escaped.");
    else cell += character;
  }
  if (state === "quoted") throw new Error("The import contains an unclosed quoted field.");
  if (cell || row.length) finishRow();
  return rows;
}
