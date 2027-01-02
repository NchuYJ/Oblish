import { ItemView, Notice, TFile, WorkspaceLeaf } from 'obsidian';
import { capture } from './voice';
import {
	generate,
	loose,
	modes,
	scanVocabulary,
	sources,
	strict,
	types,
	withFallback,
	wordListAction,
} from './core';
import { shuffled } from './algorithms';
import type { Options, Question, Round, Scan, Word } from './core';
import { button, line, results, Sessions } from './session';
import { guide, preview, languagePrompts, wordListSettings, select, tick, scanResults } from './setup';
import { languageTitle, locales } from './languages';
import { notePath } from '../reading/store';
import { withIcon } from '../ui';
import { renderHistory } from './history';

export const STUDY = 'vocablab-study';
export class StudyView extends ItemView {
	icon = 'headphones';
	private words: Word[] = [];
	private picked = new Set<string>();
	private path = '';
	private draftPath = '';
	private scans?: Scan[];
	private listsOnly = false;
	private scannedListsOnly = false;
	private epoch = 0;
	private stopRecord?: () => void;
	private sequence = 0;
	private get o() {
		return this.s.options;
	}
	private get player() {
		return this.s.player;
	}
	constructor(
		leaf: WorkspaceLeaf,
		readonly s: Sessions,
	) {
		super(leaf);
	}
	getViewType() {
		return STUDY;
	}
	getDisplayText() {
		return 'Topic dictation';
	}
	async onOpen() {
		this.contentEl.addClass('vl-study');
		this.home();
		await this.s.db.open();
	}
	async onClose() {
		this.stop();
	}
	loadReading(path: string, words: Word[]) {
		this.scans = undefined;
		this.listsOnly = this.scannedListsOnly = false;
		this.path = this.draftPath = path;
		this.words = words;
		this.picked = new Set(words.map((w) => this.group(w)));
		this.home();
	}
	private stop() {
		this.epoch++;
		this.sequence++;
		this.stopRecord?.();
		this.stopRecord = undefined;
		this.player.stop();
	}
	private page(title: string, section: 'practice' | 'history' | 'recordings' = 'practice') {
		this.stop();
		const el = this.contentEl;
		el.empty();
		el.scrollTop = 0;
		const page = el.createDiv('vl-page');
		const header = page.createDiv('vl-page-header');
		header.createEl('h2', { text: title });
		const nav = header.createEl('nav', { cls: 'vl-tabs', attr: { 'aria-label': 'Dictation' } });
		for (const [id, label, icon, run] of [
			['practice', 'New practice', 'headphones', () => this.home()],
			['history', 'Resume & history', 'history', () => this.history()],
			['recordings', 'My recordings', 'mic', () => this.voices()],
		] as const) {
			const item = withIcon(button(nav, label, run), icon);
			if (section === id) item.setAttribute('aria-current', 'page');
		}
		return page;
	}
	private group(w: Word) {
		return w.topic + ' / ' + w.section;
	}
	private selected() {
		return this.words
			.filter((w) => this.picked.has(this.group(w)))
			.map((w) => withFallback(w, this.o.fallbackLanguage));
	}
	private pref() {
		this.app.saveLocalStorage('vl-defaults', this.o);
	}
	private home(previous?: HTMLElement) {
		const scroll = previous?.scrollTop ?? 0;
		const topicScroll = previous?.querySelector('.vl-groups')?.scrollTop ?? 0;
		const collapsed = new Set(
			Array.from(
				previous?.querySelectorAll('.vl-groups details:not([open]) summary') ?? [],
				(s) => s.textContent,
			),
		);
		const playbackOpen = !!previous?.querySelector('.vl-playback[open]');
		const focused = previous?.ownerDocument.activeElement?.getAttribute('aria-label');
		const el = this.page('Topic dictation');
		el.addClass('vl-setup');
		const grid = el.createDiv('vl-grid');
		const left = grid.createDiv('vl-panel'),
			right = grid.createDiv('vl-panel');
		const o = this.o;
		const bar = el.createDiv('vl-practice-bar');
		const status = bar.createSpan({ attr: { role: 'status' } });
		let questionSummary = '';
		let hasQuestions = false;
		const updateSource = () => {
			const stale = changed();
			start.disabled = !hasQuestions || stale;
			status.setText(
				stale && this.path
					? 'Source changed. Scan vocabulary to refresh the selection.'
					: questionSummary,
			);
		};
		const refresh = () => {
			this.pref();
			const items = this.selected();
			right.toggleClass(
				'vl-has-german',
				items.some((w) => w.language === 'german'),
			);
			const n = generate(items, o).length;
			questionSummary = `${items.length} ${items.length === 1 ? 'word' : 'words'} · ${n} ${n === 1 ? 'question' : 'questions'} · ${o.mode}`;
			hasQuestions = n > 0;
			updateSource();
		};
		withIcon(left.createEl('h3', { text: 'Source and topics' }), 'book-open');
		left.createEl('small', {
			text: 'Choose a note or folder. Scans saved word lists and tables with a word column such as Word, 单词 or Deutsch.',
		});
		const source = line(left);
		source.addClass('vl-source-path');
		const input = source.createEl('input', {
			cls: 'vl-path',
			type: 'text',
			attr: { placeholder: 'Select a note or folder', 'aria-label': 'Source note or folder' },
		});
		const list = left.createEl('datalist');
		list.id = crypto.randomUUID();
		input.setAttribute('list', list.id);
		for (const f of this.app.vault.getAllLoadedFiles())
			if (!(f instanceof TFile) || f.extension === 'md') list.createEl('option', { value: f.path });
		input.value =
			this.draftPath ||
			this.path ||
			(this.words.length ? '' : String(this.app.loadLocalStorage('vl-path') ?? this.app.workspace.getActiveFile()?.path ?? ''));
		if (this.words.length && !this.path) input.placeholder = 'Selected word lists';
		const sourcePath = () => input.value.trim().replace(/\/+$/, '');
		const changed = () => sourcePath() !== this.path || this.listsOnly !== this.scannedListsOnly;
		input.oninput = () => {
			this.draftPath = input.value;
			updateSource();
		};
		const scanButton = button(
			source,
			'Scan vocabulary',
			async () => {
				const path = sourcePath();
				const onlyLists = this.listsOnly;
				const file = this.app.vault.getAbstractFileByPath(path);
				if (!file || !path || (file instanceof TFile && file.extension !== 'md'))
					throw Error('Choose a Markdown note or folder in this vault.');
				const files =
					file instanceof TFile
						? [file]
						: this.app.vault
								.getMarkdownFiles()
								.filter((f) => f.path.startsWith(path + '/'))
								.sort((a, b) => a.path.localeCompare(b.path));
				const scans: Scan[] = [];
				const epoch = this.epoch;
				for (const f of files) {
					if (epoch !== this.epoch || sourcePath() !== path || onlyLists !== this.listsOnly) return;
					const md = await this.s.plugin.reader.books.text(f);
					scans.push(scanVocabulary(f.path, md, onlyLists));
				}
				if (epoch !== this.epoch || sourcePath() !== path || onlyLists !== this.listsOnly) return;
				this.scans = scans;
				this.scannedListsOnly = onlyLists;
				this.words = scans.flatMap((s) => s.words);
				this.path = path;
				this.draftPath = path;
				this.app.saveLocalStorage('vl-path', path);
				this.picked = new Set(this.words.map((w) => this.group(w)));
				this.home();
			},
			!this.words.length,
		);
		input.onkeydown = (e) => {
			if (e.key === 'Enter' && !e.isComposing) {
				e.preventDefault();
				scanButton.click();
			}
		};
		tick(line(left), 'VocabLab lists only', this.listsOnly, (checked) => {
			this.listsOnly = checked;
			updateSource();
		});
		guide(left);
		if (this.scans?.length) scanResults(left, this.scans);
		else if (this.words.length)
			left.createEl('small', {
				text: 'Using the entries sent from your reading note or word list. Scanning replaces this selection with all matching rows in the source.',
			});
		const tools = line(left);
		tools.addClass('vl-topic-tools');
		tools.hidden = !this.words.length;
		tools.createSpan({ text: 'Sections' });
		const selectSections = (checked: boolean) => {
			this.picked = new Set(checked ? this.words.map((w) => this.group(w)) : []);
			groups.querySelectorAll('input').forEach((box) => {
				box.checked = checked;
			});
			drawPrompts();
			refresh();
		};
		button(tools, 'Select all', () => selectSections(true));
		button(tools, 'Clear', () => selectSections(false));
		if (!this.words.length)
			left.createEl('p', {
				cls: 'vl-empty-state',
				text: this.scans
					? this.scans.length
						? 'No eligible words. Review the scan results or copy the Markdown template.'
						: 'This folder contains no Markdown notes.'
					: 'Scan vocabulary to choose sections for practice.',
			});
		if (this.words.some((w) => w.unmarked)) {
			select(
				left,
				'Language for unmarked rows',
				Object.keys(locales).map(languageTitle),
				languageTitle(o.fallbackLanguage ?? 'german'),
				(v) => {
					o.fallbackLanguage = v.toLowerCase();
					this.home(grid);
				},
			);
		}
		const groups = left.createDiv('vl-groups');
		for (const topic of new Set(this.words.map((w) => w.topic))) {
			const d = groups.createEl('details');
			d.open = !collapsed.has(topic);
			d.createEl('summary', { text: topic });
			const items = this.words.filter((w) => w.topic === topic);
			for (const section of new Set(items.map((w) => w.section))) {
				const rows = items.filter((w) => w.section === section),
					id = this.group(rows[0]!);
				tick(line(d), (section || 'All') + ' · ' + rows.length, this.picked.has(id), (b) => {
					if (b) this.picked.add(id);
					else this.picked.delete(id);
					drawPrompts();
					refresh();
				});
			}
		}
		withIcon(right.createEl('h3', { text: 'Practice settings' }), 'sliders-horizontal');
		select(right, 'Mode', modes, o.mode, (v) => {
			o.mode = v as Options['mode'];
			this.home(grid);
		});
		const descriptions = {
			'Listen only': 'Listen or write on paper. View the answer key at the end, without grading.',
			'Listen & write on paper': 'Write on paper, then mark your mistakes for a score.',
			Interactive: 'Type each answer. Review results after the last question.',
			'Markdown worksheet': 'Answer in a Markdown note and submit the worksheet for grading.',
		};
		right.createEl('small', { text: descriptions[o.mode] });
		const drawPrompts = languagePrompts(right, o, () => this.selected(), refresh);
		select(right, 'Order', ['Group by word', 'Shuffle within topics', 'Group by type'], o.order, (v) => {
			o.order = v;
			refresh();
		});
		const playback = right.createEl('details', { cls: 'vl-help vl-playback' });
		playback.open = playbackOpen;
		const summary = playback.createEl('summary');
		const playbackLabel = () =>
			summary.setText(
				`Playback · ${o.speed}× · ${o.repeat} ${o.repeat === 1 ? 'play' : 'plays'} · ${o.gap} s pause`,
			);
		playbackLabel();
		const priorities = sources.flatMap((a) =>
			sources
				.filter((b) => b !== a)
				.map((b) => [a, b, sources.find((c) => c !== a && c !== b)!].join(' → ')),
		);
		select(playback, 'Audio priority', priorities, o.priority.join(' → '), (v) => {
			o.priority = v.split(' → ') as Options['priority'];
			refresh();
		});
		const languages = new Set(
			this.words.map((w) => withFallback(w, o.fallbackLanguage).language ?? 'german'),
		);
		if (!languages.size) languages.add(o.fallbackLanguage ?? 'german');
		const names = [...languages].flatMap((l) => this.player.voices(l).map((v) => v.name));
		select(
			playback,
			'System voice',
			['Automatic', ...names],
			names.includes(o.voice) ? o.voice : 'Automatic',
			(v) => {
				o.voice = v;
				refresh();
			},
		);
		if (!names.length)
			playback.createEl('small', {
				text: 'No matching offline voice detected. Dictionary and personal audio are still available.',
			});
		for (const [key, title, values] of [
			['speed', 'Speed', [0.5, 0.75, 1, 1.25, 1.5]],
			['repeat', 'Repetitions', [1, 2, 3, 4, 5]],
			['gap', 'Pause (seconds)', [1, 2, 3, 4, 5, 8, 10, 15, 20, 30]],
		] as const)
			select(playback, title, values.map(String), String(o[key]), (v) => {
				o[key] = Number(v);
				playbackLabel();
				refresh();
			});
		if (o.mode === 'Interactive' || o.mode === 'Markdown worksheet') {
			const grading = select(
				right,
				'Grading',
				['Smart', 'Strict', 'Relaxed', 'Custom'],
				o.preset,
				(v) => {
					Object.assign(
						o,
						v === 'Strict'
							? strict
							: v === 'Relaxed'
								? loose
								: v === 'Smart'
									? { ...strict, spaces: false }
									: {},
					);
					o.preset = v;
					this.home(grid);
				},
			);
			const details = right.createEl('details', { cls: 'vl-help' });
			details.open = o.preset === 'Custom';
			details.createEl('summary', { text: 'Grading rules' });
			for (const [k, t] of [
				['strictCase', 'Check capitalization'],
				['punctuation', 'Check punctuation'],
				['article', 'Check articles'],
				['spaces', 'Check extra spaces'],
				['alternative', 'Accept ae / oe / ue / ss'],
			] as const) {
				const row = line(details);
				if (k === 'article' || k === 'alternative') row.addClass('vl-german-only');
				tick(row, t, o[k], (v) => {
					o[k] = v;
					grading.value = o.preset = 'Custom';
					refresh();
				});
			}
		}
		wordListSettings(right, o, this.s.plugin.settings.readingBooks, refresh);

		const start = button(
			bar,
			'Check audio & preview',
			() => {
				if (wordListAction(o) !== 'Off') {
					if (!o.syncBook) throw Error('Enter a Markdown word list path.');
					o.syncBook = notePath(o.syncBook);
				}
				if (changed()) throw Error('Scan vocabulary to use the selected source.');
				return this.prepare(generate(this.selected(), o), o);
			},
			true,
		);
		withIcon(start, 'audio-lines');
		refresh();
		grid.scrollTop = scroll;
		groups.scrollTop = topicScroll;
		if (focused)
			Array.from(grid.querySelectorAll('select'))
				.find((control) => control.getAttribute('aria-label') === focused)
				?.focus({ preventScroll: true });
	}
	private async prepare(qs: Question[], options: Options) {
		if (!qs.length) throw Error('Choose a topic and at least one available question type.');
		const el = this.page('Audio check'),
			epoch = this.epoch;
		const o = JSON.parse(JSON.stringify(options)) as Options;
		const status = el.createEl('p');
		if (wordListAction(o) !== 'Off')
			el.createEl('small', {
				text: `${wordListAction(o)} will be added to ${o.syncBook} after practice.`,
			});
		await this.s.db.open();
		for (let i = 0; i < qs.length; i++) {
			if (epoch !== this.epoch) return;
			const q = qs[i]!;
			status.setText('Checking ' + (i + 1) + ' / ' + qs.length);
			await this.player.run(q, o, true);
			if (i % 8 === 0) await new Promise((resolve) => window.setTimeout(resolve, 1));
		}
		if (epoch !== this.epoch) return;
		const missing = qs.filter((q) => q.missing);
		preview(el, qs);
		status.setText(
			sources.map((t) => t + ' ' + qs.filter((q) => q.source === t).length).join(' · ') +
				' · Missing audio ' +
				missing.length,
		);
		if (missing.length) {
			const d = el.createEl('details');
			d.createEl('summary', { text: 'Unavailable audio · skipped during practice' });
			missing.forEach((q) => d.createEl('p', { text: q.text }));
			button(el, 'Record missing audio', () => this.voices(missing));
		}
		if (missing.length === qs.length) {
			el.createEl('p', { text: 'No scorable questions' });
			return;
		}
		button(
			el,
			'Start ' + o.mode,
			async () => {
				const r: Round = {
					id: crypto.randomUUID(),
					date: new Date().toLocaleDateString('sv-SE').replace(/[^\d-]/g, '-'),
					options: o,
					questions: qs,
					cursor: 0,
				};
				this.s.save(r);
				await this.resume(r);
			},
			true,
		);
	}
	private async history() {
		const el = this.page('Resume & history', 'history');
		const epoch = this.epoch;
		await renderHistory(
			el,
			this.s,
			(r) => this.resume(r),
			() => this.epoch === epoch,
		);
	}
	private async resume(r: Round) {
		if (r.finished) {
			const el = this.page(r.options.mode === 'Listen only' ? 'Answer key' : 'Results', 'history');
			const tools = line(el);
			for (const [title, filter] of [
				['Practice again', () => true],
				['Review mistakes', (q: Question) => q.wrong],
				['Retry missing audio', (q: Question) => q.missing],
			] as const) {
				const list = r.questions.filter(filter);
				if (list.length)
					button(tools, title, () => {
						const words = [...new Map(r.questions.map((q) => [q.item.key, q.item])).values()];
						if (title === 'Practice again')
							return this.prepare(generate(words, r.options), r.options);
						const qs = [...new Set(list.map((q) => q.item.topic))].flatMap((topic) => {
							const part = list.filter((q) => q.item.topic === topic);
							if (r.options.order === 'Group by type')
								return types.flatMap((k) => shuffled(part.filter((q) => q.kind === k)));
							if (r.options.order === 'Shuffle within topics') return shuffled(part);
							return shuffled([...new Set(part.map((q) => q.item.key))]).flatMap((key) =>
								part.filter((q) => q.item.key === key),
							);
						});
						return this.prepare(
							qs.map(({ kind, item, text }) => ({ kind, item, text })),
							r.options,
						);
					});
			}
			results(el, r);
			return;
		}
		if (r.options.mode === 'Markdown worksheet') {
			if (!r.paper || !this.app.vault.getAbstractFileByPath(r.paper)) {
				r.paper = await this.s.note(r, true);
				this.s.save(r);
			}
			await this.app.workspace.openLinkText(r.paper, '', true);
			await this.history();
			return;
		}
		if (r.review) {
			this.review(r);
			return;
		}
		this.exercise(r);
	}
	private review(r: Round) {
		const el = this.page('Check your paper · mark mistakes');
		r.questions
			.filter((q) => !q.missing)
			.forEach((q, i) => {
				tick(line(el), i + 1 + ' ' + q.text, !!q.wrong, (b) => {
					q.wrong = b;
					this.s.save(r);
				});
			});
		button(
			el,
			'Save results',
			async () => {
				await this.s.finish(r);
				await this.resume(r);
			},
			true,
		);
	}
	private exercise(r: Round) {
		const listening = r.options.mode === 'Listen only';
		const continuous = listening || r.options.mode === 'Listen & write on paper';
		const el = this.page(r.options.mode);
		const box = el.createDiv('vl-exercise');
		const label = box.createEl('h3'),
			progress = box.createEl('progress');
		progress.max = r.questions.length;
		const state = box.createEl('p');
		const row = line(box);
		const input = box.createEl('input', {
			cls: 'vl-answer',
			type: 'text',
			attr: {
				placeholder: 'Type an answer and press Enter',
				maxlength: '1000',
				autocomplete: 'off',
				spellcheck: 'false',
			},
		});
		if (continuous) input.remove();
		if (listening)
			box.createEl('small', { text: 'Write on paper. Leave this tab open for continuous playback.' });
		const keys = line(box);
		if (!continuous)
			for (const ch of 'äöüßÄÖÜ')
				button(keys, ch, () => {
					input.setRangeText(ch, input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end');
					input.focus();
					draft();
				});
		const next = line(box);
		const current = () => r.questions[r.cursor];
		const draft = () => {
			const q = current();
			if (q && !continuous) {
				q.answer = input.value;
				this.s.save(r);
			}
		};
		input.oninput = draft;
		const halt = () => {
			this.sequence++;
			this.player.stop();
		};
		const show = () => {
			while (current()?.missing) r.cursor++;
			this.s.save(r);
			const q = current();
			progress.value = r.cursor;
			keys.hidden = continuous || !q || (q.item.language ?? 'german') !== 'german';
			if (!q) {
				halt();
				box.empty();
				box.createEl('h3', { text: 'End of practice' });
				if (listening) {
					button(box, 'Finish without grading', async () => {
						await this.s.finish(r);
						await this.history();
					});
					button(
						box,
						'Show answer key',
						async () => {
							await this.s.finish(r);
							await this.resume(r);
						},
						true,
					);
					return;
				}
				button(
					box,
					continuous ? 'Show answer key' : 'Submit and view results',
					async () => {
						if (continuous) {
							r.review = true;
							this.s.save(r);
							this.review(r);
						} else {
							await this.s.finish(r);
							await this.resume(r);
						}
					},
					true,
				);
				return;
			}
			const number = r.questions.slice(0, r.cursor + 1).filter((t) => !t.missing).length;
			label.setText(
				q.item.topic +
					' · ' +
					languageTitle(q.item.language ?? 'german') +
					' · ' +
					q.kind +
					' ' +
					number +
					' / ' +
					r.questions.filter((t) => !t.missing).length,
			);
			state.setText(q.kind === 'Article' ? q.item.word.replace(/^\S+ /, '') : 'Ready');
			input.value = q.answer ?? '';
			if (!continuous) input.focus();
		};
		const play = async () => {
			halt();
			const n = this.sequence;
			await this.s.db.open();
			while (n === this.sequence && current()) {
				const q = current()!;
				for (let i = 0; i < r.options.repeat; i++) {
					if (n !== this.sequence) return;
					if (q.kind !== 'Article') state.setText('Playing ' + (i + 1) + ' / ' + r.options.repeat);
					const ok = await this.player.run(q, r.options);
					if (n !== this.sequence) return;
					if (!ok) break;
					if (i + 1 < r.options.repeat || (continuous && r.cursor + 1 < r.questions.length)) {
						for (let left = r.options.gap; left > 0; left--) {
							if (n !== this.sequence) return;
							if (q.kind !== 'Article')
								state.setText(
									(i + 1 < r.options.repeat ? 'Repeat in ' : 'Next in ') + left + ' s',
								);
							await new Promise((resolve) => window.setTimeout(resolve, 1000));
						}
					}
				}
				if (n !== this.sequence) return;
				if (!continuous && !q.missing) {
					if (q.kind !== 'Article') state.setText('Your turn');
					input.focus();
					return;
				}
				r.cursor++;
				show();
			}
		};
		const start = () => void play().catch((e: unknown) => new Notice(String(e)));
		const submit = (skip = false) => {
			halt();
			const q = current();
			if (!q) return;
			if (!continuous) this.s.answer(r, q, skip ? '' : input.value);
			r.cursor++;
			show();
			if (current()) start();
		};
		button(row, continuous ? 'Play / Resume' : 'Play / Replay', start, true);
		button(row, 'Pause', () => {
			halt();
			state.setText('Paused');
		});
		button(next, 'Skip', () => submit(true));
		if (continuous) {
			button(next, 'Previous', () => {
				halt();
				let pos = r.cursor - 1;
				while (pos >= 0 && r.questions[pos]?.missing) pos--;
				if (pos >= 0) r.cursor = pos;
				show();
				start();
			});
			button(next, 'Replay', start);
		}
		if (!continuous) button(next, 'Submit ↵', () => submit(), true);
		input.onkeydown = (e) => {
			if (e.isComposing) return;
			if (e.key === 'Enter') {
				e.preventDefault();
				submit();
			}
			if (e.key === 'Escape') halt();
			if (e.key === 'F4') {
				e.preventDefault();
				start();
			}
		};
		show();
		if (!continuous && current()) start();
	}
	private voices(subset?: Question[]) {
		const el = this.page('My recordings', 'recordings');
		const db = this.s.db;
		const sync = el.createEl('details', { cls: 'vl-help' });
		sync.createEl('summary', { text: 'Recording sync · ' + (db.enabled ? 'On' : 'Local only') });
		sync.createEl('p', {
			text: 'Verify that the repository is private and the database is untracked. Unencrypted packs are readable by repository members and may remain in Git history after deletion.',
		});
		tick(
			line(sync),
			'I verified these conditions. Sync pronunciation recordings via Obsidian Git.',
			db.enabled,
			(b) => {
				this.app.saveLocalStorage('vl-private-sync', b);
				this.voices(subset);
			},
		);
		if (db.enabled)
			button(sync, 'Merge now', async () => {
				await db.sync();
				this.voices(subset);
			});
		const rows = subset ?? [
			...generate(this.selected(), { ...this.o, kinds: [...types] }),
			...generate(this.selected(), { ...this.o, kinds: ['Word'] }),
			...generate(this.selected(), { ...this.o, kinds: ['Article'] }),
		];
		const unique = [...new Map(rows.map((q) => [q.item.language + '/' + q.text, q])).values()];
		if (!unique.length) {
			el.createEl('p', { text: 'Load a word list in New practice to record pronunciations.' });
			return;
		}
		const filters = line(el);
		const query = filters.createEl('input', {
			type: 'search',
			attr: { placeholder: 'Search words or topics', 'aria-label': 'Search recordings' },
		});
		const count = el.createEl('p'),
			list = el.createDiv('vl-groups');
		let only = false;
		const render = () => {
			list.empty();
			count.setText(
				'Recorded ' +
					unique.filter((q) => db.selected(q.text, q.item.language)).length +
					' / ' +
					unique.length,
			);
			const filtered = unique.filter(
				(q) =>
					(q.item.topic + ' ' + q.text).toLowerCase().includes(query.value.toLowerCase()) &&
					(!only || !db.selected(q.text, q.item.language)),
			);
			for (const q of filtered.slice(0, 100)) {
				const row = line(list);
				row.addClass('vl-list-item');
				row.createSpan({ text: q.text });
				const clip = db.selected(q.text, q.item.language);
				if (clip)
					button(row, 'Preview', () => {
						this.player.stop();
						return this.player.output(clip.audio);
					});
				button(row, clip ? 'Record again' : 'Record', () => this.record(q, subset));
			}
			if (filtered.length > 100)
				list.createEl('p', { text: 'Showing the first 100 matches. Search to narrow the list.' });
		};
		query.oninput = render;
		tick(filters, 'Unrecorded only', false, (b) => {
			only = b;
			render();
		});
		render();
	}
	private record(q: Question, subset?: Question[]) {
		const el = this.page(q.text, 'recordings'),
			epoch = this.epoch;
		const db = this.s.db;
		const bar = line(el);
		const message = el.createEl('p', { text: 'Record up to 60 seconds. Preview before saving.' });
		button(
			bar,
			'Start recording',
			async () => {
				if (this.stopRecord) return;
				this.player.stop();
				const start = bar.querySelector('button');
				const stop = await capture(
					(audio) => {
						if (this.epoch !== epoch) return;
						this.stopRecord = undefined;
						message.setText('Recording ready');
						bar.empty();
						button(bar, 'Preview', () => {
							this.player.stop();
							return this.player.output(audio);
						});
						button(bar, 'Record again', () => this.record(q, subset));
						button(
							bar,
							'Save',
							async () => {
								await db.save(q.text, audio, q.item.language);
								this.voices(subset);
							},
							true,
						);
					},
					(s) => {
						message.setText(s);
						this.stopRecord = undefined;
						if (start) start.hidden = false;
					},
				);
				if (this.epoch !== epoch) {
					stop();
					return;
				}
				this.stopRecord = stop;
				message.setText('Recording…');
				if (start) start.hidden = true;
			},
			true,
		);
		button(bar, 'Stop recording', () => this.stopRecord?.());
		button(el, 'Back to list', () => this.voices(subset));
		for (const c of db.list(q.text, q.item.language)) {
			const row = line(el);
			row.createSpan({ text: new Date(c.time).toLocaleString() });
			button(row, 'Preview', () => {
				this.player.stop();
				return this.player.output(c.audio);
			});
			button(row, db.selected(q.text, q.item.language) === c ? 'Current take' : 'Use this take', () => {
				db.choose(c);
				this.record(q, subset);
			});
		}
	}
}
