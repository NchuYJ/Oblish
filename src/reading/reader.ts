import { MarkdownRenderChild, MarkdownView, Notice } from 'obsidian';
import type Plugin from '../main';
import { button, type Sessions } from '../study/session';
import { Player } from '../study/voice';
import { WordListManager } from './manager';
import { withIcon } from '../ui';
import { AudioDialog, NoteDialog, SaveDialog } from './dialog';
import { Books, type Indexed, type SelectionOrigin } from './store';
import { headings, readingTable, rowKey, tidy } from './format';
import { bookWord, parseWords } from '../study/core';
import { prepareRow, prepareTable, restoreTable, popupSection } from './presentation';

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
			this.revision++;
			window.clearTimeout(this.refreshTimer);
			this.dismiss?.();
			this.player.stop();
			for (const el of this.sections.keys()) this.clear(el);
			this.sections.clear();
		});
	}
	manage(path?: string, mode: 'manage' | 'import' | 'export' = 'manage') {
		new WordListManager(this.books, path, mode).open();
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
	private audio(card: Indexed) {
		const show = (c: Indexed) =>
			new AudioDialog(this.sessions, c, () => void this.refresh().catch(error)).open();
		if (card.id) show(card);
		else void this.books.update(card).then(show).catch(error);
	}
	private async recordingsReady() {
		const db = this.sessions.db;
		if (!(await db.fs.exists(db.path))) return false;
		await db.open();
		return true;
	}
	private renderRecordings(el: HTMLElement, card: Indexed, compact: boolean) {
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
		const clip = db.selected(card.word, card.language);
		if (clip) play(compact ? 'Word' : 'My pronunciation', clip.audio);
		if (card.id)
			db.list(card.id, 'memo').forEach((v, i, all) =>
				play((compact ? 'Note ' : 'Voice note ') + (all.length - i), v.audio),
			);
	}
	private tables(el: HTMLElement, path: string) {
		const tables = el.matches('table') ? [el] : Array.from(el.querySelectorAll('table'));
		if (!tables.length) return;
		const rows = this.byFile.get(path)?.filter((c) => c.row !== undefined);
		if (!rows?.length) return;
		const byTerm = new Map<string, Indexed[]>();
		for (const c of rows) {
			const id = rowKey(c.word, c.language);
			if (!byTerm.has(id)) byTerm.set(id, []);
			byTerm.get(id)!.push(c);
		}
		for (const table of tables) {
			const titles = Array.from(table.querySelectorAll('thead th'), (th) => tidy(th.textContent ?? ''));
			if (titles.join('/') !== headings.join('/') || table.querySelector('.vl-table-actions')) continue;
			const body = Array.from(table.querySelectorAll('tbody tr'));
			const caption = table.createEl('caption', { cls: 'vl-table-actions' });
			table.prepend(caption);
			prepareTable(table, caption, rows.length);
			const practice = button(
				caption,
				'Practice this table',
				async () => {
					const file = this.books.file(path);
					if (!file) throw Error('Word list not found.');
					const words = parseWords(path, readingTable(await this.books.text(file)));
					if (!words.length) throw Error('No words found in this table.');
					await this.plugin.openStudy({ path, words });
				},
				true,
			);
			withIcon(practice, 'headphones');
			withIcon(
				button(caption, 'Manage words', () => this.manage(path)),
				'list',
			);
			const ready = this.recordingsReady().catch(error);
			body.forEach((tr, index) => {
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
						: rows[index] && same.includes(rows[index])
							? rows[index]
							: undefined;
				if (!notes || !audio) return;
				prepareRow(tr, cells, card?.word ?? cells[0]?.textContent ?? '');
				if (!card) return;
				button(notes.createDiv('vl-table-actions'), 'Add note', () => {
					new NoteDialog(this.books, card, () => void this.refresh().catch(error)).open();
				});
				const actions = audio.createDiv('vl-table-actions');
				button(actions, 'Record', () => this.audio(card));
				void ready
					.then((ok) => {
						if (ok) this.renderRecordings(actions, card, true);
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
		box.setAttribute('role', 'dialog');
		box.setAttribute('aria-label', 'Word details');
		const top = box.createDiv('vl-pop-header');
		const title = top.createDiv('vl-pop-title');
		const content = box.createDiv('vl-pop-content');
		const controls = box.createDiv('vl-pop-footer');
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
			title.createSpan({ text: c.language, cls: 'vl-lang' });
			if (c.plural) title.createEl('small', { text: 'Plural · ' + c.plural });
			controls.empty();
			content.empty();
			content.scrollTop = 0;
			const media = content.createDiv('vl-pop-media');
			void this.recordingsReady()
				.then((ok) => {
					if (ok) this.renderRecordings(media, c, false);
				})
				.catch(error);
			popupSection(content, 'Meaning', c.meanings, 'vl-definition');
			popupSection(content, 'My notes', c.notes, 'vl-thought');
			popupSection(content, 'Examples', c.examples, 'vl-example');
			if (c.tags.length) {
				const tags = content.createDiv('vl-tags');
				for (const tag of c.tags) tags.createSpan({ text: '#' + tag });
			}
			withIcon(
				button(controls, 'Record', () => {
					close();
					this.audio(c);
				}),
				'mic',
			);
			const file = this.books.file(path);
			let origin: SelectionOrigin | undefined;
			if (file && !this.books.paths.includes(path) && !span.closest('table')) {
				const block = span.closest('p,li,h1,h2,h3,h4,h5,h6');
				const form = span.textContent;
				origin = { file, form };
				if (block) {
					const range = doc.createRange();
					range.selectNodeContents(block);
					range.setEndBefore(span);
					origin.occurrence = range.toString().split(form).length - 1;
					origin.context = tidy(block.textContent ?? '');
				}
				for (const [el, s] of this.sections)
					if (el.contains(span)) {
						const b = s.bounds();
						if (b) {
							origin.line = b.lineStart;
							origin.last = b.lineEnd;
						}
					}
			}
			withIcon(
				button(controls, 'Dictionary', () => {
					close();
					this.lookup(c.word, c.language, origin);
				}),
				'book-open',
			);
			if (origin) {
				withIcon(
					button(controls, 'Save this passage', () => {
						close();
						return this.save(origin, c.language, '', c);
					}),
					'bookmark',
				);
			}
			withIcon(
				button(controls, 'Open entry', () => {
					close();
					if (c.row !== undefined) return this.books.openRow(c);
					return this.plugin.app.workspace.openLinkText(
						c.book.replace(/\.md$/i, '') + '#^vl-' + c.id,
						path,
						true,
					);
				}),
				'arrow-up-right',
			);
			if (!c.sources.length) return;
			const details = content.createEl('details', { cls: 'vl-sources' });
			details.createEl('summary', { text: 'Source locations · ' + c.sources.length });
			for (const s of c.sources)
				button(details, `${s.path} · L${s.line + 1} C${s.col + 1}`, () => {
					close();
					return this.books.jump(s, c.book);
				});
		};
		const initial =
			cards.find((c) => c.book === path && c.language === this.plugin.settings.language) ??
			cards.find((c) => c.book === path) ??
			cards.find((c) => c.language === this.plugin.settings.language) ??
			cards[0]!;
		if (cards.length > 1) {
			const picker = top.createEl('select', { attr: { 'aria-label': 'Word list' } });
			cards.forEach((c, i) =>
				picker.createEl('option', { text: c.word + ' · ' + c.book, value: String(i) }),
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
		box.style.left = Math.max(8, Math.min(r.left, w - box.offsetWidth - 10)) + 'px';
		const below = h - r.bottom - 14,
			above = r.top - 14;
		if (w <= 480 || Math.max(above, below) < 230) {
			box.classList.add('vl-pop-sheet');
			box.style.maxHeight = Math.max(100, Math.min(500, h - 20)) + 'px';
		} else if (below >= Math.min(340, box.offsetHeight + 80) || below >= above) {
			box.style.top = Math.max(8, r.bottom + 5) + 'px';
			box.style.maxHeight = Math.max(100, Math.min(480, below)) + 'px';
		} else {
			box.style.bottom = Math.max(8, h - r.top + 5) + 'px';
			box.style.maxHeight = Math.max(100, Math.min(480, above)) + 'px';
		}
	}
}
