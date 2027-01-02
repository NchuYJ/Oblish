import { relativePath, sourceLocation } from "./dictionaryPaths";
export { sourceLocation, sourceMatches } from "./dictionaryPaths";
import { displayFolderSettings, localPathInput, VaultPathPicker } from "./dictionaryFolderSettings";
import { asyncUi, withIcon } from "./ui";
import { isRecord } from "./jsonValues";
import { App, Modal, Platform, Setting } from "obsidian";
import type VocabLabPlugin from "./main";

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
  useFolder?: boolean;
  devicePaths?: Record<string, string>;
  openMode?: WebOpenMode;
  resultExpansion?: ResultExpansion;
}

export function dictionaryOrder(sources: DictionarySource[], youGlishPosition?: number): (DictionarySource | "youglish")[] {
  const ordered: (DictionarySource | "youglish")[] = [...sources];
  ordered.splice(youGlishPosition ?? ordered.length, 0, "youglish");
  return ordered;
}

function saveOrder(plugin: VocabLabPlugin, order: ReturnType<typeof dictionaryOrder>) {
  const dictionaries = order.filter((item) => item !== "youglish");
  const position = order.indexOf("youglish");
  return plugin.updateSettings({ dictionaries, youGlishPosition: position < dictionaries.length ? position : undefined });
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
    useFolder: source.kind === "local" && source.useFolder === true ? true : undefined,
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

function fieldLabel(parent: HTMLElement, text: string) {
  const label = parent.createEl("label", { cls: "vl-source-field" });
  label.createSpan({ text });
  return label;
}

function addExpansionSelect(
  row: HTMLElement, name: string, value: ResultExpansion, change: (value: ResultExpansion) => Promise<void>,
  allowAutomatic = true,
): HTMLSelectElement {
  const select = fieldLabel(row, "Default expansion").createEl("select", { attr: { "aria-label": `Default expansion for ${name}` } });
  if (allowAutomatic) select.createEl("option", { value: "auto", text: "Automatic" });
  select.createEl("option", { value: "expanded", text: "Expanded" });
  select.createEl("option", { value: "collapsed", text: "Collapsed" });
  select.value = value;
  select.addEventListener("change", () => void change(readResultExpansion(select.value)));
  return select;
}

export function displayDictionarySettings(container: HTMLElement, plugin: VocabLabPlugin, refresh: () => void): void {
  const clearChecks = displayFolderSettings(container, plugin, () => render());
  new Setting(container).setName("Device profile")
    .setDesc(`Detected ${plugin.detectedDevice}. Optional alias for this device.`)
    .addText((input) => input.setPlaceholder(plugin.detectedDevice).setValue(plugin.deviceOverride)
      .onChange((value) => { plugin.setDeviceProfile(value.trim()); render(); }));

  const fields = {
    order: "Search order", language: "Language", kind: "Type", format: "Format", inUse: "In use", device: "Device",
  } as const;
  type Group = keyof typeof fields;
  const panel = container.createDiv({ cls: "vl-sources" });
  const toolbar = panel.createDiv({ cls: "vl-source-tools" });
  const group = toolbar.createEl("select", { attr: { "aria-label": "Group dictionaries by" } });
  for (const [value, text] of Object.entries(fields)) group.createEl("option", { value, text });
  group.onchange = () => render();
  const open = new Set<string>();
  for (const kind of ["local", "web"] as const) {
    const local = kind === "local";
    const add = withIcon(toolbar.createEl("button", {
      text: local ? "Add local MDX" : "Add web dictionary", type: "button",
    }), "plus");
    add.onclick = asyncUi(async () => {
      const id = crypto.randomUUID();
      await addSource(plugin, kind, id);
      open.add(id);
      render();
      const input = list.querySelector<HTMLInputElement>(`[data-source="${id}"] input[aria-label="Name"]`);
      input?.focus();
      input?.scrollIntoView({ block: "nearest" });
    });
  }
  const hint = panel.createEl("small", { cls: "vl-source-hint setting-item-description" });
  const list = panel.createDiv({ cls: "vl-source-list" });
  list.addEventListener("input", clearChecks);
  const languageLabel = (key: string) =>
    Object.entries(plugin.dictionaryLanguages).find(([id]) => id === key)?.[1] ?? (key || "All languages");
  const render = (focus?: { index: number; direction: -1 | 1 }) => {
    const field = group.value as Group;
    clearChecks();
    list.empty();
    hint.setText(field === "order"
      ? "Select a name to edit. Use the arrows to change lookup order."
      : "Select a name to edit. Switch to Search order to reorder dictionaries.");
    const order = dictionaryOrder(plugin.settings.dictionaries, plugin.settings.youGlishPosition);
    const renderRow = (source: DictionarySource | "youglish") => {
      const id = source === "youglish" ? "youglish" : source.id;
      const current = () => plugin.settings.dictionaries.find((item) => item.id === id);
      const row = list.createDiv({ cls: "vl-source", attr: { "data-source": id } });
      const bar = row.createDiv({ cls: "vl-source-bar" });
      const index = order.indexOf(source);
      bar.createSpan({ cls: "vl-source-rank", text: String(index + 1) });
      const toggle = bar.createEl("button", { cls: "vl-source-toggle", type: "button" });
      withIcon(toggle, "chevron-right");
      const summary = toggle.createSpan({ cls: "vl-source-summary" });
      const title = summary.createEl("strong");
      const meta = summary.createEl("small");
      const describe = () => {
        const item = current();
        title.setText(item ? item.name.trim() || item.location.trim() || "Unnamed dictionary" : "YouGlish");
        meta.setText(item ? [item.kind === "local" ? "Local MDX" : "Web", languageLabel(item.language), item.device]
          .filter(Boolean).join(" · ") : "Web · Query language");
        toggle.title = item ? sourceLocation(item, plugin.dictionaryDevice) || title.textContent : "youglish.com";
        check.setAttribute("aria-label", `In use · ${title.textContent}`);
        bar.querySelectorAll<HTMLButtonElement>(".vl-source-order button").forEach((button, i) => {
          button.title = `Move ${title.textContent} ${i === 0 ? "up" : "down"}`;
          button.setAttribute("aria-label", button.title);
        });
      };
      const enabled = bar.createEl("label", { cls: "vl-source-enabled" });
      const check = enabled.createEl("input", { type: "checkbox" });
      enabled.createSpan({ text: "In use" });
      check.checked = source === "youglish" ? plugin.settings.showYouGlish : source.inUse;
      check.onchange = asyncUi(async () => {
        if (source === "youglish") await plugin.updateSettings({ showYouGlish: check.checked });
        else await updateSource(plugin, id, { inUse: check.checked });
        if (field === "inUse") render();
      });
      if (field === "order") {
        const controls = bar.createDiv({ cls: "vl-source-order" });
        const addMoveButton = (direction: -1 | 1) => {
          const target = index + direction;
          const button = withIcon(controls.createEl("button", { type: "button" }), direction === -1 ? "arrow-up" : "arrow-down");
          button.disabled = target < 0 || target >= order.length;
          button.addEventListener("click", () => {
            // Use current settings so a move cannot undo edits made since the last render.
            const next = dictionaryOrder(plugin.settings.dictionaries, plugin.settings.youGlishPosition);
            const neighbor = next[target];
            const moving = next[index];
            if (!neighbor || !moving) return;
            next[index] = neighbor;
            next[target] = moving;
            void saveOrder(plugin, next);
            render({ index: target, direction });
          });
          return button;
        };
        const up = addMoveButton(-1);
        const down = addMoveButton(1);
        if (focus?.index === index) {
          const button = focus.direction === -1 ? up : down;
          (button.disabled ? (button === up ? down : up) : button).focus({ preventScroll: true });
        }
      }
      describe();
      const editor = row.createDiv({ cls: "vl-source-editor" });
      editor.id = crypto.randomUUID();
      toggle.setAttribute("aria-controls", editor.id);
      const showEditor = () => {
        editor.hidden = !open.has(id);
        toggle.setAttribute("aria-expanded", String(!editor.hidden));
        editor.empty();
        if (editor.hidden) return;
        if (source === "youglish") {
          addExpansionSelect(editor, "YouGlish", plugin.settings.youGlishExpanded ? "expanded" : "collapsed",
            (value) => plugin.updateSettings({ youGlishExpanded: value === "expanded" }), false);
        } else {
          renderSource(editor, plugin, current() ?? source, () => render(), refresh, describe);
        }
      };
      showEditor();
      toggle.onclick = () => {
        if (open.has(id)) {
          open.delete(id);
          if (field === "device" && source !== "youglish" && current()?.device !== source.device) {
            render();
            return;
          }
        }
        else open.add(id);
        showEditor();
      };
    };

    if (field === "order") {
      for (const source of order) renderRow(source);
      return;
    }

    renderRow("youglish");
    const groups = new Map<string, DictionarySource[]>();
    for (const source of plugin.settings.dictionaries) {
      const key = String(source[field] || (field === "device" ? "All devices" : "All languages"));
      const label = field === "inUse" ? (source.inUse ? "In use" : "Disabled")
        : field === "language" ? languageLabel(key) : key;
      const entries = groups.get(label) ?? [];
      entries.push(source);
      groups.set(label, entries);
    }

    for (const [label, sources] of groups) {
      list.createDiv({ cls: "vl-source-group", text: `${label} · ${sources.length}` });
      for (const source of sources) renderRow(source);
    }
  };
  render();
}

function updateSource(plugin: VocabLabPlugin, id: string, changes: Partial<DictionarySource>) {
  return plugin.updateSettings({
    dictionaries: plugin.settings.dictionaries.map((item) => item.id === id ? { ...item, ...changes } : item),
  });
}

async function addSource(plugin: VocabLabPlugin, kind: DictionarySource["kind"], id: string): Promise<void> {
  await plugin.updateSettings({ dictionaries: [...plugin.settings.dictionaries, {
    id, name: "", location: "", language: "", device: "",
    useFolder: kind === "local" || undefined, inUse: false, kind, format: kind === "local" ? "mdx" : "iframe",
  }] });
}

function renderSource(
  row: HTMLElement, plugin: VocabLabPlugin, source: DictionarySource,
  refresh: () => void, refreshSettings: () => void, describe: () => void,
): void {
  const update = (changes: Partial<DictionarySource>) => {
    const saved = updateSource(plugin, source.id, changes);
    describe();
    return saved;
  };
  const textInput = (label: string, value: string, placeholder: string, change: (value: string) => Promise<void>) => {
    const field = fieldLabel(row, label);
    if (label === "Search URL") field.addClass("vl-source-wide");
    const input = field.createEl("input", { attr: {
      type: "text", "aria-label": label, placeholder,
    } });
    input.value = value;
    input.addEventListener("input", () => void change(input.value));
    return input;
  };
  textInput("Name", source.name, "Dictionary name", (name) => update({ name }));
  const language = fieldLabel(row, "Language").createEl("select", { attr: { "aria-label": "Language" } });
  language.createEl("option", { value: "", text: "All languages" });
  for (const [value, text] of Object.entries(plugin.dictionaryLanguages)) {
    language.createEl("option", { value, text });
  }
  language.value = source.language;
  language.addEventListener("change", asyncUi(async () => {
    await update({ language: language.value });
    refresh();
  }));
  const showPath = source.kind === "local"
    ? localPathInput(row.createDiv("vl-source-wide"), plugin, source, update, refresh) : undefined;
  if (source.kind === "web") textInput("Search URL", source.location, "HTTPS page or search URL", (location) => update({ location }));
  const device = textInput("Device group", source.device, "All devices", (value) => update({ device: value.trim() }));
  const expansion = addExpansionSelect(row, source.name || "dictionary", source.resultExpansion ?? "auto",
    (resultExpansion) => update({ resultExpansion }));
  expansion.disabled = Platform.isDesktopApp && source.kind === "web" && source.openMode === "webviewer";
  if (source.kind === "web") {
    const mode = fieldLabel(row, "Open in").createEl("select", { attr: {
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
  const actions = row.createDiv("vl-source-actions");
  if (source.kind === "local") {
    actions.createEl("button", { text: "Device paths", attr: { type: "button" } }).addEventListener("click", () => {
      new DevicePathsModal(plugin.app, plugin.deviceProfile, source.devicePaths ?? {}, async (devicePaths) => {
        await update({ devicePaths });
        refresh();
      }).open();
    });
  }
  const switchDevice = actions.createEl("button", { type: "button" });
  switchDevice.onclick = () => {
    plugin.setDeviceProfile(device.value.trim());
    refreshSettings();
  };
  const showDevice = () => {
    const name = device.value.trim();
    switchDevice.hidden = !name || name.toLowerCase() === plugin.deviceProfile.toLowerCase() ||
      Boolean(sourceLocation({ ...source, device: name }, plugin.dictionaryDevice));
    switchDevice.setText(`Switch to ${name}`);
  };
  showDevice();
  device.oninput = () => { showDevice(); showPath?.(); };
  const remove = actions.createEl("button", { text: "Remove", cls: "vl-source-remove", type: "button" });
  const confirm = row.createDiv("vl-source-confirm");
  confirm.hidden = true;
  remove.onclick = () => {
    confirm.hidden = false;
    confirm.empty();
    confirm.createSpan({ text: "Remove this dictionary from settings? Files will be kept." });
    const cancel = confirm.createEl("button", { text: "Cancel", type: "button" });
    cancel.onclick = () => { confirm.hidden = true; remove.focus(); };
    cancel.focus();
    confirm.createEl("button", { text: "Remove dictionary", cls: "mod-warning", type: "button" }).onclick = asyncUi(removeSource);
  };
  async function removeSource() {
    const order = dictionaryOrder(plugin.settings.dictionaries, plugin.settings.youGlishPosition)
      .filter((item) => item === "youglish" || item.id !== source.id);
    await saveOrder(plugin, order);
    refresh();
  }
}

class DevicePathsModal extends Modal {
  constructor(app: App, private device: string, private paths: Record<string, string>,
    private save: (paths: Record<string, string>) => Promise<void>) { super(app); }

  onOpen(): void {
    this.setTitle("Dictionary paths by device");
    this.contentEl.addClass("vl-dialog");
    this.contentEl.createDiv({ cls: "setting-item-description", text: "Use a vault path on mobile. Remove an override to use the dictionary folder." });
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
      row.createEl("button", { text: "Browse vault" }).onclick = () => {
        new VaultPathPicker(this.app, false, (value) => { fields.path.value = value; }).open();
      };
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
      if (!Platform.isDesktopApp && entries.some(([name, path]) =>
        name.toLowerCase() === this.device.toLowerCase() && !relativePath(path))) {
        status.textContent = "Choose a path inside this vault for the current device.";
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
