import { asyncUi } from "./asyncUi";
import { App, Editor, Notice, Platform } from "obsidian";
import { lookupLocal } from "./localDictionary";
import { renderDictionaryEntry } from "./dictionaryEntryView";
import { localEntryReference, saveEntryReference, updateEntryReferenceCount, WEB_DICTIONARY } from "./noteDictionaryEntry";
import type { EntryReference } from "./noteDictionaryEntry";
import { countEntryBlocks, entryBlockLines, withReferenceMutation } from "./noteReferenceBlocks";
import type { OblishSettings } from "./settings";
import { dictionaryOrder, isResultExpanded, sourceLocation, sourceMatches } from "./dictionarySettings";
import { readVocabulary, saveWord, updateVocabulary, vocabularyKey, wordKey } from "./vocabulary";
import { webDictionaryUrl } from "./webDictionaryUrl";
import { audioLabel } from "./dictionaryAudio";
import type { DictionaryAudio } from "./dictionaryAudio";

export async function renderDictionaries(
  app: App, container: HTMLElement, query: string, settings: OblishSettings, profile: string,
  getEditor?: () => Editor | undefined, renderYouGlish?: () => void,
): Promise<void> {
  const ordered = dictionaryOrder(settings.dictionaries, settings.youGlishPosition);
  const sources = ordered.filter((source) => source === "youglish" || (
    sourceMatches(source, settings.language, profile)
    && (source.kind !== "web" || source.openMode !== "webviewer" || !Platform.isDesktopApp)));
  const dictionaryCount = sources.length - 1;
  for (const source of sources) {
    if (!container.isConnected) return;
    if (source === "youglish") {
      if (settings.showYouGlish) renderYouGlish?.();
      continue;
    }
    const name = source.name.trim() || source.location;
    const result = container.createEl("details", { cls: "youglish-dictionary-result" });
    result.open = isResultExpanded(source, source.kind === "local" && dictionaryCount === 1);
    result.createEl("summary", { text: name });
    if (source.kind === "web") {
      try {
        const url = webDictionaryUrl(sourceLocation(source, profile), query);
        result.createEl("a", {
          text: "Open dictionary in browser", href: url.href,
          attr: { target: "_blank", rel: "noopener noreferrer" },
        });
        if (!source.openMode || source.openMode === "iframe") {
          const loadFrame = () => {
            if (!result.open || result.querySelector("iframe")) return;
            result.createEl("iframe", {
              cls: "youglish-player-frame",
              attr: { title: name, src: url.href, sandbox: "allow-scripts allow-same-origin allow-forms",
                referrerpolicy: "no-referrer" },
            });
          };
          result.addEventListener("toggle", loadFrame);
          loadFrame();
        }
        addActions(app, result, query, url.href, settings.language,
          { sourceId: source.id, dictionary: WEB_DICTIONARY, word: query }, getEditor);
      } catch (error) {
        result.createEl("p", { text: errorMessage(error) });
      }
      continue;
    }

    const loading = result.createEl("p", { text: "Loading dictionary…", attr: { role: "status" } });
    try {
      const location = sourceLocation(source, profile);
      const { entries, errors } = await lookupLocal(app.vault, location, query);
      if (!container.isConnected) return;
      if (!entries.length && !errors.length) result.createEl("p", { text: "No matching entry." });
      for (const error of errors) result.createEl("p", { text: error });
      for (const entry of entries) {
        const content = result.createDiv();
        renderDictionaryEntry(content, entry);
        addActions(app, content, query, entry.text, settings.language,
          localEntryReference(source.id, location, entry, query), getEditor, entry.pronunciations);
      }
    } catch (error) {
      result.createEl("p", { text: errorMessage(error) });
    } finally {
      loading.remove();
    }
  }
}

function addActions(
  app: App, container: HTMLElement, query: string, text: string, language: string, entry: EntryReference,
  getEditor?: () => Editor | undefined, pronunciations: DictionaryAudio[] = [],
): void {
  const actions = container.createDiv({ cls: "youglish-dictionary-actions" });
  const insert = getEditor && actions.createEl("button", { text: "Insert into note" });
  insert?.addEventListener("click", asyncUi(async () => {
    const editor = getEditor?.();
    if (!editor) {
      new Notice("Run the lookup again from the note where you want to insert the result.");
      return;
    }
    insert.disabled = true;
    try {
      if (entry.dictionary !== WEB_DICTIONARY) {
        await withReferenceMutation(app.vault, async () => {
          const { id, source, markdown } = await saveEntryReference(app.vault, entry);
          const count = await countEntryBlocks(app, source);
          const vocabulary = await readVocabulary(app.vault);
          const savedCount = vocabulary.words.filter((word) => word.referenceId === id).length;
          if (getEditor?.() !== editor) throw new Error("The original note is no longer open. Run the lookup again.");
          if (entryBlockLines(editor.getValue(), source).length) {
            new Notice("This dictionary entry is already in the note.");
            return;
          }
          editor.replaceRange(`\n\n${markdown}\n`, editor.getCursor("to"));
          await updateEntryReferenceCount(app.vault, source, count + savedCount + 1);
          new Notice("Inserted dictionary result.");
        });
      } else {
        editor.replaceRange(`\n\n${entryMarkdown(query, text)}\n`, editor.getCursor("to"));
        new Notice("Inserted dictionary result.");
      }
    } catch (error) {
      new Notice(errorMessage(error));
    } finally {
      insert.disabled = false;
    }
  }));
  const tags = actions.createEl("details", { cls: "youglish-vocabulary-tag-picker" });
  const summary = tags.createEl("summary");
  summary.createSpan({ text: "Vocabulary tags" });
  const count = summary.createSpan({ cls: "youglish-tag-count" });
  count.hidden = true;
  const panel = tags.createDiv({ cls: "youglish-tag-panel" });
  const search = panel.createEl("input", { attr: {
    type: "search", placeholder: "Find a tag…", "aria-label": "Find a vocabulary tag",
  } });
  const options = panel.createDiv({ cls: "youglish-tag-options" });
  const footer = panel.createDiv({ cls: "youglish-tag-footer" });
  const clear = footer.createEl("button", { text: "Clear selection", attr: { type: "button" } });
  const checked = new Set<string>();
  const key = vocabularyKey(query, language);
  const isCurrentWord = (entry: { word: string; language?: string }) => vocabularyKey(entry.word, entry.language) === key;
  const candidates = pronunciations.filter((audio) => audio.kind !== "example");
  let pronunciationChanged = false;
  const primary = candidates.length ? actions.createEl("select", { attr: { "aria-label": "Primary pronunciation" } }) : undefined;
  if (primary) {
    primary.createEl("option", { value: "", text: "Automatic pronunciation" });
    for (const [index, audio] of candidates.entries()) {
      primary.createEl("option", { value: audio.resource, text: `${audioLabel(audio)} (${index + 1})` });
    }
    primary.addEventListener("change", () => { pronunciationChanged = true; });
  }
  const savedWord = readVocabulary(app.vault).then((data) => {
    const saved = data.words.find(isCurrentWord);
    if (primary && !pronunciationChanged && saved?.pronunciation && candidates.some((item) => item.resource === saved.pronunciation)) {
      primary.value = saved.pronunciation;
    }
  }).catch((error: unknown) => console.error("Could not load saved pronunciation", error));
  let tagsLoaded = false;
  const updateCount = () => {
    count.textContent = String(checked.size);
    count.hidden = checked.size === 0;
    clear.disabled = checked.size === 0;
  };
  updateCount();
  clear.addEventListener("click", () => {
    checked.clear();
    options.querySelectorAll<HTMLInputElement>("input[type=checkbox]").forEach((input) => { input.checked = false; });
    updateCount();
  });
  tags.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !tags.open) return;
    event.stopPropagation();
    tags.open = false;
    summary.focus();
  });
  const loadingTags = async () => {
    const data = await readVocabulary(app.vault);
    const existing = data.words.find(isCurrentWord)
      ?? data.words.find((word) => !word.language && !word.referenceId && wordKey(word.word) === wordKey(query));
    for (const tag of existing?.tags ?? []) checked.add(tag);
    if (!data.tags.length) {
      search.hidden = true;
      footer.hidden = true;
      options.createEl("p", { text: "Create tags under vocablab settings → Vocabulary." });
    }
    const noMatches = options.createEl("p", { text: "No matching tags." });
    noMatches.hidden = true;
    const tagOptions = [...data.tags].sort((a, b) => a.localeCompare(b)).map((tag) => {
      const option = options.createEl("label");
      const checkbox = option.createEl("input", { attr: { type: "checkbox" } });
      option.createSpan({ text: `#${tag}` });
      checkbox.checked = checked.has(tag);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) checked.add(tag);
        else checked.delete(tag);
        updateCount();
      });
      return { tag, option };
    });
    search.addEventListener("input", () => {
      const filter = wordKey(search.value).replace(/^#/, "");
      for (const { tag, option } of tagOptions) option.hidden = !wordKey(tag).includes(filter);
      noMatches.hidden = tagOptions.some(({ option }) => !option.hidden);
    });
    updateCount();
    tagsLoaded = true;
  };
  let pendingTags: Promise<void> | undefined;
  tags.addEventListener("toggle", () => {
    if (!tags.open) return;
    pendingTags ??= loadingTags().catch((error) => { options.createEl("p", { text: errorMessage(error) }); });
    void pendingTags.then(() => { if (tags.open && !search.hidden) search.focus(); });
  });
  const add = actions.createEl("button", { text: "Add to vocabulary" });
  add.addEventListener("click", asyncUi(async () => {
    add.disabled = true;
    try {
      await pendingTags;
      await savedWord;
      await withReferenceMutation(app.vault, async () => {
        const { id } = await saveEntryReference(app.vault, entry);
        await updateVocabulary(app.vault, (data) => {
          const selected = [...checked].filter((tag) => data.tags.includes(tag));
          const legacy = data.words.find((word) => !word.language && !word.referenceId && wordKey(word.word) === wordKey(query));
          if (legacy) data.words = data.words.filter((word) => word !== legacy);
          if (!tagsLoaded && legacy) selected.push(...legacy.tags.filter((tag) => !selected.includes(tag)));
          const existing = data.words.find(isCurrentWord);
          if (existing && tagsLoaded) existing.tags = selected;
          saveWord(data, query, selected, { language, referenceId: id,
            referenceKind: entry.dictionary === WEB_DICTIONARY ? WEB_DICTIONARY : "local",
            pronunciation: pronunciationChanged ? primary?.value : undefined });
        });
      });
      tags.open = false;
      new Notice("Vocabulary saved.");
    } catch (error) {
      new Notice(errorMessage(error));
    } finally {
      add.disabled = false;
    }
  }));
}

function entryMarkdown(query: string, text: string): string {
  const escape = (line: string) => line.replace(/[\\<>&*_`~[\]#|]/g, "\\$&");
  return `### ${escape(query)}\n${text.split(/\r?\n/).map((line) => `> ${escape(line)}`).join("\n")}\n`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
