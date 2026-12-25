import { MarkdownRenderChild, MarkdownView, Notice, Platform, Plugin, TFile, TFolder, View } from "obsidian";
import { OBLISH_VIEW, OblishView } from "./OblishView";
import { DEFAULT_SETTINGS, LANGUAGES, readSettings, OblishSettingTab } from "./settings";
import type { Editor, TAbstractFile, WorkspaceLeaf } from "obsidian";
import type { OblishSettings } from "./settings";
import { ENTRY_BLOCK, reconcileEntryReferences, renderNoteEntry } from "./noteDictionaryEntry";
import type { ReferenceScanCache } from "./noteReferenceBlocks";
import { dictionaryTargets } from "./webDictionaryUrl";
import { attachmentPaths, initialAttachmentsFolder, moveAttachments, parseAttachmentsFolder, setAttachmentsFolder } from "./attachmentPaths";
import { withReferenceMutation } from "./noteReferenceBlocks";
import { DICTATION_BLOCK, renderDictationBlock, VocabularyDictation } from "./vocabularyDictation";
import type { DictationRounds } from "./vocabularyDictation";
import { browserBookmarklet, MAX_QUERY_LENGTH, normalizeQuery, selectedText, selectedWebViewText } from "./lookupSelection";
import { trimLookupHistory } from "./lookupHistory";

export default class OblishPlugin extends Plugin {
  settings = { ...DEFAULT_SETTINGS };
  dictionaryLanguages = LANGUAGES;
  deviceOverride = "";
  detectedDevice = "";
  get deviceProfile(): string { return this.deviceOverride || this.detectedDevice; }
  private pendingSave = Promise.resolve();
  private openingLookupView?: Promise<OblishView | undefined>;
  private lookupRevision = 0;
  private dictionaryTabs = new Map<string, WorkspaceLeaf>();
  private dictationRounds: DictationRounds = new Map();
  private noteEntries = new Set<HTMLElement>();

  async onload(): Promise<void> {
    const saved = await this.loadData() as Parameters<typeof readSettings>[0];
    this.settings = readSettings({
      ...saved,
      attachmentsFolder: initialAttachmentsFolder(this.app.vault, saved?.attachmentsFolder),
    });
    setAttachmentsFolder(this.app.vault, this.settings.attachmentsFolder);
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
    this.registerView(OBLISH_VIEW, (leaf) => new OblishView(
      leaf, () => this.settings, () => this.deviceProfile, () => this.lookupSelection(), (text) => this.runLookup(text),
      (clipboard) => this.lookupClipboard(clipboard),
    ));
    this.addSettingTab(new OblishSettingTab(this.app, this));
    this.registerMarkdownCodeBlockProcessor(ENTRY_BLOCK, (source, element, context) => {
      const child = new MarkdownRenderChild(element);
      this.noteEntries.add(element);
      child.register(() => this.noteEntries.delete(element));
      context.addChild(child);
      this.applyNoteAppearance(element);
      return renderNoteEntry(this.app.vault, source, element, this.settings.dictionaries, this.deviceProfile);
    });
    this.registerMarkdownCodeBlockProcessor(DICTATION_BLOCK, (source, element, context) =>
      renderDictationBlock(this, source, element, context.sourcePath, this.dictationRounds, (child) => context.addChild(child)));
    this.watchDictionaryReferences();
    this.addCommand({
      id: "open-lookup-view",
      name: "Open lookup view",
      callback: () => { void this.getLookupView(); },
    });
    this.addCommand({
      id: "vocabulary-dictation",
      name: "Vocabulary dictation",
      editorCallback: (editor, source) => {
        const path = source.file?.path;
        new VocabularyDictation(this, () => source.file?.path === path ? editor : undefined, this.dictationRounds).open();
      },
    });
    this.addCommand({
      id: "lookup-selection",
      name: "Look up selection",
      icon: "search",
      hotkeys: [
        {
          modifiers: ["Mod", "Shift"],
          key: "K",
        },
      ],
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
      new Notice("Clipboard access is unavailable. Paste the text into the Oblish search box.");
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
    return this.runLookup(text, getEditor, reverse);
  }

  private async runLookup(
    text: string, getEditor?: () => Editor | undefined, reverse = false, openExternal = true,
  ): Promise<void> {
    const query = normalizeQuery(text);
    if (!query || query.length > MAX_QUERY_LENGTH) {
      new Notice(query ? `Select at most ${MAX_QUERY_LENGTH} characters.` : "Select or copy a word or phrase to look up.");
      return;
    }
    const revision = ++this.lookupRevision;
    const { dictionaries, language } = this.settings;
    const profile = this.deviceProfile;
    if (!reverse && openExternal) {
      for (const { url } of dictionaryTargets(dictionaries, query, language, profile, "browser")) {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    }
    const view = await this.getLookupView();
    if (revision !== this.lookupRevision) return;
    await view?.search({ query, language, reverse }, getEditor);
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
          .catch((error: unknown) => console.error("Could not reconcile Oblish dictionary references", error));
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

  async changeAttachmentsFolder(value: string): Promise<void> {
    const destination = parseAttachmentsFolder(value);
    if (!destination) throw new Error("Enter a folder path inside this vault, such as Storage/Oblish.");
    const { vault } = this.app;
    await withReferenceMutation(vault, () => moveAttachments(vault, destination, () => {
      const saving = this.pendingSave.then(async () => {
        await this.saveData({ ...this.settings, attachmentsFolder: destination });
        this.settings = { ...this.settings, attachmentsFolder: destination };
      });
      this.pendingSave = saving.catch(() => undefined);
      return saving;
    }));
  }

  updateSettings(changes: Partial<Omit<OblishSettings, "attachmentsFolder">>): Promise<void> {
    const historyLimitChanged = changes.lookupHistoryLimit !== undefined
      && changes.lookupHistoryLimit !== this.settings.lookupHistoryLimit;
    const settings = { ...this.settings, ...changes };
    this.settings = settings;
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
        console.error("Could not save Oblish settings", error);
        new Notice("无法保存 Oblish 设置。");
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
