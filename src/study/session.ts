import { Notice, TFile } from 'obsidian';
import type Plugin from '../main';
import { ensureAttachmentFolder } from '../attachmentPaths';
import { grade, stats, practiceOptions, restoreOptions, restoreQuestion, wordListAction } from './core';
import type { Round, Options, Question } from './core';
import { VoiceDB, Player } from './voice';
import { compareDictation } from '../dictationCheck';

export function button(el: HTMLElement, text: string, run: () => unknown, primary = false) {
	const b = el.createEl('button', { text, cls: primary ? 'mod-cta' : '' });
	b.onclick = () => {
		b.disabled = true;
		void Promise.resolve()
			.then(run)
			.catch((e: unknown) => new Notice(String(e)))
			.finally(() => {
				b.disabled = false;
			});
	};
	return b;
}
export function line(el: HTMLElement) {
	return el.createDiv('vl-row');
}
function escapeMd(text: string) {
	return text.replace(/[\r\n]+/g, ' ').replace(/[\\|<>[\]*_#\x60!]/g, '\\$&');
}
function detail(q: Question) {
	return q.missing ? 'Missing audio' : q.wrong ? 'Incorrect' : 'Correct';
}
function report(r: Round) {
	if (r.options.mode === 'Listen only') {
		const rows = [
			'# Listening practice · ' + r.date,
			'',
			'Ungraded · ' + r.options.order,
			'',
			'## Answer key',
			'',
		];
		r.questions
			.filter((t) => !t.missing)
			.forEach((q, i) => rows.push(i + 1 + '. ' + escapeMd(q.text) + ' · ' + escapeMd(q.item.topic)));
		const skipped = r.questions.filter((t) => t.missing);
		if (skipped.length)
			rows.push('', '## Missing audio', '', ...skipped.map((q) => '- ' + escapeMd(q.text)));
		return rows.join('\n');
	}
	const rows = [
		'# Dictation · ' + r.date,
		'',
		r.options.mode + ' · ' + r.options.order,
		'',
		stats(r.questions),
		'',
	];
	for (const topic of new Set(r.questions.map((q) => q.item.topic))) {
		const list = r.questions.filter((q) => q.item.topic === topic);
		rows.push(
			'## ' + escapeMd(topic),
			'',
			stats(list),
			'',
			'| Word | Type | Correct answer | Your answer | Result | Source | Unavailable sources |',
			'|---|---|---|---|---|---|---|',
		);
		for (const q of list) {
			rows.push(
				'| ' +
					[
						q.item.word,
						q.kind,
						q.text,
						q.answer ?? '—',
						q.wrong && r.options.mode !== 'Listen & write on paper'
							? grade(q, r.options)
							: detail(q),
						q.source ?? '—',
						q.failures?.join(', ') ?? '',
					]
						.map(escapeMd)
						.join(' | ') +
					' |',
			);
		}
		rows.push('');
	}
	return rows.join('\n');
}
export function results(el: HTMLElement, r: Round) {
	if (r.options.mode === 'Listen only') {
		const list = el.createEl('ol');
		for (const q of r.questions)
			if (!q.missing) list.createEl('li', { text: q.text + ' · ' + q.item.topic });
		return;
	}
	el.createEl('h3', { text: stats(r.questions) });
	for (const topic of new Set(r.questions.map((q) => q.item.topic))) {
		const qs = r.questions.filter((q) => q.item.topic === topic);
		el.createEl('h4', { text: topic + ' · ' + stats(qs) });
		const groups = new Map<string, Question[]>();
		for (const q of qs) {
			const list = groups.get(q.item.key) ?? [];
			list.push(q);
			groups.set(q.item.key, list);
		}
		for (const list of groups.values()) {
			const w = list[0]!.item;
			const d = el.createEl('details');
			d.open = list.some((q) => q.wrong || q.missing);
			d.createEl('summary', {
				text:
					(list.some((q) => q.wrong) ? '✗ ' : list.some((q) => q.missing) ? '⚠ ' : '✓ ') +
					w.word +
					' · ' +
					w.meaning,
			});
			for (const q of list) {
				d.createEl('p', { text: q.kind + ' · ' + detail(q) + ' · ' + q.text });
				if (q.wrong && r.options.mode !== 'Listen & write on paper') {
					const row = d.createDiv();
					row.createEl('strong', { text: grade(q, r.options) + ' ' });
					for (const c of compareDictation(q.answer ?? '', q.text)) {
						const bad = c.kind !== 'correct' || c.actual !== c.expected;
						row.createSpan({ text: c.actual || '＿', cls: bad ? 'vl-error' : '' });
					}
				}
			}
		}
	}
}

export type HistoryFolder = 'History' | 'Archived' | 'Trash';
const validId = (id: string) => /^[a-f0-9-]{36}$/.test(id);

export class Sessions {
	db: VoiceDB;
	player: Player;
	options: Options;
	active = new Map<string, Round>();
	saving = new Set<string>();
	get app() {
		return this.plugin.app;
	}
	constructor(readonly plugin: Plugin) {
		this.db = new VoiceDB(plugin);
		this.player = new Player(this.db);
		this.options = practiceOptions(this.app.loadLocalStorage('vl-defaults') as Partial<Options>);
	}
	private pending = Promise.resolve();
	private removed = new Set<string>();
	get ids() {
		const ids: unknown = this.app.loadLocalStorage('vl-rounds');
		return Array.isArray(ids)
			? [...new Set(ids.filter((id): id is string => typeof id === 'string' && validId(id)))]
			: [];
	}
	get folders() {
		const raw = this.app.loadLocalStorage('vl-round-folders') as Record<string, HistoryFolder> | null;
		return { ...raw };
	}
	move(ids: string[], folder: HistoryFolder) {
		const current = new Set(this.ids);
		if (ids.some((id) => !current.has(id) || this.removed.has(id) || this.saving.has(id)))
			throw Error('These sessions changed or are being saved. Reopen history and try again.');
		const folders = this.folders;
		for (const id of ids) {
			if (folder === 'History') delete folders[id];
			else folders[id] = folder;
		}
		this.app.saveLocalStorage('vl-round-folders', folders);
	}
	async erase(ids: string[]) {
		const targets = [...new Set(ids)];
		const folders = this.folders;
		const current = new Set(this.ids);
		if (
			!targets.length ||
			targets.some(
				(id) =>
					!current.has(id) ||
					folders[id] !== 'Trash' ||
					this.saving.has(id) ||
					this.removed.has(id),
			)
		)
			throw Error('Only sessions currently in Trash can be permanently deleted.');
		// Stop old worksheet controls from recreating a deleted session while queued saves drain.
		for (const id of targets) this.removed.add(id);
		const done = new Set<string>();
		try {
			await this.pending;
			await this.db.withStorage(async () => {
				const fs = this.db.fs;
				for (const id of targets) {
					const path = `${this.db.dir}/${id}.json`;
					for (const file of [path + '.new', path + '.old', path])
						if (await fs.exists(file)) await fs.remove(file);
					done.add(id);
					this.active.delete(id);
				}
			});
		} finally {
			for (const id of targets) if (!done.has(id)) this.removed.delete(id);
			if (done.size) {
				const latest = this.folders;
				for (const id of done) delete latest[id];
				this.app.saveLocalStorage(
					'vl-rounds',
					this.ids.filter((id) => !done.has(id)),
				);
				this.app.saveLocalStorage('vl-round-folders', latest);
			}
		}
	}
	async get(id: string, cache = true) {
		if (!this.ids.includes(id) || this.removed.has(id)) return;
		const active = this.active.get(id);
		if (active) return active;
		await this.db.open();
		if (this.active.has(id)) return this.active.get(id);
		const path = this.db.dir + '/' + id + '.json';
		const file = (await this.db.fs.exists(path)) ? path : path + '.old';
		if (!(await this.db.fs.exists(file))) return;
		const r = JSON.parse(await this.db.fs.read(file)) as Round;
		if (r.id !== id) return;
		r.options = restoreOptions(r.options);
		r.questions.forEach(restoreQuestion);
		if (this.removed.has(id)) return;
		if (this.active.has(id)) return this.active.get(id);
		if (cache) this.active.set(id, r);
		return r;
	}
	private dirty = new Map<string, Round>();
	save(r: Round) {
		if (this.removed.has(r.id) || !validId(r.id)) return;
		this.active.set(r.id, r);
		if (!this.ids.includes(r.id)) this.app.saveLocalStorage('vl-rounds', [r.id, ...this.ids]);
		if (this.dirty.has(r.id)) return;
		this.dirty.set(r.id, r);
		this.pending = this.pending
			.then(() =>
				this.db.withStorage(async () => {
					this.dirty.delete(r.id);
					const fs = this.db.fs,
						path = this.db.dir + '/' + r.id + '.json';
					await fs.write(path + '.new', JSON.stringify(r));
					if (await fs.exists(path)) {
						if (await fs.exists(path + '.old')) await fs.remove(path + '.old');
						await fs.rename(path, path + '.old');
					}
					await fs.rename(path + '.new', path);
					if (await fs.exists(path + '.old')) await fs.remove(path + '.old');
				}),
			)
			.catch((e: unknown) => {
				this.dirty.delete(r.id);
				new Notice('Could not save progress. ' + String(e));
			});
	}
	answer(r: Round, q: Question, text: string) {
		if (this.removed.has(r.id) || r.finished || this.saving.has(r.id)) return;
		q.answer = text.slice(0, 1000);
		const group = r.questions.filter((t) => !t.missing && t.item.key === q.item.key);
		if (group.every((t) => t.answer !== undefined))
			for (const t of group) t.wrong = !!grade(t, r.options);
		this.save(r);
	}
	async note(r: Round, paper = false) {
		const vault = this.app.vault;
		const folder = this.plugin.settings.attachmentsFolder + '/Dictation';
		await ensureAttachmentFolder(vault, folder);
		const path =
			folder + '/' + r.date + ' ' + (paper ? 'Worksheet' : 'Report') + ' ' + r.id.slice(0, 12) + '.md';
		const parts = [
			'# Dictation worksheet · ' + r.date,
			'',
			'Answer in Live Preview or Reading view. Responses are saved on this device.',
			'',
		];
		let topic = '';
		if (paper)
			r.questions.forEach((q, i) => {
				if (topic !== q.item.topic) {
					topic = q.item.topic;
					parts.push('## ' + escapeMd(topic), '');
				}
				parts.push('§§§vocablab-study', r.id + ' ' + i, '§§§', '');
			});
		if (paper) parts.push('§§§vocablab-study', r.id + ' finish', '§§§', '');
		const content = paper ? parts.join('\n').replace(/§/g, '\x60') : report(r);
		const old = vault.getAbstractFileByPath(path);
		if (old instanceof TFile && (await vault.read(old)) === content) return path;
		return (
			await vault.create(old ? path.replace('.md', '-' + crypto.randomUUID() + '.md') : path, content)
		).path;
	}
	async finish(r: Round) {
		if (this.removed.has(r.id)) throw Error('This practice session was deleted.');
		if (this.saving.has(r.id) || r.finished) return;
		this.saving.add(r.id);
		try {
			const paper = r.options.mode === 'Listen & write on paper' || r.options.mode === 'Listen only';
			if (!paper) for (const q of r.questions) if (!q.missing) q.wrong = !!grade(q, r.options);
			if (!r.report) r.report = await this.note(r);
			this.save(r);
			const action = wordListAction(r.options);
			if (action !== 'Off' && r.options.syncBook) {
				const rows = r.questions.filter(
					(q) => !q.missing && (action === 'All practiced words' || q.wrong),
				);
				if (rows.length)
					await this.plugin.reader.books.saveBatch(
						r.options.syncBook,
						rows.map(({ item, kind, text }) => ({
							word: item.word,
							plural: item.plural,
							meaning: item.meaning,
							language: item.language ?? 'german',
							tags: [
								'Dictation/' + (item.topic.replace(/[^\p{L}\p{N}_-]/gu, '') || 'Practice'),
							],
							example: kind === 'Example' ? text : item.example,
							note: '',
						})),
					);
			}
			r.finished = true;
			this.save(r);
		} finally {
			this.saving.delete(r.id);
		}
	}
	async renderPaper(source: string, el: HTMLElement) {
		const [id, index] = source.trim().split(' ');
		const r = id ? await this.get(id) : undefined;
		if (!r || r.options.mode !== 'Markdown worksheet') {
			el.setText('This exercise is not available on this device.');
			return;
		}
		const panel = el.createDiv('vl-study');
		if (index === 'finish') {
			const show = () => {
				panel.empty();
				results(panel, r);
			};
			if (r.finished) show();
			else
				button(
					panel,
					'Submit worksheet (blanks count as incorrect)',
					async () => {
						await this.finish(r);
						show();
					},
					true,
				);
			return;
		}
		const q = r.questions[Number(index)];
		if (!q) return;
		const row = line(panel);
		row.createSpan({
			text:
				Number(index) +
				1 +
				' · ' +
				q.kind +
				(q.kind === 'Article' ? ' ' + q.item.word.replace(/^\S+ /, '') : ''),
		});
		if (q.missing) {
			row.createSpan({ text: 'Skipped · audio unavailable' });
			return;
		}
		button(row, 'Play', async () => {
			await this.db.open();
			const current = r.finished ? { ...q } : q;
			await this.player.run(current, r.options);
			if (current.missing) {
				if (!r.finished) this.save(r);
				row.setText('Skipped · audio unavailable');
			}
		});
		const input = row.createEl('input', {
			type: 'text',
			attr: { placeholder: 'Your answer', maxlength: '1000' },
		});
		input.value = q.answer ?? '';
		input.disabled = !!r.finished;
		input.oninput = () => {
			if (r.finished || this.removed.has(r.id)) {
				input.value = q.answer ?? '';
				input.disabled = true;
				return;
			}
			r.cursor = Number(index);
			this.answer(r, q, input.value);
		};
	}
}
