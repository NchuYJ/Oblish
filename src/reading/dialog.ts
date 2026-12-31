import { field } from './field';
import { Modal, Notice } from 'obsidian';
import { parseTags } from '../vocabulary';
import { button, line } from '../study/session';
import type { Sessions } from '../study/session';
import { capture, Player } from '../study/voice';
import { tidy } from './format';
import type { Passage } from './format';
import type { Books, Indexed, SelectionOrigin } from './store';
import { withIcon } from '../ui';

function check(el: HTMLElement, title: string, initial: boolean) {
	const label = line(el).createEl('label');
	const input = label.createEl('input', { type: 'checkbox' });
	input.checked = initial;
	label.createSpan({ text: ' ' + title });
	return input;
}
export class SaveDialog extends Modal {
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
		const el = this.contentEl;
		el.addClass('vl-dialog');
		this.setTitle('Save to word list');
		const file = this.origin?.file;
		const destination = this.books.plugin.settings.wordListDestination ?? 'book';
		const table = !!file && destination !== 'book';
		const toBook = !file || destination !== 'table';
		if (table)
			el.createDiv({
				cls: 'vl-save-target',
				text: `${toBook ? 'Also append to' : 'Append to'} the end of ${file.path}`,
			});
		if (!file && destination !== 'book')
			el.createDiv({
				cls: 'vl-save-target',
				text: 'No source note. Choose a separate word list below.',
			});
		const book = toBook
			? field(
					el,
					'Word list · choose a note or enter a new path',
					[this.existing?.book, ...this.books.paths].find((p) => p && p !== file?.path) ??
						'Reading vocabulary.md',
				)
			: undefined;
		if (book) {
			const list = el.createEl('datalist');
			list.id = crypto.randomUUID();
			for (const f of this.app.vault.getMarkdownFiles())
				if (f !== file) list.createEl('option', { value: f.path });
			book.setAttribute('list', list.id);
		}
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
				const card = await this.books.save(
					{ book: book?.value, table },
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
export class NoteDialog extends Modal {
	constructor(
		private books: Books,
		private card: Indexed,
		private saved: () => void,
	) {
		super(books.app);
	}
	onOpen() {
		this.setTitle(this.card.word);
		this.contentEl.addClass('vl-dialog');
		for (const note of this.card.notes) this.contentEl.createEl('p', { text: note });
		const input = field(this.contentEl, 'Personal note', '', true);
		const controls = line(this.contentEl);
		controls.addClass('vl-dialog-footer');
		button(controls, 'Cancel', () => this.close());
		button(
			controls,
			'Add note',
			async () => {
				if (!tidy(input.value)) throw Error('Enter a note.');
				await this.books.update(this.card, input.value);
				this.close();
				this.saved();
			},
			true,
		);
		input.focus();
	}
}
export class AudioDialog extends Modal {
	private stop?: () => void;
	private player: Player;
	private closed = false;
	constructor(
		private sessions: Sessions,
		private card: Indexed,
		private saved?: () => void,
	) {
		super(sessions.db.app);
		this.player = new Player(sessions.db);
	}
	onOpen() {
		this.setTitle(this.card.word);
		this.contentEl.addClass('vl-dialog');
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
		el.createEl('p', {
			text: 'Record up to 60 seconds. Voice notes stay on this device and are excluded from dictation.',
		});
		const controls = el.createDiv();
		const build = (title: string, key: string, lang: string) => {
			const row = line(controls);
			row.addClass('vl-list-item');
			row.createEl('strong', { text: title });
			const clips = lang === 'memo' ? db.list(key, lang) : [db.selected(key, lang)].filter(Boolean);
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
		build('Pronunciation', c.word, c.language);
		build('Voice note', c.id, 'memo');
		for (const example of c.examples) build(example, example, c.language);
	}
}
