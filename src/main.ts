import { MarkdownRenderChild, MarkdownView, Notice, Platform, Plugin, TFile, TFolder, View } from "obsidian";
import { OBLISH_VIEW, OblishView } from "./OblishView";
import { DEFAULT_SETTINGS, LANGUAGES, readSettings, OblishSettingTab } from "./settings";
import type { Editor, TAbstractFile, WorkspaceLeaf } from "obsidian";
import type { OblishSettings } from "./settings";
import { ENTRY_BLOCK, reconcileEntryReferences, renderNoteEntry } from "./noteDictionaryEntry";
import type { ReferenceScanCache } from "./noteReferenceBlocks";
import { deviceFolder, FOLDER_KEY, type DictionaryDevice, type DictionaryPlatform } from "./dictionaryPaths";
import { dictionaryTargets } from "./webDictionaryUrl";
import { attachmentPaths, initialAttachmentsFolder, moveAttachments, parseAttachmentsFolder, setAttachmentsFolder } from "./attachmentPaths";
import { withReferenceMutation } from "./noteReferenceBlocks";
import { DICTATION_BLOCK, renderDictationBlock } from "./vocabularyDictation";
import { browserBookmarklet, MAX_QUERY_LENGTH, normalizeQuery, selectedText, selectedWebViewText } from "./lookupSelection";
import { trimLookupHistory } from "./lookupHistory";
import { EbookLibrary } from "./ebookLibrary";
import { STUDY, StudyView } from "./study/view";
import { Sessions } from "./study/session";
import { Reader } from "./reading/reader";
import type { SelectionOrigin } from "./reading/store";
import { parseWords, type Word } from "./study/core";
import { readingTable } from "./reading/format";
import { isYouGlishLanguage } from "./settings";

export default class OblishPlugin extends Plugin {
  settings = { ...DEFAULT_SETTINGS };
  dictionaryLanguages = LANGUAGES;
  deviceOverride = "";
  detectedDevice = "";
  get deviceProfile(): string { return this.deviceOverride || this.detectedDevice; }
  readonly dictionaryPlatform: DictionaryPlatform = !Platform.isDesktopApp ? "mobile" : Platform.isWin ? "windows" : "posix";
  dictionaryFolder = "";
  get dictionaryDevice(): DictionaryDevice { return { profile: this.deviceProfile, folder: this.dictionaryFolder }; }
  private pendingSave = Promise.resolve();
  private openingLookupView?: Promise<OblishView | undefined>;
  private lookupRevision = 0;
  private dictionaryTabs = new Map<string, WorkspaceLeaf>();
  private noteEntries = new Set<HTMLElement>();
  private study!: Sessions;
  reader!: Reader;

  async onload(): Promise<void> {
    const saved = await this.loadData() as Parameters<typeof readSettings>[0];
    this.settings = readSettings({
      ...saved,
      attachmentsFolder: initialAttachmentsFolder(this.app.vault, saved?.attachmentsFolder),
    });
    setAttachmentsFolder(this.app.vault, this.settings.attachmentsFolder);
    this.dictionaryFolder = deviceFolder(this.app.loadLocalStorage(FOLDER_KEY), this.settings.desktopDictionaryFolder, this.dictionaryPlatform);
    trimLookupHistory(this.app, this.settings.lookupHistoryLimit);
    const profile: unknown = this.app.loadLocalStorage("youglish-device-profile");
    this.deviceOverride = typeof profile === "string" ? profile : "";
    if (Platform.isDesktopApp) {
      const os = require("node:os") as typeof import("node:os");
      this.detectedDevice = os.hostname();
    }
    if (!this.detectedDevice) {
      const id: unknown = this.app.loadLocalStorage("youglish-device-id");
      this.detectedDevice = typeof id === "string" && id ? id : `Obsidian-${crypto.randomUUID().slice(0, 8)}`;
      this.app.saveLocalStorage("youglish-device-id", this.detectedDevice);
    }
    const ebookLibrary = new EbookLibrary(this.app);
    const sessions = this.study = new Sessions(this);
    this.reader = new Reader(this, sessions, (word, language, origin) => {
      void this.runLookup(word, undefined, false, true, origin, language);
    });
    this.addCommand({
      id: "practice-reading-note", name: "Practice this reading note", icon: "book-open",
      callback: async () => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view?.file) { new Notice("Open a Markdown reading note first."); return; }
        const path = view.file.path;
        const text = view.getMode() === "source" ? view.editor.getValue() : await this.app.vault.read(view.file);
        const words = await this.reader.practiceWords(path,readingTable(text));
        if (!words.length) { new Notice("Save a word from this note to a vocabulary book or its word table first."); return; }
        await this.openStudy({ path, words });
      },
    });
    for (const [mode, name] of [["manage", "Manage word list"], ["import", "Import word list"], ["export", "Export word list"]] as const) {
      this.addCommand({ id: mode + "-word-list", name, callback: async () => {
        const file = this.app.workspace.getActiveFile();
        const active = file?.extension === "md" && (this.settings.readingBooks.includes(file.path) || readingTable(await this.reader.books.text(file)));
        this.reader.manage(active ? file?.path : undefined, mode);
      } });
    }
    this.registerView(STUDY, leaf => new StudyView(leaf, sessions));
    this.registerMarkdownCodeBlockProcessor(STUDY, (source, el) => sessions.renderPaper(source, el));
    this.register(() => sessions.player.stop());
    this.registerInterval(window.setInterval(() => {
      if (sessions.db.enabled) void sessions.db.sync().catch((e: unknown) => new Notice(String(e)));
    }, 60000));
    this.addCommand({
      id: "open-topic-dictation", name: "Topic dictation", icon: "headphones",
      callback: () => this.openStudy(),
    });
    this.register(() => ebookLibrary.close());
    this.registerView(OBLISH_VIEW, (leaf) => new OblishView(
      leaf, () => this.settings, () => this.dictionaryDevice, () => this.lookupSelection(), (text) => this.runLookup(text),
      (clipboard) => this.lookupClipboard(clipboard), ebookLibrary, this.reader,
    ));
    this.addSettingTab(new OblishSettingTab(this.app, this));
    this.registerMarkdownCodeBlockProcessor(ENTRY_BLOCK, (source, element, context) => {
      const child = new MarkdownRenderChild(element);
      this.noteEntries.add(element);
      child.register(() => this.noteEntries.delete(element));
      context.addChild(child);
      this.applyNoteAppearance(element);
      return renderNoteEntry(this.app.vault, source, element, this.settings.dictionaries, this.dictionaryDevice);
    });
    this.registerMarkdownCodeBlockProcessor(DICTATION_BLOCK, (source, element, context) =>
      renderDictationBlock(this, source, element, context.sourcePath, (child) => context.addChild(child)));
    this.watchDictionaryReferences();
    this.addCommand({
      id: "open-lookup-view",
      name: "Open lookup view",
      callback: () => { void this.getLookupView(); },
    });
    this.addCommand({
      id: "vocabulary-dictation",
      name: "Vocabulary dictation",
      callback: async () => {
        const current = this.app.workspace.getActiveFile();
        const path = current && this.settings.readingBooks.includes(current.path) ? current.path : this.settings.readingBooks[0];
        const file = path && this.reader.books.file(path);
        if (!file) return this.openStudy();
        const words = parseWords(file.path,await this.reader.books.text(file));
        if (!words.length) {new Notice("This vocabulary book is empty.");return;}
        await this.openStudy({path:file.path,words});
      },
    });
    this.addCommand({
      id: "open-vocabulary-book", name: "Open vocabulary book", icon: "book-open",
      callback: async () => {
        const path = this.settings.readingBooks.find(p=>this.reader.books.file(p));
        if (!path) {new Notice("Save a word to a separate word list first.");return;}
        await this.app.workspace.getLeaf('tab').openFile(this.reader.books.file(path)!);
      },
    });
    this.addCommand({
      id: "lookup-selection",
      name: "Look up selection",
      icon: "search",
      callback: () => this.lookupSelection(),
    });
    this.addCommand({
      id: "reverse-dictionary-lookup",
      name: "Reverse dictionary lookup",
      callback: () => this.lookupSelection(true),
    });
    this.addCommand({
      id: "lookup-clipboard",
      name: "Look up clipboard text",
      callback: () => {
        const view = this.app.workspace.getActiveViewOfType(View);
        const clipboard = (view?.containerEl.ownerDocument.defaultView ?? window).navigator.clipboard;
        return this.lookupClipboard(clipboard);
      },
    });
    this.addCommand({
      id: "copy-browser-bookmarklet",
      name: "Copy browser lookup bookmarklet",
      callback: async () => {
        try {
          await navigator.clipboard.writeText(browserBookmarklet(this.app.vault.getName()));
          new Notice("Bookmarklet copied. Paste it into the URL field of a browser bookmark.");
        } catch {
          new Notice("Could not copy the browser bookmarklet.");
        }
      },
    });
    this.registerObsidianProtocolHandler("oblish-lookup", ({ text }) => {
      if (typeof text === "string" && normalizeQuery(text)) void this.runLookup(text, undefined, false, false);
    });
  }

  private async lookupClipboard(clipboard: Clipboard | undefined): Promise<void> {
    let text: string;
    try {
      if (!clipboard) throw new Error("Clipboard unavailable");
      text = await clipboard.readText();
    } catch {
      new Notice("Clipboard access is unavailable. Paste the text into the vocablab search box.");
      const view = await this.getLookupView();
      view?.focusQuery();
      return;
    }
    if (!normalizeQuery(text)) {
      new Notice("The clipboard contains no text. Copy a word or phrase first.");
      return;
    }
    await this.runLookup(text);
  }

  private async lookupSelection(reverse = false): Promise<void> {
    const { workspace } = this.app;
    const active = workspace.getActiveViewOfType(View);
    if (active?.getViewType() === "webviewer") {
      const text = await selectedWebViewText(active.containerEl);
      if (!text) {
        new Notice("Copy the selected webpage text and run Look up clipboard text.");
        return;
      }
      await this.runLookup(text, undefined, reverse);
      return;
    }
    const doc = active?.containerEl.ownerDocument ?? document;
    const note = active instanceof MarkdownView && active.getMode() === "source" ? active : undefined;
    const path = note?.file?.path;
    const editor = note?.editor;
    const editorFocused = editor?.hasFocus() ?? false;
    let text = editorFocused && editor ? editor.getSelection() : selectedText(doc);
    const selectionInNote = note?.containerEl.contains(doc.getSelection()?.anchorNode ?? null);
    let fromEditor = editorFocused || Boolean(selectionInNote);
    if (!text && editor && !note?.containerEl.contains(doc.activeElement)) {
      text = editor.getSelection();
      fromEditor = true;
    }
    const getEditor = fromEditor && note && path && editor ? () =>
      note.file?.path === path && note.getMode() === "source" && note.containerEl.isConnected ? editor : undefined
      : undefined;
    const origin = !reverse && active instanceof MarkdownView && text
      ? this.reader.selection(active, normalizeQuery(text)) : undefined;
    return this.runLookup(text, getEditor, reverse, true, origin);
  }

  private async runLookup(
    text: string, getEditor?: () => Editor | undefined, reverse = false, openExternal = true,
    origin?: SelectionOrigin, selectedLanguage?: string,
  ): Promise<void> {
    const query = normalizeQuery(text);
    if (!query || query.length > MAX_QUERY_LENGTH) {
      new Notice(query ? `Select at most ${MAX_QUERY_LENGTH} characters.` : "Select or copy a word or phrase to look up.");
      return;
    }
    const revision = ++this.lookupRevision;
    const { dictionaries } = this.settings;
    const language = isYouGlishLanguage(selectedLanguage) ? selectedLanguage : this.settings.language;
    const profile = this.dictionaryDevice;
    if (!reverse && openExternal) {
      for (const { url } of dictionaryTargets(dictionaries, query, language, profile, "browser")) {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    }
    const view = await this.getLookupView();
    if (revision !== this.lookupRevision) return;
    await view?.search({ query, language, reverse }, getEditor, origin);
    if (revision === this.lookupRevision && !reverse && openExternal && Platform.isDesktopApp) {
      await this.openDictionaryTabs(dictionaryTargets(dictionaries, query, language, profile, "webviewer"));
    }
  }

  setDeviceProfile(value: string): void {
    this.deviceOverride = value;
    this.app.saveLocalStorage("youglish-device-profile", value);
  }

  private watchDictionaryReferences(): void {
    const cache: ReferenceScanCache = new WeakMap();
    let timer: number | undefined;
    let revision = 0;
    let stopped = false;
    const schedule = () => {
      if (stopped) return;
      const current = ++revision;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void reconcileEntryReferences(this.app, cache, () => !stopped && revision === current)
          .catch((error: unknown) => console.error("Could not reconcile vocablab dictionary references", error));
      }, 1200);
    };
    const { vault, workspace } = this.app;
    const isTrackedPath = (path: string) => /\.md$/i.test(path) || path === attachmentPaths(vault).vocabulary;
    const rescanFile = (file: TAbstractFile, oldPath = "") => {
      if (!(file instanceof TFile) || (!isTrackedPath(file.path) && !isTrackedPath(oldPath))) return;
      cache.delete(file);
      schedule();
    };
    this.register(() => {
      stopped = true;
      window.clearTimeout(timer);
    });
    workspace.onLayoutReady(() => {
      if (stopped) return;
      this.registerEvent(workspace.on("editor-change", schedule));
      this.registerEvent(vault.on("modify", rescanFile));
      this.registerEvent(vault.on("create", rescanFile));
      this.registerEvent(vault.on("delete", (file) => {
        if (file instanceof TFolder) schedule();
        else rescanFile(file);
      }));
      this.registerEvent(vault.on("rename", rescanFile));
      schedule();
    });
  }

  private async openDictionaryTabs(targets: { id: string; url: string }[]): Promise<void> {
    const { workspace } = this.app;
    for (const { id, url } of targets) {
      const previous = this.dictionaryTabs.get(id);
      const existing = previous && workspace.getLeavesOfType("webviewer").includes(previous) ? previous : undefined;
      const leaf = existing ?? workspace.getLeaf("tab");
      try {
        await leaf.setViewState({ type: "webviewer", state: { url, navigate: true }, active: true });
        if (leaf.getViewState().type !== "webviewer") throw new Error("Web viewer unavailable");
        this.dictionaryTabs.set(id, leaf);
        await workspace.revealLeaf(leaf);
      } catch {
        if (!existing && leaf.getViewState().type === "empty") leaf.detach();
        new Notice("Enable the Web viewer core plugin to open the dictionary in an Obsidian tab.");
        return;
      }
    }
  }

  async openStudy(reading?: { path: string; words: Word[] }): Promise<void> {
    const ws = this.app.workspace;
    const existing = ws.getLeavesOfType(STUDY)[0];
    const leaf = existing ?? ws.getLeaf("tab");
    if (!existing) await leaf.setViewState({ type: STUDY, active: true });
    await ws.revealLeaf(leaf);
    if (reading && leaf.view instanceof StudyView) leaf.view.loadReading(reading.path, reading.words);
  }

  async changeAttachmentsFolder(value: string): Promise<void> {
    const destination = parseAttachmentsFolder(value);
    if (!destination) throw new Error("Enter a folder path inside this vault, such as Storage/vocablab.");
    const { vault } = this.app;
    const commit = (folder: string) => {
      const saving = this.pendingSave.then(async () => {
        await this.saveData({ ...this.settings, attachmentsFolder: folder });
        this.settings = { ...this.settings, attachmentsFolder: folder };
      });
      this.pendingSave = saving.catch(() => undefined);
      return saving;
    };
    await this.study.db.relocate(destination, () =>
      withReferenceMutation(vault, () => moveAttachments(vault, destination, commit)));
  }

  updateSettings(changes: Partial<Omit<OblishSettings, "attachmentsFolder">>): Promise<void> {
    const historyLimitChanged = changes.lookupHistoryLimit !== undefined
      && changes.lookupHistoryLimit !== this.settings.lookupHistoryLimit;
    const settings = { ...this.settings, ...changes };
    this.settings = settings;
    if (changes.readingBooks) void this.reader.refresh().catch((e: unknown) => new Notice(String(e)));
    if (historyLimitChanged) trimLookupHistory(this.app, settings.lookupHistoryLimit);
    if (changes.noteEntryWidth !== undefined || changes.noteEntryHeight !== undefined
      || changes.noteEntryFontScale !== undefined || changes.noteEntryPadding !== undefined) {
      for (const element of this.noteEntries) this.applyNoteAppearance(element);
    }

    for (const leaf of this.app.workspace.getLeavesOfType(OBLISH_VIEW)) {
      if (leaf.view instanceof OblishView) {
        leaf.view.applyAppearance();
        if (historyLimitChanged) leaf.view.refreshHistory();
      }
    }

    this.pendingSave = this.pendingSave
      .then(() => this.saveData({ ...settings, attachmentsFolder: this.settings.attachmentsFolder }))
      .catch((error: unknown) => {
        console.error("Could not save vocablab settings", error);
        new Notice("Could not save VocabLab settings.");
      });
    return this.pendingSave;
  }

  private applyNoteAppearance(element: HTMLElement): void {
    const { noteEntryWidth, noteEntryHeight, noteEntryFontScale, noteEntryPadding } = this.settings;
    element.style.setProperty("--oblish-note-width", `${noteEntryWidth}%`);
    element.style.setProperty("--oblish-note-height", `${noteEntryHeight}px`);
    element.style.setProperty("--oblish-note-font-scale", String(noteEntryFontScale / 100));
    element.style.setProperty("--oblish-note-padding", `${noteEntryPadding}px`);
  }

  private getLookupView(): Promise<OblishView | undefined> {
    this.openingLookupView ??= this.revealLookupView().finally(() => { this.openingLookupView = undefined; });
    return this.openingLookupView;
  }

  private async revealLookupView(): Promise<OblishView | undefined> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(OBLISH_VIEW)[0];
    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (!rightLeaf) {
        new Notice("Could not open the right sidebar.");
        return;
      }
      leaf = rightLeaf;
      await leaf.setViewState({ type: OBLISH_VIEW, active: true });
    }
    await workspace.revealLeaf(leaf);
    return leaf.view instanceof OblishView ? leaf.view : undefined;
  }
}
