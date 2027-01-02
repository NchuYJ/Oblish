import { parseTags } from '../tags';

export interface Passage {
	path: string;
	line: number;
	col: number;
	form: string;
	context: string;
}
export interface Card {
	id: string;
	audioIds?: string[];
	row?: number;
	plural?: string;
	language: string;
	word: string;
	meanings: string[];
	notes: string[];
	tags: string[];
	examples: string[];
	sources: Passage[];
}
export interface Addition {
	plural?: string;
	word: string;
	language: string;
	meaning: string;
	note: string;
	tags: string[];
	example: string;
	source?: Passage;
}
export const start = '%%vocablab-reading%%';
const end = '%%/vocablab-reading%%';
export const headings = [
	'Word',
	'Meaning',
	'Example',
	'Notes',
	'Voice notes',
	'Tags',
	'Source',
	'Language',
	'Plural',
];
const header = '| ' + headings.join(' | ') + ' |';
const divider = '| ' + headings.map(() => '---').join(' | ') + ' |';
export const tidy = (s: string) => s.trim().normalize('NFC').replace(/\s+/gu, ' ');
const escapeCell = (s: string) => s.replace(/[&<>[\]|*`_#%\\~]/g, (x) => `&#${x.charCodeAt(0)};`);
const encode = (s: string) => escapeCell(tidy(s));
export const decode = (s: string) => s.replace(/&#(\d{1,3});/g, (_, n: string) => String.fromCharCode(+n));
const pathOf = (s: string) => s.replace(/\.md$/i, '');
export const rowKey = (word: string, language: string) => `${language}\0${tidy(word).toLowerCase()}`;
export function matchesCard(card: Card, word: string, language: string) {
	return rowKey(card.word, card.language) === rowKey(word, language);
}
export function sentence(line: string, col: number, length: number) {
	const left =
		line
			.slice(0, col)
			.split(/[.!?。！？]\s+/u)
			.pop() ?? '';
	const right = /^.*?(?:[.!?。！？](?=\s|$)|$)/u.exec(line.slice(col + length))?.[0] ?? '';
	return tidy(
		(left + line.slice(col, col + length) + right)
			.replace(/^(?:#+|>+|[-*+]|\d+\.)(?:\s+)/, '')
			.replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, '$1')
			.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
			.replace(/[*`]/g, '')
			.replace(/\s+\^[\w-]+$/, ''),
	).slice(0, 1000);
}
export function locate(md: string, path: string, form: string) {
	const found: Passage[] = [];
	const lines = md.split(/\r?\n/);
	let footer = false;
	for (const [line, text] of lines.entries()) {
		if (text === start) footer = true;
		if (text === end) {
			footer = false;
			continue;
		}
		if (footer || !form) continue;
		let col = text.indexOf(form);
		while (col >= 0) {
			found.push({ path, line, col, form, context: sentence(text, col, form.length) });
			col = text.indexOf(form, col + form.length);
		}
	}
	return found;
}
export function relocate(md: string, p: Passage) {
	const all = locate(md, p.path, p.form);
	const matches = all.filter((s) => s.context === p.context);
	const candidates = matches.length ? matches : all;
	return (
		candidates.find((s) => s.line === p.line && s.col === p.col) ??
		(candidates.length === 1 ? candidates[0] : undefined)
	);
}
export function legacyCards(md: string) {
	const cards: Card[] = [];
	const re =
		/^%%vl-card ([a-f0-9-]{36}) ([a-z]+)%%\r?\n\*\*(.+?)\*\* · [a-z]+ \^vl-\1\r?\n([\s\S]*?)^%%\/vl-card%%\r?$/gm;
	for (const m of md.matchAll(re)) {
		const card: Card = {
			id: m[1]!,
			language: m[2]!,
			word: decode(m[3]!),
			meanings: [],
			tags: [],
			examples: [],
			notes: [],
			sources: [],
		};
		for (const line of m[4]!.split(/\r?\n/)) {
			const field = /^- \*\*(Meaning|Note|Example|Tags)\*\* (.+)$/.exec(line);
			if (field) {
				const text = decode(field[2]!);
				switch (field[1]) {
					case 'Meaning':
						card.meanings.push(text);
						break;
					case 'Example':
						card.examples.push(text);
						break;
					case 'Note':
						card.notes.push(text);
						break;
					case 'Tags':
						card.tags.push(...text.split(/\s+/).map((t) => t.replace(/^#/, '')));
						break;
				}
			}
			const link = /^- \[\[([^\]|]+)\|(.+?) · L(\d+) C(\d+)\]\] · \*\*(.+?)\*\* · (.*)$/.exec(line);
			if (link)
				card.sources.push({
					path: pathOf(link[1]!) + '.md',
					line: +link[3]! - 1,
					col: +link[4]! - 1,
					form: decode(link[5]!),
					context: decode(link[6]!),
				});
		}
		cards.push(card);
	}
	return cards;
}
export function readingTable(md: string) {
	return wordTables(md).map(table => md.slice(table.from, table.to)).join('\n\n');
}
export function insertionOffset(md: string) {
	const tables = wordTables(md), tail = tables[tables.length - 1];
	return tail && !md.slice(tail.to).trim() ? tail.from : md.length;
}

/** Offsets are only used together with the exact text captured by the save dialog. */
export interface TablePlacement { snapshot: string; offset: number; create?: boolean; id?: string; name?: string; }
function nextFence(text: string, fence: string) {
	const marker = /^(`{3,}|~{3,})/.exec(text)?.[1];
	if (!marker) return fence;
	return !fence ? marker : marker[0] === fence[0] && marker.length >= fence.length && text === marker ? '' : fence;
}
export function wordTables(md: string, strict = false) {
	const result: { from: number; to: number; line: number; last: number; label: string; name: string; id?: string; tags: string[] }[] = [];
	let fence = '', first = -1, from = 0, offset = 0, heading = '', name = '', id: string | undefined;
	let tags: string[] = [];
	for (const [line, raw] of md.split('\n').entries()) {
		const text = raw.trim(), previous = fence;
		fence = nextFence(text, fence);
		if (!fence && !previous) {
			if (/^#{1,6}\s+/.test(text)) {
				if (first < 0) heading = decode(text.replace(/^#+\s+/, ''));
				else if (!name) name = decode(text.replace(/^#+\s+/, ''));
			}
			if (first >= 0 && !name) name = decode(/^\*\*(.+)\*\*$/.exec(text)?.[1] ?? '');
			if (first >= 0) id ??= /^%%vl-wordlist:([a-f0-9-]{36})%%$/.exec(text)?.[1];
			if (first >= 0 && text.startsWith('%%vl-list-tags:')) {
				try {
					const marker = /^%%vl-list-tags:(.*?)%%$/.exec(text);
					if (!marker) throw Error('Incomplete list tags.');
					tags = parseTags(marker[1]!);
				}
				catch { if (strict) throw Error('Check the word list tags in this note.'); }
			}
			if (text === start) {
				if (first >= 0 && strict) throw Error('Check the word table markers before saving.');
				first = line; from = offset; name = ''; id = undefined; tags = [];
			} else if (text === end) {
				if (first < 0 && strict) throw Error('Check the word table markers before saving.');
				if (first >= 0) result.push({ from, to: offset + raw.length, line: first, last: line,
					name: name || heading || 'Reading vocabulary', id, tags,
					label: `${name || heading || 'Reading vocabulary'} · L${first + 1}` });
				first = -1;
			}
		}
		offset += raw.length + 1;
	}
	if (first >= 0 && strict) throw Error('Check the word table markers before saving.');
	return result;
}

export function setListTags(text: string, offset: number, tags: string[]) {
	const table = wordTables(text, true).find(item => item.from === offset);
	if (!table) throw Error('List changed. Refresh and choose it again.');
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	const body = text.slice(table.from, table.to).replace(/^[ \t]*%%vl-list-tags:[^\r\n]*%%[ \t]*\r?\n/gm, '');
	const values = parseTags(tags.join(' '));
	const updated = values.length ? body.replace(/^([^\n]*\n(?:%%vl-wordlist:[a-f0-9-]{36}%%\r?\n)?)/,
		`$1%%vl-list-tags:${values.map(tag => '#' + tag).join(' ')}%%${eol}`) : body;
	return text.slice(0, table.from) + updated + text.slice(table.to);
}

export function emptyWordTable(eol = '\n', name = 'Reading vocabulary') {
	name = tidy(name) || 'Reading vocabulary';
	if (name.length > 120) throw Error('Use a word list name up to 120 characters.');
	return [start, `%%vl-wordlist:${crypto.randomUUID()}%%`, '', '**' + encode(name) + '**', '', header, divider, '', end, ''].join(eol);
}

/** Change only a list's legacy title, keeping document headings and row contents intact. */
export function normalizeWordListTitles(md: string): string {
	for (const table of wordTables(md, true).reverse()) {
		const text = md.slice(table.from, table.to);
		let title = false, content = false;
		const next = text.split('\n').map(raw => {
			const line = raw.trim();
			if (line === start || !line || /^%%vl-wordlist:[a-f0-9-]{36}%%$/.test(line) || line.startsWith('%%vl-list-tags:')) return raw;
			if (!title && !content && /^#{1,6}\s+/.test(line)) {
				title = true;
				return '**' + line.replace(/^#+\s+/, '').replace(/\s+#+\s*$/, '') + '**' + (raw.endsWith('\r') ? '\r' : '');
			}
			content = true; return raw;
		}).join('\n');
		md = md.slice(0, table.from) + next + md.slice(table.to);
	}
	return md;
}

export function placedTable(md: string, placement: TablePlacement, save: (table: string) => string) {
	if (placement.snapshot !== md) throw Error('The note changed. Reopen Save to word list to choose its position again.');
	const tables = wordTables(md, true);
	if (!placement.create) {
		const table = tables.find(table => table.from === placement.offset && (!placement.id || table.id === placement.id));
		if (!table) throw Error('The selected word table changed. Reopen Save to word list.');
		let text = md.slice(table.from, table.to);
		// Legacy lists get an identity only when selected; copied IDs are repaired on this copy.
		if (!table.id || tables.filter(other => other.id === table.id).length > 1) {
			text = text.replace(/^%%vl-wordlist:[a-f0-9-]{36}%%\r?\n/gm, '');
			text = text.replace(start, start + (md.includes('\r\n') ? '\r\n' : '\n') + `%%vl-wordlist:${crypto.randomUUID()}%%`);
		}
		return md.slice(0, table.from) + save(normalizeWordListTitles(text)) + md.slice(table.to);
	}
	const at = placement.offset;
	if (!Number.isInteger(at) || at < 0 || at > md.length || tables.some(table => at > table.from && at < table.to))
		throw Error('Place the cursor outside an existing word table.');
	const before = md.slice(0, at), after = md.slice(at), eol = md.includes('\r\n') ? '\r\n' : '\n';
	// A table cannot render inside a fenced code block or frontmatter.
	const fence = before.split('\n').reduce((fence, raw) => nextFence(raw.trim(), fence), '');
	if (fence || (before.match(/%%/g)?.length ?? 0) % 2 || (/^---\r?\n/.test(md) && !/\n(?:---|\.\.\.)\s*\n/.test(before)))
		throw Error('Place the cursor in Markdown text, outside code blocks and properties.');
	const leading = before ? eol.repeat(Math.max(0, 2 - (before.match(/(?:\r?\n)*$/)?.[0].match(/\n/g)?.length ?? 0))) : '';
	const trailing = after ? eol.repeat(Math.max(0, 2 - (after.match(/^(?:\r?\n)*/)?.[0].match(/\n/g)?.length ?? 0))) : eol;
	return before + leading + save(emptyWordTable(eol, placement.name)).trimEnd() + trailing + after;
}

export function insertWordTable(md: string, offset: number, name?: string) {
	return placedTable(md, { snapshot: md, offset, create: true, name }, table => table);
}

export const parts = (line: string) =>
	line
		.trim()
		.replace(/^\||\|$/g, '')
		.replace(/\\\|/g, '\u0001')
		.split('|')
		.map((x) => x.trim().split('\u0001').join('\\|'));
const split = (text: string) => text.split(/\s*<br\s*\/?>\s*/i).filter((x) => x && x !== '—');
const join = (cells: string[]) => '| ' + cells.join(' | ') + ' |';
const uuid = /%%vl-audio:([a-f0-9-]{36})%%/;
function sourceText(p: Passage) {
	const name = pathOf(p.path);
	return `[[${name}\\|${name.split('/').pop()} · L${p.line + 1} C${p.col + 1}]] **${encode(p.form)}** %%${encode(p.context)}%%`;
}
function parseSources(text: string) {
	const sources: Passage[] = [];
	for (const s of split(text)) {
		const m = /^\[\[([^|]+)\\\|.*? · L(\d+) C(\d+)\]\] \*\*(.+?)\*\* %%(.*?)%%$/.exec(s);
		if (m)
			sources.push({
				path: pathOf(m[1]!) + '.md',
				line: +m[2]! - 1,
				col: +m[3]! - 1,
				form: decode(m[4]!),
				context: decode(m[5]!),
			});
	}
	return sources;
}
function rowCard(raw: string[], row: number): Card {
	const [
		word = '',
		meaning = '',
		example = '',
		notes = '',
		audio = '',
		tags = '',
		sources = '',
		language = '',
		plural = '',
	] = raw;
	const id = uuid.exec(audio)?.[1] ?? '';
	return {
		row,
		id,
		...([...audio.matchAll(/%%vl-audio:([a-f0-9-]{36})%%/g)].length > 1
			? { audioIds: [...new Set(Array.from(audio.matchAll(/%%vl-audio:([a-f0-9-]{36})%%/g), match => match[1]!))] } : {}),
		word: decode(word.replace(/\*\*/g, '')),
		language: /^(?!memo$)[a-z]{2,16}$/i.test(language) ? language.toLowerCase() : 'german',
		plural: decode(plural),
		meanings: split(meaning).map(decode),
		examples: split(example).map(decode),
		notes: split(notes).map(decode),
		tags: tags
			.split(/\s+/)
			.filter(Boolean)
			.map((t) => t.replace(/^#/, '')),
		sources: parseSources(sources),
	};
}
export function parseRow(line: string, row: number) {
	const cells = parts(line);
	return cells.length === headings.length ? rowCard(cells, row) : undefined;
}
function tableBounds(md: string) {
	const lines = md.split(/\r?\n/);
	const table = wordTables(md, true)[0];
	const first = table?.line ?? -1, last = table?.last ?? -1;
	const fenced = Boolean(lines.reduce((fence, line) => nextFence(line.trim(), fence), ''));
	return { lines, first, last, fenced };
}
function tableRows(md: string) {
	const bounds = tableBounds(md);
	const { lines, first, last } = bounds;
	const head =
		first < 0
			? -1
			: lines.findIndex(
					(v, i) =>
						i > first && i < last && v.includes('|') && parts(v).join('/') === headings.join('/'),
				);
	const rows: Card[] = [];
	if (head > first)
		for (let i = head + 2; i < last && lines[i]?.includes('|'); i++) {
			const c = parseRow(lines[i]!, i);
			if (!c) break;
			rows.push(c);
		}
	return { ...bounds, head, rows };
}
function allTableRows(md: string) {
	const lines = md.split(/\r?\n/);
	const rows = wordTables(md).flatMap(table => tableRows(md.slice(table.from, table.to)).rows
		.map(card => ({ ...card, row: card.row! + table.line })));
	return { lines, rows };
}
export function parseBook(md: string): Card[] {
	const cards = md.includes('%%vl-card ') ? legacyCards(md) : [];
	return md.includes(start) ? cards.concat(allTableRows(md).rows.filter((c) => c.word)) : cards;
}
export function updateRow(md: string, card: Card, note?: string) {
	const { lines, rows } = allTableRows(md);
	const matches = rows.filter(
		(c) =>
			matchesCard(c, card.word, card.language) &&
			(card.id ? c.id === card.id : c.row === card.row && !c.id),
	);
	const current = matches[0];
	if (matches.length !== 1 || current?.row === undefined) throw Error('Row changed. Reopen the table.');
	const raw = parts(lines[current.row]!);
	if (note !== undefined) raw[3] = mergeText(raw[3] ?? '', [note]);
	if (!current.id) raw[4] = audioCell(raw[4], crypto.randomUUID());
	lines[current.row] = join(raw);
	return { text: lines.join(md.includes('\r\n') ? '\r\n' : '\n'), card: rowCard(raw, current.row) };
}
function audioCell(value: string | undefined, id: string) {
	return value && uuid.test(value) ? value : [value, `%%vl-audio:${id}%%`].filter(Boolean).join(' ');
}
function mergeText(existing: string, more: string[]) {
	const values = split(existing);
	const seen = new Set(values.map(decode));
	for (const text of more) {
		const value = tidy(text);
		if (!value || seen.has(value)) continue;
		seen.add(value);
		values.push(encode(value));
	}
	return values.join(' <br> ');
}
function mergeRow(raw: string[], card: Card, book?: string) {
	const prev = rowCard(raw, 0);
	const tags = card.tags.filter((t) => !prev.tags.includes(t)).map((t) => '#' + t);
	const sources = split(raw[6] ?? '');
	for (const p of card.sources) {
		if (
			!prev.sources.some(
				(s) =>
					s.path === p.path &&
					s.line === p.line &&
					s.col === p.col &&
					s.form === p.form &&
					s.context === p.context,
			)
		)
			sources.push(sourceText(p));
	}
	if (book && !sources.some((s) => s.startsWith(`[[${pathOf(book)}\\|`) || s.startsWith(`[[${pathOf(book)}#Reading vocabulary\\|`)))
		sources.push(`[[${pathOf(book)}\\|Word list]]`);
	return join([
		raw[0] || encode(card.word),
		mergeText(raw[1] ?? '', card.meanings),
		mergeText(raw[2] ?? '', card.examples),
		mergeText(raw[3] ?? '', card.notes),
		audioCell(raw[4], card.id),
		[raw[5], ...tags].filter(Boolean).join(' '),
		sources.join(' <br> '),
		raw[7] || card.language,
		raw[8] || encode(card.plural ?? ''),
	]);
}
function append(md: string, cards: Card[], book?: string): string {
	if (!cards.length) return md;
	const eol = md.includes('\r\n') ? '\r\n' : '\n';
	const tables = wordTables(md, true);
	if (tables.length > 1) {
		const table = tables[0]!;
		return md.slice(0, table.from) + append(md.slice(table.from, table.to), cards, book) + md.slice(table.to);
	}
	md = normalizeWordListTitles(md);
	const { lines, first, last, head, rows, fenced } = tableRows(md);
	if (first < 0 && last < 0) {
		if (fenced) throw Error('Close the Markdown code block before appending the word table.');
		const empty = emptyWordTable(eol);
		return md + (md ? eol + eol : '') + append(empty, cards, book);
	}
	if (first < 0 || last <= first)
		throw Error('Check the word table markers before saving.');
	if (head < 0) {
		const old = lines.indexOf('| Word | Meaning | Example | Language | Entry |', first);
		if (old < 0 || old >= last || lines[old + 1] !== '| --- | --- | --- | --- | --- |')
			throw Error('Check the word table headers before saving.');
		lines[old] = header;
		lines[old + 1] = divider;
		for (let i = old + 2; i < last && lines[i]?.trim(); i++) {
			const cells = parts(lines[i]!);
			if (cells.length !== 5) throw Error('Check the older reading table before saving.');
			const [word, meaning, example, language, link] = cells;
			const id =
				/#\^vl-([a-f0-9-]{36})/.exec(link!)?.[1] ??
				cards.find((c) => matchesCard(c, decode(word!), language!))?.id ??
				crypto.randomUUID();
			lines[i] = join([
				word!,
				meaning!,
				example!,
				'',
				`%%vl-audio:${id}%%`,
				'',
				link === '—' ? '' : link!.replace(/#\^vl-[a-f0-9-]{36}/, ''),
				language!,
				'',
			]);
		}
		return append(lines.join(eol), cards, book);
	}
	const boundary = head + 2 + rows.length;
	const separators = parts(lines[head + 1] ?? '');
	if (
		separators.length !== headings.length ||
		!separators.every((x) => /^:?-+:?$/.test(x)) ||
		lines.slice(boundary, last).some((x) => x.trim())
	)
		throw Error('Check the word table for missing columns or misplaced rows.');
	// Index once per batch. Keep the first occurrence if a table was edited by hand.
	const positions = new Map<string, number>();
	for (const row of rows) {
		const key = rowKey(row.word, row.language);
		if (!positions.has(key)) positions.set(key, row.row!);
	}
	const tail = lines.splice(boundary);
	for (const card of cards) {
		const key = rowKey(card.word, card.language);
		const at = positions.get(key) ?? lines.length;
		lines[at] = mergeRow(at < lines.length ? parts(lines[at]!) : [], card, book);
		positions.set(key, at);
	}
	return lines.concat(tail).join(eol);
}
export function convertCards(md: string) {
	if (!md.includes('%%vl-card ')) return md;
	const cards = legacyCards(md);
	if (
		cards.length !== (md.match(/^%%vl-card /gm) ?? []).length ||
		cards.length !== (md.match(/^%%\/vl-card%%\r?$/gm) ?? []).length
	)
		throw Error('Incomplete legacy entries. Review the vocabulary note before converting.');
	const blocks = md.match(/^%%vl-card [^\r\n]+\r?\n[\s\S]*?^%%\/vl-card%%(?=\r?$)/gm) ?? [];
	if (
		blocks.some(
			(b, i) =>
				b
					.split(/\r?\n/)
					.slice(2, -1)
					.filter((l) => l.trim()).length !==
				cards[i]!.meanings.length +
					cards[i]!.examples.length +
					cards[i]!.notes.length +
					cards[i]!.sources.length +
					(cards[i]!.tags.length ? 1 : 0),
		)
	)
		throw Error('This older entry has custom text. Keep it intact and choose another word list.');
	let next = md;
	for (const b of blocks) next = next.replace(b, '');
	if (!next.trim()) next = '';
	next = append(next, cards);
	const converted = new Map(parseBook(next).map((c) => [c.id, c]));
	for (const c of cards) {
		const found = converted.get(c.id);
		if (
			!found ||
			found.word !== c.word ||
			found.language !== c.language ||
			JSON.stringify([c.meanings, c.examples, c.notes, c.tags, c.sources]) !==
				JSON.stringify([found.meanings, found.examples, found.notes, found.tags, found.sources])
		)
			throw Error('Could not verify the converted row. Original note unchanged.');
	}
	return next;
}
function newRow(a: Addition, id: string): Card {
	return {
		word: a.word,
		language: a.language,
		plural: a.plural,
		id,
		meanings: [a.meaning],
		tags: a.tags,
		notes: [a.note],
		examples: [a.example],
		sources: a.source ? [a.source] : [],
	};
}
export function addCard(md: string, a: Addition, id: string) {
	return append(convertCards(md), [newRow(a, id)]);
}
export function addCards(md: string, additions: Addition[]) {
	return additions.length
		? append(
				convertCards(md),
				additions.map((a) => newRow(a, crypto.randomUUID())),
			)
		: md;
}
export function footer(md: string, book: string | undefined, card: Pick<Card, 'id'> | undefined, a: Addition, placement?: TablePlacement) {
	const save = (text: string) => append(text, [newRow(a, card?.id ?? crypto.randomUUID())], book);
	return placement ? placedTable(md, placement, save) : save(md);
}

export type BatchEdit =
	| { action: 'Edit word'; word?: string; meanings?: string[]; notes?: string[]; examples?: string[]; tags?: string[]; plural?: string }
	| { action: 'Delete' }
	| { action: 'Add tags' | 'Remove tags'; tags: string[] }
	| { action: 'Set language'; language: string }
	| { action: 'Add note'; note: string }
	| {
			action: 'Find and replace';
			field: 'Word' | 'Meaning' | 'Example' | 'Notes' | 'Plural';
			find: string;
			replace: string;
	  };

export function importRows(md: string, cards: Card[], skipExisting: boolean) {
	const current = convertCards(md);
	const existing = new Set(parseBook(current).map((c) => rowKey(c.word, c.language)));
	const fresh = new Map<string, Card>();
	let added = 0,
		merged = 0,
		skipped = 0;
	for (const card of cards) {
		const key = rowKey(card.word, card.language);
		if (existing.has(key)) {
			if (skipExisting) {
				skipped++;
				continue;
			}
			merged++;
		} else {
			added++;
			existing.add(key);
		}
		const previous = fresh.get(key);
		if (previous) {
			previous.plural ||= card.plural;
			for (const field of ['meanings', 'examples', 'notes', 'tags'] as const)
				for (const value of card[field]) previous[field].push(value);
		} else {
			fresh.set(key, {
				...card,
				meanings: [...card.meanings],
				examples: [...card.examples],
				notes: [...card.notes],
				tags: [...card.tags],
				id: crypto.randomUUID(),
				sources: [],
			});
		}
	}
	for (const card of fresh.values()) card.tags = [...new Set(card.tags)];
	return { text: fresh.size ? append(current, [...fresh.values()]) : md, added, merged, skipped };
}

// Edit only the requested cells. Other cells may contain hand-written Markdown and audio IDs.
export function batchEdit(md: string, selected: ReadonlySet<number>, edit: BatchEdit) {
	const { lines, rows } = allTableRows(md);
	const tables = wordTables(md, true);
	if (
		!selected.size ||
		!tables.length || tables.some(table => {
			const { head, last, lines, rows } = tableRows(md.slice(table.from, table.to));
			return head < 0 || last <= head + 1 || lines.slice(head + 2 + rows.length, last).some(s => s.trim());
		})
	)
		throw Error('Check the table and select rows before editing.');
	const changes: { before: Card; after?: Card }[] = [];
	const keys = new Set<string>(),
		altered = new Set<string>();
	let found = 0;
	for (const card of rows) {
		const i = card.row;
		const table = tables.findIndex(table => i > table.line && i < table.last);
		const oldKey = table + '\0' + rowKey(card.word, card.language);
		let key = oldKey;
		if (selected.has(i)) {
			found++;
			if (edit.action === 'Delete') {
				changes.push({ before: card });
				continue;
			}
			const raw = parts(lines[i]!);
			const original = raw.slice();
			switch (edit.action) {
				case 'Edit word': {
					if (selected.size !== 1) throw Error('Edit one word at a time.');
					if (edit.word !== undefined) raw[0] = encode(tidy(edit.word));
					for (const [column, values] of [[1, edit.meanings], [2, edit.examples], [3, edit.notes]] as const) {
						if (!values) continue;
						const existing = new Map(split(raw[column] ?? '').map(value => [decode(value), value]));
						raw[column] = values.map(tidy).filter(Boolean).map(value => existing.get(value) ?? encode(value)).join(' <br> ');
					}
					if (edit.tags) raw[5] = edit.tags.map(tag => '#' + tag).join(' ');
					if (edit.plural !== undefined) raw[8] = encode(edit.plural);
					break;
				}
				case 'Add tags':
				case 'Remove tags': {
					const tags =
						edit.action === 'Add tags'
							? [...new Set([...card.tags, ...edit.tags])]
							: card.tags.filter((t) => !edit.tags.includes(t));
					if (tags.join(' ') !== card.tags.join(' ')) raw[5] = tags.map((t) => '#' + t).join(' ');
					break;
				}
				case 'Add note':
					raw[3] = mergeText(raw[3] ?? '', [edit.note]);
					break;
				case 'Set language':
					raw[7] = edit.language;
					break;
				case 'Find and replace': {
					if (!edit.find) throw Error('Enter text to find.');
					const n = { Word: 0, Meaning: 1, Example: 2, Notes: 3, Plural: 8 }[edit.field];
					const value = raw[n] ?? '';
					raw[n] = value
						.split(/(\s*<br\s*\/?>\s*)/i)
						.map((part, index) => {
							if (index % 2) return part;
							const text = decode(part);
							if (!text.includes(edit.find)) return part;
							if (text === part)
								return tidy(part.split(edit.find).join(escapeCell(edit.replace)));
							return encode(text.split(edit.find).join(edit.replace));
						})
						.join('');
					break;
				}
			}
			if (raw.some((v, n) => v !== original[n])) {
				const next = rowCard(raw, i);
				if (!next.word || next.word.length > 200 || next.examples.some((e) => e.length > 1000))
					throw Error('Keep words between 1 and 200 characters and examples within 1,000.');
				key = table + '\0' + rowKey(next.word, next.language);
				if (key !== oldKey) altered.add(key);
				changes.push({ before: card, after: next });
				lines[i] = join(raw);
			}
		}
		if (keys.has(key) && altered.has(key))
			throw Error('This would create a duplicate word in the same language. Narrow the selection.');
		keys.add(key);
	}
	if (found !== selected.size) throw Error('The selection changed. Reload the list.');
	const kept = edit.action === 'Delete' ? lines.filter((_, i) => !selected.has(i)) : lines;
	return { text: changes.length ? kept.join(md.includes('\r\n') ? '\r\n' : '\n') : md, changes };
}
