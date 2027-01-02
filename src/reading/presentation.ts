import { headings, type Card } from './format';
import { readLayout, visibleColumns, type LanguageColumns, type TableLayout, type WordColumn } from './preferences';

const fields: WordColumn[] = ['Word', 'Meaning', 'Example', 'Notes', 'Voice notes', 'Tags', 'Source', 'Language', 'Plural', 'Pronunciation'];
export function applyColumns(cells: NodeListOf<Element>, language: string, preferences?: LanguageColumns, tableColumns?: WordColumn[]) {
	const visible = new Set(visibleColumns(preferences, language));
	cells.forEach((cell, index) => {
		const field = fields[index]!;
		const reserved = !visible.has(field) && !!tableColumns?.includes(field);
		cell.classList.toggle('vl-column-hidden', !visible.has(field) && !reserved);
		cell.classList.toggle('vl-column-reserved', reserved);
	});
}

export function wordValues(card: Card): Partial<Record<WordColumn, string[]>> {
	return {
		Meaning: card.meanings, Example: card.examples, Notes: card.notes,
		Plural: card.plural ? [card.plural] : [], Tags: card.tags.length ? [card.tags.map(tag => `#${tag}`).join(' ')] : [],
		Source: card.sources.map(source => `${source.path} · L${source.line + 1}`),
	};
}

// Keep Obsidian's rendered links, emphasis and tags attached to their original cells.
export function prepareTable(table: HTMLElement, caption: HTMLElement, count: number, columns: WordColumn[],
	density = 'compact', fontScale = 92, layout: TableLayout = readLayout()) {
	table.classList.add('vl-word-table');
	table.dataset.vlDensity = density;
	table.dataset.vlWrap = layout.wrap;
	table.dataset.vlPosition = layout.position;
	const widths: Partial<Record<WordColumn, number>> = {
		Meaning: 2, Example: 2, Notes: 1.5, Word: 1.3, Source: 1.4, Pronunciation: 1.3, Plural: 1.15,
	};
	table.setCssProps({
		'--vl-table-font-size': `${fontScale}%`, '--vl-table-width': `${layout.width}%`,
		'--vl-table-align': layout.align, '--vl-preview-lines': String(layout.lines),
		'--vl-columns': fields.filter(field => columns.includes(field)).map(field => `minmax(0,${widths[field] ?? 1}fr)`).join(' '),
	});
	caption.createSpan({ text: `${count} ${count === 1 ? 'word' : 'words'}`, cls: 'vl-count' });
}

export function prepareRow(tr: Element, cells: NodeListOf<Element>, word: string) {
	const first = cells[0] as HTMLElement;
	for (const i of [0, 1, 2, 3, 5, 6, 7, 8]) {
		const cell = cells[i] as HTMLElement | undefined;
		if (!cell) continue;
		cell.dataset.vlLabel = headings[i]!;
		if (!cell.textContent?.trim()) cell.classList.add('vl-empty');
		const nodes = Array.from(cell.childNodes);
		cell.createDiv('vl-cell-content').append(...nodes);
	}
	for (const i of [4, 9]) (cells[i] as HTMLElement).dataset.vlLabel = fields[i]!;
	const toggle = first.createEl('button', {
		cls: 'vl-expand vl-table-actions',
		text: 'Details',
		attr: { type: 'button', 'aria-label': `Details for ${word}`, 'aria-expanded': 'false' },
	});
	toggle.onclick = () => {
		const expanded = tr.classList.toggle('vl-expanded');
		toggle.setAttribute('aria-expanded', String(expanded));
	};
	tr.classList.add('vl-word-row');
}

export function restoreTable(el: HTMLElement) {
	el.querySelectorAll('.vl-pronunciation-column').forEach(node => node.remove());
	el.querySelectorAll('.vl-table-actions').forEach((node) => node.remove());
	el.querySelectorAll('.vl-cell-content').forEach((node) =>
		node.replaceWith(...Array.from(node.childNodes)),
	);
	el.querySelectorAll('[data-vl-label]').forEach((cell) => {
		cell.removeAttribute('data-vl-label');
		cell.classList.remove('vl-empty');
	});
	el.querySelectorAll('.vl-word-row').forEach((tr) => tr.classList.remove('vl-expanded', 'vl-word-row'));
	for (const table of [el, ...Array.from(el.querySelectorAll<HTMLElement>('.vl-word-table'))]) {
		table.classList.remove('vl-word-table');
		delete table.dataset.vlDensity;
		delete table.dataset.vlWrap;
		delete table.dataset.vlPosition;
		for (const key of ['font-size', 'width', 'align']) table.style.removeProperty('--vl-table-' + key);
		table.style.removeProperty('--vl-preview-lines');
		table.style.removeProperty('--vl-columns');
		table.querySelectorAll('.vl-column-hidden,.vl-column-reserved').forEach(cell => cell.classList.remove('vl-column-hidden', 'vl-column-reserved'));
	}
}

export function popupSection(parent: HTMLElement, title: string, values: string[], cls: string) {
	if (!values.length) return;
	const section = parent.createDiv('vl-pop-section ' + cls);
	section.createEl('h4', { text: title });
	const text = values.join('\n');
	if (text.length <= 210 && values.length <= 2) {
		for (const value of values) section.createEl('p', { text: value });
		return;
	}
	const preview = section.createEl('p', { text: Array.from(text).slice(0, 150).join('') + '…' });
	const details = section.createEl('details');
	const summary = details.createEl('summary', { text: 'Show more' });
	for (const value of values) details.createEl('p', { text: value });
	details.ontoggle = () => {
		preview.hidden = details.open;
		summary.textContent = details.open ? 'Show less' : 'Show more';
	};
}
