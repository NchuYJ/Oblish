import {
	generate,
	promptKinds,
	types,
	wordHeaders,
	wordListAction,
	type Word,
	type Options,
	type Question,
	type Scan,
} from './core';
import { languageTitle } from './languages';
import { button, line } from './session';

export function select(
	el: HTMLElement,
	title: string,
	values: readonly string[],
	initial: string,
	set: (v: string) => void,
) {
	const row = line(el);
	row.addClass('vl-option');
	row.createSpan({ text: title });
	const input = row.createEl('select', { attr: { 'aria-label': title } });
	for (const value of values) input.createEl('option', { text: value, value });
	input.value = initial;
	input.onchange = () => set(input.value);
	return input;
}
export function tick(el: HTMLElement, text: string, checked: boolean, set: (b: boolean) => void) {
	const label = el.createEl('label');
	const box = label.createEl('input', { type: 'checkbox' });
	box.checked = checked;
	box.onchange = () => set(box.checked);
	label.createSpan({ text });
	return box;
}
export function languagePrompts(right: HTMLElement, o: Options, selected: () => Word[], refresh: () => void) {
	const prompts = right.createDiv('vl-prompts');
	const drawPrompts = () => {
		const focused = prompts.ownerDocument.activeElement;
		const index = Array.from(prompts.querySelectorAll('input')).findIndex((input) => input === focused);
		prompts.empty();
		const words = selected();
		if (!words.length) {
			prompts.createEl('small', {
				text: 'Select a topic to see practice options for each language.',
			});
			return;
		}
		for (const language of new Set(words.map((w) => w.language ?? 'german'))) {
			const items = words.filter((w) => (w.language ?? 'german') === language);
			const card = prompts.createDiv('vl-prompt-language');
			const german = language === 'german';
			const chosen = promptKinds(o, language);
			const title = line(card);
			title.createEl('strong', { text: languageTitle(language) + ' · ' + items.length });
			const reset = title.createEl('button', {
				text: 'Reset',
				attr: { 'aria-label': 'Reset ' + languageTitle(language) + ' prompts' },
			});
			reset.hidden = !o.prompts?.[language];
			reset.onclick = () => {
				if (o.prompts) delete o.prompts[language];
				drawPrompts();
				refresh();
			};
			const choices = line(card);
			choices.addClass('vl-choices');
			const sample = items.find((w) => w.plural) ?? items[0];
			for (const kind of types) {
				if (kind === 'Article' && !german) continue;
				if (kind === 'Plural' && !german && !items.some((w) => w.plural)) continue;
				const label = kind === 'Word' && language === 'english' ? 'Base form' : kind;
				tick(choices, label, chosen.includes(kind), (on) => {
					o.prompts ??= {};
					o.prompts[language] = on ? [...chosen, kind] : chosen.filter((k) => k !== kind);
					drawPrompts();
					refresh();
				});
			}
			if (sample) {
				const text = generate([sample], o)
					.map((q) => q.text)
					.join(' · ');
				if (text) card.createDiv({ cls: 'vl-prompt-sample', text: text.slice(0, 140) });
			}
			if (german) {
				const articles = items.filter((w) => /^(der|die|das) /i.test(w.word)).length;
				const plurals = items.filter((w) => w.plural).length;
				card.createEl('small', {
					text: `${articles} with articles · ${plurals} with plurals. Missing forms are skipped.`,
				});
			} else if (language === 'english')
				card.createEl('small', {
					text: 'Uses the saved word when no base form or lemma is available.',
				});
		}
		if (index >= 0) prompts.querySelectorAll('input')[index]?.focus({ preventScroll: true });
	};
	drawPrompts();
	return drawPrompts;
}

export function wordListSettings(right: HTMLElement, o: Options, lists: string[], refresh: () => void) {
	const after = right.createEl('details', { cls: 'vl-help' });
	const summary = after.createEl('summary');
	const actions =
		o.mode === 'Listen only'
			? ['Off', 'All practiced words']
			: ['Off', 'Mistakes only', 'All practiced words'];
	if (!o.syncBook) o.sync = 'Do not sync';
	const action = select(after, 'After practice', actions, wordListAction(o), (value) => {
		o.sync =
			value === 'All practiced words'
				? 'Sync all'
				: value === 'Mistakes only'
					? 'Sync mistakes only'
					: 'Do not sync';
		if (value !== 'Off') o.syncBook = book.value.trim();
		drawDestination();
		refresh();
	});
	const destination = line(after);
	destination.createSpan({ text: 'Word list (.md)' });
	const book = destination.createEl('input', {
		type: 'text',
		attr: { 'aria-label': 'Word list (.md)', placeholder: 'Vocabulary/Review.md' },
	});
	book.value = o.syncBook || lists?.[0] || 'Reading vocabulary.md';
	const books = destination.createEl('datalist');
	books.id = crypto.randomUUID();
	book.setAttribute('list', books.id);
	for (const path of lists ?? []) books.createEl('option', { value: path });
	book.oninput = () => {
		o.syncBook = book.value.trim();
		refresh();
	};
	const drawDestination = () => {
		destination.hidden = action.value === 'Off';
		summary.setText('Add to word list · ' + action.value);
	};
	drawDestination();
	after.open = action.value !== 'Off';
	after.createEl('small', {
		text: 'Matching entries are merged. Progress and reports always save automatically.',
	});
}

export const sampleTable = [
	'## Library',
	'| Word | Language | Plural | Meaning | Example | Dictation |',
	'| --- | --- | --- | --- | --- | --- |',
	'| das Buch | German | die Bücher | book | Ich lese ein Buch. | yes |',
	'| lesen | German | — | to read | Ich lese ein Buch. | yes |',
	'| book | English | books | 书 | I read a book. | yes |',
].join('\n');

export function guide(el: HTMLElement) {
	const d = el.createEl('details', { cls: 'vl-help' });
	d.createEl('summary', { text: 'Which tables count? · Markdown format' });
	d.createEl('p', {
		text: 'VocabLab reads saved word lists, including tables at the end of a note. For custom tables, use a Markdown separator row and one of these word headers. The first matching column wins, ignoring case.',
	});
	d.createEl('p', { text: wordHeaders.join(' · '), cls: 'vl-scan-columns' });
	d.createEl('p', {
		text: 'The file name sets the topic and headings set sections. Prose, fenced code, dictation reports and unrelated tables are skipped. Scanning a folder includes subfolders. Scanning never changes notes.',
	});
	d.createEl('pre', { text: sampleTable });
	button(d, 'Copy Markdown template', async () => {
		await el.ownerDocument.defaultView!.navigator.clipboard.writeText(sampleTable);
		feedback.setText('Copied. Paste into a note outside a code block.');
	});
	const feedback = d.createEl('small', { attr: { role: 'status' } });
	const ul = d.createEl('ul');
	for (const text of [
		'Select VocabLab lists only to require the standard word list columns or a legacy VocabLab format. A custom table with the same columns also qualifies.',
		'Use Word with a Language column (English, German, en, de, etc.) or a language header such as English, Deutsch, 英语 or 德语. For unmarked rows, choose the language after scanning.',
		'English uses Base form (or Lemma) if supplied, otherwise Word as written. For German, include der, die or das in Word or a separate Article column.',
		'Word + Article reads “das Buch”. Word alone reads “Buch”. Article alone reads “das” and shows “Buch” as a cue.',
		'German Plural accepts die Bücher or Bücher. Use — for no plural. Meaning is a hint, never a prompt.',
		'Example accepts a sentence or a number. For 1, add “1. Ich lese ein Buch.” under an Examples heading after that table. Identical sentences play once per section.',
		'Rows are included by default. In a custom table, use Dictation, Practice or 听写 and mark a row no, skip, false, 0, off, 否 or 跳过 to exclude it.',
		'Empty words and words over 200 characters are skipped. In custom tables the first matching word in the same section and language wins. Select Example to practice sentences.',
	])
		ul.createEl('li', { text });
}

export function scanResults(el: HTMLElement, scans: Scan[]) {
	const tables = scans.flatMap((s) => s.tables);
	const matched = tables.filter((t) => !t.reason).length;
	const total = scans.reduce((n, s) => n + s.words.length, 0);
	const box = el.createEl('details', { cls: 'vl-help vl-scan' });
	box.open = !total;
	box.createEl('summary', {
		text: `Scan results · ${matched}/${tables.length} tables · ${total} ${total === 1 ? 'word' : 'words'}`,
	});
	const list = box.createDiv('vl-scan-list');
	for (const scan of scans) {
		const file = list.createDiv('vl-scan-file');
		file.createEl('strong', { text: scan.path });
		if (!scan.tables.length && !scan.legacy)
			file.createEl('small', { text: 'No Markdown tables found outside code blocks.' });
		if (scan.legacy) file.createEl('small', { text: `${scan.legacy} legacy entries` });
		for (const t of scan.tables) {
			const row = file.createDiv('vl-scan-row');
			const location = [`Line ${t.line}`, t.section].filter(Boolean).join(' · ');
			row.createDiv({ text: location });
			if (t.reason) {
				row.createEl('small', { text: `Skipped · ${t.reason}` });
				continue;
			}
			row.createDiv({ cls: 'vl-scan-columns', text: t.columns.join(' · ') });
			row.createEl('small', {
				text: [
					`${t.accepted} included`,
					t.excluded && `${t.excluded} opted out`,
					t.duplicates && `${t.duplicates} duplicates`,
					t.invalid && `${t.invalid} invalid`,
				]
					.filter(Boolean)
					.join(' · '),
			});
		}
	}
}

export function preview(el: HTMLElement, qs: Question[]) {
	const d = el.createEl('details', { cls: 'vl-help' });
	d.createEl('summary', { text: 'Preview prompts · ' + qs.filter((q) => !q.missing).length + ' playable' });
	const box = d.createDiv('vl-groups');
	const table = box.createEl('table');
	const header = table.createEl('tr');
	for (const title of ['Topic', 'Language', 'Type', 'Prompt', 'Source'])
		header.createEl('th', { text: title });
	for (const q of qs) {
		const row = table.createEl('tr');
		for (const value of [
			q.item.topic,
			languageTitle(q.item.language ?? 'german'),
			q.kind,
			q.text,
			q.missing ? 'Skipped' : (q.source ?? ''),
		])
			row.createEl('td', { text: value });
	}
}
