import { MarkdownRenderChild, MarkdownView, Notice, Platform } from 'obsidian';
import type Plugin from '../main';
import { button, type Sessions } from '../study/session';
import { Player } from '../study/voice';
import { withIcon } from '../ui';
import { AudioDialog, RecordingControls, SaveDialog, type RecordingKind } from './dialog';
import { editWord } from './managerRow';
import { Books, type Indexed, type SelectionOrigin } from './store';
import { batchEdit, headings, parseBook, rowKey, tidy, wordTables } from './format';
import { bookWord, parseWords } from '../study/core';
import { applyColumns, prepareRow, prepareTable, restoreTable, popupSection, wordValues } from './presentation';
import { defaultPopupFields, stylePopup, visibleColumns } from './preferences';
import { readingDoubleClickQuery } from './doubleClick';

const key = (s: string) => tidy(s).toLowerCase();
const error = (e: unknown) => {
	new Notice(String(e));
};
export class Reader {
	readonly books: Books;
	private player: Player;
	private sections = new Map<
		HTMLElement,
		{ path: string; bounds: () => { lineStart: number; lineEnd: number } | null }
	>();
	private index = new Map<string, Indexed[]>();
	private byFile = new Map<string, Indexed[]>();
	private patterns: RegExp[] = [];
	private revision = 0;
	private refreshTimer = 0;
	private dismiss?: () => void;
	private loaded = true;
	constructor(
		private plugin: Plugin,
		private sessions: Sessions,
		private lookup: (word: string, language: string, origin?: SelectionOrigin) => void,
	) {
		this.books = new Books(plugin);
		this.player = new Player(sessions.db);
		const { workspace, vault } = plugin.app;
		const refresh = () => {
			window.clearTimeout(this.refreshTimer);
			this.refreshTimer = window.setTimeout(() => void this.refresh().catch(error), 180);
		};
		const visible = (path: string) => Array.from(this.sections.values()).some((s) => s.path === path);
		workspace.onLayoutReady(refresh);
		const refreshIfIndexed = (file: { path: string }) => {
			if (this.books.paths.includes(file.path) || visible(file.path)) refresh();
		};
		plugin.registerEvent(vault.on('modify', refreshIfIndexed));
		plugin.registerEvent(vault.on('create', refreshIfIndexed));
		plugin.registerEvent(vault.on('delete', refreshIfIndexed));
		plugin.registerEvent(
			vault.on('rename', (f, old) => {
				if (this.books.paths.some((p) => p === old || p.startsWith(old + '/'))) {
					void plugin
						.updateSettings({
							readingBooks: this.books.paths.map((p) =>
								p === old || p.startsWith(old + '/') ? f.path + p.slice(old.length) : p,
							),
						})
						.catch(error);
				}
			}),
		);
		plugin.registerMarkdownPostProcessor((el, ctx) => {
			if (el.closest('.markdown-source-view, .vl-study, .youglish-view')) return;
			const child = new MarkdownRenderChild(el);
			if (!visible(ctx.sourcePath) && !this.books.paths.includes(ctx.sourcePath)) refresh();
			this.sections.set(el, { path: ctx.sourcePath, bounds: () => ctx.getSectionInfo(el) });
			child.register(() => {
				this.sections.delete(el);
				this.clear(el);
			});
			ctx.addChild(child);
			this.paint(el, ctx.sourcePath);
			const target = (e: Event) => (e.target as HTMLElement)?.closest<HTMLElement>('.vl-term');
			let hover = 0;
			const cancel = () => window.clearTimeout(hover);
			child.register(cancel);
			child.registerDomEvent(el, 'mouseover', (e) => {
				const span = target(e);
				if (!span || e.buttons) return;
				cancel();
				hover = window.setTimeout(() => {
					if (span.isConnected && !span.ownerDocument.getSelection()?.toString())
						this.popup(span, ctx.sourcePath);
				}, 420);
			});
			child.registerDomEvent(el, 'mouseout', cancel);
			child.registerDomEvent(el, 'dblclick', (e) => {
				if (!this.loaded) return;
				const form = readingDoubleClickQuery(el, e, plugin.settings.readingDoubleClickLookup);
				if (!form) return;
				cancel(); this.dismiss?.(); e.stopPropagation();
				const leaf = workspace.getLeavesOfType('markdown').find(leaf => leaf.view.containerEl.contains(el));
				const view = leaf?.view;
				const origin = view instanceof MarkdownView ? this.selection(view, form) : undefined;
				this.lookup(form, plugin.settings.language, origin);
			});
			child.registerDomEvent(
				el,
				'click',
				(e) => {
					const span = target(e);
					if (span && !span.ownerDocument.getSelection()?.toString()) {
						cancel();
						this.popup(span, ctx.sourcePath, true);
					}
					const link = (e.target as HTMLElement)?.closest<HTMLAnchorElement>('a.internal-link');
					if (link && !e.ctrlKey && !e.metaKey) {
						const found = / · L(\d+) C(\d+)$/.exec(link.textContent ?? '');
						const form = link.nextElementSibling?.matches('strong')
							? link.nextElementSibling.textContent
							: undefined;
						if (!found || !form) return;
						const path = link.dataset.href?.replace(/\.md$/i, '') + '.md';
						const hit = this.byFile
							.get(ctx.sourcePath)
							?.flatMap((c) => c.sources)
							.find(
								(s) =>
									s.path === path &&
									s.line === +found[1]! - 1 &&
									s.col === +found[2]! - 1 &&
									s.form === form,
							);
						if (hit) {
							e.preventDefault();
							e.stopPropagation();
							void this.books.jump(hit, ctx.sourcePath).catch(error);
						}
					}
				},
				true,
			);
			child.registerDomEvent(el, 'keydown', (e) => {
				const span = target(e);
				if (span && e.key === 'Enter') {
					e.preventDefault();
					this.popup(span, ctx.sourcePath, true);
				}
			});
		});
		plugin.register(() => {
			this.loaded = false;
			this.revision++;
			window.clearTimeout(this.refreshTimer);
			this.dismiss?.();
			this.player.stop();
			for (const el of this.sections.keys()) this.clear(el);
			this.sections.clear();
		});
	}
	manage(path?: string, mode: 'manage' | 'import' | 'export' = 'manage', row?: number) {
		if (mode !== 'manage' && !Platform.isDesktopApp) { new Notice('Word list import and export are available on desktop.'); return; }
		void this.plugin.openWordLists(path, mode, row).catch(error);
	}
	selection(view: MarkdownView, form: string): SelectionOrigin | undefined {
		if (!view.file) return;
		const origin: SelectionOrigin = { file: view.file, form };
		if (view.getMode() === 'source') {
			const editor = view.editor,
				raw = editor.getSelection();
			if (tidy(raw) !== form) return;
			const pos = editor.offsetToPos(
				editor.posToOffset(editor.getCursor('from')) + raw.length - raw.trimStart().length,
			);
			return { ...origin, line: pos.line, col: pos.ch };
		}
		const selection = view.containerEl.ownerDocument.getSelection();
		if (!selection?.rangeCount || !view.containerEl.contains(selection.anchorNode)) return;
		const range = selection.getRangeAt(0);
		const node = range.startContainer;
		const block = (node.nodeType === 1 ? (node as HTMLElement) : node.parentElement)?.closest(
			'p,li,td,th,h1,h2,h3,h4,h5,h6',
		);
		if (block) {
			const pre = range.cloneRange();
			pre.selectNodeContents(block);
			pre.setEnd(node, range.startOffset);
			origin.context = tidy(block.textContent ?? '');
			origin.occurrence = pre.toString().split(form).length - 1;
		}
		for (const [el, s] of this.sections)
			if (el.contains(node)) {
				origin.file = this.books.file(s.path) ?? view.file;
				const b = s.bounds();
				if (b) {
					origin.line = b.lineStart;
					origin.last = b.lineEnd;
				}
				if (el === block) break;
			}
		return origin;
	}
	async practiceWords(path: string, table: string) {
		const words = parseWords(path, table);
		const topic = path.split('/').pop()!.replace(/\.md$/i, '');
		for (const card of await this.books.index()) {
			const locations = card.sources.filter(
				(p) =>
					p.path === path ||
					this.plugin.app.metadataCache.getFirstLinkpathDest(
						p.path.replace(/\.md$/i, ''),
						card.book,
					)?.path === path,
			);
			if (!locations.length) continue;
			const existing = words.find(
				(w) => w.language === card.language && key(w.word) === key(card.word),
			);
			const examples = locations.map((p) => p.context).filter((text) => card.examples.includes(text));
			if (existing) {
				existing.examples = [...new Set([...(existing.examples ?? []), ...examples])];
				existing.example = existing.examples[0] ?? '';
			} else words.push(bookWord(card, topic, 'Reading vocabulary', [...new Set(examples)]));
		}
		return words;
	}
	async save(
		origin: SelectionOrigin | undefined,
		language: string,
		definition = '',
		card?: Indexed,
		query = origin?.form ?? '',
	) {
		try {
			const candidates = origin ? await this.books.candidates(origin) : [];
			const matches = this.entries(query, origin?.file.path ?? '').filter(
				(c) => c.language === language,
			);
			const existing = card ?? (matches?.length === 1 ? matches[0] : undefined);
			new SaveDialog(
				this.books,
				origin,
				candidates,
				language,
				definition,
				(c) => this.audio(c),
				query,
				existing,
			).open();
		} catch (e) {
			error(e);
		}
	}
	async refresh() {
		window.clearTimeout(this.refreshTimer);
		this.dismiss?.();
		const rev = ++this.revision;
		const paths = new Set([...this.books.paths, ...Array.from(this.sections.values(), (s) => s.path)]);
		const cards = await this.books.index([...paths]);
		if (rev !== this.revision) return;
		this.index.clear();
		this.byFile.clear();
		for (const c of cards) {
			if (!this.byFile.has(c.book)) this.byFile.set(c.book, []);
			this.byFile.get(c.book)!.push(c);
			for (const term of new Set([c.word, ...c.sources.map((s) => s.form)].map(key))) {
				if (!term || term.length > 500) continue;
				if (!this.index.has(term)) this.index.set(term, []);
				this.index.get(term)!.push(c);
			}
		}
		const words = [...this.index.keys()]
			.sort((a, b) => b.length - a.length)
			.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
		const edge = '[\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}\\p{N}\\p{M}_]';
		// Keep imported lists below the regular expression size limit.
		this.patterns = [];
		let chunk: string[] = [],
			size = 0;
		const flush = () => {
			if (chunk.length)
				this.patterns.push(new RegExp(`(?:^|(?!${edge}).)(${chunk.join('|')})(?!${edge})`, 'gisu'));
			chunk = [];
			size = 0;
		};
		for (const word of words) {
			if (size + word.length > 24000) flush();
			chunk.push(word);
			size += word.length + 1;
		}
		flush();
		for (const [el, s] of this.sections) {
			if (el.querySelector('.vl-note-editor')) continue;
			this.clear(el);
			this.paint(el, s.path);
		}
	}
	private clear(el: HTMLElement) {
		restoreTable(el);
		for (const span of Array.from(el.querySelectorAll('.vl-term'))) {
			const parent = span.parentNode;
			span.replaceWith(span.textContent ?? '');
			parent?.normalize();
		}
	}
	private entries(term: string, path: string) {
		return (this.index.get(key(term)) ?? []).filter(
			(c) => c.book === path || this.books.paths.includes(c.book),
		);
	}
	recordInline(host: HTMLElement, card: Indexed, kind: RecordingKind) {
		const controls = new RecordingControls(host, this.sessions, card, () => void this.refresh().catch(error), kind);
		controls.onOpen();
		return () => controls.onClose();
	}
	private audio(card: Indexed, kind: 'all' | 'pronunciation' | 'memo' = 'all') {
		const show = (c: Indexed) =>
			new AudioDialog(this.sessions, c, () => void this.refresh().catch(error), kind).open();
		if (card.id) show(card);
		else void this.books.update(card).then(show).catch(error);
	}
	private async recordingsReady() {
		const db = this.sessions.db;
		if (!(await db.fs.exists(db.path))) return false;
		await db.open();
		return true;
	}
	private renderRecordings(el: HTMLElement, card: Indexed, compact: boolean, kind: 'all' | 'pronunciation' | 'memo' = 'all') {
		if (!el.parentElement) return;
		const db = this.sessions.db;
		const play = (label: string, audio: string) => {
			const b = button(el, label, () => {
				this.player.stop();
				return this.player.output(audio);
			});
			if (compact) {
				b.classList.add('vl-play');
				b.title = 'Play ' + label.toLowerCase();
				b.setAttribute('aria-label', b.title);
			}
		};
		const clip = kind === 'memo' ? undefined : db.selected(card.word, card.language);
		if (clip) play(compact ? 'Word' : 'My pronunciation', clip.audio);
		if (card.id && kind !== 'pronunciation')
			[...new Set(card.audioIds ?? [card.id])].flatMap(id => db.list(id, 'memo')).forEach((v, i, all) =>
				play((compact ? 'Note ' : 'Voice note ') + (all.length - i), v.audio),
			);
	}
	private async editRow(tr: Element, card: Indexed, addNote: boolean) {
		const file = this.books.file(card.book);
		if (!file || card.row === undefined) throw Error('Reopen this word list.');
		const before = await this.books.text(file);
		if (!tr.isConnected) return;
		const existing = tr.querySelector<HTMLElement>('.vl-note-editor');
		if (existing) { existing.querySelector('textarea')?.focus(); return; }
		const current = parseBook(before).find(row => row.row === card.row);
		if (!current || current.id !== card.id || current.word !== card.word || current.language !== card.language)
			throw Error('The row changed. Reopen this word list.');
		const host = tr.createEl('td', { cls: 'vl-note-editor vl-table-actions' });
		editWord(host, current, async edit => {
			const result = batchEdit(before, new Set([card.row!]), edit);
			if (result.changes.length) await this.books.commitTable(card.book, before, result.text);
		}, () => {
			host.remove();
			void this.refresh().catch(error);
		}, addNote);
	}
	private tables(el: HTMLElement, path: string) {
		const tables = el.matches('table') ? [el] : Array.from(el.querySelectorAll('table'));
		if (!tables.length) return;
		const rows = this.byFile.get(path)?.filter((c) => c.row !== undefined) ?? [];
		const bounds = this.sections.get(el)?.bounds();
		const scoped = bounds ? rows.filter(c => c.row! >= bounds.lineStart && c.row! <= bounds.lineEnd) : rows;
		const byTerm = new Map<string, Indexed[]>();
		for (const c of scoped) {
			const id = rowKey(c.word, c.language);
			if (!byTerm.has(id)) byTerm.set(id, []);
			byTerm.get(id)!.push(c);
		}
		const matching = tables.filter(table => Array.from(table.querySelectorAll('thead th'), th => tidy(th.textContent ?? '')).join('/') === headings.join('/'));
		const ordered = matching.reduce((sum, table) => sum + table.querySelectorAll('tbody tr').length, 0) === scoped.length;
		let offset = 0;
		for (const table of matching) {
			const body = Array.from(table.querySelectorAll('tbody tr'));
			const tableCards = ordered ? scoped.slice(offset, offset + body.length) : [];
			offset += body.length;
			if (table.querySelector('.vl-table-actions')) continue;
			const caption = table.createEl('caption', { cls: 'vl-table-actions' });
			table.prepend(caption);
			table.querySelector('thead tr')?.createEl('th', { text: 'Pronunciation', cls: 'vl-pronunciation-column' });
			const settings = this.plugin.settings;
			const languages = new Set(body.map((tr, i) => tableCards[i]?.language ||
				key(tr.querySelectorAll('td')[7]?.textContent ?? '') || settings.language));
			if (!languages.size) languages.add(settings.language);
			const headerColumns = [...languages].flatMap(language => visibleColumns(settings.wordListColumns, language));
			prepareTable(table, caption, body.length, headerColumns, settings.wordTableDensity, settings.wordTableFontScale, settings.wordTableLayout);
			applyColumns(table.querySelectorAll('thead th'), '_header', { _header: headerColumns });
			const practice = button(
				caption,
				'Practice this table',
				async () => {
					const file = this.books.file(path);
					if (!file) throw Error('Word list not found.');
					const text = await this.books.text(file), cards = parseBook(text);
					const candidates = wordTables(text).filter(table => {
						const current = cards.filter(card => card.row! > table.line && card.row! < table.last);
						return current.length === tableCards.length && current.every((card, i) => card.id === tableCards[i]?.id && card.word === tableCards[i]?.word);
					});
					if (candidates.length !== 1) throw Error('The table changed. Reopen the note or use Manage words to choose rows.');
					const target = candidates[0]!;
					const words = parseWords(path, text.slice(target.from, target.to));
					if (!words.length) throw Error('No words found in this table.');
					await this.plugin.openStudy({ path, words });
				},
				true,
			);
			withIcon(practice, 'headphones');
			practice.disabled = !body.length;
			withIcon(
				button(caption, 'Manage words', () => this.manage(path, 'manage', tableCards[0]?.row ?? bounds?.lineStart)),
				'list',
			);
			const ready = this.recordingsReady().catch(error);
			body.forEach((tr, index) => {
				const pronunciationCell = tr.createEl('td', { cls: 'vl-pronunciation-column' });
				const cells = tr.querySelectorAll('td');
				const notes = cells[3],
					audio = cells[4];
				const same =
					byTerm.get(
						rowKey(cells[0]?.textContent ?? '', key(cells[7]?.textContent ?? '') || 'german'),
					) ?? [];
				const card =
					same.length === 1
						? same[0]
						: tableCards[index] && same.includes(tableCards[index])
							? tableCards[index]
							: undefined;
				if (!notes || !audio) return;
				prepareRow(tr, cells, card?.word ?? cells[0]?.textContent ?? '');
				applyColumns(cells, card?.language || key(cells[7]?.textContent ?? '') || settings.language, settings.wordListColumns, headerColumns);
				if (!card) return;
				button(cells[0]!.createDiv('vl-table-actions vl-edit-actions'), 'Edit word', () => this.editRow(tr, card, false));
				button(notes.createDiv('vl-table-actions'), 'Add note', () => this.editRow(tr, card, true));
				const actions = audio.createDiv('vl-table-actions');
				const visible = visibleColumns(this.plugin.settings.wordListColumns, card.language);
				const pronunciation = visible.includes('Pronunciation') ? pronunciationCell.createDiv('vl-table-actions vl-recording-group') : undefined;
				const memo = visible.includes('Voice notes') ? actions.createDiv('vl-recording-group') : undefined;
				if (pronunciation) button(pronunciation, 'Record', () => this.audio(card, 'pronunciation'));
				if (memo) button(memo, 'Record', () => this.audio(card, 'memo'));
				void ready
					.then((ok) => {
						if (ok && pronunciation) this.renderRecordings(pronunciation, card, true, 'pronunciation');
						if (ok && memo) this.renderRecordings(memo, card, true, 'memo');
					})
					.catch(error);
			});
		}
	}
	private paint(el: HTMLElement, path: string) {
		if (path.startsWith(this.plugin.settings.attachmentsFolder + '/Dictation/')) return;
		this.tables(el, path);
		if (!this.patterns.length) return;
		const doc = el.ownerDocument;
		const walker = doc.createTreeWalker(el, 4);
		const nodes: Text[] = [];
		for (let n = walker.nextNode(); n; n = walker.nextNode()) {
			if (
				!n.parentElement?.closest(
					'a,pre,code,textarea,button,input,script,style,svg,math,.math,.vl-term,.vl-word-table th,.vl-word-table td:not(:first-child),.vl-table-actions,.youglish-note-entry,.markdown-source-view,[contenteditable=true]',
				)
			)
				nodes.push(n as Text);
		}
		for (const node of nodes) {
			let pos = 0;
			const frag = doc.createDocumentFragment();
			const matches = this.patterns.flatMap((pattern) => Array.from(node.data.matchAll(pattern)));
			if (this.patterns.length > 1)
				matches.sort((a, b) => a.index - b.index || b[1]!.length - a[1]!.length);
			for (const m of matches) {
				if (m.index + m[0].length - m[1]!.length < pos) continue;
				if (!this.entries(m[1]!, path).length) continue;
				const span = doc.createElement('span');
				span.className = 'vl-term';
				span.textContent = m[1]!;
				span.tabIndex = 0;
				span.setAttribute('role', 'button');
				frag.append(node.data.slice(pos, m.index + m[0].length - m[1]!.length), span);
				pos = m.index + m[0].length;
			}
			if (pos) {
				frag.append(node.data.slice(pos));
				node.replaceWith(frag);
			}
		}
	}
	private popup(span: HTMLElement, path: string, pinned = false) {
		this.dismiss?.();
		const cards = this.entries(span.textContent ?? '', path);
		if (!cards?.length) return;
		const doc = span.ownerDocument;
		const box = doc.body.createDiv('vl-pop');
		stylePopup(box, this.plugin.settings.wordPopup);
		box.setAttribute('role', 'dialog');
		box.setAttribute('aria-label', 'Word details');
		const top = box.createDiv('vl-pop-header');
		const title = top.createDiv('vl-pop-title');
		const content = box.createDiv('vl-pop-content');
		let timer = 0;
		const keep = () => window.clearTimeout(timer);
		const leave = () => {
			if (!pinned) timer = window.setTimeout(close, 350);
		};
		const outside = (e: Event) => {
			if (!box.contains(e.target as Node) && e.target !== span) close();
		};
		const escape = (e: KeyboardEvent) => {
			if (e.key === 'Escape') close();
		};
		const close = () => {
			keep();
			this.player.stop();
			box.remove();
			this.dismiss = undefined;
			span.removeEventListener('mouseleave', leave);
			doc.removeEventListener('pointerdown', outside, true);
			doc.removeEventListener('keydown', escape);
		};
		this.dismiss = close;
		span.addEventListener('mouseleave', leave);
		box.onmouseenter = keep;
		box.onmouseleave = leave;
		box.onpointerdown = () => {
			pinned = true;
			keep();
		};
		doc.addEventListener('pointerdown', outside, true);
		doc.addEventListener('keydown', escape);
		const show = (c: Indexed) => {
			this.player.stop();
			title.empty();
			title.createEl('strong', { text: c.word });
			content.empty(); content.scrollTop = 0;
			const fields = this.plugin.settings.wordPopupFields ?? defaultPopupFields;
			if (fields.includes('Language')) title.createSpan({ cls: 'vl-lang', text: c.language });
			const values = wordValues(c);
			for (const field of fields) {
				const lines = values[field];
				if (lines?.length) popupSection(content, field, lines, 'vl-' + field.toLowerCase());
			}
			const sound = fields.includes('Pronunciation'), memo = fields.includes('Voice notes');
			if (!sound && !memo) return;
			const media = content.createDiv('vl-pop-media');
			void this.recordingsReady().then(ok => {
				if (ok && media.parentElement) this.renderRecordings(media, c, false, sound ? memo ? 'all' : 'pronunciation' : 'memo');
			}).catch(error);
		};
		const initial =
			cards.find((c) => c.book === path && c.language === this.plugin.settings.language) ??
			cards.find((c) => c.book === path) ??
			cards.find((c) => c.language === this.plugin.settings.language) ??
			cards[0]!;
		if (cards.length > 1) {
			const picker = top.createEl('select', { attr: { 'aria-label': 'Word list' } });
			cards.forEach((c, i) =>
				picker.createEl('option', { text: c.word + (cards.some(other => other.language !== c.language) ? ' · ' + c.language : '') + ' · ' + String(i + 1), value: String(i) }),
			);
			picker.value = String(cards.indexOf(initial));
			picker.onchange = () => show(cards[Number(picker.value)]!);
		}
		const dismiss = button(top, '×', close);
		dismiss.classList.add('vl-pop-close');
		dismiss.setAttribute('aria-label', 'Close');
		dismiss.title = 'Close';
		show(initial);
		const r = span.getBoundingClientRect(),
			w = doc.documentElement.clientWidth,
			h = doc.documentElement.clientHeight;
		const left = Math.max(8, Math.min(r.left, w - box.offsetWidth - 10)) + 'px';
		const below = h - r.bottom - 14,
			above = r.top - 14;
		if (w <= 480 || Math.max(above, below) < 230) {
			box.classList.add('vl-pop-sheet');
			box.setCssStyles({ left, maxHeight: Math.max(100, Math.min(500, h - 20)) + 'px' });
		} else {
			const placeBelow = below >= Math.min(340, box.offsetHeight + 80) || below >= above;
			box.setCssStyles({
				left,
				[placeBelow ? 'top' : 'bottom']: Math.max(8, (placeBelow ? r.bottom : h - r.top) + 5) + 'px',
				maxHeight: Math.max(100, Math.min(480, placeBelow ? below : above)) + 'px',
			});
		}
	}
}
