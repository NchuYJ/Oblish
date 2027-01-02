import { field, withIcon } from '../ui';
import { parseTags } from '../vocabulary';
import { button, line } from '../study/session';
import { tick } from '../study/setup';
import type { RecordingKind } from './dialog';
import type { BatchEdit, Card } from './format';
import type { WordColumn } from './preferences';
import { wordValues } from './presentation';

type WordEdit = Extract<BatchEdit, { action: 'Edit word' }>;
interface RowActions {
	origin?: string;
	checked: boolean;
	check: (value: boolean) => void;
	lookup: () => void;
	open: () => Promise<void>;
	audio(host: HTMLElement, kind: RecordingKind): Promise<void>;
	stop(host: HTMLElement): void;
	editing(active: boolean): void;
	save: (edit: WordEdit) => Promise<void>;
}

export function editWord(host: HTMLElement, card: Card, save: RowActions['save'], close: () => void, addNote = false) {
	const word = field(host, 'Word', card.word);
	word.maxLength = 200;
	const meaning = field(host, 'Meaning', card.meanings.join('\n'), true);
	const tags = field(host, 'Tags', card.tags.join(' '));
	const extra = host.createEl('details');
	extra.createEl('summary', { text: 'Examples, notes and plural' });
	const inputs = {
		meanings: meaning,
		examples: field(extra, 'Example', card.examples.join('\n'), true),
		notes: field(extra, 'Notes', card.notes.join('\n'), true),
	};
	const plural = field(extra, 'Plural', card.plural ?? '');
	const tools = line(host);
	button(tools, 'Cancel', close);
	button(tools, 'Save changes', async () => {
		const edit: WordEdit = { action: 'Edit word' };
		if (word.value !== card.word) edit.word = word.value;
		for (const key of ['meanings', 'examples', 'notes'] as const) {
			const input = inputs[key];
			if (input.value !== card[key].join('\n')) edit[key] = input.value.split(/\r?\n/);
		}
		if (tags.value !== card.tags.join(' ')) edit.tags = parseTags(tags.value);
		if (plural.value !== (card.plural ?? '')) edit.plural = plural.value;
		await save(edit);
		close();
	}, true);
	if (addNote) {
		extra.open = true;
		if (inputs.notes.value) inputs.notes.value += '\n';
		inputs.notes.focus();
	} else meaning.focus();
}

export function renderWord(parent: HTMLElement, card: Card, columns: WordColumn[], actions: RowActions) {
	const row = parent.createDiv('vl-word-row');
	const checkbox = tick(row, '', actions.checked, actions.check);
	checkbox.setAttribute('aria-label', `Select ${card.word}`);
	const details = row.createEl('details');
	const summary = details.createEl('summary');
	summary.createEl('strong', { text: card.word });
	if (columns.includes('Language')) summary.createSpan({ text: card.language, cls: 'vl-row-language' });
	const values = wordValues(card);
	if (columns.includes('Meaning') && card.meanings[0]) {
		summary.createSpan({ cls: 'vl-row-preview', text: card.meanings[0] });
	}
	if (actions.origin) summary.createEl('small', { cls: 'vl-entry-origin', text: actions.origin });
	const tools = line(details);
	const audio = details.createDiv('vl-row-audio');
	withIcon(button(tools, 'Look up', actions.lookup), 'search');
	const editor = details.createDiv('vl-inline-panel');
	editor.hidden = true;
	const closeEditor = () => { editor.hidden = true; editor.empty(); actions.editing(false); };
	if (card.row !== undefined) button(tools, 'Edit word', () => {
		if (!editor.hidden) return closeEditor();
		editor.hidden = false;
		actions.editing(true);
		editWord(editor, card, actions.save, closeEditor);
	});
	button(tools, 'Open note', actions.open);
	const record = (title: string, kind: RecordingKind) => {
		withIcon(button(tools, title, () => actions.audio(audio, kind)), kind === 'memo' ? 'mic' : 'audio-lines');
	};
	if (columns.includes('Pronunciation')) record('Pronunciation', 'pronunciation');
	if (columns.includes('Voice notes')) record('Voice note', 'memo');
	if (columns.includes('Example') && card.examples.length && columns.includes('Pronunciation')) record('Examples', 'examples');
	for (const column of columns) {
		const value = (column === 'Meaning' ? card.meanings.slice(1) : values[column])?.join('\n');
		if (!value) continue;
		const group = details.createDiv('vl-row-field');
		group.createEl('small', { text: column });
		group.createDiv({ text: value });
	}
	details.ontoggle = () => { if (!details.open) actions.stop(audio); };
	return details;
}
