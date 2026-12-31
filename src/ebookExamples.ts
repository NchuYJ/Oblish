import { MarkdownView, Notice } from "obsidian";
import type { App, Editor, TFile } from "obsidian";
import { BOOK_LOCALES, ebookFiles } from "./ebookSources";
import type { EbookSource } from "./ebookSources";
import type { EbookLibrary } from "./ebookLibrary";
import { searchEbookIndex } from "./ebookIndex";
import type { EbookMatch } from "./ebookIndex";
import { LANGUAGES } from "./settings";
import type { YouGlishLanguage } from "./settings";
import { asyncUi } from "./asyncUi";

interface BookTarget {
  file: TFile;
  language: YouGlishLanguage;
}

const RESULT_LIMIT = 30;

export function renderEbookExamples(
  host: HTMLElement, app: App, library: EbookLibrary, sources: EbookSource[],
  query: string, lookupLanguage: YouGlishLanguage, signal: AbortSignal,
  getEditor?: () => Editor | undefined,
): void {
  const card = host.createEl("details", { cls: "youglish-dictionary-result oblish-ebook-results" });
  card.createEl("summary", { text: "Ebook examples" });
  const open = () => {
    if (!card.open || signal.aborted) return;
    card.removeEventListener("toggle", open);
    const controls = card.createDiv({ cls: "oblish-ebook-controls" });
    const language = controls.createEl("select", { attr: { "aria-label": "Example language" } });
    language.createEl("option", { value: "", text: "All languages" });
    for (const value of new Set(sources.map((source) => source.language))) {
      language.createEl("option", { value, text: LANGUAGES[value] });
    }
    if (sources.some((source) => source.language === lookupLanguage)) language.value = lookupLanguage;
    const book = controls.createEl("select", { attr: { "aria-label": "Ebook filter" } });
    const status = card.createEl("p", { attr: { role: "status" } });
    const items = card.createEl("ul", { cls: "oblish-ebook-matches" });
    const targets = new Map<string, BookTarget>();
    const missing: EbookSource[] = [];
    for (const source of sources) {
      const files = ebookFiles(app.vault, source.path);
      if (!files?.length) missing.push(source);
      for (const file of files ?? []) {
        targets.set(JSON.stringify([file.path, source.language]), { file, language: source.language });
      }
    }
    const refreshBooks = () => {
      book.empty();
      book.createEl("option", { value: "", text: "All books" });
      const files = new Map<string, TFile>();
      for (const target of targets.values()) {
        if (!language.value || target.language === language.value) files.set(target.file.path, target.file);
      }
      for (const [path, file] of files) {
        book.createEl("option", { value: path, text: file.basename, attr: { title: path } });
      }
    };
    refreshBooks();

    let revision = 0;
    const search = asyncUi(async () => {
      const current = ++revision;
      const active = () => current === revision && !signal.aborted && card.isConnected;
      if (!active()) return;
      items.empty();
      const selected = [...targets.values()].filter((target) =>
        (!language.value || target.language === language.value) && (!book.value || target.file.path === book.value));
      const errors = missing.filter((source) => !language.value || source.language === language.value)
        .map(({ path }) => `${path}: No EPUB files found.`);
      let count = 0;
      for (const [position, target] of selected.entries()) {
        const locale = BOOK_LOCALES[target.language];
        if (!locale) continue;
        status.setText(`Searching ${position + 1} of ${selected.length} books · ${target.file.basename}…`);
        try {
          const index = await library.get(target.file, locale);
          if (!active()) return;
          for (const match of searchEbookIndex(index, query, locale, RESULT_LIMIT - count)) {
            renderExample(items, match, index.title, target.file, app, getEditor);
            count++;
          }
        } catch (error) {
          if (!active()) return;
          errors.push(`${target.file.path}: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (count >= RESULT_LIMIT) break;
      }
      if (!active()) return;
      status.setText(count >= RESULT_LIMIT ? `Showing the first ${RESULT_LIMIT} examples.`
        : count ? `${count} ${count === 1 ? "example" : "examples"}` : "No ebook examples found.");
      if (errors.length) {
        const details = items.createEl("li").createEl("details");
        details.createEl("summary", { text: `${errors.length} source issues` });
        const list = details.createEl("ul");
        for (const error of errors) list.createEl("li", { text: error });
      }
    });
    language.addEventListener("change", () => { refreshBooks(); search(); });
    book.addEventListener("change", search);
    search();
  };
  card.addEventListener("toggle", open);
}

function renderExample(
  items: HTMLElement, match: EbookMatch, title: string, file: TFile, app: App,
  getEditor?: () => Editor | undefined,
): void {
  const item = items.createEl("li");
  const excerpt = item.createEl("p");
  let from = 0;
  for (const [start, end] of match.ranges) {
    excerpt.appendText(match.text.slice(from, start));
    excerpt.createEl("mark", { text: match.text.slice(start, end) });
    from = end;
  }
  excerpt.appendText(match.text.slice(from));
  const footer = item.createDiv({ cls: "oblish-ebook-controls" });
  footer.createEl("small", { text: `${title} · ${match.chapter}`, attr: { title: file.path } });
  footer.createEl("button", { text: "Insert into note", type: "button" }).addEventListener("click", () => {
    const views = app.workspace.getLeavesOfType("markdown").flatMap(({ view }) =>
      view instanceof MarkdownView && view.getMode() === "source" && view.file ? [view] : []);
    const editor = getEditor?.();
    const note = getEditor ? views.find((view) => view.editor === editor)
      : views.length === 1 ? views[0] : undefined;
    if (!note?.file) {
      new Notice("Open a note in editing mode and run the lookup again.");
      return;
    }
    const quote = escapeMarkdown(match.text);
    const label = title.replace(/[[\]|]/g, "").replace(/\s+/g, " ");
    const link = app.fileManager.generateMarkdownLink(file, note.file.path, undefined, label);
    note.editor.replaceRange(`\n\n> ${quote}\n>\n> — ${link} · ${escapeMarkdown(match.chapter.replace(/\s+/g, " "))}\n\n`, note.editor.getCursor("to"));
  });
}

function escapeMarkdown(text: string): string {
  return text.replace(/[-!#*<>_~|[\]\\`]/g, "\\$&");
}
