import { getAllTags, MarkdownView, TFile } from 'obsidian';
import type Plugin from '../main';
import { ensureAttachmentFolder, parseAttachmentsFolder } from '../attachmentPaths';
import { parseTags } from '../vocabulary';
import { rebaseMergeLinks } from './merge';
import {
	addCard,
	addCards,
	footer,
	insertWordTable,
	locate,
	matchesCard,
	normalizeWordListTitles,
	parseBook,
	setListTags,
	relocate,
	tidy,
	updateRow,
	wordTables,
} from './format';
import type { Addition, Card, Passage, TablePlacement } from './format';

export interface SelectionOrigin {
	file: TFile;
	form: string;
	line?: number;
	col?: number;
	last?: number;
	context?: string;
	occurrence?: number;
}
export type Indexed = Card & { book: string };
export type ListDescriptor = ReturnType<typeof wordTables>[number] & { path: string; count: number };
export type NoteEdit = { path: string; before: string; after: string };
export function notePath(path: string) {
	const cleaned = parseAttachmentsFolder(path);
	if (!cleaned || /[#^[\]]/.test(cleaned))
		throw Error('Use a Markdown note path without #, ^ or brackets.');
	return cleaned.replace(/\.md$/i, '') + '.md';
}
export class Books {
	private pending = Promise.resolve();
	private catalogueCache = new Map<string, { stamp: string; lists: ListDescriptor[] }>();
	constructor(readonly plugin: Plugin) {}
	get app() {
		return this.plugin.app;
	}
	get paths() {
		return this.plugin.settings.readingBooks;
	}
	describe(path: string, text: string): ListDescriptor[] {
		const cards = parseBook(text);
		return wordTables(text, true).map(table => ({ ...table, path,
			count: cards.filter(card => card.row! > table.line && card.row! < table.last).length }));
	}
	/** Lazy, cancellable catalogue; only descriptors are retained, never full note bodies. */
	async catalogue(cancelled: () => boolean = () => false, progress: (done: number, total: number) => void = () => {}, texts?: Map<string, string>) {
		const files = this.app.vault.getMarkdownFiles(), paths = new Set(files.map(file => file.path));
		for (const path of this.catalogueCache.keys()) if (!paths.has(path)) this.catalogueCache.delete(path);
		const lists: ListDescriptor[] = [], failures: string[] = [];
		for (const [index, file] of files.entries()) {
			if (cancelled()) return { lists, failures, cancelled: true };
			try {
				const open = this.app.workspace.getLeavesOfType('markdown').some(({ view }) => view instanceof MarkdownView && view.file === file && view.getMode() === 'source');
				const stamp = `${file.stat?.mtime}:${file.stat?.size}`, cache = this.catalogueCache.get(file.path);
				let entries = !open && file.stat && cache?.stamp === stamp ? cache.lists : undefined;
				if (!entries || (texts && entries.length)) {
					const text = await this.text(file);
					entries = this.describe(file.path, text);
					if (entries.length) texts?.set(file.path, text);
					this.catalogueCache.set(file.path, { stamp, lists: entries });
				}
				lists.push(...entries);
			} catch { failures.push(file.path); this.catalogueCache.delete(file.path); }
			if ((index + 1) % 16 === 0) { progress(index + 1, files.length); await new Promise<void>(resolve => window.setTimeout(resolve, 0)); }
		}
		progress(files.length, files.length);
		return { lists, failures, cancelled: false };
	}
	file(path: string) {
		const f = this.app.vault.getAbstractFileByPath(path);
		return f instanceof TFile ? f : undefined;
	}
	noteContext(preferred?: TFile) {
		const workspace = this.app.workspace;
		const views = workspace.getLeavesOfType('markdown').map(leaf => leaf.view)
			.filter((view): view is MarkdownView => view instanceof MarkdownView && view.file?.extension === 'md');
		const active = workspace.getActiveViewOfType(MarkdownView);
		const recent = workspace.getMostRecentLeaf()?.view;
		const latest = recent instanceof MarkdownView && views.includes(recent) ? recent : undefined;
		const opened = [...new Set(views.map(view => view.file!))];
		const current = preferred ?? active?.file ?? workspace.getActiveFile() ?? latest?.file ?? (opened.length === 1 ? opened[0] : undefined);
		if (current?.extension !== 'md' || this.file(current.path) !== current) return undefined;
		const editors = views.filter(view => view.file === current && view.getMode() === 'source');
		const view = active && editors.includes(active) ? active : latest && editors.includes(latest) ? latest : editors.length === 1 ? editors[0] : undefined;
		return { file: current, editor: view?.editor };
	}
	createWordList(file: TFile, placement: TablePlacement, tags: string[] = []) {
		return this.queue(async () => {
			if (this.file(file.path) !== file) throw Error('The note no longer exists.');
			const before = await this.text(file);
			if (before !== placement.snapshot) throw Error('The note changed. Place the cursor and create the word list again.');
			let next = insertWordTable(before, placement.offset, placement.name);
			if (tags.length) {
				const inserted = wordTables(next, true).find(table => table.from >= placement.offset);
				if (!inserted) throw Error('Could not locate the new list.');
				next = setListTags(next, inserted.from, tags);
			}
			await this.write(file, before, next);
		});
	}
	normalizeWordListTitles(file: TFile) {
		return this.queue(async () => {
			const before = await this.text(file), after = normalizeWordListTitles(before);
			await this.write(file, before, after);
			return before !== after;
		});
	}
	text(f: TFile) {
		const active = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (active?.file === f && active.getMode() === 'source') return Promise.resolve(active.editor.getValue());
		for (const { view } of this.app.workspace.getLeavesOfType('markdown')) {
			if (view instanceof MarkdownView && view.file === f && view.getMode() === 'source')
				return Promise.resolve(view.editor.getValue());
		}
		return this.app.vault.read(f);
	}
	async candidates(origin: SelectionOrigin) {
		const all = locate(await this.text(origin.file), origin.file.path, origin.form);
		if (!all.length) throw Error('Select a word or phrase on one line in the original Markdown text.');
		const exact = all.find((p) => p.line === origin.line && p.col === origin.col);
		if (exact) return [exact];
		const section = all.filter(
			(p) => p.line >= (origin.line ?? 0) && p.line <= (origin.last ?? Infinity),
		);
		const context = section.filter((p) => origin.context?.includes(p.context));
		const options = context.length ? context : section.length ? section : all;
		if (
			origin.occurrence !== undefined &&
			origin.context &&
			options.length === origin.context.split(origin.form).length - 1
		) {
			const hit = options[origin.occurrence];
			if (hit) return [hit];
		}
		return options;
	}
	tags(file: TFile) {
		const cache = this.app.metadataCache.getFileCache(file);
		return (cache ? (getAllTags(cache) ?? []) : []).flatMap((tag) => {
			try {
				return parseTags(tag);
			} catch {
				return [];
			}
		});
	}
	async index(paths = this.paths): Promise<Indexed[]> {
		const entries = await Promise.all(
			paths.map(async (book) => {
				const file = this.file(book);
				return file
					? parseBook(await this.app.vault.cachedRead(file)).map((c) => ({ ...c, book }))
					: [];
			}),
		);
		return entries.flat();
	}
	update(card: Indexed, note?: string) {
		return this.queue(async () => {
			const file = this.file(card.book);
			if (!file) throw Error('Word list not found.');
			const before = await this.text(file);
			const updated = updateRow(before, card, note);
			await this.write(file, before, updated.text);
			return { ...updated.card, book: card.book };
		});
	}
	async openRow(card: Indexed) {
		const file = this.file(card.book);
		if (!file) throw Error('Word list not found.');
		const leaf = this.app.workspace.getLeaf('tab');
		await leaf.openFile(file, { state: { mode: 'source' } });
		if (!(leaf.view instanceof MarkdownView)) return;
		const editor = leaf.view.editor;
		const matches = parseBook(editor.getValue()).filter(c =>
			card.id ? c.id === card.id : matchesCard(c, card.word, card.language));
		const row = (matches.find(c => c.row === card.row) ?? (matches.length === 1 ? matches[0] : undefined))?.row;
		if (row === undefined) return;
		const from = { line: row, ch: 0 };
		editor.setCursor(from);
		editor.scrollIntoView({ from, to: from }, true);
		editor.focus();
	}
	private async write(file: TFile, before: string, after: string, applied?: () => void) {
		if (before === after) return;
		const stale = () => Error('The note changed. Review the selection and try again.');
		const opened = this.app.workspace
			.getLeavesOfType('markdown')
			.map((l) => l.view)
			.filter(
				(v): v is MarkdownView =>
					v instanceof MarkdownView && v.file === file && v.getMode() === 'source',
			);
		if (opened.some((v) => v.editor.getValue() !== before)) throw stale();
		const editor = opened[0]?.editor;
		if (editor) {
			let left = 0,
				right = 0;
			while (left < before.length && before[left] === after[left]) left++;
			while (
				right < before.length - left &&
				right < after.length - left &&
				before[before.length - right - 1] === after[after.length - right - 1]
			)
				right++;
			editor.replaceRange(
				after.slice(left, after.length - right),
				editor.offsetToPos(left),
				editor.offsetToPos(before.length - right),
			);
			applied?.();
			await opened[0]!.save();
			return;
		}
		await this.app.vault.process(file, (md) => {
			if (md !== before) throw stale();
			return after;
		});
		applied?.();
	}
	private queue<T>(work: () => Promise<T>) {
		const task = this.pending.then(work);
		this.pending = task.then(
			() => undefined,
			() => undefined,
		);
		return task;
	}
	private async writeBook(
		book: string,
		target: TFile | undefined,
		before: string,
		after: string,
		inherit: boolean,
	) {
		if (target) await this.write(target, before, after);
		else {
			if (book.includes('/'))
				await ensureAttachmentFolder(this.app.vault, book.slice(0, book.lastIndexOf('/')));
			await this.app.vault.create(book, after);
		}
		if (this.paths[0] !== book || this.plugin.settings.inheritReadingTags !== inherit) {
			await this.plugin.updateSettings({
				readingBooks: [book, ...this.paths.filter((p) => p !== book)],
				inheritReadingTags: inherit,
			});
		}
	}
	commitMerge(sources: { path: string; text: string }[], path: string, before: string | null, after: string) {
		return this.queue(async () => {
			for (const source of new Map(sources.map(item => [item.path, item])).values()) {
				const file = this.file(source.path);
				if (!file || await this.text(file) !== source.text) throw Error('A source list changed. Reload sources and preview again.');
			}
			await this.commit(path, before, after);
		});
	}
	mergeText(text: string, source: string, destination: string) {
		if (source === destination) return text;
		return rebaseMergeLinks(text, link => {
			const at = link.indexOf('#'), name = at < 0 ? link : link.slice(0, at), fragment = at < 0 ? '' : link.slice(at);
			const target = name ? this.app.metadataCache.getFirstLinkpathDest(name.replace(/^\//, ''), source) : this.file(source);
			return target ? target.path + fragment : undefined;
		});
	}
	private async commit(path: string, before: string | null, after: string) {
		const book = notePath(path), target = this.file(book);
		if (before === null) {
			if (this.app.vault.getAbstractFileByPath(book)) throw Error('This path was created after the preview. Choose a new path.');
			await this.writeBook(book, undefined, '', after, this.plugin.settings.inheritReadingTags);
		} else {
			if (!target) throw Error('This note was moved or removed. Reload the list.');
			await this.write(target, before, after);
		}
	}
	commitTable(path: string, before: string | null, after: string) {
		return this.queue(async () => {
			await this.commit(path, before, after);
		});
	}
	commitEdits(edits: NoteEdit[]) {
		return this.queue(async () => {
			const files = new Map<string, TFile>();
			for (const { path, before } of edits) {
				const file = this.file(path);
				if (!file || files.has(path) || await this.text(file) !== before)
					throw Error(`The note changed. Refresh before saving ${path}.`);
				files.set(path, file);
			}
			const saved: NoteEdit[] = [];
			try {
				for (const edit of edits) {
					const file = files.get(edit.path)!;
					if (this.file(edit.path) !== file) throw Error(`Note moved: ${edit.path}`);
					await this.write(file, edit.before, edit.after, () => saved.push(edit));
				}
			} catch (error) {
				const unresolved: string[] = [];
				for (const { path, before, after } of saved.reverse()) {
					try {
						const file = files.get(path)!;
						if (this.file(path) !== file) throw Error('Note moved');
						await this.write(file, after, before);
					} catch { unresolved.push(path); }
				}
				if (unresolved.length) throw Error(`Could not undo all changes. Check ${unresolved.join(', ')}. ${String(error)}`);
				throw error;
			}
		});
	}
	saveBatch(destination: string, additions: Addition[]) {
		return this.queue(async () => {
			if (!additions.length) return;
			const book = notePath(destination);
			const target = this.file(book);
			const before = target ? await this.text(target) : '';
			await this.writeBook(
				book,
				target,
				before,
				addCards(before, additions),
				this.plugin.settings.inheritReadingTags,
			);
		});
	}
	save(destinations: { book?: string; table: boolean; note?: string; placement?: TablePlacement }, a: Addition, inherit: boolean) {
		return this.queue(async () => {
			const { table } = destinations;
			const book = destinations.book === undefined ? undefined : notePath(destinations.book);
			if (!book && !table) throw Error('Choose where to save this word.');
			if (!tidy(a.word) || a.word.length > 200 || a.example.length > 1000)
				throw Error('Use a word up to 200 characters and an example up to 1,000.');
			const source = this.file(destinations.note ?? a.source?.path ?? '');
			if ((a.source || table) && !source)
				throw Error('Open the original note and select the word again.');
			if (book && source && notePath(source.path).toLowerCase() === book.toLowerCase())
				throw Error('Choose a separate vocabulary note.');
			const article = source ? await this.text(source) : '';
			if (a.source) {
				const current = relocate(article, a.source);
				if (!current || current.context !== a.source.context)
					throw Error('The passage changed. Select the word again.');
				a = { ...a, source: current };
			}
			const find = (text: string) => parseBook(text).find((c) => matchesCard(c, a.word, a.language));
			const placement = destinations.placement;
			const selected = placement && !placement.create ? wordTables(article).find(t => t.from === placement.offset) : undefined;
			const previous = placement ? (selected ? find(article.slice(selected.from, selected.to)) : undefined) : find(article);
			if (!book) {
				const id = previous?.id || crypto.randomUUID();
				const next = footer(article, undefined, { id }, a, placement);
				const card = parseBook(next).find(c => c.id === id);
				if (!card?.id) throw Error('Unable to verify the new row.');
				await this.write(source!, article, next);
				return { ...card, book: source!.path };
			}
			const target = this.file(book);
			const before = target ? await this.text(target) : '';
			const after = addCard(before, a, (table && previous?.id) || crypto.randomUUID());
			const card = find(after);
			if (!card?.id) throw Error('Unable to verify the vocabulary entry.');
			const updated = table ? footer(article, book, card, a, destinations.placement) : undefined;
			await this.writeBook(book, target, before, after, inherit);
			if (updated !== undefined) {
				try {
					await this.write(source!, article, updated);
				} catch (e) {
					throw Error(
						'Saved to the separate word list. Retry to update the source table. ' + String(e),
					);
				}
			}
			return { ...card, book };
		});
	}
	async jump(p: Passage, book: string) {
		const file =
			this.file(p.path) ??
			this.app.metadataCache.getFirstLinkpathDest(p.path.replace(/\.md$/i, ''), book);
		if (!file || file.extension !== 'md') throw Error('Source note not found.');
		const leaf = this.app.workspace.getLeaf('tab');
		await leaf.openFile(file, { state: { mode: 'source' } });
		if (!(leaf.view instanceof MarkdownView)) return;
		const editor = leaf.view.editor;
		const hit = relocate(editor.getValue(), p);
		if (!hit) throw Error('The passage moved or is ambiguous. Search for “' + p.form + '”.');
		const from = { line: hit.line, ch: hit.col },
			to = { line: hit.line, ch: hit.col + hit.form.length };
		editor.setSelection(from, to);
		editor.scrollIntoView({ from, to }, true);
		editor.focus();
	}
}
