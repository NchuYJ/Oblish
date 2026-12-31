// Preserve transfer preferences saved by older releases.
type Format = "json" | "csv" | "tsv" | "custom" | "anki";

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
