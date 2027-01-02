import { decode, headings, parseRow, parts, placedTable, rowKey, wordTables, type TablePlacement } from './format';

/** Resolve relative note/image links before copying rows into a different note. */
export function rebaseMergeLinks(text: string, resolve: (link: string) => string | undefined): string {
	return text.split('\n').map(line => {
		if (!parseRow(line, 0)) return line;
		return line.replace(/(!?)\[\[([^\]]+)\]\]|(!?)\[([^\]]*)\]\((<[^>]+>|[^\s)]+)(\s+"[^"]*")?\)/g,
			(whole: string, wikiEmbed: string | undefined, wiki: string | undefined, embed: string, label: string, href: string, title: string = '') => {
				if (wiki !== undefined) {
					const [link, ...alias] = wiki.split(/\\?\|/), resolved = resolve(link!);
					return resolved ? `${wikiEmbed ?? ''}[[${resolved}${alias.length ? '\\|' + alias.join('\\|') : ''}]]` : whole;
				}
				const link = href.replace(/^<|>$/g, '');
				if (/^[a-z][\w+.-]*:/i.test(link) || link.startsWith('//')) return whole;
				let decoded = link; try { decoded = decodeURIComponent(link); } catch { /* Keep malformed URLs unchanged. */ }
				const resolved = resolve(decoded);
				return resolved ? `${embed ?? ''}[${label}](</${resolved}>${title})` : whole;
			});
	}).join('\n');
}

function rows(text: string): string[][] {
	const tables = wordTables(text, true);
	if (tables.length !== 1) throw Error('Choose an individual word list.');
	const table = tables[0]!, lines = text.slice(table.from, table.to).split(/\r?\n/);
	const head = lines.findIndex(line => parts(line).join('\0') === headings.join('\0'));
	if (head < 0 || !parts(lines[head + 1] ?? '').every(cell => /^:?-+:?$/.test(cell))
		|| parts(lines[head + 1] ?? '').length !== headings.length) throw Error('Check the word table headers.');
	const result: string[][] = [];
	for (const line of lines.slice(head + 2, -1)) {
		if (!line.trim()) continue;
		const card = parseRow(line, 0);
		if (!card?.word) throw Error('Check the word table for misplaced rows.');
		result.push(parts(line));
	}
	return result;
}

/** Preserve hand-written Markdown and recording references; never change a source table. */
export function mergeWordLists(md: string, sources: string[], placement: TablePlacement, skip = false) {
	let added = 0, merged = 0, skipped = 0;
	const incoming = sources.flatMap(rows);
	if (!incoming.length) throw Error('Select at least one nonempty source word list.');
	const text = placedTable(md, placement, target => {
		const current = rows(target), eol = md.includes('\r\n') ? '\r\n' : '\n';
		const positions = new Map(current.map((cells, i) => {
			const card = parseRow('| ' + cells.join(' | ') + ' |', i)!;
			return [rowKey(card.word, card.language), i];
		}));
		for (const cells of incoming) {
			const card = parseRow('| ' + cells.join(' | ') + ' |', 0)!;
			const key = rowKey(card.word, card.language), at = positions.get(key);
			if (at === undefined) {
				const copy = cells.slice();
				// A new row has its own identity while reusing the original DB recordings.
				copy[4] = `%%vl-audio:${crypto.randomUUID()}%% ` + (copy[4] ?? '');
				positions.set(key, current.length); current.push(copy); added++;
			} else if (skip) skipped++;
			else {
				const previous = current[at]!;
				for (const column of [1, 2, 3, 4, 6]) {
					const values = (previous[column] ?? '').split(/\s*<br\s*\/?>\s*/i).filter(Boolean);
					const seen = new Set(values.map(decode));
					for (const value of (cells[column] ?? '').split(/\s*<br\s*\/?>\s*/i)) {
						if (value && !seen.has(decode(value))) { values.push(value); seen.add(decode(value)); }
					}
					previous[column] = values.join(' <br> ');
				}
				previous[5] = [...new Set([...(previous[5] ?? '').split(/\s+/), ...(cells[5] ?? '').split(/\s+/)].filter(Boolean))].join(' ');
				previous[8] ||= cells[8]!;
				merged++;
			}
		}
		const lines = target.split(/\r?\n/), head = lines.findIndex(line => parts(line).join('\0') === headings.join('\0'));
		const end = lines.findIndex(line => line.trim() === '%%/vocablab-reading%%');
		return [...lines.slice(0, head + 2), ...current.map(cells => '| ' + cells.join(' | ') + ' |'), ...lines.slice(end)].join(eol);
	});
	return { text, added, merged, skipped };
}
