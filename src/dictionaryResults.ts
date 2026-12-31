import type { DictionaryDevice } from "./dictionaryPaths";
import { asyncUi } from "./asyncUi";
import { App, Editor, FuzzySuggestModal, MarkdownView, Notice, Platform, TFile } from "obsidian";
import { insertionOffset } from "./reading/format";
import { lookupLocal } from "./localDictionary";
import { renderDictionaryEntry } from "./dictionaryEntryView";
import { localEntryReference, saveEntryReference, WEB_DICTIONARY } from "./noteDictionaryEntry";
import type { EntryReference } from "./noteDictionaryEntry";
import { entryBlockLines, withReferenceMutation } from "./noteReferenceBlocks";
import type { OblishSettings } from "./settings";
import { dictionaryOrder, isResultExpanded, sourceLocation, sourceMatches } from "./dictionarySettings";
import { webDictionaryUrl } from "./webDictionaryUrl";

export async function renderDictionaries(
  app: App, container: HTMLElement, query: string, settings: OblishSettings, profile: DictionaryDevice,
  getEditor?: () => Editor | undefined, renderYouGlish?: () => void,
  saveReading?: (definition?: string) => void, origin?: TFile,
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
        addActions(app, result, query, url.href,
          { sourceId: source.id, dictionary: WEB_DICTIONARY, word: query }, getEditor, origin);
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
        const actions = addActions(app, content, query, entry.text,
          localEntryReference(source.id, location, entry, query), getEditor, origin);
        content.prepend(actions);
        if (saveReading) {
          const save = actions.createEl("button", { text: "Save to word list", cls: "mod-cta vl-result-save", attr: {
            title: "Select a sense in this result or edit the suggested definition before saving.",
          } });
          actions.prepend(save);
          save.onmousedown = e => e.preventDefault();
          save.onclick = () => {
            const selected = content.querySelector("iframe")?.contentDocument?.getSelection()?.toString().trim();
            saveReading(selected || entry.text.trim().slice(0, 800));
          };
        }
      }
    } catch (error) {
      result.createEl("p", { text: errorMessage(error) });
    } finally {
      loading.remove();
    }
  }
}

class InsertTarget extends FuzzySuggestModal<TFile> {
  constructor(app: App, private origin: TFile | undefined, private choose: (file: TFile) => void) {
    super(app);
    this.setPlaceholder("Choose a note to append the dictionary result");
  }
  getItems() {
    const files = this.app.vault.getMarkdownFiles();
    const first = this.origin;
    return first && files.includes(first) ? [first, ...files.filter(f => f !== first)] : files;
  }
  getItemText(file: TFile) { return file.path; }
  onChooseItem(file: TFile) { this.choose(file); }
}

async function insertResult(app: App, markdown: string, source: string | undefined,
  getEditor?: () => Editor | undefined, file?: TFile) {
  const duplicate = (text: string) => {
    if (source && entryBlockLines(text, source).length) throw Error("This dictionary entry is already in the note.");
  };
  const block = `\n\n${markdown}\n\n`;
  if (!file) {
    const editor = getEditor?.();
    if (!editor) throw Error("The original note is no longer open. Choose Insert into notes again.");
    duplicate(editor.getValue());
    editor.replaceRange(block, editor.getCursor("to"));
    return;
  }
  for (const { view } of app.workspace.getLeavesOfType("markdown")) {
    if (view instanceof MarkdownView && view.file === file && view.getMode() === "source") {
      const text = view.editor.getValue();
      duplicate(text);
      view.editor.replaceRange(block, view.editor.offsetToPos(insertionOffset(text)));
      await view.save();
      return;
    }
  }
  await app.vault.process(file, text => {
    duplicate(text);
    const at = insertionOffset(text);
    const addition = text.includes("\r\n") ? block.replace(/\r?\n/g, "\r\n") : block;
    return text.slice(0, at) + addition + text.slice(at);
  });
}

function addActions(
  app: App, container: HTMLElement, query: string, text: string, entry: EntryReference,
  getEditor?: () => Editor | undefined, origin?: TFile,
) {
  const actions = container.createDiv({ cls: "youglish-dictionary-actions" });
  const insert = actions.createEl("button", { text: "Insert into notes", attr: {
    title: getEditor?.() ? "Insert at the original cursor" : "Choose a Markdown note"
  } });
  const write = asyncUi(async (file?: TFile) => {
    insert.disabled = true;
    try {
      if (entry.dictionary !== WEB_DICTIONARY) {
        await withReferenceMutation(app.vault, async () => {
          // The existing editor/vault change listener reconciles all references in one cached pass.
          const { source, markdown } = await saveEntryReference(app.vault, entry);
          await insertResult(app, markdown, source, getEditor, file);
        });
      } else {
        await insertResult(app, entryMarkdown(query, text), undefined, getEditor, file);
      }
      new Notice(file ? `Inserted dictionary result in ${file.path}.` : "Inserted dictionary result.");
    } catch (error) {
      new Notice(errorMessage(error));
    } finally {
      insert.disabled = false;
    }
  });
  insert.onclick = () => {
    if (getEditor?.()) write();
    else new InsertTarget(app, origin, write).open();
  };
  return actions;
}

function entryMarkdown(query: string, text: string): string {
  const escape = (line: string) => line.replace(/[\\<>&*_`~[\]#|]/g, "\\$&");
  return `### ${escape(query)}\n${text.split(/\r?\n/).map((line) => `> ${escape(line)}`).join("\n")}\n`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
