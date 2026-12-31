import type { DictionaryDevice } from "./dictionaryPaths";
import { asyncUi } from "./asyncUi";
import { withIcon } from "./ui";
import { ItemView, Platform, WorkspaceLeaf } from "obsidian";
import { LANGUAGES, MAX_HISTORY } from "./settings";
import type { YouGlishLanguage, OblishSettings } from "./settings";
import type { Editor } from "obsidian";
import { renderDictionaries } from "./dictionaryResults";
import { reverseLookupLocal } from "./localDictionary";
import { isResultExpanded, sourceLocation, sourceMatches } from "./dictionarySettings";
import { LOOKUP_HISTORY_KEY, lookupKey, readLookupHistory, rememberLookup } from "./lookupHistory";
import type { LookupRecord } from "./lookupHistory";
import { createLookupHistoryPanel } from "./lookupHistoryPanel";
import { startPlayerServer } from "./youGlishPlayerServer";
import type { EbookLibrary } from "./ebookLibrary";
import { renderEbookExamples } from "./ebookExamples";
import type { Reader } from "./reading/reader";
import type { SelectionOrigin } from "./reading/store";

export const OBLISH_VIEW = "youglish-lookup-view";

type LookupPage = LookupRecord & { getEditor?: () => Editor | undefined; origin?: SelectionOrigin };

export class OblishView extends ItemView {
  private playerServer?: ReturnType<typeof startPlayerServer>;
  private reverseSearch?: AbortController;
  private ebookSearch?: AbortController;
  private pages: LookupPage[] = [];
  private page = -1;
  private back!: HTMLButtonElement;
  private forward!: HTMLButtonElement;
  private renderHistory?: () => void;
  private viewResize?: ResizeObserver;
  private viewHeight = 0;
  private results!: HTMLElement;
  private query?: HTMLInputElement;
  private language?: HTMLElement;

  constructor(
    leaf: WorkspaceLeaf, private getSettings: () => OblishSettings, private getDeviceProfile: () => DictionaryDevice,
    private lookupSelection: () => Promise<void>, private lookupText: (text: string) => Promise<void>,
    private lookupClipboard: (clipboard: Clipboard | undefined) => Promise<void>,
    private ebookLibrary: EbookLibrary,
    private reader: Reader,
  ) {
    super(leaf);
  }

  applyAppearance(): void {
    const { playerHeight, viewPadding } = this.getSettings();
    this.contentEl.style.setProperty("--youglish-player-height", `${playerHeight}vh`);
    this.contentEl.style.setProperty("--youglish-view-padding", `${viewPadding}px`);
    if (this.language) this.language.textContent = LANGUAGES[this.getSettings().language];
    this.applyHistoryHeight();
  }

  private applyHistoryHeight(): void {
    const percent = this.getSettings().lookupHistoryHeightPercent;
    const height = this.viewHeight > 0 ? `${this.viewHeight * percent / 100}px` : `${percent}vh`;
    this.contentEl.style.setProperty("--oblish-history-height", height);
  }

  getViewType(): string {
    return OBLISH_VIEW;
  }

  getDisplayText(): string {
    return "vocablab";
  }

  focusQuery(): void {
    this.query?.focus();
    this.query?.select();
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("youglish-view");
    const header = this.contentEl.createDiv({ cls: "oblish-lookup-header" });
    const form = header.createEl("form", { cls: "oblish-lookup-form" });
    const query = form.createEl("input", {
      type: "search", placeholder: "Enter a word or phrase", attr: { "aria-label": "Lookup text" },
    });
    this.query = query;
    withIcon(form.createEl("button", { text: "Search", type: "submit", cls: "mod-cta" }), "search");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.lookupText(query.value);
    });

    const toolbar = header.createDiv({ cls: "oblish-lookup-tools" });
    const sources = toolbar.createDiv({ cls: "oblish-lookup-buttons" });
    const paste = withIcon(sources.createEl("button", { text: "Clipboard", type: "button", attr: { "aria-label": "Look up clipboard", title: "Look up clipboard" } }), "clipboard");
    paste.addEventListener("click", asyncUi(async () => {
      paste.disabled = true;
      try {
        await this.lookupClipboard(this.contentEl.ownerDocument.defaultView?.navigator.clipboard);
      } finally {
        paste.disabled = false;
      }
    }));
    const lookup = withIcon(sources.createEl("button", { text: "Selection", type: "button", attr: { "aria-label": "Look up selection", title: "Look up selection" } }), "text-select");
    lookup.addEventListener("mousedown", (event) => event.preventDefault());
    lookup.addEventListener("click", () => { void this.lookupSelection(); });
    const navigation = toolbar.createDiv({ cls: "oblish-lookup-buttons" });
    this.back = navigation.createEl("button", { text: "←", type: "button", attr: { "aria-label": "Back", title: "Back" } });
    this.forward = navigation.createEl("button", { text: "→", type: "button", attr: { "aria-label": "Forward", title: "Forward" } });
    this.back.addEventListener("click", () => { void this.navigate(this.page - 1); });
    this.forward.addEventListener("click", () => { void this.navigate(this.page + 1); });
    this.language = toolbar.createSpan({ cls: "oblish-lookup-language", attr: { title: "Language for the next search" } });
    this.applyAppearance();
    this.results = this.contentEl.createDiv({ cls: "oblish-lookup-results" });
    this.renderHistory = createLookupHistoryPanel(this.contentEl, this.app, this.getSettings, this.reader.books, (record) => {
      void this.search(record);
      this.results.scrollIntoView({ block: "start" });
    });
    this.viewResize = new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.height === this.viewHeight) return;
      this.viewHeight = entry.contentRect.height;
      this.applyHistoryHeight();
    });
    this.viewResize.observe(this.contentEl);
    this.updateNavigation();
  }

  async search(record: LookupRecord, getEditor?: () => Editor | undefined, origin?: SelectionOrigin): Promise<void> {
    const current = this.pages[this.page];
    if (current && lookupKey(current) === lookupKey(record)) {
      this.pages[this.page] = { ...record, getEditor, origin };
    } else {
      this.pages = [...this.pages.slice(0, this.page + 1), { ...record, getEditor, origin }].slice(-MAX_HISTORY);
      this.page = this.pages.length - 1;
    }
    const limit = this.getSettings().lookupHistoryLimit;
    const history = readLookupHistory(this.app.loadLocalStorage(LOOKUP_HISTORY_KEY), limit);
    this.app.saveLocalStorage(LOOKUP_HISTORY_KEY, rememberLookup(history, record, limit));
    this.refreshHistory();
    await this.navigate(this.page);
  }

  private updateNavigation(): void {
    this.back.disabled = this.page < 1;
    this.forward.disabled = this.page >= this.pages.length - 1;
  }

  private async navigate(index: number): Promise<void> {
    const entry = this.pages[index];
    if (!entry) return;
    this.page = index;
    this.updateNavigation();
    this.reverseSearch?.abort();
    this.ebookSearch?.abort();
    this.results.empty();
    const { query, language, reverse, getEditor } = entry;
    const settings = { ...this.getSettings(), language };
    const heading = this.results.createDiv({ cls: "oblish-result-heading" });
    heading.createEl("h2", { text: query });
    heading.createSpan({ text: reverse ? `${LANGUAGES[language]} · Reverse lookup` : LANGUAGES[language] });
    if (reverse) {
      await this.renderReverse(entry, settings);
      return;
    }
    const cards = this.results.createDiv();
    const actions = heading.createDiv({cls:"youglish-dictionary-actions vl-save-fallback"});
    const save = (definition = "") =>
      void this.reader.save(entry.origin,language,definition,undefined,query);
    const fallback = withIcon(actions.createEl("button", { text: "Save to word list", cls: "mod-cta" }), "bookmark-plus");
    fallback.onclick = () => save();
    if (settings.ebookSources.length) {
      const controller = new AbortController();
      this.ebookSearch = controller;
      renderEbookExamples(this.results, this.app, this.ebookLibrary, settings.ebookSources,
        query, language, controller.signal, getEditor);
    }
    await renderDictionaries(this.app, cards, query, settings, this.getDeviceProfile(), getEditor,
      () => this.renderYouGlish(cards, query, language, settings.youGlishExpanded), save, entry.origin?.file);
  }

  private renderYouGlish(cards: HTMLElement, query: string, language: YouGlishLanguage, expanded: boolean): void {
    const result = cards.createEl("details", { cls: "youglish-dictionary-result" });
    result.createEl("summary", { text: "YouGlish · Video examples" });
    result.createEl("a", {
      text: "Open in YouGlish",
      href: `https://youglish.com/pronounce/${encodeURIComponent(query)}/${language}`,
      attr: { target: "_blank", rel: "noopener noreferrer" },
    });

    const loadWhenOpen = () => {
      if (!result.open || !result.isConnected) return;
      result.removeEventListener("toggle", loadWhenOpen);
      void this.loadPlayer(result, query, language);
    };
    result.addEventListener("toggle", loadWhenOpen);
    result.open = expanded;
    loadWhenOpen();
  }

  private async renderReverse({ query, language, getEditor }: LookupPage, settings: OblishSettings): Promise<void> {
    const controller = new AbortController();
    this.reverseSearch = controller;
    const profile = this.getDeviceProfile();
    const sources = settings.dictionaries.filter((source) =>
      source.kind === "local" && sourceMatches(source, settings.language, profile));
    if (!sources.length) {
      this.results.createEl("p", { text: "No local dictionary matches the current language and device." });
      return;
    }
    const status = this.results.createEl("p", { text: `Searching definitions for “${query}”…`, attr: { role: "status" } });
    const cancel = this.results.createEl("button", { text: "Stop search" });
    cancel.addEventListener("click", () => controller.abort());
    let total = 0;
    let failures = 0;
    const limit = 30;
    for (const source of sources) {
      if (controller.signal.aborted || total >= limit) break;
      const card = this.results.createEl("details", { cls: "youglish-dictionary-result" });
      card.open = isResultExpanded(source, true);
      card.createEl("summary", { text: source.name || "Local dictionary" });
      const matches = card.createEl("ul");
      try {
        await reverseLookupLocal(this.app.vault, sourceLocation(source, profile), query, controller.signal, limit - total, (word) => {
          total++;
          matches.createEl("li").createEl("button", { text: word }).addEventListener("click", () => {
            void this.search({ query: word, language, reverse: false }, getEditor);
          });
        });
      } catch (error) {
        failures++;
        card.createEl("p", { text: error instanceof Error ? error.message : String(error) });
      }
    }
    cancel.remove();
    status.textContent = controller.signal.aborted ? `Stopped · ${total} matches`
      : total >= limit ? `Showing the first ${total} matches`
        : `${total} matches${failures ? ` · ${failures} source(s) could not be searched` : ""}`;
  }

  refreshHistory(): void {
    this.renderHistory?.();
  }
  private async loadPlayer(result: HTMLDetailsElement, query: string, language: YouGlishLanguage): Promise<void> {
    if (!Platform.isDesktopApp) {
      result.createEl("p", { text: "Open the link above to play videos on this device." });
      return;
    }

    const frame = createEl("iframe");
    if (!("credentialless" in frame)) {
      result.createEl("p", {
        text: "Cookie isolation is unavailable here. Open the link above to play videos.",
      });
      return;
    }

    frame.setAttribute("credentialless", "");
    frame.classList.add("youglish-player-frame");
    frame.title = "YouGlish example videos";
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture";
    frame.allowFullscreen = true;

    const player = result.createDiv();
    player.setText("Loading YouGlish…");
    try {
      const origin = await (this.playerServer ??= startPlayerServer()).origin;
      if (!this.contentEl.contains(player)) return;
      const url = new URL("/player", origin);
      url.searchParams.set("q", query);
      url.searchParams.set("lang", language);
      player.empty();
      frame.src = url.href;
      player.appendChild(frame);
    } catch (error) {
      player.setText("Could not start YouGlish player. You can open the website through the link above.");
      console.error("YouGlish player failed to start", error);
    }
  }

  async onClose(): Promise<void> {
    this.reverseSearch?.abort();
    this.ebookSearch?.abort();
    this.viewResize?.disconnect();
    this.viewResize = undefined;
    this.viewHeight = 0;
    this.renderHistory = undefined;
    this.query = undefined;
    this.language = undefined;
    this.pages = [];
    this.page = -1;
    this.contentEl.empty();
    this.playerServer?.close();
    this.playerServer = undefined;
  }

}
