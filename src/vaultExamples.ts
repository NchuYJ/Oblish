import { MarkdownView, Notice, Setting, TFile } from "obsidian";
import type { App, Editor } from "obsidian";
import type { VaultExamplesIndex, VaultMatch } from "./vaultExamplesIndex";
import type VocabLabPlugin from "./main";
import { asyncUi } from "./ui";
import { extractVaultText } from "./vaultText";
import { escapeMarkdown, insertExampleQuote, renderHighlightedText } from "./examplePresentation";

type Source = VaultMatch["sources"][number];
const subpath = (source: Source) => source.block ? `#^${source.block}` : source.heading ? `#${source.heading}` : "";

export async function openVaultExample(app: App, source: Source): Promise<void> {
  const file = app.vault.getAbstractFileByPath(source.path);
  if (!(file instanceof TFile)) { new Notice("The source note was moved or deleted. Refresh examples."); return; }
  if (source.block && app.metadataCache.getFileCache(file)?.blocks?.[source.block]) {
    await app.workspace.openLinkText(source.path + subpath(source), "", true); return;
  }
  // Ordinary notes stay untouched: re-find context, then fall back to the stored line.
  const text = await app.vault.cachedRead(file);
  const candidates = extractVaultText(text, file.basename).sentences.filter(item => item.text === source.text);
  const found = candidates.find(item => item.heading === source.heading) || candidates[0];
  const line = found?.line ?? Math.min(source.line, text.split("\n").length - 1);
  const leaf = app.workspace.getLeaf("tab");
  await leaf.openFile(file, { eState: { line } });
  if (leaf.view instanceof MarkdownView) {
    leaf.view.editor.setCursor({ line, ch: 0 });
    leaf.view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
  }
}

function mediaLink(app: App, source: Source): string | undefined {
  if (source.mediaLink) return source.mediaLink;
  if (!source.media || source.time === undefined) return undefined;
  return `obsidian://smart-media-notes?vault=${encodeURIComponent(app.vault.getName())}&source=${encodeURIComponent(source.media)}&time=${source.time}`;
}
function citation(app: App, source: Source, notePath: string): string {
  const file = app.vault.getAbstractFileByPath(source.path);
  if (!(file instanceof TFile)) return escapeMarkdown(source.path);
  const target = source.block && !app.metadataCache.getFileCache(file)?.blocks?.[source.block]
    ? source.heading ? `#${source.heading}` : "" : subpath(source);
  return app.fileManager.generateMarkdownLink(file, notePath, target, source.title);
}

export function renderVaultExamples(
  host: HTMLElement, app: App, library: VaultExamplesIndex, query: string,
  signal: AbortSignal, getEditor?: () => Editor | undefined,
): void {
  const card = host.createEl("details", { cls: "youglish-dictionary-result vocablab-vault-results" });
  card.createEl("summary", { text: "Vault examples" });
  let opened = false;
  card.addEventListener("toggle", () => {
    if (!card.open || opened || signal.aborted) return;
    opened = true;
    const controls = card.createDiv({ cls: "vocablab-vault-controls" });
    const cancel = controls.createEl("button", { text: "Pause indexing", type: "button" });
    cancel.onclick = () => library.cancel();
    controls.createEl("button", { text: "Refresh / resume", type: "button" }).onclick = asyncUi(async () => { await library.ensure(); render(); });
    const language = controls.createEl("input", { type: "text", placeholder: "All languages", attr: { "aria-label": "Filter examples by language code (en, de, zh)" } });
    language.addEventListener("change", () => render());
    const status = card.createEl("p", { attr: { role: "status", "aria-live": "polite" } });
    const issues = card.createEl("details");
    issues.createEl("summary", { text: "Index details and skipped files" });
    const details = issues.createDiv();
    const items = card.createEl("ul", { cls: "vocablab-vault-matches" });
    const origin = app.workspace.getActiveFile()?.path || "";
    const render = () => {
      if (signal.aborted || !card.isConnected) return;
      const state = library.status;
      cancel.disabled = !state.running;
      status.setText(state.running ? `Indexing ${state.done}/${state.total} notes · results are partial.`
        : !state.complete ? `Index paused or changed · partial results from ${state.indexed} notes. Resume to complete.`
        : `${state.indexed} notes · ${state.sentences} sentences · up to 30 examples${state.skipped.size ? ` · ${state.skipped.size} skipped` : ""}.`);
      if (state.cacheWarning) status.appendText(` Cache warning: ${state.cacheWarning}`);
      details.empty();
      if (state.cacheWarning) details.createEl("p", { text: state.cacheWarning });
      if (!state.skipped.size && !state.cacheWarning) details.createEl("p", { text: "No skipped files or cache errors." });
      if (issues.open) for (const [path, reason] of state.skipped) details.createEl("p", { text: `${path}: ${reason}` });
      items.empty();
      for (const match of library.search(query, origin, language.value.trim().toLowerCase())) renderMatch(items, app, match, getEditor);
      if (!items.childElementCount) items.createEl("li", { text: state.running ? "No matching sentences indexed yet." : "No matching sentences found in the current index." });
    };
    // Index progress can fire often during a large import. Update the UI at most every 200 ms.
    let timer: number | undefined;
    const unsubscribe = library.subscribe(() => {
      timer ??= window.setTimeout(() => { timer = undefined; render(); }, 200);
    });
    signal.addEventListener("abort", () => { unsubscribe(); if (timer) window.clearTimeout(timer); }, { once: true });
    issues.addEventListener("toggle", render);
    render();
    void library.ensure().then(render).catch(error => { if (!signal.aborted) status.setText(String(error)); });
  });
}

function renderMatch(items: HTMLElement, app: App, match: VaultMatch, getEditor?: () => Editor | undefined): void {
  const item = items.createEl("li"), excerpt = item.createEl("p");
  renderHighlightedText(excerpt, match.text, match.ranges);
  let more: HTMLElement | undefined;
  for (const [index, source] of match.sources.entries()) {
    if (index === 1) {
      more = item.createEl("details");
      more.createEl("summary", { text: `${match.sources.length - 1} more source locations` });
    }
    const footer = (index ? more! : item).createDiv({ cls: "vocablab-vault-controls" });
    const label = [source.title, source.heading, source.page ? `p. ${source.page}` : "", source.time === undefined ? "" : `${source.time.toFixed(1)}s`].filter(Boolean).join(" · ");
    footer.createEl("button", { text: label || source.path, type: "button", attr: { title: source.path } }).onclick = asyncUi(() => openVaultExample(app, source));
    const media = mediaLink(app, source);
    if (media) footer.createEl("a", { text: "Play from here", href: media });
  }
  item.createEl("button", { text: "Insert into note", type: "button" }).onclick = () => {
    insertExampleQuote(app, match.text, notePath => {
      const source = match.sources[0]!;
      const media = mediaLink(app, source);
      return citation(app, source, notePath) + (media ? ` · [${source.time?.toFixed(1) || "Media"}s](<${media.replace(/[<>\r\n]/g, "")}>)` : "");
    }, getEditor);
  };
}

export function displayVaultExamplesSettings(host: HTMLElement, plugin: VocabLabPlugin): void {
  for (const [key, name] of [["include", "Include files or folders"], ["exclude", "Exclude files or folders"]] as const) {
    const setting = new Setting(host).setName(name).setDesc("One vault-relative file or folder per line, without wildcards.");
    setting.addTextArea(text => text.setValue(plugin.settings.vaultExamples[key].join("\n")).onChange(async value => {
      await plugin.updateSettings({ vaultExamples: { ...plugin.settings.vaultExamples, [key]: value.split("\n").map(path => path.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")).filter(Boolean) } });
      plugin.vaultExamples.settingsChanged();
    }));
  }
  const status = host.createDiv({ cls: "setting-item-description", attr: { role: "status" } });
  new Setting(host).setName("Device index")
    .addButton(button => button.setButtonText("Rebuild index").onClick(asyncUi(async () => { button.setDisabled(true); try { await plugin.vaultExamples.rebuild(); status.setText(`Indexed ${plugin.vaultExamples.status.indexed} notes. ${plugin.vaultExamples.status.cacheWarning}`); } finally { button.setDisabled(false); } })))
    .addButton(button => button.setButtonText("Clear cache").onClick(asyncUi(async () => { await plugin.vaultExamples.clear(); status.setText("Device cache cleared. Expand Vault examples to rebuild."); })));
}
