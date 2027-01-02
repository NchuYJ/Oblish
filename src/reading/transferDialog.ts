import { field, withIcon } from '../ui';
import { Notice, Platform } from 'obsidian';
import { ensureAttachmentFolder } from '../attachmentPaths';
import { button, line } from '../study/session';
import { select, tick } from '../study/setup';
import { languageTitle, languageCode, locales } from '../study/languages';
import { notePath, type Books } from './store';
import {
	decodeFile,
	exportRows,
	fields,
	formats,
	mappedCards,
	parseSheet,
	separators,
	type Field,
	type Format,
} from './transfer';
import { importRows, placedTable, type Card, type TablePlacement } from './format';

export const languages = Object.keys(locales).map(languageTitle);
export function showCards(el: HTMLElement, rows: Card[]) {
	const box = el.createDiv('vl-manager-scroll');
	const table = box.createEl('table');
	const head = table.createEl('thead').createEl('tr');
	const headings = ['Word', 'Language', 'Plural', 'Meaning', 'Example', 'Notes', 'Tags'];
	for (const title of headings) head.createEl('th', { text: title });
	const body = table.createEl('tbody');
	for (const c of rows.slice(0, 12)) {
		const row = body.createEl('tr');
		for (const [i, value] of [
			c.word,
			c.language,
			c.plural ?? '',
			...[c.meanings, c.examples, c.notes, c.tags].map((xs) => xs.join(' · ')),
		].entries()) {
			const cell = row.createEl('td', { text: value.slice(0, 320) });
			cell.dataset.label = headings[i]!;
			if (!value) cell.addClass('vl-blank');
		}
	}
	if (rows.length > 12) el.createEl('small', { text: `Showing the first 12 of ${rows.length} entries.` });
}
export class ImportList {
	constructor(
		private books: Books,
		private path: string,
		private commit: (path: string, before: string | null, after: string, reason: string) => Promise<void>,
		private placement?: TablePlacement,
	) {}
	onOpen(el: HTMLElement, close: () => void) {
		if (!Platform.isDesktopApp) { new Notice('Word list import is available on desktop.'); return; }
		const dest = field(el, 'Destination note', this.path);
		if (this.placement) dest.readOnly = true;
		dest.placeholder = 'Choose a word list or type a new Markdown path';
		const choices = el.createEl('datalist');
		choices.id = crypto.randomUUID();
		dest.setAttribute('list', choices.id);
		for (const p of this.books.paths) choices.createEl('option', { value: p });
		dest.oninput = () => invalidatePreview();
		const sourceBox = el.createDiv('vl-source-box');
		const source = select(
			sourceBox,
			'Source',
			['Auto', 'Eudic', 'Youdao', 'Anki', 'Other'],
			'Auto',
			() => {
				hint();
				invalidate();
			},
		);
		const description = sourceBox.createEl('small');
		const hint = () =>
			description.setText(
				source.value === 'Anki'
					? 'Export Notes in Plain Text from Anki. Package files (.apkg) and media are not imported.'
					: source.value === 'Eudic'
						? 'Choose a word list TXT, CSV or XLSX file. Only the first worksheet is read.'
						: source.value === 'Youdao'
							? 'Choose a wordbook XML or a delimited table.'
							: 'Choose a local TXT, CSV, TSV, XLSX, XML or JSON file, or paste a table. No upload.',
			);
		hint();
		const picker = line(sourceBox);
		const file = picker.createEl('input', {
			attr: { type: 'file', accept: '.csv,.tsv,.txt,.xml,.xlsx,.json', 'aria-label': 'Import file' },
		});
		file.hidden = true;
		const choose = picker.createEl('button', { text: 'Choose file', type: 'button' });
		withIcon(choose, 'folder-open');
		choose.onclick = () => file.click();
		const fileName = picker.createEl('small', { attr: { role: 'status' } });
		const pasted = field(sourceBox, 'Or paste words or a table', '', true);
		pasted.placeholder = 'One word per line, or paste rows from a spreadsheet';
		const details = sourceBox.createEl('details');
		details.createEl('summary', { text: 'File settings' });
		const codec = select(
			details,
			'Encoding',
			['Auto', 'UTF-8', 'GB18030', 'UTF-16LE', 'UTF-16BE'],
			'Auto',
			() => invalidate(),
		);
		const delim = select(
			details,
			'Separator',
			['Auto', 'Lines', ...Object.keys(separators), 'Custom'],
			'Auto',
			() => {
				custom.parentElement!.hidden = delim.value !== 'Custom';
				invalidate();
			},
		);
		const custom = field(details, 'Custom separator', ';');
		custom.parentElement!.hidden = true;
		const header = select(details, 'First row is a header', ['Auto', 'Yes', 'No'], 'Auto', () =>
			invalidate(),
		);
		const options = el.createDiv('vl-import-options');
		const language = select(
			options,
			'Default language',
			languages,
			languageTitle(this.books.plugin.settings.language),
			() => invalidatePreview(),
		);
		if (!language.value) language.value = 'English';
		let languageChosen = false;
		language.addEventListener('change', () => {
			languageChosen = true;
		});
		const duplicates = select(
			options,
			'Same word and language',
			['Merge new details', 'Skip duplicates'],
			'Merge new details',
			() => invalidatePreview(),
		);
		el.createEl('small', {
			text: 'Merging keeps existing notes, audio IDs and source links. An existing plural takes priority.',
		});
		const tools = line(el);
		tools.addClass('vl-dialog-footer');
		const mapping = el.createDiv();
		const preview = el.createDiv();
		let revision = 0,
			previewToken = 0;
		const invalidatePreview = () => {
			previewToken++;
			preview.empty();
		};
		const invalidate = () => {
			revision++;
			mapping.empty();
			invalidatePreview();
		};
		pasted.oninput = () => {
			file.value = '';
			fileName.empty();
			invalidate();
		};
		file.onchange = () => {
			const selected = file.files?.[0];
			fileName.setText(selected?.name ?? '');
			if (selected) pasted.value = '';
			invalidate();
		};
		custom.oninput = invalidate;
		button(
			tools,
			'Read columns',
			async () => {
				invalidate();
				const token = revision;
				const selected = file.files?.[0];
				if (selected && selected.size > 16777216) throw Error('Choose a file up to 16 MiB.');
				const input = selected
					? decodeFile(new Uint8Array(await selected.arrayBuffer()), codec.value)
					: pasted.value;
				if (revision !== token || !el.isConnected) return;
				const sheet = parseSheet(
					input,
					delim.value === 'Custom' ? custom.value : delim.value,
					header.value,
					source.value,
				);
				const detected = languageCode(sheet.names[sheet.mapping.Word ?? -1]);
				if (!languageChosen && detected) language.value = languageTitle(detected);
				withIcon(
					mapping.createEl('h3', {
						text: `Match columns · ${sheet.info} · ${sheet.rows.length} rows`,
					}),
					'columns-3',
				);
				const columns = sheet.names.map(
					(name, i) =>
						`${i + 1} · ${name.slice(0, 35)} · ${(sheet.rows[0]?.[i] ?? '').slice(0, 36)}`,
				);
				const grid = mapping.createDiv('vl-map');
				for (const key of fields) {
					const idx = sheet.mapping[key];
					select(
						grid,
						key,
						['Ignore', ...columns],
						idx === undefined ? 'Ignore' : columns[idx]!,
						(v) => {
							if (v === 'Ignore') delete sheet.mapping[key];
							else sheet.mapping[key] = columns.indexOf(v);
							invalidatePreview();
						},
					);
				}
				tick(line(mapping), 'Strip HTML and Anki sound references', sheet.html, (v) => {
					sheet.html = v;
					invalidatePreview();
				});
				button(
					mapping,
					'Preview import',
					async () => {
						invalidatePreview();
						const expected = previewToken;
						const path = notePath(dest.value);
						const file = this.books.file(path);
						const before = file ? await this.books.text(file) : null;
						if (previewToken !== expected || !el.isConnected) return;
						const { cards, errors } = mappedCards(sheet, language.value);
						if (errors.length) {
							preview.createEl('p', {
								cls: 'vl-warning',
								text: `${errors.length} invalid rows will be skipped.`,
							});
							for (const message of errors.slice(0, 5)) preview.createDiv({ text: message });
						}
						if (!cards.length) {
							preview.scrollIntoView?.({ block: 'nearest' });
							return;
						}
						let result!: ReturnType<typeof importRows>;
						const importInto = (text: string) => { result = importRows(text, cards, duplicates.value === 'Skip duplicates'); return result.text; };
						const text = this.placement ? placedTable(before ?? '', this.placement, importInto) : importInto(before ?? '');
						result = { ...result, text };
						preview.createEl('p', {
							cls: 'vl-save-target',
							text: `${result.added} new · ${result.merged} to merge · ${result.skipped} duplicates skipped`,
						});
						showCards(preview, cards);
						if (result.text === before) {
							preview.createEl('p', { text: 'No changes to save.' });
							preview.scrollIntoView?.({ block: 'start' });
							return;
						}
						button(
							line(preview),
							(before === null ? 'Create ' : 'Import into ') + path,
							async () => {
								await this.commit(path, before, result.text, 'Import');
								close();
							},
							true,
						);
						preview.scrollIntoView?.({ block: 'start' });
					},
					true,
				);
				mapping.scrollIntoView?.({ block: 'start' });
			},
			true,
		);
	}
}
export class ExportList {
	constructor(
		private books: Books,
		private rows: Card[],
	) {}
	onOpen(el: HTMLElement, close: () => void) {
		if (!Platform.isDesktopApp) { new Notice('Word list export is available on desktop.'); return; }
		el.createEl('strong', { text: this.rows.length === 1 ? 'Export 1 word' : `Export ${this.rows.length} words` });
		const format = select(el, 'Format', formats, 'CSV', () => draw());
		const content = el.createDiv();
		const draw = () => {
			content.empty();
			const name = format.value as Format;
			const info =
				name === 'Anki text'
					? 'Tab-separated text for Anki. For Basic notes select Word, Meaning and Tags.'
					: name === 'Youdao XML'
						? 'Word, definition, tags and language only.'
						: name === 'Eudic word list'
							? 'Plain text, one word per line.'
							: name === 'JSON'
								? 'All text fields and tags.'
								: 'Choose the fields to include. Spreadsheet formulas are escaped.';
			content.createEl('p', {
				text: info + ' Audio, source links and review history stay in this vault.',
			});
			const custom =
				name === 'Custom text'
					? field(
							content,
							'Separator',
							this.books.plugin.settings.vocabularyExport?.delimiter || ';',
						)
					: undefined;
			const chosen = new Set<Field>();
			if (['CSV', 'TSV', 'Anki text', 'Custom text'].includes(name)) {
				const group = line(content);
				group.addClass('vl-choices');
				for (const k of fields.slice(0, 7)) {
					if (name !== 'Anki text' || ['Word', 'Meaning', 'Tags'].includes(k)) chosen.add(k);
					const box = tick(group, k, chosen.has(k), (v) => {
						if (v) chosen.add(k);
						else chosen.delete(k);
					});
					box.disabled = k === 'Word';
				}
			}
			const output = () =>
				exportRows(
					this.rows,
					name,
					custom?.value,
					fields.filter((k) => chosen.has(k)),
				);
			const actions = line(content);
			actions.addClass('vl-dialog-footer');
			const folder = this.books.plugin.settings.attachmentsFolder;
			button(
				actions,
				'Save in ' + folder,
				async () => {
					const { extension, text } = output();
					const path = `${folder}/vocabulary-export-${Date.now()}.${extension}`;
					const vault = this.books.app.vault;
					await ensureAttachmentFolder(vault, folder);
					await vault.create(path, text);
					new Notice('Saved ' + path);
					close();
				},
				true,
			);
			button(actions, 'Copy to clipboard', async () => {
				await el.ownerDocument.defaultView!.navigator.clipboard.writeText(output().text);
				new Notice('Copied the exported text.');
			});
		};
		draw();
	}
}
