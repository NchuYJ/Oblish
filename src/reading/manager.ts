import { Modal, Notice } from 'obsidian';
import { withIcon } from '../ui';
import { parseTags } from '../vocabulary';
import { bookWord } from '../study/core';
import { button, line } from '../study/session';
import { select, tick } from '../study/setup';
import { batchEdit, parseBook, tidy, type BatchEdit, type Card } from './format';
import { notePath, type Books } from './store';
import { field } from './field';
import { ExportList, ImportList, languages, showCards, type Commit } from './transferDialog';

const pageSize = 60;
const operations = [
	'Add tags',
	'Remove tags',
	'Add note',
	'Set language',
	'Find and replace',
	'Delete',
] as const;
class BatchDialog extends Modal {
	constructor(
		books: Books,
		private path: string,
		private before: string,
		private selection: Set<number>,
		private commit: Commit,
		private initial: BatchEdit['action'],
	) {
		super(books.app);
	}
	onOpen() {
		this.modalEl.addClass('vl-edit-modal');
		this.setTitle(this.selection.size === 1 ? 'Edit one entry' : `Edit ${this.selection.size} entries`);
		const el = this.contentEl;
		el.addClass('vl-manager');
		el.createEl('small', {
			text: `Only the word table in ${this.path} will change. Recordings are kept. Changing a word or language can disconnect its pronunciation.`,
		});
		const choice = select(el, 'Action', operations, this.initial, () => draw());
		const form = el.createDiv();
		const draw = () => {
			form.empty();
			const action = choice.value as BatchEdit['action'];
			let edit: () => BatchEdit;
			if (action === 'Delete') edit = () => ({ action });
			else if (action === 'Find and replace') {
				const target = select(
					form,
					'Field',
					['Word', 'Meaning', 'Example', 'Notes', 'Plural'],
					'Word',
					() => {},
				);
				const find = field(form, 'Find exact text');
				const replacement = field(form, 'Replace with');
				edit = () => ({
					action,
					field: target.value as Extract<BatchEdit, { action: 'Find and replace' }>['field'],
					find: find.value,
					replace: replacement.value,
				});
			} else if (action === 'Set language') {
				const value = select(form, 'Language', languages, 'English', () => {});
				edit = () => ({ action, language: value.value.toLowerCase() });
			} else {
				const value = field(
					form,
					action === 'Add note' ? 'Note to append' : 'Tags (space separated)',
					'',
					action === 'Add note',
				);
				edit = () => {
					if (!value.value.trim()) throw Error('Enter a value first.');
					return action === 'Add note'
						? { action, note: tidy(value.value) }
						: { action, tags: parseTags(value.value) };
				};
			}
			const tools = line(form);
			const preview = form.createDiv();
			form.oninput = form.onchange = () => preview.empty();
			button(tools, 'Preview changes', () => {
				preview.empty();
				const result = batchEdit(this.before, this.selection, edit());
				if (!result.changes.length) {
					preview.setText('No matching changes.');
					return;
				}
				const affected = result.changes.length === 1 ? '1 row' : `${result.changes.length} rows`;
				preview.createEl('p', { text: `${affected} will change in ${this.path}.` });
				showCards(
					preview,
					result.changes.map((c) => c.after ?? c.before),
				);
				const deleting = action === 'Delete';
				const save = button(
					line(preview),
					`${deleting ? 'Delete' : 'Apply to'} ${affected}`,
					async () => {
						await this.commit(result.text, action);
						this.close();
					},
					!deleting,
				);
				if (deleting) save.addClass('mod-warning');
			});
		};
		draw();
	}
}

export class WordListManager extends Modal {
	private version = 0;
	private undo?: { path: string; before: string; after: string; reason: string };
	constructor(
		private books: Books,
		private path = '',
		private start: 'manage' | 'import' | 'export' = 'manage',
	) {
		super(books.app);
	}
	onOpen() {
		this.setTitle('Manage word list');
		this.modalEl.addClass('vl-list-modal');
		this.contentEl.addClass('vl-manager');
		void this.load().catch((e: unknown) => new Notice(String(e)));
	}
	onClose() {
		this.version++;
		this.contentEl.empty();
	}
	private async load() {
		const el = this.contentEl;
		el.empty();
		const token = ++this.version;
		const top = line(el);
		top.addClass('vl-path-bar');
		const path = top.createEl('input', {
			type: 'text',
			cls: 'vl-list-path',
			attr: { 'aria-label': 'Word list path', placeholder: 'Choose a note or type a new path' },
		});
		const menu = top.createEl('datalist');
		menu.id = crypto.randomUUID();
		path.setAttribute('list', menu.id);
		for (const name of new Set([
			...this.books.paths,
			...this.app.vault.getMarkdownFiles().map((f) => f.path),
		]))
			menu.createEl('option', { value: name });
		this.path ||= this.books.paths[0] || 'Reading vocabulary.md';
		path.value = this.path;
		button(top, 'Load list', async () => {
			this.path = notePath(path.value);
			await this.load();
		});
		const panel = el.createDiv('vl-list-panel');
		const target = this.path;
		const file = this.books.file(target);
		const before = file ? await this.books.text(file) : null;
		if (token !== this.version) return;
		const rows = parseBook(before ?? '');
		const commit = async (path: string, original: string | null, after: string, reason: string) => {
			if (token !== this.version) throw Error('Reload this list before saving.');
			await this.books.commitTable(path, original, after);
			this.undo = original === null ? undefined : { path, before: original, after, reason };
			new Notice(`${reason} saved to ${path}.`);
			if (token === this.version) {
				this.path = path;
				await this.load();
			}
		};
		const actions = line(top);
		actions.addClass('vl-file-actions');
		const togglePanel = () => {
			actions.hidden = panel.hidden = path.value !== this.path;
		};
		path.oninput = togglePanel;
		togglePanel();
		const openImport = () => new ImportList(this.books, target, commit).open();
		withIcon(button(actions, 'Import', openImport, !rows.length), 'import');
		if (this.undo?.path === target && this.undo.after === before) {
			const restore = this.undo;
			withIcon(
				button(actions, 'Undo · ' + restore.reason, async () => {
					await this.books.commitTable(target, restore.after, restore.before);
					this.undo = undefined;
					await this.load();
				}),
				'undo-2',
			);
		}
		const start = this.start;
		this.start = 'manage';
		if (!rows.length) {
			const empty = panel.createDiv('vl-empty-state');
			withIcon(empty.createEl('strong', { text: 'Start a word list' }), 'book-open');
			empty.createEl('p', {
				text:
					before === null
						? 'This note will be created when you confirm an import.'
						: 'No VocabLab entries found. Importing appends a word table and keeps the existing text.',
			});
			if (start === 'import') openImport();
			return;
		}
		const search = line(panel);
		search.addClass('vl-filters');
		const input = search.createEl('input', {
			cls: 'vl-list-path',
			attr: {
				type: 'search',
				placeholder: 'Search words, meanings, notes or tags',
				'aria-label': 'Search entries',
			},
		});
		const lang = search.createEl('select', { attr: { 'aria-label': 'Filter language' } });
		lang.createEl('option', { value: '', text: 'All languages' });
		for (const value of [...new Set(rows.map((c) => c.language))].sort())
			lang.createEl('option', { text: value, value });
		const tag = search.createEl('select', { attr: { 'aria-label': 'Filter tag' } });
		tag.createEl('option', { value: '', text: 'All tags' });
		for (const value of [...new Set(rows.flatMap((c) => c.tags))].sort())
			tag.createEl('option', { text: '#' + value, value });
		const selected = new Set<Card>();
		const index = new Map(
			rows.map((c) => [
				c,
				[
					c.word,
					c.language,
					c.plural,
					...c.meanings,
					...c.examples,
					...c.notes,
					...c.tags.map((t) => '#' + t),
					...c.sources.map((p) => p.path),
				]
					.join(' ')
					.normalize('NFKC')
					.toLowerCase(),
			]),
		);
		let matches = rows,
			page = 0;
		let all: HTMLInputElement;
		const exportList = () => new ExportList(this.books, selected.size ? [...selected] : matches).open();
		const exportButton = button(actions, 'Export', exportList);
		const toolbar = line(panel);
		toolbar.addClass('vl-selection');
		const count = toolbar.createEl('small', { attr: { role: 'status' } });
		const selectMatches = (checked: boolean) => {
			if (checked) for (const card of matches) selected.add(card);
			else selected.clear();
			render();
		};
		const pick = button(toolbar, 'Select all matches', () => selectMatches(true));
		const clear = toolbar.createEl('button', { text: 'Clear selection' });
		clear.onclick = () => selectMatches(false);
		const batchTools = line(toolbar);
		batchTools.addClass('vl-batch-actions');
		const practice = button(
			batchTools,
			'Practice',
			async () => {
				const words = [...selected].map((c) =>
					bookWord(c, target.split('/').pop()!.replace(/\.md$/i, ''), 'Selection'),
				);
				await this.books.plugin.openStudy({ path: target, words });
				this.close();
			},
			true,
		);
		withIcon(practice, 'headphones');
		const batch = (action: BatchEdit['action']) => {
			const ids = new Set<number>();
			for (const c of selected) {
				if (c.row === undefined)
					throw Error('Legacy cards can be exported. Convert them to a table before editing.');
				ids.add(c.row);
			}
			new BatchDialog(
				this.books,
				target,
				before!,
				ids,
				(after, reason) => commit(target, before, after, reason),
				action,
			).open();
		};
		const edit = withIcon(
			button(batchTools, 'Edit', () => batch('Add tags')),
			'pencil',
		);
		const remove = withIcon(
			button(batchTools, 'Delete', () => batch('Delete')),
			'trash-2',
		);
		remove.addClass('vl-danger');
		for (const action of [practice, edit, remove]) {
			action.setAttribute('aria-label', action.textContent + ' selected');
			action.createSpan({ cls: 'vl-action-suffix', text: ' selected' });
		}
		const box = panel.createDiv('vl-manager-scroll');
		const empty = panel.createDiv('vl-empty-state');
		empty.createEl('strong', { text: 'No matching words' });
		button(empty, 'Clear filters', () => {
			input.value = lang.value = tag.value = '';
			filter();
			input.focus();
		});
		const pages = line(panel);
		pages.addClass('vl-pages');
		const prev = pages.createEl('button', { text: 'Previous' });
		prev.onclick = () => {
			page--;
			render();
		};
		const label = pages.createSpan();
		const next = pages.createEl('button', { text: 'Next' });
		next.onclick = () => {
			page++;
			render();
		};
		const update = () => {
			const hits = matches.length === 1 ? '1 match' : `${matches.length} matches`;
			const total = rows.length === 1 ? '1 word' : `${rows.length} words`;
			count.setText(
				[
					selected.size ? `${selected.size} selected` : '',
					matches.length !== rows.length ? hits : '',
					total,
				]
					.filter(Boolean)
					.join(' · '),
			);
			all.checked = matches.length > 0 && selected.size === matches.length;
			all.indeterminate = selected.size > 0 && !all.checked;
			clear.hidden = batchTools.hidden = !selected.size;
			pick.hidden = selected.size === matches.length;
			empty.hidden = !!matches.length;
			box.hidden = !matches.length;
			exportButton.disabled = pick.disabled = !matches.length;
			const title = selected.size ? 'Export selected' : 'Export matches';
			if (exportButton.textContent !== title) {
				exportButton.setText(title);
				withIcon(exportButton, 'download');
			}
			prev.disabled = page <= 0;
			next.disabled = (page + 1) * pageSize >= matches.length;
			pages.hidden = matches.length <= pageSize;
			label.setText(`${page + 1} / ${Math.ceil(matches.length / pageSize)}`);
		};
		const render = () => {
			page = Math.min(Math.max(0, page), Math.max(0, Math.ceil(matches.length / pageSize) - 1));
			box.empty();
			box.scrollTop = 0;
			const table = box.createEl('table');
			const head = table.createEl('thead').createEl('tr');
			const headings = ['Word', 'Language', 'Plural', 'Meaning', 'Tags', 'Notes & examples'];
			all = tick(head.createEl('th'), '', false, (checked) => {
				selectMatches(checked);
				all.focus();
			});
			all.setAttribute('aria-label', 'Select all matching words across pages');
			for (const title of headings) head.createEl('th', { text: title });
			const body = table.createEl('tbody');
			for (const c of matches.slice(page * pageSize, (page + 1) * pageSize)) {
				const row = body.createEl('tr');
				const checkbox = tick(row.createEl('td'), '', selected.has(c), (v) => {
					if (v) selected.add(c);
					else selected.delete(c);
					update();
				});
				checkbox.setAttribute('aria-label', 'Select ' + c.word);
				const open = button(row.createEl('td'), c.word, async () => {
					await this.books.openRow({ ...c, book: target });
					this.close();
				});
				open.addClass('vl-open-word');
				for (const [i, value] of [
					c.language,
					c.plural ?? '',
					c.meanings.join(' · '),
					c.tags.join(' '),
					[...c.notes, ...c.examples].join(' · '),
				].entries()) {
					const cell = row.createEl('td');
					cell.dataset.label = headings[i + 1]!;
					if (!value) cell.addClass('vl-blank');
					cell.createDiv({ text: value, cls: 'vl-manager-cell' });
					cell.title = value;
				}
			}
			update();
		};
		const filter = () => {
			const query = tidy(input.value).normalize('NFKC').toLowerCase().split(' ');
			matches = rows.filter(
				(c) =>
					(!lang.value || lang.value === c.language) &&
					(!tag.value || c.tags.includes(tag.value)) &&
					query.every((q) => index.get(c)!.includes(q)),
			);
			selected.clear();
			page = 0;
			render();
		};
		input.oninput = lang.onchange = tag.onchange = filter;
		render();
		panel.createEl('small', {
			text: 'Changing a filter clears the selection. Undo is available for the last change to an existing note while this window stays open.',
		});
		if (start === 'import') openImport();
		else if (start === 'export') exportList();
	}
}
