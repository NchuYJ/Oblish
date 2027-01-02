import { field } from '../ui';
import { button, line } from '../study/session';
import { select } from '../study/setup';
import { wordTables } from './format';
import { mergeWordLists } from './merge';
import { notePath, type Books, type ListDescriptor } from './store';

const append = 'Append to existing list';
const create = 'Merge and save as new note';
const inNote = 'New list in existing note';

export class MergeLists {
	private revision = 0;
	constructor(private books: Books, private lists: ListDescriptor[], private current: number,
		private saved: (path: string, offset: number) => Promise<void>) {}
	close() { this.revision++; }
	open(el: HTMLElement) {
		const invalidate = () => { this.revision++; preview.empty(); };
		const mode = select(el, 'Operation', [append, create, inNote], append, () => {
			if (mode.value !== append && sources.length < 2 && this.lists.length > 1)
				sources.push(sources.includes(destination) ? '' : destination);
			if (mode.value === append && sources.length > 1) {
				if (sources.includes(destination) || !destination) destination = sources.pop()!;
			}
			paths.empty();
			draw();
		});
		const form = el.createDiv();
		const sources = [this.current < 0 ? '' : String(this.current)];
		let destination = '';
		const note = field(el, 'Destination note', '');
		note.placeholder = 'Languages/Merged.md';
		const paths = el.createEl('datalist'); paths.id = crypto.randomUUID();
		note.setAttribute('list', paths.id);
		note.addEventListener('focus', () => {
			if (paths.childElementCount) return;
			const vault = this.books.app.vault;
			const options = mode.value === inNote ? vault.getMarkdownFiles().map(file => file.path)
				: ['Merged.md', ...vault.getAllFolders().map(folder => `${folder.path}/Merged.md`)];
			for (const value of options) paths.createEl('option', { value });
		});
		const name = field(el, 'New list name', 'Merged vocabulary');
		name.maxLength = 120;
		note.oninput = name.oninput = invalidate;
		const duplicates = select(el, 'Same word and language', ['Merge new details', 'Skip duplicates'], 'Merge new details', invalidate);
		const preview = el.createDiv();
		const picker = (title: string, value: string, set: (value: string) => void) => {
			const row = line(form); row.addClass('vl-option', 'vl-list-choice');
			row.createSpan({ text: title });
			const input = row.createEl('select', { attr: { 'aria-label': title } });
			input.createEl('option', { text: 'Choose a word list', value: '' });
			this.lists.forEach((item, i) => {
				const key = String(i);
				if (key !== value && (sources.includes(key) || (mode.value === append && key === destination))) return;
				input.createEl('option', { value: key, text: `${item.name} · ${item.path} · L${item.line + 1}` });
			});
			input.value = value;
			const selected = value ? this.lists[Number(value)] : undefined;
			if (selected) row.createEl('small', { text: `${selected.path} · L${selected.line + 1}` });
			input.onchange = () => { set(input.value); draw(); };
			return row;
		};
		const draw = () => {
			invalidate(); form.empty();
			sources.forEach((value, i) => {
				const row = picker(`Source list ${i + 1}`, value, next => { sources[i] = next; });
				if (sources.length > 1) button(row, 'Remove', () => { sources.splice(i, 1); draw(); });
			});
			const limit = this.lists.length - (mode.value === append ? 1 : 0);
			if (sources.length < limit) button(form, 'Add source list', () => { sources.push(''); draw(); });
			if (mode.value === append) {
				if (sources.includes(destination)) destination = '';
				picker('Destination list', destination, value => { destination = value; });
				if (sources.length === 1 && sources[0] && destination) button(form, 'Swap lists', () => {
					[sources[0], destination] = [destination, sources[0]!];
					draw();
				});
			}
			note.parentElement!.hidden = name.parentElement!.hidden = mode.value === append;
		};
		draw();
		button(el, 'Preview merge', async () => {
			invalidate();
			const generation = this.revision, fresh = mode.value === create, adding = mode.value === append;
			const target = adding && destination ? this.lists[Number(destination)] : undefined;
			if (adding && !target) throw Error('Choose a destination list.');
			if (!adding && !name.value.trim()) throw Error('Name the new list.');
			const path = target?.path ?? notePath(note.value);
			const indices = sources.filter(Boolean);
			if (indices.length !== sources.length) throw Error('Choose a list for each source or remove the empty selection.');
			if (!indices.length || new Set(indices).size !== indices.length || (target && indices.includes(destination)))
				throw Error('Choose distinct source and destination lists.');
			const snapshots = new Map<string, string>();
			const read = async (item: ListDescriptor) => {
				const file = this.books.file(item.path);
				if (!file) throw Error('A note moved. Refresh the lists.');
				const text = snapshots.get(item.path) ?? await this.books.text(file);
				snapshots.set(item.path, text);
				const table = wordTables(text, true).find(t => t.from === item.from && t.id === item.id && t.name === item.name);
				if (!table) throw Error('A table changed. Refresh the lists.');
				return { text, table };
			};
			const incoming: string[] = [];
			for (const index of indices) {
				const source = this.lists[Number(index)];
				if (!source) throw Error('Refresh the lists.');
				const { text, table } = await read(source);
				incoming.push(this.books.mergeText(text.slice(table.from, table.to), source.path, path));
			}
			const file = this.books.file(path);
			if (fresh && this.books.app.vault.getAbstractFileByPath(path)) throw Error('Choose an unused note path.');
			if (!fresh && !file) throw Error('Choose an existing note.');
			const before = target ? (await read(target)).text : file ? snapshots.get(path) ?? await this.books.text(file) : null;
			if (generation !== this.revision || !el.isConnected) return;
			const offset = target?.from ?? before?.length ?? 0;
			const result = mergeWordLists(before ?? '', incoming, { snapshot: before ?? '', offset, id: target?.id,
				create: !adding, name: name.value }, duplicates.value === 'Skip duplicates');
			preview.createEl('small', { text: `${result.added} new · ${result.merged} merged · ${result.skipped} skipped` });
			preview.createEl('strong', { text: `${target?.label ?? name.value} · ${path}` });
			button(preview, 'Confirm merge', async () => {
				if (generation !== this.revision || !el.isConnected) throw Error('Preview again before saving.');
				await this.books.commitMerge([...snapshots].map(([path, text]) => ({ path, text })), path, before, result.text);
				if (generation === this.revision) await this.saved(path, wordTables(result.text).find(t => t.from >= offset)?.from ?? offset);
			}, true);
		}, true);
		el.append(preview);
	}
}
