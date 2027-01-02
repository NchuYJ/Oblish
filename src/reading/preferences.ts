import { Setting } from 'obsidian';
import type Plugin from '../main';
import { languageCode } from '../study/languages';

export const columns = ['Word', 'Meaning', 'Example', 'Notes', 'Pronunciation', 'Voice notes', 'Tags', 'Source', 'Language', 'Plural'] as const;
export type WordColumn = typeof columns[number];
export type LanguageColumns = Record<string, WordColumn[]>;
export const defaultPopupFields: WordColumn[] = ['Word', 'Meaning', 'Pronunciation', 'Voice notes'];
export function readPopupFields(value: unknown): WordColumn[] {
	return Array.isArray(value) ? columns.filter(field => field === 'Word' || value.includes(field)) : [...defaultPopupFields];
}
export interface TableLayout {
	width: number;
	wrap: 'wrap' | 'nowrap';
	align: 'start' | 'center' | 'end';
	position: 'start' | 'center' | 'end';
	lines: number;
}
const alignment = (value: unknown) => value === 'center' || value === 'end' ? value : 'start';
export function readLayout(value?: Partial<TableLayout>): TableLayout {
	const bounded = (v: number | undefined, min: number, max: number, fallback: number) =>
		typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : fallback;
	return {
		width: bounded(value?.width, 40, 100, 100), lines: bounded(value?.lines, 1, 8, 3),
		wrap: value?.wrap === 'nowrap' ? 'nowrap' : 'wrap',
		align: alignment(value?.align), position: alignment(value?.position),
	};
}
export interface PopupAppearance { width: number; fontSize: number; padding: number; radius: number; background: string; }
export const defaultPopup: PopupAppearance = { width: 360, fontSize: 14, padding: 10, radius: 8, background: '' };
export const defaultColumns = (language: string): WordColumn[] => [
	'Word', 'Meaning', 'Notes', 'Pronunciation', 'Voice notes', ...(language === 'german' ? ['Plural' as const] : []),
];
export function readColumns(value: unknown): LanguageColumns {
	const result: LanguageColumns = {};
	if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
	for (const [language, list] of Object.entries(value)) {
		if (!/^[a-z]{2,16}$/.test(language) || !Array.isArray(list)) continue;
		result[language] = columns.filter(column => column === 'Word' || list.includes(column));
	}
	return result;
}
export const visibleColumns = (preferences: LanguageColumns | undefined, language: string): WordColumn[] => {
	const normalized = languageCode(language) ?? language;
	return preferences?.[normalized] ?? preferences?.[language] ?? defaultColumns(normalized);
};
export function readPopup(value: unknown): PopupAppearance {
	const input = value && typeof value === 'object' ? value as Partial<PopupAppearance> : {};
	const number = (key: 'width' | 'fontSize' | 'padding' | 'radius', min: number, max: number) => {
		const n = input[key]; return typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.max(min, Math.min(max, n))) : defaultPopup[key];
	};
	return { width: number('width', 220, 640), fontSize: number('fontSize', 10, 24), padding: number('padding', 4, 24), radius: number('radius', 0, 24),
		background: typeof input.background === 'string' && /^#[\da-f]{6}$/i.test(input.background) ? input.background : '' };
}
export function stylePopup(el: HTMLElement, value: PopupAppearance | undefined) {
	const appearance = readPopup(value);
	el.setCssProps({
		'--vl-pop-width': `${appearance.width}px`, '--vl-pop-fontSize': `${appearance.fontSize}px`,
		'--vl-pop-padding': `${appearance.padding}px`, '--vl-pop-radius': `${appearance.radius}px`,
		'--vl-pop-background': appearance.background || 'var(--background-primary)',
	});
}

export function displayTableLayout(el: HTMLElement, plugin: Plugin) {
	const update = (patch: Partial<TableLayout>) =>
		plugin.updateSettings({ wordTableLayout: { ...plugin.settings.wordTableLayout, ...patch } });
	const layout = plugin.settings.wordTableLayout;
	new Setting(el).setName('Table width in notes (%)')
		.addSlider(slider => slider.setLimits(40, 100, 1).setValue(layout.width)
			.onChange(width => update({ width })));
	for (const [key, name] of [['position', 'Table position'], ['align', 'Cell text alignment']] as const) {
		new Setting(el).setName(name).addDropdown(dropdown => dropdown
			.addOptions({ start: 'Start', center: 'Center', end: 'End' }).setValue(layout[key])
			.onChange(value => update({ [key]: alignment(value) })));
	}
	const wrap = new Setting(el).setName('Wrap text in notes');
	const lines = new Setting(el).setName('Preview lines per cell')
		.addSlider(slider => slider.setLimits(1, 8, 1).setValue(layout.lines)
			.onChange(lines => update({ lines })));
	lines.settingEl.hidden = layout.wrap === 'nowrap';
	wrap.addToggle(toggle => toggle.setValue(layout.wrap === 'wrap').onChange(enabled => {
		lines.settingEl.hidden = !enabled;
		return update({ wrap: enabled ? 'wrap' : 'nowrap' });
	}));
}

export function displayReadingPreferences(el: HTMLElement, plugin: Plugin, languages: Record<string, string>) {
	let language = plugin.settings.language;
	new Setting(el).setName('Default word list format').setDesc('Choose a language, then select its visible columns.')
		.addDropdown(dropdown => dropdown.addOptions(languages).setValue(language).onChange(value => { language = value as typeof language; draw(); }));
	const choices = el.createDiv('vl-column-preferences');
	const draw = () => {
		choices.empty();
		for (const column of columns) {
			new Setting(choices).setName(column).addToggle(toggle => toggle.setValue(visibleColumns(plugin.settings.wordListColumns, language).includes(column))
				.setDisabled(column === 'Word').onChange(async enabled => {
					const selected = new Set(visibleColumns(plugin.settings.wordListColumns, language));
					if (enabled) selected.add(column); else selected.delete(column);
					await plugin.updateSettings({ wordListColumns: { ...plugin.settings.wordListColumns, [language]: columns.filter(item => selected.has(item)) } });
				}));
		}
	};
	draw();
	new Setting(el).setName('Word popup content').setHeading();
	const fields = el.createDiv('vl-column-preferences');
	for (const field of columns) {
		if (field === 'Word') continue;
		new Setting(fields).setName(field).addToggle(toggle => toggle
			.setValue(plugin.settings.wordPopupFields.includes(field)).onChange(async enabled => {
				const next = new Set(plugin.settings.wordPopupFields);
				if (enabled) next.add(field); else next.delete(field);
				await plugin.updateSettings({ wordPopupFields: columns.filter(column => next.has(column)) });
			}));
	}
	new Setting(el).setName('Word popup appearance').setHeading();
	for (const [key, title, min, max] of [
		['width', 'Popup width', 220, 640], ['fontSize', 'Popup font size', 10, 24], ['padding', 'Popup padding', 4, 24], ['radius', 'Popup corner radius', 0, 24],
	] as const) new Setting(el).setName(title + ' (px)').addSlider(slider => slider.setLimits(min, max, 1).setValue(plugin.settings.wordPopup[key])
		.onChange(async value => plugin.updateSettings({ wordPopup: { ...plugin.settings.wordPopup, [key]: value } })));
	new Setting(el).setName('Popup background').setDesc('#RRGGBB or blank for the theme.').addText(text => text.setValue(plugin.settings.wordPopup.background)
		.onChange(async value => { if (!value || /^#[\da-f]{6}$/i.test(value)) await plugin.updateSettings({ wordPopup: { ...plugin.settings.wordPopup, background: value } }); }));
}
