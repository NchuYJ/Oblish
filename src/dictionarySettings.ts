import { asyncUi } from "./asyncUi";
import { App, Modal, Platform, Setting } from "obsidian";
import type OblishPlugin from "./main";

export type WebOpenMode = "iframe" | "browser" | "webviewer";
type ResultExpansion = "auto" | "expanded" | "collapsed";

export interface DictionarySource {
  id: string;
  name: string;
  location: string;
  language: string;
  kind: "local" | "web";
  format: "mdx" | "iframe";
  device: string;
  inUse: boolean;
  devicePaths?: Record<string, string>;
  openMode?: WebOpenMode;
  resultExpansion?: ResultExpansion;
}

export function dictionaryOrder(sources: DictionarySource[], youGlishPosition?: number): (DictionarySource | "youglish")[] {
  const ordered: (DictionarySource | "youglish")[] = [...sources];
  ordered.splice(youGlishPosition ?? ordered.length, 0, "youglish");
  return ordered;
}

export function sourceLocation(source: DictionarySource, profile: string): string {
  const key = profile.toLowerCase();
  const override = Object.entries(source.devicePaths ?? {}).find(([device]) => device.toLowerCase() === key)?.[1];
  return override?.trim() || ((!source.device || source.device.toLowerCase() === key) ? source.location.trim() : "");
}

export function sourceMatches(source: DictionarySource, language: string, profile: string): boolean {
  return source.inUse && (!source.language || source.language === language) && Boolean(sourceLocation(source, profile));
}

export function readSources(value: unknown): DictionarySource[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).filter((source): source is DictionarySource & { favorite?: boolean } =>
    isRecord(source) && ["id", "name", "location", "language", "device"].every((key) =>
      typeof source[key] === "string")
    && ((source.kind === "local" && source.format === "mdx")
      || (source.kind === "web" && source.format === "iframe"))
    && (typeof source.inUse === "boolean" || typeof source.favorite === "boolean")).map(({ favorite, ...source }) => ({
    ...source,
    inUse: typeof source.inUse === "boolean" ? source.inUse : favorite === true,
    openMode: source.kind === "web" ? readOpenMode(source.openMode) : undefined,
    resultExpansion: readResultExpansion(source.resultExpansion),
    devicePaths: Object.fromEntries(Object.entries(source.devicePaths ?? {}).filter(([key, path]) =>
      key.trim() && typeof path === "string" && path.trim())),
  }));
}

function readOpenMode(value: unknown): WebOpenMode {
  return value === "browser" || value === "webviewer" ? value : "iframe";
}

function readResultExpansion(value: unknown): ResultExpansion {
  return value === "expanded" || value === "collapsed" ? value : "auto";
}

export function isResultExpanded(source: DictionarySource, autoExpand: boolean): boolean {
  return source.resultExpansion === "expanded" || (source.resultExpansion !== "collapsed" && autoExpand);
}

function addExpansionSelect(
  row: HTMLElement, name: string, value: ResultExpansion, change: (value: ResultExpansion) => Promise<void>,
  allowAutomatic = true,
): HTMLSelectElement {
  const select = row.createEl("td").createEl("select", { attr: { "aria-label": `Default expansion for ${name}` } });
  if (allowAutomatic) select.createEl("option", { value: "auto", text: "Automatic" });
  select.createEl("option", { value: "expanded", text: "Expanded" });
  select.createEl("option", { value: "collapsed", text: "Collapsed" });
  select.value = value;
  select.addEventListener("change", () => void change(readResultExpansion(select.value)));
  return select;
}

export function displayDictionarySettings(container: HTMLElement, plugin: OblishPlugin, refresh: () => void): void {
  new Setting(container).setName("Device profile")
    .setDesc(`Automatically detected: ${plugin.detectedDevice}. Enter an alias to override it on this device.`)
    .addText((input) => input.setPlaceholder(plugin.detectedDevice).setValue(plugin.deviceOverride)
      .onChange((value) => plugin.setDeviceProfile(value.trim())));

  const grouping = container.createDiv();
  const fields = {
    order: "Search order", language: "Language", kind: "Type", format: "Format", inUse: "In use", device: "Device",
  } as const;
  type Group = keyof typeof fields;
  const render = (field: Group, focus?: { index: number; direction: -1 | 1 }) => {
    grouping.empty();
    const order = dictionaryOrder(plugin.settings.dictionaries, plugin.settings.youGlishPosition);
    const table = grouping.createEl("table", { cls: "youglish-dictionary-table oblish-dictionary-sources" });
    const header = table.createEl("thead").createEl("tr");
    for (const label of ["Order", "Name", "Type / format", "File, folder or URL", "Language", "Device", "In use", "Default expansion", "Actions"]) {
      header.createEl("th", { text: label, attr: { scope: "col" } });
    }
    const renderRow = (section: HTMLElement, source: DictionarySource | "youglish") => {
      const row = section.createEl("tr");
      const rank = row.createEl("td");
      const index = order.indexOf(source);
      if (field === "order") {
        const controls = rank.createDiv({ cls: "oblish-dictionary-order" });
        const name = source === "youglish" ? "YouGlish" : source.name.trim() || source.location || "dictionary";
        const addMoveButton = (direction: -1 | 1) => {
          const target = index + direction;
          const label = `Move ${name} ${direction === -1 ? "up" : "down"}`;
          const button = controls.createEl("button", {
            text: direction === -1 ? "↑" : "↓", type: "button", attr: { "aria-label": label, title: label },
          });
          button.disabled = target < 0 || target >= order.length;
          button.addEventListener("click", () => {
            const neighbor = order[target];
            if (!neighbor) return;
            const next = [...order];
            next[index] = neighbor;
            next[target] = source;
            const dictionaries = next.filter((entry) => entry !== "youglish");
            const position = next.indexOf("youglish");
            void plugin.updateSettings({
              dictionaries, youGlishPosition: position < dictionaries.length ? position : undefined,
            });
            render(field, { index: target, direction });
          });
          return button;
        };
        const up = addMoveButton(-1);
        const down = addMoveButton(1);
        if (focus?.index === index) {
          const button = focus.direction === -1 ? up : down;
          (button.disabled ? (button === up ? down : up) : button).focus({ preventScroll: true });
        }
      } else rank.textContent = String(index + 1);
      if (source === "youglish") renderYouGlishRow(row, plugin);
      else renderSource(row, plugin, source, () => render(field), refresh);
    };

    if (field === "order") {
      const section = table.createEl("tbody");
      for (const source of order) renderRow(section, source);
      return;
    }

    renderRow(table.createEl("tbody"), "youglish");
    const groups = new Map<string, DictionarySource[]>();
    for (const source of plugin.settings.dictionaries) {
      const key = String(source[field] || (field === "device" ? "All devices" : "All languages"));
      const label = field === "inUse" ? (source.inUse ? "In use" : "Disabled")
        : field === "language" ? (Object.entries(plugin.dictionaryLanguages).find(([id]) => id === key)?.[1] ?? key) : key;
      const group = groups.get(label) ?? [];
      group.push(source);
      groups.set(label, group);
    }

    for (const [label, sources] of groups) {
      const section = table.createEl("tbody");
      section.createEl("tr").createEl("th", { text: label, attr: { colspan: "9", scope: "rowgroup" } });
      for (const source of sources) renderRow(section, source);
    }
  };
  new Setting(container).setName("Dictionary table")
    .setDesc("Use Search order to move dictionaries up or down. New lookups follow that order.")
    .addDropdown((dropdown) => dropdown
      .addOptions({ ...fields }).setValue("order").onChange((value) => render(value as Group)));
  new Setting(container).setName("Dictionaries")
    .addButton((button) => button.setButtonText("Add local MDX").onClick(async () => {
      await addSource(plugin, "local");
      refresh();
    }))
    .addButton((button) => button.setButtonText("Add web dictionary").onClick(async () => {
      await addSource(plugin, "web");
      refresh();
    }));
  grouping.addClass("youglish-dictionary-table-wrap");
  container.appendChild(grouping);
  render("order");
}

function renderYouGlishRow(row: HTMLElement, plugin: OblishPlugin): void {
  row.createEl("th", { text: "YouGlish", attr: { scope: "row" } });
  row.createEl("td", { text: "Web / iframe" });
  row.createEl("td", { text: "youglish.com" });
  row.createEl("td", { text: "Query language" });
  row.createEl("td", { text: "All devices" });
  const enabled = row.createEl("td").createEl("label", { text: " Enabled" });
  const checkbox = enabled.createEl("input", { attr: { type: "checkbox" } });
  enabled.prepend(checkbox);
  checkbox.checked = plugin.settings.showYouGlish;
  checkbox.addEventListener("change", () => void plugin.updateSettings({ showYouGlish: checkbox.checked }));
  addExpansionSelect(row, "YouGlish", plugin.settings.youGlishExpanded ? "expanded" : "collapsed",
    (value) => plugin.updateSettings({ youGlishExpanded: value === "expanded" }), false);
  row.createEl("td");
}

async function addSource(plugin: OblishPlugin, kind: DictionarySource["kind"]): Promise<void> {
  await plugin.updateSettings({ dictionaries: [...plugin.settings.dictionaries, {
    id: crypto.randomUUID(), name: "", location: "", language: "", device: "",
    inUse: false, kind, format: kind === "local" ? "mdx" : "iframe",
  }] });
}

function renderSource(
  row: HTMLElement, plugin: OblishPlugin, source: DictionarySource,
  refresh: () => void, refreshSettings: () => void,
): void {
  const update = (changes: Partial<DictionarySource>) => plugin.updateSettings({
    dictionaries: plugin.settings.dictionaries.map((item) => item.id === source.id ? { ...item, ...changes } : item),
  });
  const textInput = (label: string, value: string, placeholder: string, change: (value: string) => Promise<void>) => {
    const input = row.createEl("td").createEl("input", { attr: {
      type: "text", "aria-label": label, placeholder,
    } });
    input.value = value;
    input.addEventListener("input", () => void change(input.value));
  };
  textInput("Name", source.name, "Dictionary name", (name) => update({ name }));
  row.createEl("td", { text: source.kind === "local" ? "Local / MDX" : "Web / iframe" });
  textInput("Location", source.location, source.kind === "local"
    ? (Platform.isDesktopApp ? "MDX file or folder" : "Vault-relative MDX file or folder")
    : "HTTPS page or search URL",
    (location) => update({ location }));
  const language = row.createEl("td").createEl("select", { attr: { "aria-label": "Language" } });
  language.createEl("option", { value: "", text: "All languages" });
  for (const [value, text] of Object.entries(plugin.dictionaryLanguages)) {
    language.createEl("option", { value, text });
  }
  language.value = source.language;
  language.addEventListener("change", asyncUi(async () => {
    await update({ language: language.value });
    refresh();
  }));
  textInput("Device group", source.device, "All devices", (device) => update({ device: device.trim() }));
  const inUse = row.createEl("td").createEl("input", { attr: { type: "checkbox", "aria-label": "In use" } });
  inUse.checked = source.inUse;
  inUse.addEventListener("change", asyncUi(async () => {
    await update({ inUse: inUse.checked });
    refresh();
  }));
  const expansion = addExpansionSelect(row, source.name || "dictionary", source.resultExpansion ?? "auto",
    (resultExpansion) => update({ resultExpansion }));
  expansion.disabled = Platform.isDesktopApp && source.kind === "web" && source.openMode === "webviewer";
  const actions = row.createEl("td");
  if (source.kind === "web") {
    const mode = actions.createEl("select", { attr: {
      "aria-label": `Open mode for ${source.name || "web dictionary"}`,
      title: "Choose how this dictionary opens when you look up a word.",
    } });
    mode.createEl("option", { value: "iframe", text: "Iframe" });
    mode.createEl("option", { value: "webviewer", text: "Obsidian tab (desktop)" });
    mode.createEl("option", { value: "browser", text: "Browser (auto-open)" });
    mode.value = source.openMode ?? "iframe";
    mode.addEventListener("change", () => {
      const openMode = readOpenMode(mode.value);
      expansion.disabled = Platform.isDesktopApp && openMode === "webviewer";
      void update({ openMode });
    });
  }
  if (source.kind === "local") {
    actions.createEl("button", { text: "Device paths", attr: { type: "button" } }).addEventListener("click", () => {
      new DevicePathsModal(plugin.app, plugin.deviceProfile, source.devicePaths ?? {}, async (devicePaths) => {
        await update({ devicePaths });
        refresh();
      }).open();
    });
  }
  if (source.device && !sourceLocation(source, plugin.deviceProfile)) {
    actions.createEl("button", { text: `Switch to ${source.device}`, attr: { type: "button" } })
      .addEventListener("click", () => {
        plugin.setDeviceProfile(source.device);
        refreshSettings();
      });
  }
  actions.createEl("button", { text: "Remove", attr: { type: "button" } }).addEventListener("click", asyncUi(async () => {
    const order = dictionaryOrder(plugin.settings.dictionaries, plugin.settings.youGlishPosition)
      .filter((item) => item === "youglish" || item.id !== source.id);
    const dictionaries = order.filter((item) => item !== "youglish");
    const position = order.indexOf("youglish");
    await plugin.updateSettings({ dictionaries, youGlishPosition: position < dictionaries.length ? position : undefined });
    refresh();
  }));
}

class DevicePathsModal extends Modal {
  constructor(app: App, private device: string, private paths: Record<string, string>,
    private save: (paths: Record<string, string>) => Promise<void>) { super(app); }

  onOpen(): void {
    this.setTitle("Dictionary paths by device");
    const table = this.contentEl.createDiv();
    const edits: { device: HTMLInputElement; path: HTMLInputElement }[] = [];
    const addRow = (device: string, path: string) => {
      const row = table.createDiv({ cls: "youglish-dictionary-actions" });
      const fields = {
        device: row.createEl("input", { attr: { placeholder: "Device profile", "aria-label": "Device profile" } }),
        path: row.createEl("input", { attr: { placeholder: "File or folder", "aria-label": "File or folder" } }),
      };
      fields.device.value = device;
      fields.path.value = path;
      edits.push(fields);
      row.createEl("button", { text: "Remove" }).addEventListener("click", () => {
        edits.splice(edits.indexOf(fields), 1);
        row.remove();
      });
    };
    for (const [device, path] of Object.entries(this.paths)) addRow(device, path);
    const actions = this.contentEl.createDiv({ cls: "youglish-dictionary-actions" });
    actions.createEl("button", { text: "Add current device" }).addEventListener("click", () => {
      const current = edits.find((row) => row.device.value.trim().toLowerCase() === this.device.toLowerCase());
      if (current) current.path.focus();
      else addRow(this.device, "");
    });
    actions.createEl("button", { text: "Add another device" }).addEventListener("click", () => addRow("", ""));
    const status = this.contentEl.createEl("p", { attr: { role: "status" } });
    const save = actions.createEl("button", { text: "Save device paths" });
    save.addEventListener("click", asyncUi(async () => {
      const entries = edits.map((row) => [row.device.value.trim(), row.path.value.trim()] as const)
        .filter(([device, path]) => device || path);
      if (entries.some(([device, path]) => !device || !path)) {
        status.textContent = "Enter both a device profile and a path for each row.";
        return;
      }
      if (new Set(entries.map(([device]) => device.toLowerCase())).size !== entries.length) {
        status.textContent = "Use one path per device profile.";
        return;
      }
      save.disabled = true;
      try {
        await this.save(Object.fromEntries(entries));
        this.close();
      } finally {
        save.disabled = false;
      }
    }));
  }
}
import { isRecord } from "./jsonValues";
