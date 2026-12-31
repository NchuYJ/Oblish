import { asyncUi } from "./asyncUi";
import { App, PluginSettingTab, Setting } from "obsidian";
import { ATTACHMENTS_FOLDER, ATTACHMENT_FILES, parseAttachmentsFolder } from "./attachmentPaths";
import type OblishPlugin from "./main";
import { displayDictionarySettings, readSources } from "./dictionarySettings";
import type { DictionarySource } from "./dictionarySettings";
import { DEFAULT_TRANSFER, readTransfer } from "./vocabularyTransfer";
import type { VocabularyTransfer } from "./vocabularyTransfer";
import { readEbookSources } from "./ebookSources";
import type { EbookSource } from "./ebookSources";
import { displayEbookSettings } from "./ebookSettings";

export const LANGUAGES = {
  arabic: "Arabic",
  chinese: "Chinese",
  czech: "Czech",
  dutch: "Dutch",
  english: "English",
  french: "French",
  german: "German",
  greek: "Greek",
  hebrew: "Hebrew",
  hindi: "Hindi",
  indonesian: "Indonesian",
  italian: "Italian",
  japanese: "Japanese",
  korean: "Korean",
  persian: "Persian",
  polish: "Polish",
  portuguese: "Portuguese",
  romanian: "Romanian",
  russian: "Russian",
  spanish: "Spanish",
  swedish: "Swedish",
  thai: "Thai",
  turkish: "Turkish",
  ukrainian: "Ukrainian",
  vietnamese: "Vietnamese",
  signlanguage: "Sign Languages",
} as const;

export type YouGlishLanguage = keyof typeof LANGUAGES;
export const MAX_HISTORY = 200;
const HISTORY_LIMITS: readonly number[] = [10, 25, 50, 100, MAX_HISTORY];

export interface OblishSettings {
  wordListDestination: "book" | "table" | "both";
  readingBooks: string[];
  inheritReadingTags: boolean;
  attachmentsFolder: string;
  language: YouGlishLanguage;
  playerHeight: number;
  viewPadding: number;
  lookupHistoryLimit: number;
  lookupHistoryHeightPercent: number;
  noteEntryWidth: number;
  noteEntryHeight: number;
  noteEntryFontScale: number;
  noteEntryPadding: number;
  vocabularyImport: VocabularyTransfer;
  vocabularyExport: VocabularyTransfer;
  showYouGlish: boolean;
  youGlishExpanded: boolean;
  youGlishPosition?: number;
  desktopDictionaryFolder?: string;
  dictionaries: DictionarySource[];
  ebookSources: EbookSource[];
}

export const DEFAULT_SETTINGS: OblishSettings = {
  wordListDestination: "book",
  readingBooks: [],
  inheritReadingTags: true,
  attachmentsFolder: ATTACHMENTS_FOLDER,
  language: "english",
  playerHeight: 75,
  viewPadding: 8,
  lookupHistoryLimit: MAX_HISTORY,
  lookupHistoryHeightPercent: 30,
  noteEntryWidth: 65,
  noteEntryHeight: 420,
  noteEntryFontScale: 100,
  noteEntryPadding: 8,
  vocabularyImport: { ...DEFAULT_TRANSFER },
  vocabularyExport: { ...DEFAULT_TRANSFER },
  showYouGlish: true,
  youGlishExpanded: false,
  dictionaries: [],
  ebookSources: [],
};

export function isYouGlishLanguage(value: unknown): value is YouGlishLanguage {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(LANGUAGES, value);
}

export function readSettings(data: (Partial<OblishSettings> & { vocabularyTransfer?: VocabularyTransfer }) | null): OblishSettings {
  return {
    wordListDestination: data?.wordListDestination === "both" || data?.wordListDestination === "table"
      ? data.wordListDestination : DEFAULT_SETTINGS.wordListDestination,
    readingBooks: Array.isArray(data?.readingBooks) ? data.readingBooks.filter(p => typeof p === 'string' && /\.md$/i.test(p)) : [],
    inheritReadingTags: data?.inheritReadingTags !== false,
    attachmentsFolder: parseAttachmentsFolder(data?.attachmentsFolder) ?? ATTACHMENTS_FOLDER,
    language: isYouGlishLanguage(data?.language) ? data.language : DEFAULT_SETTINGS.language,
    playerHeight: boundedNumber(data?.playerHeight, 30, 95, DEFAULT_SETTINGS.playerHeight),
    viewPadding: boundedNumber(data?.viewPadding, 0, 32, DEFAULT_SETTINGS.viewPadding),
    lookupHistoryLimit: typeof data?.lookupHistoryLimit === "number" && HISTORY_LIMITS.includes(data.lookupHistoryLimit)
      ? data.lookupHistoryLimit : DEFAULT_SETTINGS.lookupHistoryLimit,
    lookupHistoryHeightPercent: boundedNumber(data?.lookupHistoryHeightPercent, 10, 70, DEFAULT_SETTINGS.lookupHistoryHeightPercent),
    noteEntryWidth: boundedNumber(data?.noteEntryWidth, 40, 100, DEFAULT_SETTINGS.noteEntryWidth),
    noteEntryHeight: boundedNumber(data?.noteEntryHeight, 120, 1200, DEFAULT_SETTINGS.noteEntryHeight),
    noteEntryFontScale: boundedNumber(data?.noteEntryFontScale, 70, 150, DEFAULT_SETTINGS.noteEntryFontScale),
    noteEntryPadding: boundedNumber(data?.noteEntryPadding, 0, 20, DEFAULT_SETTINGS.noteEntryPadding),
    vocabularyImport: readTransfer(data?.vocabularyImport ?? data?.vocabularyTransfer),
    vocabularyExport: readTransfer(data?.vocabularyExport ?? data?.vocabularyTransfer),
    showYouGlish: data?.showYouGlish !== false,
    youGlishExpanded: data?.youGlishExpanded === true,
    youGlishPosition: typeof data?.youGlishPosition === "number"
      && Number.isSafeInteger(data.youGlishPosition) && data.youGlishPosition >= 0 ? data.youGlishPosition : undefined,
    desktopDictionaryFolder: typeof data?.desktopDictionaryFolder === "string" ? data.desktopDictionaryFolder : undefined,
    dictionaries: readSources(data?.dictionaries),
    ebookSources: readEbookSources(data?.ebookSources),
  };
}

function boundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export class OblishSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: OblishPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("youglish-settings");
    const navigation = containerEl.createEl("nav", { cls: "oblish-settings-nav", attr: { "aria-label": "vocablab settings" } });
    const section = (name: string) => {
      const group = containerEl.createEl("section", { cls: "oblish-settings-section", attr: { "aria-label": name } });
      const heading = new Setting(group).setName(name).setHeading().settingEl;
      heading.tabIndex = -1;
      const link = navigation.createEl("button", { text: name, type: "button" });
      link.addEventListener("click", () => {
        navigation.querySelector("[aria-current]")?.removeAttribute("aria-current");
        link.setAttribute("aria-current", "location");
        heading.focus({ preventScroll: true });
        group.scrollIntoView({ block: "start" });
      });
      return group;
    };

    const lookup = section("Lookup");
    new Setting(lookup)
      .setName("Query language")
      .setDesc("Used for the next dictionary and video lookup.")
      .addDropdown((dropdown) => dropdown
        .addOptions({ ...LANGUAGES })
        .setValue(this.plugin.settings.language)
        .onChange(async (value) => {
          if (isYouGlishLanguage(value)) await this.plugin.updateSettings({ language: value });
        }));

    new Setting(lookup)
      .setName("YouGlish and web dictionary height")
      .setDesc("Percentage of the Obsidian window height.")
      .addSlider((slider) => slider
        .setLimits(30, 95, 1)
        .setValue(this.plugin.settings.playerHeight)
        .setDynamicTooltip()
        .onChange(async (value) => this.plugin.updateSettings({ playerHeight: value })));

    new Setting(lookup)
      .setName("Lookup pane padding")
      .setDesc("Space between the pane content and its edges, in pixels.")
      .addSlider((slider) => slider
        .setLimits(0, 32, 1)
        .setValue(this.plugin.settings.viewPadding)
        .setDynamicTooltip()
        .onChange(async (value) => this.plugin.updateSettings({ viewPadding: value })));

    const lists = section("Word lists");
    new Setting(lists)
      .setName("Save to word list")
      .setDesc("Choose where to save words selected in Markdown. Without a source note, you can choose a separate file when saving.")
      .addDropdown(dropdown => dropdown
        .addOptions({ book: "Add to separate word list", table: "Add to end of note", both: "Save to both" })
        .setValue(this.plugin.settings.wordListDestination)
        .onChange(async value => {
          if (value === "book" || value === "table" || value === "both")
            await this.plugin.updateSettings({ wordListDestination: value });
        }));

    new Setting(lists).setName("Manage word lists")
      .setDesc("Import or export vocabulary, search entries and edit multiple rows in a Markdown list.")
      .addButton(button => button.setButtonText("Manage words").onClick(() => this.plugin.reader.manage()));
    const history = section("History");
    new Setting(history)
      .setName("Lookup history limit")
      .setDesc("Keep this many recent queries. Lowering the limit removes the oldest entries.")
      .addDropdown((dropdown) => dropdown
        .addOptions(Object.fromEntries(HISTORY_LIMITS.map((limit) => [limit, String(limit)])))
        .setValue(String(this.plugin.settings.lookupHistoryLimit))
        .onChange(async (value) => this.plugin.updateSettings({ lookupHistoryLimit: Number(value) })));
    this.addViewSlider(history, "lookupHistoryHeightPercent", "Lookup history height", 10, 70, 5,
      (value) => `${value}% of the lookup pane height.`);

    const notes = section("Note definitions");
    this.addViewSlider(notes, "noteEntryWidth", "Note definition width", 40, 100, 1,
      (value) => `${value}% of the note width in both states.`);
    this.addViewSlider(notes, "noteEntryHeight", "Note definition max height", 120, 1200, 20,
      (value) => `${value} px for expanded content. Longer definitions scroll inside the card.`);
    this.addViewSlider(notes, "noteEntryFontScale", "Note definition text size", 70, 150, 5,
      (value) => `${value}% of the editor text size, including the collapsed title.`);
    this.addViewSlider(notes, "noteEntryPadding", "Note definition padding", 0, 20, 1,
      (value) => `${value} px of inner space around the card and definition.`);

    displayDictionarySettings(section("Dictionaries"), this.plugin, () => this.display());
    displayEbookSettings(section("Ebook examples"), this.plugin);

    const attachments = section("Attachments");
    const folder = new Setting(attachments).setName("Attachments folder");
    const pathInput = folder.controlEl.createEl("input", {
      type: "text", value: this.plugin.settings.attachmentsFolder,
      attr: { "aria-label": "Attachments folder", placeholder: ATTACHMENTS_FOLDER },
    });
    const saveFolder = folder.controlEl.createEl("button", { text: "Save folder", type: "button", cls: "mod-cta" });
    folder.setDesc(`The default is ${ATTACHMENTS_FOLDER}/ at the vault root. Saving moves vocablab data and exports into the selected folder.`);
    const status = attachments.createEl("p", { attr: { role: "status" } });
    const showFolder = () => {
      status.empty();
      status.appendText("Current folder: ");
      status.createEl("code", { text: `${this.plugin.settings.attachmentsFolder}/` });
    };
    showFolder();
    saveFolder.addEventListener("click", asyncUi(async () => {
      saveFolder.disabled = pathInput.disabled = true;
      try {
        await this.plugin.changeAttachmentsFolder(pathInput.value);
        pathInput.value = this.plugin.settings.attachmentsFolder;
        showFolder();
      } catch (error) {
        showFolder();
        status.appendText(` · ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        saveFolder.disabled = pathInput.disabled = false;
      }
    }));
    pathInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      saveFolder.click();
    });
    const files = attachments.createEl("ul");
    for (const [label, filename] of [...ATTACHMENT_FILES.slice(1), ["Personal recordings (local)", "voice.db"]]) {
      const item = files.createEl("li");
      item.appendText(`${label} · `);
      item.createEl("code", { text: filename });
    }

    new Setting(containerEl)
      .setName("Reset lookup and appearance settings")
      .setDesc("Restore the query language, YouGlish settings, view sizes, and lookup history limit.")
      .addButton((button) => button
        .setButtonText("Restore defaults")
        .onClick(async () => {
          const { language, playerHeight, viewPadding, lookupHistoryLimit, lookupHistoryHeightPercent, noteEntryWidth,
            noteEntryHeight, noteEntryFontScale, noteEntryPadding, showYouGlish, youGlishExpanded } = DEFAULT_SETTINGS;
          const saving = this.plugin.updateSettings({ language, playerHeight, viewPadding, noteEntryWidth,
            noteEntryHeight, noteEntryFontScale, noteEntryPadding, showYouGlish, youGlishExpanded,
            lookupHistoryLimit, lookupHistoryHeightPercent });
          this.display();
          await saving;
        }));
  }

  private addViewSlider(
    container: HTMLElement,
    key: "noteEntryWidth" | "noteEntryHeight" | "noteEntryFontScale" | "noteEntryPadding" | "lookupHistoryHeightPercent",
    name: string, min: number, max: number, step: number, describe: (value: number) => string,
  ): void {
    const setting = new Setting(container).setName(name).setDesc(describe(this.plugin.settings[key]));
    setting.addSlider((slider) => slider
      .setLimits(min, max, step)
      .setValue(this.plugin.settings[key])
      .setDynamicTooltip()
      .onChange(async (value) => {
        setting.setDesc(describe(value));
        await this.plugin.updateSettings({ [key]: value });
      }));
  }
}
