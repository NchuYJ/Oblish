import { headings } from './format';

// Keep Obsidian's rendered links, emphasis and tags attached to their original cells.
export function prepareTable(table: HTMLElement, caption: HTMLElement, count: number) {
	table.classList.add('vl-word-table');
	caption.createSpan({ text: `${count} ${count === 1 ? 'word' : 'words'}`, cls: 'vl-count' });
}

export function prepareRow(tr: Element, cells: NodeListOf<Element>, word: string) {
	const first = cells[0] as HTMLElement;
	const toggle = first.createEl('button', {
		cls: 'vl-expand vl-table-actions',
		text: 'Details',
		attr: { type: 'button', 'aria-label': `Details for ${word}`, 'aria-expanded': 'false' },
	});
	toggle.onclick = () => {
		const expanded = tr.classList.toggle('vl-expanded');
		toggle.setAttribute('aria-expanded', String(expanded));
		toggle.textContent = expanded ? 'Less' : 'Details';
	};
	for (const i of [1, 2, 3, 5, 6, 7, 8]) {
		const cell = cells[i] as HTMLElement | undefined;
		if (!cell) continue;
		cell.dataset.vlLabel = headings[i]!;
		if (!cell.textContent?.trim()) cell.classList.add('vl-empty');
		const nodes = Array.from(cell.childNodes);
		cell.createDiv('vl-cell-content').append(...nodes);
	}
	tr.classList.add('vl-word-row');
}

export function restoreTable(el: HTMLElement) {
	el.querySelectorAll('.vl-table-actions').forEach((node) => node.remove());
	el.querySelectorAll('.vl-cell-content').forEach((node) =>
		node.replaceWith(...Array.from(node.childNodes)),
	);
	el.querySelectorAll('[data-vl-label]').forEach((cell) => {
		cell.removeAttribute('data-vl-label');
		cell.classList.remove('vl-empty');
	});
	el.querySelectorAll('.vl-word-row').forEach((tr) => tr.classList.remove('vl-expanded', 'vl-word-row'));
	el.classList.remove('vl-word-table');
	el.querySelectorAll('.vl-word-table').forEach((t) => t.classList.remove('vl-word-table'));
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
