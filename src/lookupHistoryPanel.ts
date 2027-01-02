import { asyncUi } from "./ui";
import { Notice } from "obsidian";
import type { App } from "obsidian";
import { LOOKUP_HISTORY_KEY, lookupKey, readLookupHistory } from "./lookupHistory";
import type { Books } from "./reading/store";
import type { LookupRecord } from "./lookupHistory";
import { normalizeQuery } from "./lookupSelection";
import { LANGUAGES } from "./settings";
import type { VocabLabSettings } from "./settings";
import { parseTags, wordKey } from "./vocabulary";

export function createLookupHistoryPanel(
  host: HTMLElement, app: App, getSettings: () => VocabLabSettings, books: Books,
  openLookup: (record: LookupRecord) => void,
): () => void {
  const panel = host.createEl("details", { cls: "vocablab-lookup-history" });
  panel.createEl("summary", { text: "Lookup history" });
  const filters = panel.createDiv({ cls: "youglish-dictionary-actions vocablab-history-filters" });
  const search = filters.createEl("input", {
    type: "search", placeholder: "Search history", attr: { "aria-label": "Search lookup history" },
  });
  const language = filters.createEl("select", { attr: { "aria-label": "Filter history by language" } });
  const clear = filters.createEl("button", { text: "Clear all history", cls: "vl-danger" });

  const controls = panel.createDiv({ cls: "youglish-dictionary-actions vocablab-history-controls" });
  const allLabel = controls.createEl("label");
  const all = allLabel.createEl("input", { type: "checkbox" });
  allLabel.appendText(" Select visible");
  const tags = controls.createEl("input", {
    type: "text", placeholder: "Tags (optional)", attr: { "aria-label": "Tags for selected words" },
  });
  const destination=controls.createEl("input",{type:"text",attr:{"aria-label":"Word list path"}});
  const save = controls.createEl("button", { text: "Save to word list", cls: "mod-cta" });
  const count = panel.createEl("p", { cls: "vocablab-history-count", attr: { "aria-live": "polite" } });
  const list = panel.createEl("ul", {
    cls: "vocablab-lookup-history-list", attr: { tabindex: "0", "aria-label": "Recent lookup queries" },
  });

  const read = () => readLookupHistory(app.loadLocalStorage(LOOKUP_HISTORY_KEY), getSettings().lookupHistoryLimit);
  const selected = new Set<string>();
  let rows: { record: LookupRecord; key: string; checkbox: HTMLInputElement }[] = [];
  let saving = false;

  function updateSelection(): void {
    all.checked = rows.length > 0 && selected.size === rows.length;
    all.indeterminate = selected.size > 0 && !all.checked;
    all.disabled = rows.length === 0;
    save.disabled = saving || selected.size === 0;
  }

  function render(): void {
    if (!panel.open) return;
    if(!destination.value) destination.value=books.paths[0]??"Reading vocabulary.md";
    const history = read();
    const languageFilter = language.value;
    const languages = new Set<string>(history.map((record) => record.language));
    if (languageFilter) languages.add(languageFilter);
    language.empty();
    language.createEl("option", { value: "", text: "All languages" });
    for (const [value, text] of Object.entries(LANGUAGES)) {
      if (languages.has(value)) language.createEl("option", { value, text });
    }
    language.value = languageFilter;
    clear.disabled = history.length === 0;
    const term = wordKey(normalizeQuery(search.value));
    const visible = history.filter((record) => (!languageFilter || record.language === languageFilter)
      && wordKey(record.query).includes(term));
    const visibleKeys = new Set(visible.map(lookupKey));
    for (const key of selected) if (!visibleKeys.has(key)) selected.delete(key);

    count.textContent = `${visible.length} shown · ${history.length} / ${getSettings().lookupHistoryLimit} saved`;
    const scrollTop = list.scrollTop;
    list.empty();
    if (!visible.length) {
      list.createEl("li", { text: history.length ? "No matching queries." : "No lookup history yet." });
    }
    rows = visible.map((record) => {
      const row = list.createEl("li");
      const key = lookupKey(record);
      const label = `${record.query} · ${LANGUAGES[record.language]}${record.reverse ? " · Reverse lookup" : ""}`;
      const checkbox = row.createEl("input", { type: "checkbox", attr: { "aria-label": `Select ${label}` } });
      checkbox.checked = selected.has(key);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selected.add(key);
        else selected.delete(key);
        updateSelection();
      });
      const open = row.createEl("button", { text: label, cls: "vocablab-history-query" });
      open.addEventListener("click", () => {
        panel.open = false;
        openLookup(record);
      });
      const remove = row.createEl("button", { text: "Delete", attr: { "aria-label": `Delete ${label} from history` } });
      remove.addEventListener("click", () => {
        app.saveLocalStorage(LOOKUP_HISTORY_KEY, read().filter((entry) => lookupKey(entry) !== key));
        render();
        list.focus({ preventScroll: true });
      });
      return { record, key, checkbox };
    });
    list.scrollTop = scrollTop;
    updateSelection();
  }

  const refilter = () => { list.scrollTop = 0; render(); };
  search.addEventListener("input", refilter);
  language.addEventListener("change", refilter);
  clear.addEventListener("click", () => {
    app.saveLocalStorage(LOOKUP_HISTORY_KEY, []);
    search.value = "";
    language.value = "";
    selected.clear();
    refilter();
    list.focus({ preventScroll: true });
  });
  all.addEventListener("change", () => {
    selected.clear();
    for (const { key, checkbox } of rows) {
      checkbox.checked = all.checked;
      if (all.checked) selected.add(key);
    }
    updateSelection();
  });
  save.addEventListener("click", asyncUi(async () => {
    if (saving || selected.size === 0) return;
    saving = true;
    const batch = rows.filter(({ key }) => selected.has(key));
    updateSelection();
    try {
      const labels=parseTags(tags.value);
      await books.saveBatch(destination.value,batch.map(({record})=>({
        word:record.query,language:record.language,tags:labels,meaning:"",example:"",note:"",
      })));
      for (const { key } of batch) selected.delete(key);
      for (const { key, checkbox } of rows) checkbox.checked = selected.has(key);
      new Notice(`Saved to ${destination.value}.`);
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error));
    } finally {
      saving = false;
      updateSelection();
    }
  }));
  panel.addEventListener("toggle", render);
  return render;
}
