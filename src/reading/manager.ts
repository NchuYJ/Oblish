import { Notice, Platform } from 'obsidian';
import { field, withIcon } from '../ui';
import { parseTags } from '../vocabulary';
import { ancestors, collectionRows, entryTags, identity, listForm, locationFilters, practiceSource, tagLabel, type Entry, type Filters } from './collection';
import { button, line } from '../study/session';
import { select } from '../study/setup';
import { batchEdit, parseBook, start as tableStart, tidy, wordTables, updateRow, type BatchEdit } from './format';
import { notePath, type Books, type ListDescriptor, type NoteEdit } from './store';
import { ExportList, ImportList, languages, showCards } from './transferDialog';
import { MergeLists } from './mergeDialog';
import { visibleColumns } from './preferences';
import { editWord, renderWord } from './managerRow';
import type { RecordingKind } from './dialog';

const pageSize = 60;
const operations = [
	'Add tags',
	'Remove tags',
	'Add note',
	'Set language',
	'Find and replace',
	'Delete',
] as const;
class BatchEditor {
	constructor(private entries: Entry[], private texts: Map<string, string>,
		private commit: (edits: NoteEdit[], reason: string) => Promise<void>) {}
	open(el: HTMLElement, close: () => void, deleting: boolean) {
		const grouped = new Map<string, Set<number>>();
		for (const entry of this.entries) {
			if (entry.row === undefined || !entry.list) throw Error('Convert legacy cards to a table before editing.');
			const path = entry.list.path;
			if (!grouped.has(path)) grouped.set(path, new Set());
			grouped.get(path)!.add(entry.row);
		}
		const prepare = (edit: BatchEdit) => [...grouped].flatMap(([path, indices]) => {
			const before = this.texts.get(path)!;
			const result = batchEdit(before, indices, edit);
			return result.changes.length ? [{ path, before, after: result.text, changes: result.changes }] : [];
		});
		const single = this.entries.length === 1 ? this.entries[0] : undefined;
		const scope = grouped.size === 1 ? this.entries[0]!.list!.path : `${grouped.size} notes`;
		el.createEl('small', { text: `${single?.word ?? `${this.entries.length} selected`} · ${scope}` });
		const choices = single ? ['Edit word', ...operations] : operations;
		const choice = select(el, 'Action', choices, deleting ? 'Delete' : choices[0], () => draw());
		const form = el.createDiv();
		const draw = () => {
			form.empty();
			if (single && choice.value === 'Edit word') {
				editWord(form, single, async edit => {
					const edits = prepare(edit);
					if (edits.length) await this.commit(edits, edit.action);
				}, close);
				return;
			}
			const action = choice.value as typeof operations[number];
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
				const edits = prepare(edit());
				const changes = edits.flatMap(item => item.changes);
				if (!changes.length) {
					preview.setText('No matching changes.');
					return;
				}
				const affected = changes.length === 1 ? '1 row' : `${changes.length} rows`;
				preview.createEl('p', { text: `${affected} will change in ${edits.length === 1 ? edits[0]!.path : `${edits.length} notes`}.` });
				if (edits.length > 1) {
					const sources = preview.createEl('details');
					sources.createEl('summary', { text: 'Affected notes' });
					for (const edit of edits) sources.createEl('small', { text: `${edit.path} · ${edit.changes.length}` });
				}
				showCards(
					preview,
					changes.map((c) => c.after ?? c.before),
				);
				const deleting = action === 'Delete';
				const save = button(
					line(preview),
					`${deleting ? 'Delete' : 'Apply to'} ${affected}`,
					async () => {
						await this.commit(edits, action);
					},
					!deleting,
				);
				if (deleting) save.addClass('mod-warning');
			});
		};
		draw();
	}
}

export type ListAction = 'manage' | 'import' | 'export';
type LiveUpdate = {
	lists: ListDescriptor[];
	failures: string[];
	text: string | null;
	texts?: Map<string, string>;
	filter: string;
	selected: Set<string>;
	expanded: Set<string>;
};

export class WordListManager {
	private version = 0;
	private path = '';
	private start: ListAction = 'manage';
	private selection?: { id?: string; offset: number };
	private undo?: { edits: NoteEdit[]; reason: string };
	private all = false;
	private pendingPaths = new Set<string>();
	private activePanel?: { host: HTMLElement; close: () => void };
	private audio?: { host: HTMLElement; stop: () => void };
	private refreshRows?: () => void;
	private synchronize?: () => Promise<void>;
	private syncTimer?: number;
	private deferred = false;
	private editing = 0;
	private filterState?: Filters;
	private expand(slot: HTMLElement, title: string, draw: (body: HTMLElement, close: () => void) => void | (() => void)) {
		const repeat = this.activePanel?.host === slot && slot.dataset.action === title;
		this.activePanel?.close();
		if (repeat) return;
		slot.dataset.action = title;
		slot.hidden = false;
		const body = slot.createDiv();
		let dispose: void | (() => void);
		const close = () => {
			if (this.activePanel?.close !== close) return;
			this.activePanel = undefined;
			dispose?.(); slot.empty(); slot.hidden = true;
			this.resumeSync();
		};
		this.activePanel = { host: slot, close };
		const header = line(body); header.addClass('vl-panel-heading');
		header.createEl('strong', { text: title });
		button(header, 'Close', close);
		try { dispose = draw(body, close); } catch (error) { close(); throw error; }
	}
	stopAudio() {
		this.audio?.stop(); this.audio?.host.empty(); this.audio = undefined;
		this.resumeSync();
	}
	noteChanged(path: string) {
		if (this.all ? !/\.md$/i.test(path) : path !== this.path) return;
		this.pendingPaths.add(path);
		window.clearTimeout(this.syncTimer);
		this.syncTimer = window.setTimeout(() => {
			this.syncTimer = undefined;
			if (!this.all && this.path !== path) return;
			void this.synchronize?.().catch(error => new Notice(String(error)));
		}, 300);
	}
	private resumeSync() {
		if (this.deferred && !this.activePanel && !this.audio && !this.editing) this.noteChanged(this.path);
	}
	refreshAppearance(columnsChanged = true) {
		this.contentEl.dataset.vlDensity = this.books.plugin.settings.wordTableDensity ?? 'compact';
		this.contentEl.setCssProps({ '--vl-table-font-size': `${this.books.plugin.settings.wordTableFontScale ?? 92}%` });
		if (columnsChanged) this.refreshRows?.();
	}
	constructor(private books: Books, private contentEl: HTMLElement,
		private lookup: (word: string, language: string) => void) {
		contentEl.addClass('vl-manager');
	}
	async open(path?: string, mode: ListAction = 'manage', row?: number) {
		if (mode !== 'manage' && !Platform.isDesktopApp) { new Notice('Word list import and export are available on desktop.'); return; }
		if (path || mode !== 'manage') this.all = false;
		if (path && path !== this.path) { this.path = path; this.selection = undefined; }
		this.start = mode;
		await this.load(row);
	}
	close() {
		this.version++;
		this.pendingPaths.clear();
		this.deferred = false;
		this.synchronize = undefined;
		if (this.syncTimer !== undefined) window.clearTimeout(this.syncTimer);
		this.activePanel?.close();
		this.stopAudio();
		this.refreshRows = undefined;
		this.contentEl.empty();
	}
	private insertAtCursor(host: HTMLElement) {
		const source = this.books.noteContext();
		if (!source?.editor) throw Error('Place the cursor in a Markdown editor first.');
		const { file, editor } = source;
		const snapshot = editor.getValue(), offset = editor.posToOffset(editor.getCursor('to'));
		const token = this.version;
		host.createEl('small', { text: file.path });
		const name = field(host, 'Word list name', 'Reading vocabulary');
		const tags = field(host, 'List tags');
		tags.placeholder = '#travel #books/chapter-1';
		name.maxLength = 120;
		const actions = line(host);
		button(actions, 'Insert table', async () => {
			if (token !== this.version) return;
			await this.books.createWordList(file, { snapshot, offset, name: name.value, create: true }, parseTags(tags.value));
			if (token !== this.version) return;
			this.path = file.path;
			this.all = false;
			const created = wordTables(await this.books.text(file)).find(table => table.from >= offset);
			if (token !== this.version) return;
			this.selection = created && { id: created.id, offset: created.from };
			await this.load();
		}, true);
		name.focus(); name.select();
	}
	private async load(row?: number, live?: LiveUpdate) {
		if (!live) this.pendingPaths.clear();
		this.deferred = false;
		this.synchronize = undefined;
		this.editing = 0;
		this.activePanel?.close();
		this.stopAudio();
		this.refreshRows = undefined;
		const el = this.contentEl;
		el.empty();
		this.refreshAppearance();
		const listTools = line(el);
		const all = this.all;
		withIcon(button(listTools, all ? 'Single word list' : 'All word lists', () => {
			this.all = !all; this.filterState = undefined; return this.load();
		}), all ? 'list' : 'library');
		const insert = el.createDiv('vl-inline-panel'); insert.hidden = true;
		withIcon(button(listTools, 'New list at cursor', () => this.expand(insert, 'New word list at cursor', host => this.insertAtCursor(host))), 'table');
		withIcon(button(listTools, 'Refresh', () => this.load()), 'refresh-cw');
		const token = ++this.version;
		const catalogue = el.createDiv('vl-source-box');
		const status = catalogue.createEl('small', { text: 'Finding word lists…', attr: { role: 'status' } });
		const cancelled = () => token !== this.version;
		const texts = live?.texts ?? new Map<string, string>();
		const result = live ?? await this.books.catalogue(cancelled, (done, total) => status.setText(`Finding word lists… ${done}/${total}`), all ? texts : undefined);
		if (cancelled()) return;
		if (!this.path && result.lists[0]) { const list = result.lists[0]; this.path = list.path; this.selection = { id: list.id, offset: list.from }; }
		const listCount = result.lists.length;
		status.setText(`${listCount} word ${listCount === 1 ? 'list' : 'lists'} in the vault${result.failures.length ? ` · ${result.failures.length} unreadable notes (incomplete)` : ''}`);
		if (result.failures.length) { const details = catalogue.createEl('details'); details.createEl('summary', { text: 'Skipped notes' }); for (const path of result.failures) details.createEl('p', { text: path }); }
		const catalogueFilter = field(catalogue, 'Find a word list');
		catalogueFilter.parentElement!.hidden = all;
		catalogueFilter.value = live?.filter ?? '';
		const picker = catalogue.createEl('select', { cls: 'vl-location', attr: { 'aria-label': 'Vault word lists' } });
		picker.hidden = all;
		const choose = async () => {
			const value = result.lists[Number(picker.value)];
			if (!value || !picker.value) return;
			this.path = value.path; this.selection = { id: value.id, offset: value.from }; return this.load();
		};
		picker.onchange = () => { void choose().catch(error => new Notice(String(error))); };
		const draw = () => {
			if (all) return;
			picker.empty(); picker.createEl('option', { value: '', text: 'Choose a word list' });
			const query = tidy(catalogueFilter.value).toLowerCase();
			result.lists.forEach((list, i) => {
				if (!`${list.path} ${list.name} ${tagLabel(list.tags)}`.toLowerCase().includes(query)) return;
				picker.createEl('option', { value: String(i), text: `${list.name} · ${list.path} · L${list.line + 1} · ${list.count} words` });
			});
			const index = result.lists.findIndex(list => list.path === this.path && (this.selection?.id ? list.id === this.selection.id && list.from === this.selection.offset : list.from === this.selection?.offset));
			picker.value = index < 0 ? '' : String(index);
		};
		catalogueFilter.oninput = draw;
		const top = el.createDiv('vl-path-bar');
		const manual = top.createEl('details');
		manual.hidden = all;
		manual.open = !listCount;
		manual.createEl('summary', { text: 'Load by note path' });
		const location = line(manual);
		const path = location.createEl('input', {
			type: 'text',
			cls: 'vl-list-path',
			attr: { 'aria-label': 'Word list path', placeholder: 'Choose a note or type a new path' },
		});
		const menu = location.createEl('datalist');
		menu.id = crypto.randomUUID();
		path.setAttribute('list', menu.id);
		path.addEventListener('focus', () => {
			for (const name of new Set([...this.books.paths, ...this.books.app.vault.getMarkdownFiles().map(f => f.path)]))
				menu.createEl('option', { value: name });
		}, { once: true });
		this.path ||= this.books.paths[0] || 'Reading vocabulary.md';
		path.value = this.path;
		button(location, 'Load list', async () => {
			this.path = notePath(path.value);
			this.selection = undefined;
			await this.load();
		});
		const toolsPanel = el.createDiv('vl-inline-panel'); toolsPanel.hidden = true;
		const panel = el.createDiv('vl-list-panel');
		const target = this.path;
		const file = this.books.file(target);
		const before = all ? null : live ? live.text : file ? await this.books.text(file) : null;
		if (before !== null) texts.set(target, before);
		if (token !== this.version) return;
		const tables = wordTables(before ?? '');
		const candidates = this.selection?.id ? tables.filter(table => table.id === this.selection!.id) : [];
		const requested = row === undefined ? undefined : tables.find(table => row >= table.line && row < table.last);
		const byOffset = tables.find(table => table.from === this.selection?.offset);
		const identified = candidates.length === 1 ? candidates[0] : candidates.find(table => table === byOffset);
		const missing = !all && live && this.selection?.id && !identified;
		const current = missing ? undefined : requested ?? identified ?? byOffset ?? tables[0];
		if (!all && !missing) this.selection = current ? { id: current.id, offset: current.from } : undefined;
		draw();
		const list = current && { ...current, path: target, count: 0 };
		const rows: Entry[] = all ? collectionRows(result.lists, texts) : missing ? [] : parseBook(before ?? '')
			.filter(card => !current || card.row !== undefined && card.row > current.line && card.row < current.last)
			.map(card => ({ ...card, list }));
		if (all) panel.createEl('strong', { text: 'All word lists' });
		if (current) {
			panel.createEl('strong', { text: `${current.name} · L${current.line + 1}` });
			if (current.tags.length) panel.createEl('small', { cls: 'vl-list-tags', text: tagLabel(current.tags) });
		}
		let rememberFilters: (() => void) | undefined;
		const selected = new Set<Entry>();
		const details = new Map<Entry, HTMLDetailsElement>();
		const changes = catalogue.createEl('small', { attr: { role: 'status' } });
		changes.hidden = true;
		const refresh = async (updates: Map<string, string | null>, saved: boolean) => {
			const nextTexts = new Map(texts), failures = new Set(result.failures);
			const replacements = new Map<string, ListDescriptor[]>();
			for (const [name, text] of updates) {
				try {
					replacements.set(name, this.books.describe(name, text ?? ''));
					failures.delete(name);
				}
				catch {
					if (!all) {
						changes.setText('Waiting for a complete word table in the note.');
						changes.hidden = false;
						return;
					}
					failures.add(name);
					replacements.set(name, []);
				}
				if (text !== null && (!all || replacements.get(name)!.length)) nextTexts.set(name, text);
				else nextTexts.delete(name);
			}
			const lists: ListDescriptor[] = [];
			for (const list of result.lists) {
				if (!updates.has(list.path)) lists.push(list);
				else if (replacements.has(list.path)) {
					lists.push(...replacements.get(list.path)!);
					replacements.delete(list.path);
				}
			}
			for (const group of replacements.values()) lists.push(...group);
			rememberFilters?.();
			const parent = el.parentElement, scroll = parent?.scrollTop;
			await this.load(undefined, {
				text: nextTexts.get(target) ?? null, texts: nextTexts, lists, failures: [...failures], filter: catalogueFilter.value,
				selected: new Set(saved ? [] : [...selected].map(identity)),
				expanded: new Set(saved ? [] : [...details].filter(([, detail]) => detail.open).map(([card]) => identity(card))),
			});
			if (parent && scroll !== undefined) parent.scrollTop = scroll;
		};
		this.synchronize = async () => {
			const paths = [...this.pendingPaths];
			this.pendingPaths.clear();
			const updates = new Map<string, string | null>();
			for (const name of paths) {
				const source = this.books.file(name);
				let text: string | null;
				try { text = source ? await this.books.text(source) : null; }
				catch { new Notice(`Could not read ${name}. Refresh to retry.`); continue; }
				if (cancelled()) return;
				if (!result.failures.includes(name) && (text === (texts.get(name) ?? null) ||
					(all && !texts.has(name) && !text?.includes(tableStart)))) continue;
				updates.set(name, text);
			}
			if (!updates.size) { changes.hidden = true; this.deferred = false; return; }
			if (this.activePanel || this.audio || this.editing || (!all && path.value !== target)) {
				for (const name of updates.keys()) this.pendingPaths.add(name);
				this.deferred = true;
				changes.setText('Note changed. Close open tools or finish editing to refresh.');
				changes.hidden = false;
				return;
			}
			await refresh(updates, false);
		};
		if (this.pendingPaths.size && this.syncTimer === undefined) this.noteChanged(this.path);
		if (missing) {
			panel.createEl('small', { text: 'This list is missing from the note. Choose another word list or restore the original table.' });
			return;
		}
		const commit = async (path: string, original: string | null, after: string, reason: string) => {
			if (token !== this.version) throw Error('Reload this list before saving.');
			await this.books.commitTable(path, original, after);
			this.undo = original === null ? undefined : { edits: [{ path, before: original, after }], reason };
			new Notice(`${reason} saved to ${path}.`);
			if (token === this.version) {
				if (path === target) rememberFilters?.();
				this.path = path;
				await this.load();
			}
		};
		const commitEdits = async (edits: NoteEdit[], reason: string) => {
			if (cancelled()) throw Error('Reload this list before saving.');
			const changed = edits.filter(edit => edit.before !== edit.after);
			if (!changed.length) { new Notice('No changes.'); return; }
			await this.books.commitEdits(changed);
			this.undo = { edits: changed, reason };
			new Notice(`${reason} saved to ${changed.length === 1 ? changed[0]!.path : `${changed.length} notes`}.`);
			if (!cancelled()) await refresh(new Map(changed.map(edit => [edit.path, edit.after])), true);
		};
		const actions = line(top);
		actions.addClass('vl-file-actions');
		const togglePanel = () => {
			actions.hidden = panel.hidden = !all && path.value !== this.path;
			if (!panel.hidden) this.resumeSync();
		};
		path.oninput = () => { this.activePanel?.close(); togglePanel(); };
		manual.ontoggle = () => {
			if (!manual.open) { path.value = target; togglePanel(); }
		};
		togglePanel();
		const openImport = () => this.expand(toolsPanel, 'Import words', (host, close) => {
			new ImportList(this.books, target, commit, current ? { snapshot: before!, offset: current.from, id: current.id } : undefined).onOpen(host, close);
		});
		const available = all ? result.lists : list ? [list] : [];
		if (available.length) {
			const form = (title: string, tagging: boolean) => this.expand(toolsPanel, title, host =>
				listForm(host, available, new Map(texts), this.books.plugin.settings.language, tagging, commitEdits));
			withIcon(button(actions, 'Add word', () => form('Add word', false)), 'plus');
			withIcon(button(actions, 'List tags', () => form('List tags', true)), 'tags');
		}
		if (!all && Platform.isDesktopApp) withIcon(button(actions, 'Import', openImport, !rows.length), 'import');
		withIcon(button(actions, 'Merge / append lists', () => this.expand(toolsPanel, 'Merge / append lists', host => {
			const index = result.lists.findIndex(list => list.path === target && list.from === current?.from);
			const merge = new MergeLists(this.books, result.lists, index, async (path, offset) => {
				this.all = false; this.path = path; this.selection = { offset }; await this.load();
			});
			merge.open(host);
			return () => merge.close();
		})), 'combine');
		if (this.undo?.edits.every(edit => texts.get(edit.path) === edit.after)) {
			const restore = this.undo;
			withIcon(
				button(actions, 'Undo · ' + restore.reason, async () => {
					await this.books.commitEdits(restore.edits.map(({ path, before, after }) => ({ path, before: after, after: before })));
					this.undo = undefined;
					if (cancelled()) return;
					await refresh(new Map(restore.edits.map(edit => [edit.path, edit.before])), true);
				}),
				'undo-2',
			);
		}
		const resume = this.filterState; this.filterState = undefined;
		const start = this.start;
		this.start = 'manage';
		if (!rows.length) {
			const empty = panel.createDiv('vl-empty-state');
			withIcon(empty.createEl('strong', { text: 'Start a word list' }), 'book-open');
			empty.createEl('p', {
				text:
					available.length ? 'Use Add word to add the first entry.' : all ? 'Create a word list in a note first.' : before === null
						? 'This note will be created when you confirm an import.'
						: 'No VocabLab entries found. Importing appends a word table and keeps the existing text.',
			});
			if (start === 'import') openImport();
			return;
		}
		const locations = all ? locationFilters(panel.createDiv('vl-location-filters'), result.lists, resume) : undefined;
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
		const tags = new Set(rows.flatMap(c => entryTags(c).flatMap(ancestors)));
		for (const value of [...tags].sort())
			tag.createEl('option', { text: '#' + value, value });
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
					c.list?.path, c.list?.name, tagLabel(entryTags(c)),
					...c.sources.map((p) => p.path),
				]
					.join(' ')
					.normalize('NFKC')
					.toLowerCase(),
			]),
		);
		let matches = rows,
			page = 0;
		rememberFilters = () => { this.filterState = { query: input.value, language: lang.value, tag: tag.value, page,
			folder: locations?.folder.value ?? '', note: locations?.note.value ?? '' }; };
		const exportList = () => this.expand(toolsPanel, 'Export words', (host, close) => {
			new ExportList(this.books, selected.size ? [...selected] : matches).onOpen(host, close);
		});
		const exportButton = Platform.isDesktopApp ? button(actions, 'Export', exportList) : undefined;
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
				await this.books.plugin.openStudy(practiceSource([...selected], target));
			},
			true,
		);
		withIcon(practice, 'headphones');
		const batchPanel = panel.createDiv('vl-inline-panel'); batchPanel.hidden = true;
		const batch = (action: 'Add tags' | 'Delete') => {
			this.expand(batchPanel, action === 'Delete' ? 'Delete selected' : 'Edit selected', (host, close) => {
				new BatchEditor([...selected], new Map(texts), commitEdits).open(host, close, action === 'Delete');
			});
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
		const box = panel.createDiv('vl-word-rows');
		const empty = panel.createDiv('vl-empty-state');
		empty.createEl('strong', { text: 'No matching words' });
		button(empty, 'Clear filters', () => {
			input.value = lang.value = tag.value = '';
			if (locations) { locations.folder.value = ''; locations.draw(); }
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
			if (this.activePanel?.host === batchPanel || this.activePanel?.host.dataset.action === 'Export words') this.activePanel.close();
			clear.hidden = batchTools.hidden = !selected.size;
			pick.hidden = selected.size === matches.length;
			empty.hidden = !!matches.length;
			box.hidden = !matches.length;
			pick.disabled = !matches.length;
			if (exportButton) exportButton.disabled = !matches.length;
			const title = selected.size ? 'Export selected' : 'Export matches';
			if (exportButton && exportButton.textContent !== title) {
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
			this.editing = 0;
			this.stopAudio();
			details.clear();
			box.empty();
			for (const c of matches.slice(page * pageSize, (page + 1) * pageSize)) {
				const sourcePath = c.list?.path ?? target;
				const audio = async (host: HTMLElement, kind: RecordingKind) => {
					const repeat = this.audio?.host === host && host.dataset.kind === kind;
					this.stopAudio();
					if (repeat) return;
					host.dataset.kind = kind;
					const request = this.audio = { host, stop: () => {} };
					if (!c.id && kind === 'memo') {
						const snapshot = texts.get(sourcePath)!;
						const updated = updateRow(snapshot, c);
						await this.books.commitTable(sourcePath, snapshot, updated.text);
						texts.set(sourcePath, updated.text); c.id = updated.card.id;
					}
					if (this.audio !== request || !host.isConnected) return;
					request.stop = this.books.plugin.reader.recordInline(host, { ...c, book: sourcePath }, kind);
				};
				const detail = renderWord(box, c, visibleColumns(this.books.plugin.settings.wordListColumns, c.language), {
					origin: all ? `${sourcePath} · ${c.list!.label} ${tagLabel(c.list!.tags)}`.trim() : undefined,
					editing: active => {
						if (cancelled()) return;
						this.editing += active ? 1 : -1;
						this.resumeSync();
					},
					checked: selected.has(c), check: enabled => { if (enabled) selected.add(c); else selected.delete(c); update(); },
					lookup: () => this.lookup(c.word, c.language), open: () => this.books.openRow({ ...c, book: sourcePath }),
					audio, stop: host => { if (this.audio?.host === host) this.stopAudio(); },
					save: async edit => {
						if (c.row === undefined) throw Error('Convert this list to a table before editing.');
						const snapshot = texts.get(sourcePath)!;
						const result = batchEdit(snapshot, new Set([c.row]), edit);
						if (result.changes.length) await commitEdits([{ path: sourcePath, before: snapshot, after: result.text }], 'Edit word');
					},
				});
				details.set(c, detail);
			}
			update();
		};
		const filter = (nextPage = 0) => {
			const query = tidy(input.value).normalize('NFKC').toLowerCase().split(' ');
			matches = rows.filter(
				(c) =>
					(!lang.value || lang.value === c.language) &&
					(!locations || locations.matches(c.list!.path)) &&
					(!tag.value || entryTags(c).some(value => value === tag.value || value.startsWith(tag.value + '/'))) &&
					query.every((q) => index.get(c)!.includes(q)),
			);
			selected.clear();
			page = nextPage;
			render();
		};
		input.oninput = lang.onchange = tag.onchange = () => filter();
		if (locations) {
			locations.folder.onchange = () => { locations.draw(); filter(); };
			locations.note.onchange = () => filter();
		}
		this.refreshRows = render;
		if (resume) {
			input.value = resume.query;
			lang.value = rows.some(card => card.language === resume.language) ? resume.language : '';
			tag.value = tags.has(resume.tag) ? resume.tag : '';
			filter(resume.page);
		} else render();
		if (live) {
			for (const card of matches) if (live.selected.has(identity(card))) selected.add(card);
			if (selected.size) render();
			for (const [card, detail] of details) detail.open = live.expanded.has(identity(card));
		}
		if (start === 'import') openImport();
		else if (start === 'export') exportList();
	}
}
