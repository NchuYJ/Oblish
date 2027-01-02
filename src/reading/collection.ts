import { parseTags } from '../vocabulary';
import { field } from '../ui';
import { button, line } from '../study/session';
import { languageTitle } from '../study/languages';
import { select } from '../study/setup';
import { bookWord } from '../study/core';
import { footer, parseBook, setListTags, tidy, type Card } from './format';
import type { ListDescriptor, NoteEdit } from './store';
import { languages } from './transferDialog';

export type Entry = Card & { list?: ListDescriptor; duplicate?: number };
export type Filters = { query: string; language: string; tag: string; page: number; folder: string; note: string };
export const tagLabel = (tags: string[]) => tags.map(tag => `#${tag}`).join(' ');
export const entryTags = (entry: Entry) => [...new Set([...entry.tags, ...(entry.list?.tags ?? [])])];
export const identity = (entry: Entry) => JSON.stringify([entry.list?.path, entry.list?.id ?? entry.list?.name,
	entry.id || [entry.language, entry.word], entry.duplicate]);

export function collectionRows(lists: ListDescriptor[], texts: Map<string, string>): Entry[] {
	const rows: Entry[] = [];
	const tables = new Map<string, ListDescriptor[]>();
	for (const list of lists) {
		if (!tables.has(list.path)) tables.set(list.path, []);
		tables.get(list.path)!.push(list);
	}
	for (const [path, group] of tables) {
		let index = 0;
		const seen = new Map<string, Entry>();
		for (const card of parseBook(texts.get(path) ?? '')) {
			if (card.row === undefined) continue;
			while (group[index] && card.row >= group[index]!.last) index++;
			const list = group[index];
			if (!list || card.row <= list.line) continue;
			const entry: Entry = { ...card, list };
			const key = identity(entry), first = seen.get(key);
			if (first) {
				first.duplicate = first.row;
				entry.duplicate = card.row;
			} else seen.set(key, entry);
			rows.push(entry);
		}
	}
	return rows;
}

export function practiceSource(entries: Entry[], fallback: string) {
	const paths = [...new Set(entries.map(entry => entry.list?.path ?? fallback))];
	const parts = paths[0]!.split('/');
	if (paths.length > 1) {
		parts.pop();
		while (parts.length && !paths.every(path => path.startsWith(parts.join('/') + '/'))) parts.pop();
	}
	const words = entries.map(entry => {
		const path = entry.list?.path ?? fallback;
		const word = bookWord(entry, path.replace(/\.md$/i, ''), entry.list?.label ?? 'Selection');
		return { ...word, key: identity(entry) };
	});
	return { path: parts.join('/'), words };
}

export function ancestors(value: string) {
	const parts = value.split('/');
	return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}
export function locationFilters(host: HTMLElement, lists: ListDescriptor[], saved?: Filters) {
	const paths = [...new Set(lists.map(list => list.path))].sort();
	const folders = new Set(paths.flatMap(path => path.includes('/') ? ancestors(path.slice(0, path.lastIndexOf('/'))) : ['/']));
	const folder = host.createEl('select', { attr: { 'aria-label': 'Filter folder' } });
	const note = host.createEl('select', { attr: { 'aria-label': 'Filter note' } });
	folder.createEl('option', { value: '', text: 'All folders' });
	for (const value of [...folders].sort()) folder.createEl('option', { value, text: value === '/' ? 'Vault root' : value });
	folder.value = saved && folders.has(saved.folder) ? saved.folder : '';
	const inFolder = (path: string) => !folder.value || (folder.value === '/' ? !path.includes('/') : path.startsWith(folder.value + '/'));
	const draw = (value = '') => {
		note.empty();
		note.createEl('option', { value: '', text: 'All notes' });
		for (const path of paths.filter(inFolder)) note.createEl('option', { value: path, text: path });
		note.value = paths.includes(value) && inFolder(value) ? value : '';
	};
	draw(saved?.note);
	return { folder, note, draw, matches: (path: string) => inFolder(path) && (!note.value || path === note.value) };
}

export function listForm(host: HTMLElement, lists: ListDescriptor[], texts: Map<string, string>, language: string,
	tagging: boolean, commit: (edits: NoteEdit[], reason: string) => Promise<void>) {
	const label = tagging ? 'Word list to tag' : 'Destination list';
	const picker = host.createEl('select', { cls: 'vl-location', attr: { 'aria-label': label } });
	picker.createEl('option', { value: '', text: 'Choose a word list' });
	lists.forEach((list, i) => picker.createEl('option', { value: String(i), text: `${list.name} · ${list.path} · L${list.line + 1}` }));
	picker.value = lists.length === 1 ? '0' : '';
	const selected = () => picker.value ? lists[Number(picker.value)] : undefined;
	const source = host.createEl('small');
	const word = tagging ? undefined : field(host, 'Word');
	const initial = languageTitle(language || 'english');
	const lang = tagging ? undefined : select(host, 'Language', languages, languages.includes(initial) ? initial : 'English', () => {});
	const meaning = tagging ? undefined : field(host, 'Meaning', '', true);
	const tags = field(host, tagging ? 'List tags' : 'Tags');
	tags.placeholder = '#travel #books/chapter-1';
	const details = tagging ? undefined : host.createEl('details');
	details?.createEl('summary', { text: 'Examples, notes and plural' });
	const example = details && field(details, 'Example', '', true);
	const note = details && field(details, 'Notes', '', true);
	const plural = details && field(details, 'Plural');
	const draw = () => {
		const list = selected();
		source.setText(list ? `${list.path} · L${list.line + 1}` : '');
		if (tagging) tags.value = tagLabel(list?.tags ?? []);
	};
	picker.onchange = draw;
	draw();
	button(line(host), tagging ? 'Save list tags' : 'Save word', async () => {
		const list = selected();
		if (!list) throw Error('Choose a word list first.');
		const path = list.path, before = texts.get(path);
		if (before === undefined) throw Error('Refresh the lists before saving.');
		const values = parseTags(tags.value);
		if (tagging) {
			await commit([{ path, before, after: setListTags(before, list.from, values) }], 'List tags');
			return;
		}
		const value = tidy(word!.value);
		if (!value || value.length > 200 || (example?.value.length ?? 0) > 1000)
			throw Error('Use a word up to 200 characters and an example up to 1,000.');
		const after = footer(before, undefined, undefined, {
			word: value, language: lang!.value.toLowerCase(), meaning: tidy(meaning!.value), tags: values,
			example: tidy(example!.value), note: tidy(note!.value), plural: tidy(plural!.value),
		}, { snapshot: before, offset: list.from, id: list.id });
		await commit([{ path, before, after }], 'Add word');
	}, true);
}
