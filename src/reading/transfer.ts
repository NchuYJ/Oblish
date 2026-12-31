import { unzipSync } from 'fflate';
import { isRecord, isStringArray } from '../jsonValues';
import { tidy, type Card } from './format';
import { languageCode, locales } from '../study/languages';
import { parseTags } from '../vocabulary';

export const fields = [
	'Word',
	'Meaning',
	'Example',
	'Notes',
	'Tags',
	'Language',
	'Plural',
	'Article',
	'Pronunciation',
] as const;
export type Field = (typeof fields)[number];
export type Mapping = Partial<Record<Field, number>>;
export type Sheet = { names: string[]; rows: string[][]; mapping: Mapping; html: boolean; info: string };
export const formats = [
	'CSV',
	'TSV',
	'Anki text',
	'Eudic word list',
	'Youdao XML',
	'JSON',
	'Custom text',
] as const;
export type Format = (typeof formats)[number];
export const separators: Record<string, string> = {
	Tab: '\t',
	Comma: ',',
	Semicolon: ';',
	Pipe: '|',
	Space: ' ',
	Colon: ':',
};
const aliases: Record<Field, string[]> = {
	Word: [
		'word',
		'base form',
		'words',
		'term',
		'front',
		'expression',
		'vocabulary',
		'headword',
		'lemma',
		'wort',
		'单词',
		'单词原形',
		'生词',
		'词条',
		'词汇',
		'原文',
		'正面',
		'德语',
		'英语',
		'英文',
		'德文',
		'german',
		'english',
		'deutsch',
	],
	Meaning: [
		'meaning',
		'meanings',
		'definition',
		'definitions',
		'translation',
		'answer',
		'back',
		'trans',
		'explanation',
		'释义',
		'单词释义',
		'解释',
		'翻译',
		'背面',
		'中文',
		'中文释义',
		'含义',
		'意思',
	],
	Example: ['example', 'examples', 'sentence', 'sentences', '例句', '例句原文', 'beispiel'],
	Notes: ['notes', 'note', 'comment', 'comments', 'extra', 'remark', 'remarks', '笔记', '备注', '我的笔记'],
	Tags: [
		'tags',
		'tag',
		'group',
		'category',
		'book',
		'bookname',
		'分类',
		'标签',
		'分组',
		'单词本',
		'生词本',
	],
	Language: ['language', 'lang', 'lan', '语言', '语种', 'sprache'],
	Plural: ['plural', 'plurals', '复数', '复数形式'],
	Article: ['article', 'artikel', '冠词'],
	Pronunciation: ['phonetic', 'phonetics', 'pronunciation', 'phonetic symbol', '音标', '发音'],
};
const identify = (name: string) => fields.find((k) => aliases[k].includes(name.toLowerCase().trim()));
function xml(text: string) {
	if (/<!DOCTYPE|<!ENTITY/i.test(text))
		throw Error('XML document types and external entities are not supported.');
	const doc = new DOMParser().parseFromString(text, 'application/xml');
	if (doc.getElementsByTagNameNS('*', 'parsererror').length)
		throw Error('Invalid XML. Check the format and encoding.');
	return doc;
}
const nodes = (el: Element | Document, name: string) => Array.from(el.getElementsByTagNameNS('*', name));
function workbook(text: string) {
	const doc = xml(text);
	const items = nodes(doc, 'item');
	if (!items.length) throw Error('Expected a Youdao wordbook with item elements.');
	if (items.length > 50000) throw Error('Too many XML entries.');
	const names = [...new Set(items.flatMap((el) => Array.from(el.children, (c) => c.localName)))];
	if (names.length > 128) throw Error('Too many XML fields.');
	return [
		names,
		...items.map((el) =>
			names.map((n) =>
				Array.from(el.children)
					.filter((c) => c.localName === n)
					.map((c) => c.textContent ?? '')
					.join('\n'),
			),
		),
	];
}
function jsonTable(text: string) {
	const data: unknown = JSON.parse(text);
	const list: unknown = isRecord(data) ? data.words : data;
	if (!Array.isArray(list)) throw Error('Choose a JSON array or an object with a words array.');
	if (list.length > 50000) throw Error('Too many JSON entries.');
	const objects = (list as unknown[]).map((x) => {
		if (typeof x === 'string') return { word: x };
		if (!isRecord(x)) throw Error('Invalid JSON word entry.');
		return x;
	});
	const names = [...new Set(objects.flatMap((x) => Object.keys(x)))];
	if (names.length > 128) throw Error('Too many JSON columns.');
	return [
		names,
		...objects.map((obj: Record<string, unknown>) =>
			names.map((k) => {
				const value = obj[k];
				return typeof value === 'string' ? value : isStringArray(value) ? value.join('\n') : '';
			}),
		),
	];
}
export function decodeFile(bytes: Uint8Array, encoding: string) {
	if (bytes.length > 16 * 1024 * 1024) throw Error('Import files up to 16 MiB at a time.');
	if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
		let remaining = 24 * 1024 * 1024;
		const data = unzipSync(bytes, {
			filter: ({ name, originalSize }) => {
				if (!/^xl\/(sharedStrings|worksheets\/sheet1)\.xml$/.test(name)) return false;
				if ((remaining -= originalSize) < 0)
					throw Error('Spreadsheet too large. Save a smaller CSV.');
				return true;
			},
		});
		const sheet = data['xl/worksheets/sheet1.xml'];
		if (!sheet)
			throw Error('Choose an XLSX worksheet or an Anki plain text export instead of a package.');
		const shared = data['xl/sharedStrings.xml'];
		const read = (v: Uint8Array) => xml(new TextDecoder().decode(v));
		const strings = shared ? nodes(read(shared), 'si').map((c) => c.textContent ?? '') : [];
		return nodes(read(sheet), 'row')
			.map((row) => {
				const values: string[] = [];
				for (const c of nodes(row, 'c')) {
					const ref = c.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
					const index = ref
						? [...ref].reduce((a, l) => a * 26 + l.charCodeAt(0) - 64, 0) - 1
						: values.length;
					if (index > 127) throw Error('Use a sheet with at most 128 columns.');
					const v = nodes(c, 'v')[0]?.textContent ?? '';
					values[index] =
						c.getAttribute('t') === 's'
							? (strings[Number(v)] ?? '')
							: c.getAttribute('t') === 'inlineStr'
								? (c.textContent ?? '')
								: v;
				}
				return values.map((v) => quote(v, '\t')).join('\t');
			})
			.join('\n');
	}
	if (bytes[0] === 0xd0 && bytes[1] === 0xcf)
		throw Error('Save this older XLS workbook as XLSX or CSV first.');
	const codec =
		encoding !== 'Auto'
			? encoding
			: bytes[0] === 255 && bytes[1] === 254
				? 'utf-16le'
				: bytes[0] === 254 && bytes[1] === 255
					? 'utf-16be'
					: 'utf-8';
	try {
		return new TextDecoder(codec, { fatal: true }).decode(bytes);
	} catch {
		if (encoding === 'Auto') return new TextDecoder('gb18030', { fatal: true }).decode(bytes);
		throw Error('Could not read that encoding. Try UTF-8 or GB18030.');
	}
}
export function parseSheet(input: string, separator = 'Auto', header = 'Auto', source = 'Auto'): Sheet {
	let text = input.replace(/^\uFEFF/, '').replace(/^(?:[ \t]*\r?\n)+/, '');
	if (!text.trim() || text.includes('\0') || text.length > 16777216)
		throw Error('Choose a text file or paste up to 16 MiB of vocabulary.');
	let rows: string[][],
		names: string[] = [];
	const special = new Set<number>();
	let metaAnki = false,
		html = false,
		info = '',
		tagIndex = -1;
	if (/^\s*(?:<\?xml|<wordbook[\s>]|<!DOCTYPE)/i.test(text)) {
		rows = workbook(text.trimStart());
		info = 'Youdao XML';
		header = 'Yes';
	} else if (/^\s*(?:\[\s*["{\]]|\{\s*")/.test(text)) {
		rows = jsonTable(text);
		info = 'JSON';
		header = 'Yes';
	} else {
		const meta = new Map<string, string>();
		text = text.replace(/^(?:#[\w ]+:[^\r\n]*\r?\n)+/, (block) => {
			for (const line of block.split(/\r?\n/)) {
				const colon = line.indexOf(':');
				if (colon < 0) continue;
				const name = line.slice(1, colon).toLowerCase();
				const value = line.slice(colon + 1);
				meta.set(name, name === 'columns' ? value : value.trim());
			}
			return '';
		});
		metaAnki = meta.size > 0;
		for (const k of ['notetype column', 'deck column', 'guid column', 'tags column']) {
			if (meta.has(k)) special.add(Number(meta.get(k)) - 1);
		}
		const sep = meta.get('separator') ?? '';
		const first = (text.split(/\r?\n/, 1)[0] ?? '').replace(/"(?:[^"]|"")*"/g, '');
		const detected =
			Object.keys(separators).find((s) => s.toLowerCase() === sep.toLowerCase()) ??
			(first.includes('\t')
				? 'Tab'
				: first.includes(',')
					? 'Comma'
					: first.includes(';')
						? 'Semicolon'
						: first.includes('|')
							? 'Pipe'
							: 'Lines');
		// Quoting the single-column header distinguishes our exports from a plain list starting with Word.
		const singleHeader = /^"Word"\r?\n/.test(text);
		const delim = separator === 'Auto' ? (singleHeader ? 'Tab' : detected) : separator;
		const d = separators[delim] ?? (delim === 'Lines' ? '' : delim);
		if (d.length > 1 || /["\r\n]/.test(d)) throw Error('Use one separator character.');
		rows = d
			? readDelimited(text, d)
			: text
					.split(/\r?\n/)
					.filter((x) => x.trim())
					.map((x) => [x]);
		if (meta.has('columns')) names = meta.get('columns')!.split(d || '\t').map((s) => s.trim());
		if (header === 'Auto' && !metaAnki && d && rows[0]?.length === 1 && rows[0][0] === 'Word')
			header = 'Yes';
		tagIndex = Number(meta.get('tags column') ?? 0) - 1;
		html = meta.get('html')?.toLowerCase() === 'true' || (source === 'Anki' && !meta.has('html'));
		info = (meta.size ? 'Anki · ' : '') + delim;
	}
	if (
		!names.length &&
		(header === 'Yes' ||
			(header === 'Auto' &&
				!metaAnki &&
				(rows[0]?.length ?? 0) > 1 &&
				rows[0]?.some((c) => identify(c) === 'Word') &&
				(rows[0]?.some((c) => identify(c) && identify(c) !== 'Word') ||
					identify(rows[0]?.[0] ?? '') === 'Word') &&
				rows.length > 1))
	)
		names = rows.shift() ?? [];
	const width = rows.reduce((n, row) => Math.max(n, row.length), names.length);
	if (width > 128 || rows.length > 50000)
		throw Error('Import at most 50,000 rows and 128 columns at a time.');
	if (!rows.length) throw Error('No word rows found.');
	const mapping: Mapping = {};
	const hasHeader = names.length > 0;
	names = Array.from({ length: width }, (_, i) => names[i] || `Column ${i + 1}`);
	names.forEach((name, i) => {
		if (special.has(i)) return;
		const k = identify(name);
		if (k) mapping[k] ??= i;
	});
	if (tagIndex >= 0 && tagIndex < width) mapping.Tags = tagIndex;
	if (!hasHeader || metaAnki) {
		const normal = names.map((_, i) => i).filter((i) => !special.has(i));
		const available = normal.filter((i) => !Object.values(mapping).includes(i));
		if (mapping.Word === undefined && available.length) mapping.Word = available.shift();
		if (mapping.Meaning === undefined && available.length) mapping.Meaning = available.shift();
		if (!hasHeader && (source === 'Anki' || metaAnki) && normal.length === 3 && !special.size)
			mapping.Tags = 2;
		if (!hasHeader && source === 'Eudic' && width > 2) {
			mapping.Pronunciation = 1;
			mapping.Meaning = 2;
		}
	}
	return { names, rows, mapping, html, info };
}
function plain(s: string, html: boolean) {
	if (!html) return s;
	const text = s
		.replace(/\[sound:[^\]]+\]/gi, '')
		.replace(/<(?:br\s*\/?|\/p|\/div)>/gi, ' ')
		.replace(/<[^<>]+>/g, '');
	return text.replace(
		/&(?:amp|quot|lt|gt|nbsp|apos|#\d{1,6});/gi,
		(v) => new DOMParser().parseFromString(v, 'text/html').body.textContent ?? '',
	);
}
export function mappedCards(sheet: Sheet, fallback: string) {
	const indices = Object.values(sheet.mapping);
	if (sheet.mapping.Word === undefined || new Set(indices).size !== indices.length)
		throw Error('Map Word once and use separate columns for each field.');
	const cards: Card[] = [];
	const errors: string[] = [];
	for (const [i, row] of sheet.rows.entries()) {
		const field = (k: Field) => plain(row[sheet.mapping[k] ?? -1] ?? '', sheet.html);
		const parts = (k: Field) =>
			field(k)
				.split(/\r?\n/)
				.map(tidy)
				.filter((x) => x && x !== '—');
		try {
			const lang = tidy(field('Language')).replace(/^[—–-]$/, '');
			const language = languageCode(lang || fallback);
			if (!language) throw Error(`Unknown language ${lang}. Unmap Language to use the default.`);
			let word = tidy(field('Word'));
			const article = tidy(field('Article'));
			if (
				language === 'german' &&
				/^(der|die|das)$/i.test(article) &&
				!/^(der|die|das) /i.test(word) &&
				word
			)
				word = article + ' ' + word;
			const examples = parts('Example');
			if (!word || word.length > 200 || examples.some((x) => x.length > 1000))
				throw Error('Missing or oversized word or example.');
			const tags = parseTags(
				field('Tags')
					.replace(/^[—–-]$/, '')
					.replace(/::/g, '/')
					.replace(/[;；|]/g, ' '),
			);
			const notes = parts('Notes');
			const sound = tidy(field('Pronunciation')).replace(/^[—–-]$/, '');
			if (sound) notes.push(sound);
			cards.push({
				word,
				language,
				tags,
				plural: tidy(field('Plural')).replace(/^[—–-]$/, ''),
				meanings: parts('Meaning'),
				notes,
				examples,
				id: '',
				sources: [],
			});
		} catch (e) {
			errors.push(`Row ${i + 1}: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
	return { cards, errors };
}
function quote(s: string, d: string) {
	return s.includes(d) || /["\r\n]/.test(s) || s.startsWith('#') ? '"' + s.replace(/"/g, '""') + '"' : s;
}
const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function exportRows(
	cards: Card[],
	format: Format,
	custom = ';',
	columns: Field[] = ['Word', 'Meaning', 'Example', 'Notes', 'Tags', 'Language', 'Plural'],
) {
	if (!cards.length) throw Error('Select words to export.');
	if (format === 'JSON')
		return {
			extension: 'json',
			text: JSON.stringify(
				{
					words: cards.map(({ word, language, plural, tags, meanings, notes, examples }) => ({
						word,
						language,
						plural,
						tags,
						meanings,
						notes,
						examples,
					})),
				},
				null,
				2,
			),
		};
	if (format === 'Youdao XML')
		return {
			extension: 'xml',
			text:
				'<?xml version="1.0" encoding="UTF-8"?>\n<wordbook>\n' +
				cards
					.map(
						(c) =>
							`<item><word>${escapeXml(c.word)}</word><trans>${escapeXml(c.meanings.join('\n'))}</trans><tags>${escapeXml(c.tags.join(' '))}</tags><lan>${locales[c.language] ?? c.language.replace(/[^a-z]/gi, '')}</lan></item>`,
					)
					.join('\n') +
				'\n</wordbook>\n',
		};
	if (format === 'Eudic word list')
		return { extension: 'txt', text: cards.map((c) => tidy(c.word)).join('\r\n') + '\r\n' };
	const anki = format === 'Anki text';
	const d = format === 'CSV' ? ',' : format === 'Custom text' ? (custom === '\\t' ? '\t' : custom) : '\t';
	if (d.length !== 1 || /["\r\n]/.test(d)) throw Error('Choose a single separator character.');
	if (!columns.includes('Word')) throw Error('Include the Word field.');
	const encode = (s: string) => quote(!anki && /^[\s]*[=+@-]/.test(s) ? "'" + s : s, d);
	const tags = columns.indexOf('Tags');
	const header = anki
		? '#separator:Tab\r\n#html:false\r\n#columns:' +
			columns.join('\t') +
			'\r\n' +
			(tags >= 0 ? `#tags column:${tags + 1}\r\n` : '')
		: '\uFEFF' + (columns.length === 1 ? '"Word"' : columns.map(encode).join(d)) + '\r\n';
	const rows = cards.map((c) => {
		const data: Partial<Record<Field, string>> = {
			Word: c.word,
			Meaning: c.meanings.join('\n'),
			Example: c.examples.join('\n'),
			Notes: c.notes.join('\n'),
			Tags: c.tags.map((t) => (anki ? t.replaceAll('/', '::') : t)).join(' '),
			Language: c.language,
			Plural: c.plural ?? '',
		};
		return columns.map((k) => encode(data[k] ?? '')).join(d);
	});
	return {
		extension: format === 'CSV' ? 'csv' : format === 'TSV' ? 'tsv' : 'txt',
		text: header + rows.join('\r\n') + '\r\n',
	};
}
function readDelimited(text: string, delimiter: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let state: 'plain' | 'quoted' | 'closed' = 'plain';
	const finishCell = () => {
		if (row.length >= 128) throw Error('More than 128 columns. Check the separator.');
		row.push(cell);
		cell = '';
		state = 'plain';
	};
	const finishRow = () => {
		finishCell();
		if (rows.length > 50000) throw Error('Import up to 50,000 rows at a time.');
		if (row.some((value) => value.trim())) rows.push(row);
		row = [];
	};
	for (let index = 0; index < text.length; index++) {
		const character = text[index]!;
		if (state === 'quoted') {
			if (character !== '"') cell += character;
			else if (text[index + 1] === '"') {
				cell += '"';
				index++;
			} else state = 'closed';
		} else if (character === delimiter) finishCell();
		else if (character === '\r' || character === '\n') {
			if (character === '\r' && text[index + 1] === '\n') index++;
			finishRow();
		} else if (state === 'closed') throw new Error('Unexpected text after a quoted field.');
		else if (character === '"' && !cell) state = 'quoted';
		else cell += character;
	}
	if (state === 'quoted') throw new Error('The import contains an unclosed quoted field.');
	if (cell || row.length) finishRow();
	return rows;
}
