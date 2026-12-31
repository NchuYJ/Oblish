import { Setting } from "obsidian";
import { BOOK_LOCALES, ebookFiles, ebookPath } from "./ebookSources";
import type { EbookSource } from "./ebookSources";
import type OblishPlugin from "./main";
import { isYouGlishLanguage, LANGUAGES } from "./settings";
import type { YouGlishLanguage } from "./settings";

export function displayEbookSettings(host: HTMLElement, plugin: OblishPlugin): void {
  const list = host.createDiv();
  const choices = Object.fromEntries(Object.entries(LANGUAGES)
    .filter(([value]) => isYouGlishLanguage(value) && BOOK_LOCALES[value]));
  const show = () => {
    list.empty();
    for (const source of plugin.settings.ebookSources) {
      new Setting(list).setName(source.path).setDesc(LANGUAGES[source.language])
        .addButton((button) => button.setButtonText("Remove").onClick(async () => {
          await plugin.updateSettings({ ebookSources: plugin.settings.ebookSources.filter((item) => item !== source) });
          show();
        }));
    }
  };
  show();

  let input = "";
  let language: YouGlishLanguage = BOOK_LOCALES[plugin.settings.language] ? plugin.settings.language : "english";
  const add = new Setting(host).setName("Add an EPUB source")
    .setDesc("Enter an EPUB path or folder relative to this vault. Each device indexes its local copy.");
  add.addText((text) => text.setPlaceholder("Books or Books/Title.epub").onChange((value) => { input = value; }));
  add.addDropdown((dropdown) => dropdown.addOptions(choices).setValue(language).onChange((value) => {
    if (isYouGlishLanguage(value) && BOOK_LOCALES[value]) language = value;
  }));
  add.addButton((button) => button.setButtonText("Add").onClick(async () => {
    const path = ebookPath(input);
    const files = path ? ebookFiles(plugin.app.vault, path) : undefined;
    if (!path || !files?.length) {
      status.setText("Enter a vault folder containing EPUB files or an existing EPUB path.");
      return;
    }
    if (plugin.settings.ebookSources.some((source) => source.path === path && source.language === language)) {
      status.setText("This path and language are already configured.");
      return;
    }
    const source: EbookSource = { path, language };
    await plugin.updateSettings({ ebookSources: [...plugin.settings.ebookSources, source] });
    status.setText(`Added ${files.length} ${files.length === 1 ? "book" : "books"}.`);
    show();
  }));
  const status = host.createEl("p", { attr: { role: "status" } });
}
