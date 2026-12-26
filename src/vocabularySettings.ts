import { asyncUi } from "./asyncUi";
import { Notice, Setting } from "obsidian";
import { attachmentPaths, ensureAttachmentFolder } from "./attachmentPaths";
import { parseTags, readVocabulary, saveWord, updateVocabulary, vocabularyKey, wordKey } from "./vocabulary";
import type { Vocabulary } from "./vocabulary";
import type OblishPlugin from "./main";
import { findLocalEntryReference, saveEntryReference } from "./noteDictionaryEntry";
import { withReferenceMutation } from "./noteReferenceBlocks";
import { DEFAULT_TRANSFER, exportVocabulary, previewVocabularyImport } from "./vocabularyTransfer";
import type { VocabularyTransfer } from "./vocabularyTransfer";

export function displayVocabularySettings(container: HTMLElement, plugin: OblishPlugin): void {
  const { vault } = plugin.app;
  const languages = plugin.dictionaryLanguages;
  const section = container.createEl("details", { cls: "youglish-vocabulary-settings" });
  section.createEl("summary", { text: "Manage saved words" });
  const toolbar = section.createDiv({ cls: "youglish-dictionary-actions" });
  const search = input(toolbar, "Search words or tags");
  const languageFilter = select(toolbar, "Filter language", [
    ["", "All languages"], ["unspecified", "Unspecified"], ...Object.entries(languages),
  ]);
  const tagFilter = select(toolbar, "Filter tag", [["", "All tags"]]);
  const importFile = toolbar.createEl("input", { attr: { type: "file", "aria-label": "Vocabulary import file" } });
  importFile.hidden = true;
  displayTransferSettings(section, plugin, "vocabularyImport");
  displayTransferSettings(section, plugin, "vocabularyExport");
  const preview = section.createDiv({ cls: "oblish-vocabulary-import-preview" });
  let pending: { name: string; text: string } | undefined;
  let fileRevision = 0;
  const content = section.createDiv();
  let loaded = false;
  let data: Vocabulary = { tags: [], words: [] };
  const reload = async () => {
    try {
      data = await readVocabulary(vault);
      const previousTag = tagFilter.value;
      tagFilter.empty();
      tagFilter.createEl("option", { value: "", text: "All tags" });
      for (const tag of data.tags) tagFilter.createEl("option", { value: tag, text: `#${tag}` });
      if (data.tags.includes(previousTag)) tagFilter.value = previousTag;
      render();
    } catch (error) {
      new Notice(message(error));
    }
  };
  const change = async (update: (data: Vocabulary) => void) => {
    try {
      await withReferenceMutation(vault, () => updateVocabulary(vault, update));
      await reload();
    } catch (error) {
      new Notice(message(error));
    }
  };
  section.addEventListener("toggle", () => {
    if (!section.open || loaded) return;
    loaded = true;
    void reload();
  });
  search.addEventListener("input", () => render());
  languageFilter.addEventListener("change", () => render());
  tagFilter.addEventListener("change", () => render());
  button(toolbar, "Import", () => importFile.click());
  importFile.addEventListener("change", asyncUi(async () => {
    const file = importFile.files?.[0];
    if (!file) return;
    const revision = ++fileRevision;
    try {
      const text = await file.text();
      if (revision !== fileRevision) return;
      pending = { name: file.name, text };
      renderImportPreview();
    } catch (error) {
      new Notice(message(error));
    } finally {
      importFile.value = "";
    }
  }));

  function renderImportPreview(): void {
    preview.empty();
    const file = pending;
    if (!file) return;
    const options = plugin.settings.vocabularyImport;
    const reviewedProfile = JSON.stringify(options);
    preview.createEl("h4", { text: `Import preview · ${file.name}` });
    const actions = preview.createDiv({ cls: "youglish-dictionary-actions" });
    button(actions, "Refresh preview", renderImportPreview);
    button(actions, "Cancel", () => { pending = undefined; preview.empty(); });
    const raw = preview.createEl("details");
    raw.createEl("summary", { text: "First 5 source lines" });
    raw.createEl("pre", { text: file.text.split(/\r?\n/, 5).map((line) => line.slice(0, 300)).join("\n") });
    try {
      const imported = /\.md$/i.test(file.name)
        ? { data: readLegacyMarkdown(file.text), mapping: [
          { field: "word", source: "Markdown heading" }, { field: "language", source: "Unspecified" },
          { field: "tags", source: "Tags below heading" },
        ] }
        : previewVocabularyImport(file.text, options);
      preview.createEl("p", { text: imported.mapping.map(({ field, source }) => `${field} → ${source}`).join("  |  ") });
      preview.createEl("p", { text: `${imported.data.words.length} words ready to import · first 5 shown` });
      const grid = preview.createDiv({ cls: "youglish-dictionary-table-wrap" })
        .createEl("table", { cls: "youglish-dictionary-table" });
      const heading = grid.createEl("thead").createEl("tr");
      for (const label of ["Word", "Language", "Tags"]) heading.createEl("th", { text: label, attr: { scope: "col" } });
      const body = grid.createEl("tbody");
      for (const word of imported.data.words.slice(0, 5)) {
        const row = body.createEl("tr");
        for (const value of [word.word, word.language || "Unspecified", word.tags.map((tag) => `#${tag}`).join(" ")]) {
          row.createEl("td", { text: value });
        }
      }
      const confirm = actions.createEl("button", { text: "Confirm import" });
      confirm.addEventListener("click", asyncUi(async () => {
        if (pending !== file) return;
        if (JSON.stringify(plugin.settings.vocabularyImport) !== reviewedProfile) {
          renderImportPreview();
          new Notice("Import settings changed. Review the updated preview before confirming.");
          return;
        }
        confirm.disabled = true;
        try {
          await withReferenceMutation(vault, () => updateVocabulary(vault, (current) => {
            current.tags = [...new Set([...current.tags, ...imported.data.tags])];
            for (const entry of imported.data.words) saveWord(current, entry.word, entry.tags, entry);
          }));
          if (pending === file) { pending = undefined; preview.empty(); }
          await reload();
          new Notice("Vocabulary imported.");
        } catch (error) {
          confirm.disabled = false;
          new Notice(message(error));
        }
      }));
    } catch (error) {
      raw.open = true;
      preview.createEl("p", { text: `${message(error)} Adjust the import settings, then refresh the preview.` });
    }
  }
  button(toolbar, "Export", async () => {
    try {
      const name = await withReferenceMutation(vault, async () => {
        const snapshot = await readVocabulary(vault);
        const exported = exportVocabulary(snapshot, plugin.settings.vocabularyExport);
        const { folder, exportPrefix } = attachmentPaths(vault);
        await ensureAttachmentFolder(vault, folder);
        const path = `${exportPrefix}${Date.now()}.${exported.extension}`;
        await vault.create(path, exported.text);
        return path;
      });
      new Notice(`Exported to ${name}`);
    } catch (error) {
      new Notice(message(error));
    }
  });

  function render(): void {
    content.empty();
    const add = content.createDiv({ cls: "youglish-dictionary-actions" });
    const word = input(add, "New word");
    const tags = input(add, "Tags, comma-separated");
    const newLanguage = select(add, "New word language", Object.entries(languages), plugin.settings.language);
    button(add, "Add word", async () => {
      try {
        const spelling = word.value.trim();
        if (!spelling) throw new Error("Enter a word.");
        const labels = parseTags(tags.value);
        const language = newLanguage.value;
        const referenceId = await withReferenceMutation(vault, async () => {
          const reference = await findLocalEntryReference(vault, plugin.settings.dictionaries, plugin.deviceProfile, language, spelling);
          const id = reference ? (await saveEntryReference(vault, reference)).id : undefined;
          await updateVocabulary(vault, (current) => saveWord(current, spelling, labels,
            { language, referenceId: id, referenceKind: id ? "local" : undefined }));
          return id;
        });
        if (!referenceId) new Notice("Word saved. Look it up in a local dictionary to link pronunciation.");
        search.value = "";
        await reload();
      } catch (error) {
        new Notice(message(error));
      }
    });

    const tagSection = content.createEl("details");
    tagSection.createEl("summary", { text: `Manage tags (${data.tags.length})` });
    const newTag = input(tagSection, "New tag");
    button(tagSection, "Add tag", () => change((current) => {
      current.tags = [...new Set([...current.tags, ...parseTags(newTag.value)])];
    }));
    for (const tag of data.tags) {
      const row = tagSection.createDiv({ cls: "youglish-dictionary-actions" });
      const edit = input(row, "Tag name", tag);
      button(row, "Rename", () => change((current) => {
        const [next, ...extra] = parseTags(edit.value);
        if (!next || extra.length) throw new Error("Enter exactly one tag.");
        current.tags = [...new Set(current.tags.map((label) => label === tag ? next : label))];
        for (const entry of current.words) {
          entry.tags = [...new Set(entry.tags.map((label) => label === tag ? next : label))];
        }
      }));
      button(row, "Remove tag", () => change((current) => {
        current.tags = current.tags.filter((label) => label !== tag);
        for (const entry of current.words) entry.tags = entry.tags.filter((label) => label !== tag);
      }));
    }

    const filter = wordKey(search.value);
    const words = data.words.filter((entry) =>
      (!languageFilter.value || (entry.language ?? "unspecified") === languageFilter.value)
      && (!tagFilter.value || entry.tags.includes(tagFilter.value))
      && (wordKey(entry.word).includes(filter)
        || entry.tags.some((tag) => wordKey(tag).includes(filter.replace(/^#/, "")))));
    content.createEl("p", { text: `${words.length} matching words${words.length > 100 ? " · first 100 shown" : ""}` });
    const scroll = content.createDiv({ cls: "youglish-dictionary-table-wrap" });
    const table = scroll.createEl("table", { cls: "youglish-dictionary-table" });
    const header = table.createEl("thead").createEl("tr");
    for (const label of ["Word", "Language", "Tags", "Dictionary", "Actions"]) {
      header.createEl("th", { text: label, attr: { scope: "col" } });
    }
    const body = table.createEl("tbody");
    for (const entry of words.slice(0, 100)) {
      const row = body.createEl("tr");
      const editWord = input(row.createEl("td"), "Word", entry.word);
      const editLanguage = select(row.createEl("td"), "Language", [
        ["", "Unspecified"], ...Object.entries(languages),
      ], entry.language);
      const editTags = input(row.createEl("td"), "Tags", entry.tags.join(", "));
      row.createEl("td", { text: entry.referenceId ? "Linked" : "Unlinked" });
      const actions = row.createEl("td");
      const key = vocabularyKey(entry.word, entry.language);
      button(actions, "Save", () => change((current) => {
        const word = editWord.value.trim();
        if (!word) throw new Error("Enter a word.");
        const tags = parseTags(editTags.value);
        current.words = current.words.filter((item) => vocabularyKey(item.word, item.language) !== key);
        const language = editLanguage.value || undefined;
        const sameWord = vocabularyKey(word, language) === key;
        saveWord(current, word, tags, {
          language, referenceId: sameWord ? entry.referenceId : undefined,
          pronunciation: sameWord ? entry.pronunciation : undefined,
          referenceKind: sameWord ? entry.referenceKind : undefined,
        });
      }));
      button(actions, "Remove", () => change((current) => {
        current.words = current.words.filter((item) => vocabularyKey(item.word, item.language) !== key);
      }));
    }
  }
}

function displayTransferSettings(
  container: HTMLElement, plugin: OblishPlugin, key: "vocabularyImport" | "vocabularyExport",
): void {
  const importing = key === "vocabularyImport";
  const settings = container.createEl("details");
  settings.createEl("summary", { text: importing ? "Import format" : "Export format" });
  const update = (changes: Partial<VocabularyTransfer>) => plugin.updateSettings({
    [key]: { ...plugin.settings[key], ...changes },
  });
  const body = settings.createDiv();
  const render = () => {
    body.empty();
    const current = plugin.settings[key];
    if (importing) {
      new Setting(body).setName("Eudic (欧路词典) CSV")
        .setDesc("Starts with the first column as the word. Check the preview and enable a header row if your file has one.")
        .addButton((button) => button.setButtonText("Use Eudic CSV").onClick(async () => {
          await update({ ...DEFAULT_TRANSFER, format: "csv", columns: "word=1", header: false });
          render();
        }));
    }
    new Setting(body).setName("File format")
      .setDesc(importing ? "Legacy Markdown vocabulary notes are detected by the .md extension." : "")
      .addDropdown((dropdown) => dropdown.addOptions({
        json: "JSON", csv: "CSV (comma)", tsv: "TSV (tab)", custom: "Custom delimiter",
        ...(importing ? {} : { anki: "Anki TSV" }),
      }).setValue(current.format).onChange(async (value) => {
        const format = value as VocabularyTransfer["format"];
        await update(format === "anki"
          ? { format, columns: "word=Word, language=Language, tags=Tags", header: false, tagSeparator: " " }
          : { format });
        render();
      }));
    if (current.format === "json") return;
    if (current.format === "custom") {
      new Setting(body).setName("Column delimiter").setDesc("A single character, or \\t for a tab.")
        .addText((input) => input.setValue(current.delimiter).onChange((delimiter) => update({ delimiter })));
    }
    new Setting(body).setName("Columns")
      .setDesc(importing
        ? "Use word=Term for a heading or word=2 for a column number. Word is required."
        : "Comma-separated fields. Reorder or omit fields, and use word=Term to rename a heading. Word is required.")
      .addText((input) => input.setValue(current.columns).onChange((columns) => update({ columns })));
    if (current.format !== "anki") {
      new Setting(body).setName("Use a header row")
        .addToggle((toggle) => toggle.setValue(current.header).onChange((header) => update({ header })));
      new Setting(body).setName("Tag separator").setDesc("Separates multiple tags inside one cell.")
        .addText((input) => input.setValue(current.tagSeparator).onChange((tagSeparator) => update({ tagSeparator })));
    }
    if (importing) {
      new Setting(body).setName("Default language").setDesc("Applies when the import row has no language.")
        .addDropdown((dropdown) => dropdown.addOption("", "Unspecified").addOptions({ ...plugin.dictionaryLanguages })
          .setValue(current.defaultLanguage).onChange((defaultLanguage) => update({ defaultLanguage })));
    }
  };
  render();
}

function select(container: HTMLElement, label: string, values: [string, string][], value = ""): HTMLSelectElement {
  const field = container.createEl("select", { attr: { "aria-label": label } });
  for (const [id, text] of values) field.createEl("option", { value: id, text });
  field.value = value;
  return field;
}

function readLegacyMarkdown(text: string): Vocabulary {
  const data: Vocabulary = { tags: [], words: [] };
  let word = "";
  for (const line of text.split(/\r?\n/)) {
    const heading = /^### (.+)$/.exec(line)?.[1];
    if (heading) {
      word = heading.replace(/\\(.)/g, "$1");
      saveWord(data, word, []);
    } else if (word && /^\s*#\S/.test(line)) {
      const tags = line.trim().split(/\s+/).filter((tag) => tag.startsWith("#"));
      if (tags.length) saveWord(data, word, parseTags(tags.join(" ")));
    }
  }
  if (!data.words.length) throw new Error("No entries found in the old vocabulary note.");
  return data;
}

function input(container: HTMLElement, label: string, value = ""): HTMLInputElement {
  const field = container.createEl("input", { attr: { type: "text", placeholder: label, "aria-label": label } });
  field.value = value;
  return field;
}

function button(container: HTMLElement, label: string, action: () => void | Promise<void>): void {
  container.createEl("button", { text: label }).addEventListener("click", () => void action());
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
