import { App, FuzzySuggestModal, Setting, TFolder } from 'obsidian';
import type { DictionarySource } from './dictionarySettings';
import type VocabLabPlugin from './main';
import { asyncUi } from './ui';
import { deviceFolder, FOLDER_KEY, folderPath, relativePath, sourceLocation } from './dictionaryPaths';
import { dictionaryFiles, fileName, isCompanion, MOBILE_FILE_LIMIT } from './localDictionaryFiles';

export class VaultPathPicker extends FuzzySuggestModal<string> {
	constructor(
		app: App,
		private foldersOnly: boolean,
		private choose: (path: string) => void,
	) {
		super(app);
		this.setPlaceholder(
			foldersOnly ? 'Choose a folder in this vault' : 'Choose an MDX file or folder in this vault',
		);
	}
	getItems() {
		const items = this.app.vault
			.getAllLoadedFiles()
			.filter(
				(item) =>
					item.path !== '/' &&
					(item instanceof TFolder || (!this.foldersOnly && /\.mdx$/i.test(item.path))),
			);
		return ['.', ...items.map((item) => item.path)];
	}
	getItemText(path: string) {
		return path === '.' ? 'Vault root' : path;
	}
	onChooseItem(path: string) {
		this.choose(path);
	}
}

export function displayFolderSettings(container: HTMLElement, plugin: VocabLabPlugin, refresh: () => void) {
	const platform = plugin.dictionaryPlatform;
	const mobile = platform === 'mobile';
	new Setting(container)
		.setName('Dictionary folder on this device')
		.setDesc(
			mobile
				? 'Choose a folder inside this vault. Copy the dictionaries to your phone or tablet using the same subfolder names. Each MDX or MDD must be 128 MiB or smaller.'
				: 'Enter an absolute path or choose a vault folder. This folder stays on this device. Use relative names in the shared list.',
		);
	const panel = container.createDiv({ cls: 'vl-dictionary-folder' });
	const input = panel.createEl('input', {
		attr: { type: 'text', 'aria-label': 'Dictionary folder on this device', placeholder: 'Dictionaries' },
	});
	input.value = plugin.dictionaryFolder;
	const actions = panel.createDiv({ cls: 'youglish-dictionary-actions' });
	const status = panel.createDiv({ cls: 'setting-item-description', attr: { role: 'status' } });
	const browse = actions.createEl('button', { text: 'Browse vault', type: 'button' });
	const save = actions.createEl('button', { text: 'Save folder', cls: 'mod-cta', type: 'button' });
	const reset = actions.createEl('button', { text: 'Reset', type: 'button' });
	const check = actions.createEl('button', { text: 'Check paths', type: 'button' });
	const changed = () => {
		status.empty();
		save.disabled = input.value === plugin.dictionaryFolder;
		check.disabled = !save.disabled;
		if (!save.disabled) status.setText('Save the folder to apply it on this device.');
	};
	changed();
	input.oninput = changed;
	browse.onclick = () =>
		new VaultPathPicker(plugin.app, true, (path) => {
			input.value = path;
			changed();
		}).open();
	const apply = (value: string | null) => {
		const folder =
			value === null
				? deviceFolder(null, plugin.settings.desktopDictionaryFolder, platform)
				: folderPath(value, platform);
		if (!folder || /\.(?:mdx|mdd)$/i.test(folder)) {
			status.setText(
				mobile
					? 'Choose a vault folder, for example Dictionaries. External paths and URLs are unavailable on mobile.'
					: 'Enter a folder on this computer or a vault folder. Use . for the vault root.',
			);
			return;
		}
		plugin.app.saveLocalStorage(FOLDER_KEY, value === null ? null : folder);
		plugin.dictionaryFolder = input.value = folder;
		changed();
		refresh();
		check.click();
	};
	save.onclick = () => apply(input.value);
	reset.onclick = () => apply(null);
	check.onclick = asyncUi(async () => {
		status.empty();
		const result = status.createDiv();
		const sources = plugin.settings.dictionaries.filter((s) => s.kind === 'local');
		if (!sources.length) result.setText('Add a local MDX dictionary first.');
		const device = plugin.dictionaryDevice;
		for (const source of sources) {
			if (!result.isConnected) return;
			const location = sourceLocation(source, device);
			const item = result.createDiv({ cls: 'vl-path-check' });
			item.createEl('strong', { text: source.name || source.location || 'Unnamed dictionary' });
			item.createEl('code', { text: location || 'No path on this device' });
			try {
				if (!location)
					throw new Error(
						source.device && source.device.toLowerCase() !== device.profile.toLowerCase()
							? `Restricted to ${source.device}.`
							: 'Enter a relative name or choose Direct path.',
					);
				const files = await dictionaryFiles(plugin.app.vault, location);
				const first = files.files[0];
				if (!first) continue;
				const resources = await files.companions(first);
				const archives = resources.filter((file) =>
					files.files.some((mdx) => isCompanion(mdx, file)),
				);
				item.createDiv({
					text: `Found ${files.files.length} MDX · ${archives.length} MDD${source.inUse ? '' : ' · Disabled'}`,
				});
				for (const file of [...files.files, ...archives]) {
					if ((await files.size(file)) > MOBILE_FILE_LIMIT)
						item.createDiv({
							cls: 'vl-path-warning',
							text: `${fileName(file)} exceeds 128 MiB. ${/\.mdx$/i.test(file) ? 'Definitions' : 'Resources in this archive'} unavailable on mobile.`,
						});
				}
			} catch (error) {
				item.createDiv({
					cls: 'vl-path-warning',
					text: error instanceof Error ? error.message : String(error),
				});
			}
		}
	});
	return () => {
		if (save.disabled) status.empty();
	};
}

export function localPathInput(
	cell: HTMLElement,
	plugin: VocabLabPlugin,
	source: DictionarySource,
	update: (changes: Partial<DictionarySource>) => Promise<void>,
	refresh: () => void,
) {
	cell.addClass('vl-local-path');
	const base = cell.createEl('label', { cls: 'vl-source-field' });
	base.createSpan({ text: 'Path type' });
	const mode = base.createEl('select', { attr: { 'aria-label': 'Path type' } });
	mode.createEl('option', { value: 'folder', text: 'Dictionary folder' });
	mode.createEl('option', { value: 'direct', text: 'Direct path' });
	mode.value = source.useFolder ? 'folder' : 'direct';
	const location = cell.createEl('label', { cls: 'vl-source-field' });
	location.createSpan({ text: 'MDX file or folder' });
	const input = location.createEl('input', {
		attr: {
			type: 'text',
			'aria-label': 'Location',
			placeholder: source.useFolder ? 'Oxford or Oxford/main.mdx' : 'MDX file or folder',
		},
	});
	input.value = source.location;
	const preview = cell.createEl('small');
	const showPath = () => {
		const invalidInput =
			input.value.trim() &&
			(source.useFolder || plugin.dictionaryPlatform === 'mobile') &&
			!relativePath(input.value);
		if (invalidInput) {
			preview.setText(
				source.useFolder
					? 'Use a relative name inside the dictionary folder.'
					: 'Use a path inside this vault.',
			);
			return false;
		}
		const latest = plugin.settings.dictionaries.find((item) => item.id === source.id) ?? source;
		const path = sourceLocation({ ...latest, location: input.value }, plugin.dictionaryDevice);
		const invalid = path && plugin.dictionaryPlatform === 'mobile' && !relativePath(path);
		preview.setText(
			invalid
				? 'Use a vault path in Device paths.'
				: path ? `On this device · ${path}` : (source.useFolder ? 'Enter a relative name.' : 'No path on this device.'),
		);
		return true;
	};
	showPath();
	input.oninput = showPath;
	input.onchange = () => {
		if (showPath()) void update({ location: input.value.trim() });
		else {
			input.value = plugin.settings.dictionaries.find((item) => item.id === source.id)?.location ?? '';
			preview.setText('Invalid path. The previous location was kept.');
		}
	};
	mode.onchange = asyncUi(async () => {
		await update({ useFolder: mode.value === 'folder' });
		refresh();
	});
	if (
		plugin.dictionaryPlatform === 'mobile' ||
		!source.useFolder ||
		relativePath(plugin.dictionaryFolder)
	) {
		cell.createEl('button', { text: 'Browse vault', type: 'button' }).onclick = () => {
			new VaultPathPicker(
				plugin.app,
				false,
				asyncUi(async (path) => {
					const root = plugin.dictionaryFolder;
					if (source.useFolder && root !== '.' && path !== root && !path.startsWith(root + '/')) {
						preview.setText(
							'Choose a path inside the dictionary folder or switch to Direct path.',
						);
						return;
					}
					await update({
						location:
							!source.useFolder || root === '.'
								? path
								: path === root
									? '.'
									: path.slice(root.length + 1),
					});
					refresh();
				}),
			).open();
		};
	}
	return showPath;
}
