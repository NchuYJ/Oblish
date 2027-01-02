import { field, withIcon } from '../ui';
import { Modal, Notice } from 'obsidian';
import type { Editor, TFile } from 'obsidian';
import { parseTags } from '../vocabulary';
import { button, line } from '../study/session';
import type { Sessions } from '../study/session';
import { capture, Player } from '../study/voice';
import { tidy, wordTables } from './format';
import type { Passage } from './format';
import type { Books, Indexed, SelectionOrigin } from './store';

function check(el: HTMLElement, title: string, initial: boolean) {
	const label = line(el).createEl('label');
	const input = label.createEl('input', { type: 'checkbox' });
	input.checked = initial;
	label.createSpan({ text: ' ' + title });
	return input;
}
export class SaveDialog extends Modal {
	private closed = false;
	constructor(
		private books: Books,
		private origin: SelectionOrigin | undefined,
		private options: Passage[],
		private language: string,
		private definition: string,
		private saved: (c: Indexed) => void,
		private query: string,
		private existing?: Indexed,
	) {
		super(books.app);
	}
	onOpen() {
		this.closed = false;
		void this.render().catch(error => this.contentEl.createEl('p', { text: String(error) }));
	}
	onClose() { this.closed = true; this.contentEl.empty(); }
	private async render() {
		const el = this.contentEl;
		el.addClass('vl-dialog');
		this.setTitle('Save to word list');
		const context = this.books.noteContext(this.origin?.file);
		const file = context?.file;
		const destination = this.books.plugin.settings.wordListDestination ?? 'book';
		const modeField = el.createEl('label', { cls: 'vl-field' });
		modeField.createSpan({ text: 'Save to' });
		const mode = modeField.createEl('select', { cls: 'vl-location', attr: { 'aria-label': 'Save destination' } });
		mode.createEl('option', { value: 'book', text: 'Separate word list' });
		if (file) {
			mode.createEl('option', { value: 'table', text: 'Word list in current note' });
			mode.createEl('option', { value: 'both', text: 'Both' });
		}
		mode.value = file ? destination : 'book';
		const target = el.createDiv();
		if (file) target.createEl('small', { text: file.path });
		const positionField = target.createEl('label', { cls: 'vl-field' });
		positionField.createSpan({ text: 'Word list' });
		const position = positionField.createEl('select', { cls: 'vl-location', attr: { 'aria-label': 'Word table position' } });
		const editor = context?.editor;
		const cursor = editor ? editor.posToOffset(editor.getCursor('to')) : undefined;
		const snapshot = file ? await this.books.text(file) : '';
		if (this.closed) return;
		const tables = wordTables(snapshot);
		if (tables.length > 1) position.createEl('option', { value: '', text: 'Choose a word list' });
		for (const table of tables) position.createEl('option', { value: String(table.from), text: table.label });
		if (cursor !== undefined) position.createEl('option', { value: 'cursor', text: 'New word list at cursor' });
		position.createEl('option', { value: 'end', text: 'New word list at end of note' });
		const containing = cursor === undefined ? undefined : tables.find(table => cursor >= table.from && cursor <= table.to);
		position.value = containing ? String(containing.from) : tables.length === 1 ? String(tables[0]!.from) : tables.length > 1 ? '' : cursor !== undefined ? 'cursor' : 'end';
		const name = field(target, 'New word list name', 'Reading vocabulary');
		name.maxLength = 120;
		const updatePosition = () => { name.parentElement!.hidden = position.value !== 'cursor' && position.value !== 'end'; };
		position.onchange = updatePosition;
		updatePosition();
		target.createEl('small', { text: 'Rename a list by editing its bold title. Move the entire list with its %% markers to keep its ID.' });
		if (!file && destination !== 'book')
			el.createDiv({
				cls: 'vl-save-target',
				text: 'Open a Markdown note to create or choose a word list in it.',
			});
		const bookContainer = el.createDiv();
		const book = field(bookContainer, 'Word list · choose a note or enter a new path',
			[this.existing?.book, ...this.books.paths].find((p) => p && p !== file?.path) ?? 'Reading vocabulary.md');
		const updateTarget = () => { target.hidden = mode.value === 'book'; bookContainer.hidden = mode.value === 'table'; };
		mode.onchange = updateTarget;
		updateTarget();
		if (file) button(bookContainer, 'New word list in current note', () => {
			mode.value = 'table';
			position.value = cursor === undefined ? 'end' : 'cursor';
			updateTarget(); updatePosition(); name.focus();
		});
		const list = el.createEl('datalist');
		list.id = crypto.randomUUID();
		for (const f of this.app.vault.getMarkdownFiles())
			if (f !== file) list.createEl('option', { value: f.path });
		book.setAttribute('list', list.id);
		let passage = this.options[0];
		const forms = el.createDiv('vl-word-forms');
		const word = field(forms, 'Word or phrase', this.existing?.word ?? this.query);
		if (this.language === 'english' || this.language === 'german')
			el.createEl('small', {
				text:
					this.language === 'english'
						? 'For dictation, save the base form (book). The source link keeps the original wording.'
						: 'Include the article with German nouns, for example das Buch and die Bücher.',
			});
		const plural =
			this.language === 'german'
				? field(forms, 'Plural (optional)', this.existing?.plural ?? '')
				: undefined;
		const meaning = field(el, 'Definition', this.definition || this.existing?.meanings[0] || '', true);
		const choose =
			this.options.length > 1
				? el.createEl('select', { cls: 'vl-location', attr: { 'aria-label': 'Source location' } })
				: null;
		const example = field(el, 'Example', passage?.context ?? '', true);
		if (choose) {
			choose.createEl('option', { text: 'Choose the source location', value: '' });
			this.options.forEach((p, i) =>
				choose.createEl('option', {
					text: `L${p.line + 1} C${p.col + 1} · ${p.context}`,
					value: String(i),
				}),
			);
			choose.onchange = () => {
				if (!choose.value) {
					passage = undefined;
					example.value = '';
					return;
				}
				passage = this.options[Number(choose.value)]!;
				example.value = passage.context;
			};
		}
		const extra = el.createDiv();
		const note = field(extra, 'Personal note', '', true);
		const tags = field(extra, 'Tags');
		tags.placeholder = '#reading #topic';
		const inherited = file ? this.books.tags(file) : [];
		const inherit = check(
			extra,
			'Include note tags ' + inherited.map((t) => '#' + t).join(' '),
			this.books.plugin.settings.inheritReadingTags,
		);
		inherit.parentElement!.parentElement!.hidden = !file;
		const record = check(extra, 'Record pronunciation or a voice note after saving', false);
		const buttons = line(el);
		buttons.addClass('vl-dialog-footer');
		button(buttons, 'Cancel', () => this.close());
		button(
			buttons,
			'Save to word list',
			async () => {
				if (choose && !choose.value) throw Error('Choose the source location.');
				const table = mode.value !== 'book', toBook = mode.value !== 'table';
				if (table && !position.value) throw Error('Choose a word list, or create a new one.');
				const create = position.value === 'cursor' || position.value === 'end';
				const selected = tables.find(list => String(list.from) === position.value);
				const placement = table ? {
					snapshot, offset: create ? position.value === 'cursor' ? cursor! : snapshot.length : selected!.from,
					create, id: selected?.id, name: name.value,
				} : undefined;
				const card = await this.books.save(
					{ book: toBook ? book.value : undefined, table, note: file?.path, placement },
					{
						word: tidy(word.value),
						language: this.language,
						source: passage,
						meaning: tidy(meaning.value),
						example: tidy(example.value),
						plural: plural?.value.trim(),
						note: tidy(note.value),
						tags: parseTags(tags.value + ' ' + (inherit.checked ? inherited.join(' ') : '')),
					},
					inherit.checked,
				);
				this.close();
				new Notice(`Saved to ${card.book}${table && toBook ? ' and the note table' : ''}.`);
				if (record.checked) this.saved(card);
			},
			true,
		);
	}
}
export class NewWordListDialog extends Modal {
	private snapshot: string;
	private offset: number;
	constructor(private books: Books, private file: TFile, editor: Editor) {
		super(books.app);
		this.snapshot = editor.getValue();
		this.offset = editor.posToOffset(editor.getCursor('to'));
	}
	onOpen() {
		this.setTitle('New word list at cursor');
		const el = this.contentEl;
		el.addClass('vl-dialog');
		const name = field(el, 'Word list name', 'Reading vocabulary');
		const tags = field(el, 'List tags');
		tags.placeholder = '#travel #books/chapter-1';
		name.maxLength = 120;
		el.createEl('small', { text: 'Create a Markdown table here, including inside an annotation. Each list has its own ID.' });
		const buttons = line(el);
		buttons.addClass('vl-dialog-footer');
		button(buttons, 'Cancel', () => this.close());
		button(buttons, 'Create word list', async () => {
			await this.books.createWordList(this.file, { snapshot: this.snapshot, offset: this.offset, name: name.value, create: true }, parseTags(tags.value));
			this.close();
			new Notice('Word list created. Choose it when saving a word.');
		}, true);
	}
	onClose() { this.contentEl.empty(); }
}
export type RecordingKind = 'all' | 'pronunciation' | 'memo' | 'examples';

export class AudioDialog extends Modal {
	private controls: RecordingControls;
	constructor(sessions: Sessions, private card: Indexed, saved?: () => void, kind: RecordingKind = 'all') {
		super(sessions.db.app);
		this.controls = new RecordingControls(this.contentEl, sessions, card, saved, kind);
	}
	onOpen() {
		this.setTitle(this.card.word);
		this.contentEl.addClass('vl-dialog');
		this.controls.onOpen();
	}
	onClose() { this.controls.onClose(); }
}

export class RecordingControls {
	private stop?: () => void;
	private player: Player;
	private closed = false;
	constructor(
		private contentEl: HTMLElement,
		private sessions: Sessions,
		private card: Indexed,
		private saved?: () => void,
		private kind: RecordingKind = 'all',
	) {
		this.player = new Player(sessions.db);
	}
	onOpen() {
		void this.sessions.db
			.open()
			.then(() => this.draw())
			.catch((e: unknown) => new Notice(String(e)));
	}
	onClose() {
		this.closed = true;
		this.stop?.();
		this.player.stop();
	}
	private draw() {
		if (this.closed) return;
		const { db } = this.sessions,
			c = this.card,
			el = this.contentEl;
		el.empty();
		el.createEl('small', { text: 'Up to 60 seconds. Voice notes stay on this device.' });
		const controls = el.createDiv();
		const build = (title: string, key: string, lang: string) => {
			const row = line(controls);
			row.addClass('vl-list-item');
			row.createEl('strong', { text: title });
			const clips = lang === 'memo' ? [...new Set(c.audioIds ?? [key])].flatMap(id => db.list(id, lang)) : [db.selected(key, lang)].filter(Boolean);
			clips.forEach((clip, i) => {
				if (clip)
					button(row, lang === 'memo' ? 'Play ' + (clips.length - i) : 'Play', () => {
						this.player.stop();
						return this.player.output(clip.audio);
					});
			});
			const record = button(row, 'Record', async () => {
				controls.hidden = true;
				this.player.stop();
				const status = el.createDiv();
				status.createEl('p', { text: 'Recording · ' + title });
				const failure = (s: string) => {
					this.stop = undefined;
					if (!this.closed) {
						new Notice(s);
						this.draw();
					}
				};
				try {
					const stop = await capture((audio) => {
						this.stop = undefined;
						if (this.closed) return;
						status.empty();
						status.createEl('p', { text: title });
						const actions = line(status);
						button(actions, 'Preview', () => this.player.output(audio));
						button(actions, 'Discard', () => {
							this.player.stop();
							this.draw();
						});
						button(
							actions,
							'Save recording',
							async () => {
								await db.save(key, audio, lang);
								this.saved?.();
								this.draw();
							},
							true,
						);
					}, failure);
					if (this.closed) {
						stop();
						return;
					}
					this.stop = stop;
					button(status, 'Stop recording', () => stop(), true);
				} catch (e) {
					failure(String(e));
				}
			});
			withIcon(record, 'mic');
		};
		if (this.kind === 'all' || this.kind === 'pronunciation') build('Pronunciation', c.word, c.language);
		if (this.kind === 'all' || this.kind === 'memo') build('Voice note', c.id, 'memo');
		if (this.kind === 'all' || this.kind === 'examples') for (const example of c.examples) build(example, example, c.language);
	}
}
