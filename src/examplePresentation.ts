import { MarkdownView, Notice } from "obsidian";
import type { App, Editor } from "obsidian";

export function escapeMarkdown(text: string): string {
  return text.replace(/[-!#*<>_~|[\]\\`]/g, "\\$&");
}

export function renderHighlightedText(host: HTMLElement, text: string, ranges: Array<[number, number]>): void {
  let position = 0;
  for (const [start, end] of ranges) {
    host.appendText(text.slice(position, start));
    host.createEl("mark", { text: text.slice(start, end) });
    position = end;
  }
  host.appendText(text.slice(position));
}

/** Never guess the destination when several editors are open. */
export function insertExampleQuote(
  app: App, text: string, citation: (notePath: string) => string,
  getEditor?: () => Editor | undefined,
): void {
  const views = app.workspace.getLeavesOfType("markdown").flatMap(({ view }) =>
    view instanceof MarkdownView && view.getMode() === "source" && view.file ? [view] : []);
  const editor = getEditor?.();
  const note = getEditor ? views.find(view => view.editor === editor) : views.length === 1 ? views[0] : undefined;
  if (!note?.file) { new Notice("Open a note in editing mode and run the lookup again."); return; }
  // Prefix every line so multiline source text cannot escape the quotation.
  const quote = escapeMarkdown(text).replace(/\r?\n/g, "\n> ");
  note.editor.replaceRange(`\n\n> ${quote}\n>\n> — ${citation(note.file.path)}\n\n`, note.editor.getCursor("to"));
}
