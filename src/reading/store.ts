import { getAllTags, MarkdownView, TFile } from 'obsidian';
import type Plugin from '../main';
import { ensureAttachmentFolder, parseAttachmentsFolder } from '../attachmentPaths';
import { parseTags } from '../vocabulary';
import {
	addCard,
	addCards,
	footer,
	locate,
	matchesCard,
	parseBook,
	relocate,
	tidy,
	updateRow,
} from './format';
import type { Addition, Card, Passage } from './format';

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
export function notePath(path: string) {
	const cleaned = parseAttachmentsFolder(path);
	if (!cleaned || /[#^[\]]/.test(cleaned))
		throw Error('Use a Markdown note path without #, ^ or brackets.');
	return cleaned.replace(/\.md$/i, '') + '.md';
}
export class Books {
	private pending = Promise.resolve();
	constructor(readonly plugin: Plugin) {}
	get app() {
		return this.plugin.app;
	}
	get paths() {
		return this.plugin.settings.readingBooks;
	}
	file(path: string) {
		const f = this.app.vault.getAbstractFileByPath(path);
		return f instanceof TFile ? f : undefined;
	}
	text(f: TFile) {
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
		const row = parseBook(editor.getValue()).find((c) =>
			card.id ? c.id === card.id : matchesCard(c, card.word, card.language),
		)?.row;
		if (row === undefined) return;
		const from = { line: row, ch: 0 };
		editor.setCursor(from);
		editor.scrollIntoView({ from, to: from }, true);
		editor.focus();
	}
	private async write(file: TFile, before: string, after: string) {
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
			await opened[0]!.save();
			return;
		}
		await this.app.vault.process(file, (md) => {
			if (md !== before) throw stale();
			return after;
		});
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
	commitTable(path: string, before: string | null, after: string) {
		return this.queue(async () => {
			const book = notePath(path);
			const target = this.file(book);
			if (before === null) {
				if (target) throw Error('This note was created after the preview. Reload before importing.');
				await this.writeBook(book, undefined, '', after, this.plugin.settings.inheritReadingTags);
			} else {
				if (!target) throw Error('This note was moved or removed. Reload the list.');
				await this.write(target, before, after);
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
	save(destinations: { book?: string; table: boolean }, a: Addition, inherit: boolean) {
		return this.queue(async () => {
			const { table } = destinations;
			const book = destinations.book === undefined ? undefined : notePath(destinations.book);
			if (!book && !table) throw Error('Choose where to save this word.');
			if (!tidy(a.word) || a.word.length > 200 || a.example.length > 1000)
				throw Error('Use a word up to 200 characters and an example up to 1,000.');
			const source = a.source ? this.file(a.source.path) : undefined;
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
			if (!book) {
				const next = footer(article, undefined, undefined, a);
				const card = find(next);
				if (!card?.id) throw Error('Unable to verify the new row.');
				await this.write(source!, article, next);
				return { ...card, book: source!.path };
			}
			const target = this.file(book);
			const before = target ? await this.text(target) : '';
			const after = addCard(before, a, (table && find(article)?.id) || crypto.randomUUID());
			const card = find(after);
			if (!card?.id) throw Error('Unable to verify the vocabulary entry.');
			const updated = table ? footer(article, book, card, a) : undefined;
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
