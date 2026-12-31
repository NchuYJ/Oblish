import { Notice } from 'obsidian';
import { withIcon } from '../ui';
import { clean, modes, stats, type Round } from './core';
import { button, line, type HistoryFolder, type Sessions } from './session';
import { tick } from './setup';

type Entry = {
	id: string;
	round?: Pick<Round, 'date' | 'paper' | 'report' | 'finished'> & {
		mode: Round['options']['mode'];
		mistakes: boolean;
		progress: string;
	};
	title: string;
	search: string;
};

function describe(id: string, round?: Round): Entry {
	if (!round) return { id, title: 'Unavailable session · ' + id.slice(0, 8), search: id };
	const topics = [...new Set(round.questions.map((q) => q.item.topic))];
	const sections = new Set(round.questions.map((q) => q.item.section).filter(Boolean));
	const title =
		topics.length === 1 && sections.size === 1
			? [...topics, ...sections].join(' · ')
			: topics.slice(0, 2).join(' · ') + (topics.length > 2 ? ` +${topics.length - 2}` : '');
	const search = [
		...new Set([
			round.date,
			round.options.mode,
			...topics,
			...sections,
			...round.questions.flatMap((q) => [q.item.word, q.text]),
		]),
	]
		.join(' ')
		.normalize('NFKC')
		.toLowerCase();
	const { date, paper, report, finished } = round;
	return {
		id,
		round: {
			date,
			paper,
			report,
			finished,
			mode: round.options.mode,
			mistakes: round.questions.some((q) => q.wrong && !q.missing),
			progress: progress(round),
		},
		title: title || 'Practice session',
		search,
	};
}

function progress(r: Round) {
	const playable = r.questions.filter((q) => !q.missing);
	if (r.finished)
		return r.options.mode === 'Listen only'
			? `Ungraded · ${playable.length} playable · ${r.questions.length - playable.length} skipped`
			: stats(r.questions);
	if (r.review) return 'Ready to mark mistakes';
	const done =
		r.options.mode === 'Markdown worksheet'
			? playable.filter((q) => q.answer?.trim()).length
			: r.questions.slice(0, r.cursor).filter((q) => !q.missing).length;
	return `${done} / ${playable.length} ${r.options.mode === 'Markdown worksheet' ? 'answered' : 'completed'}`;
}

export async function renderHistory(
	el: HTMLElement,
	sessions: Sessions,
	resume: (round: Round) => Promise<void>,
	current: () => boolean,
) {
	const entries: Entry[] = [];
	const loading = el.createEl('small', { text: 'Reading local sessions…', attr: { role: 'status' } });
	for (const id of sessions.ids) {
		try {
			// Keep the search index and summary, without caching every question and answer.
			entries.push(describe(id, await sessions.get(id, false)));
		} catch {
			entries.push(describe(id));
		}
		if (!current()) return;
	}
	loading.remove();
	const container = el.createDiv('vl-history');
	const folders = container.createEl('nav', { cls: 'vl-tabs', attr: { 'aria-label': 'Session folders' } });
	const controls = line(container);
	controls.addClass('vl-history-filters');
	const query = controls.createEl('input', {
		type: 'search',
		attr: { placeholder: 'Search topic, word or date', 'aria-label': 'Search practice history' },
	});
	const dropdown = (name: string, options: readonly string[]) => {
		const input = controls.createEl('select', { attr: { 'aria-label': name } });
		for (const text of options) input.createEl('option', { text, value: text });
		return input;
	};
	const mode = dropdown('Practice mode', ['All modes', ...modes]);
	const status = dropdown('Session status', [
		'All sessions',
		'In progress',
		'Completed',
		'With mistakes',
		'Unavailable',
	]);
	const order = dropdown('Sort sessions', ['Newest first', 'Oldest first']);
	const tools = line(container);
	tools.addClass('vl-history-actions');
	const confirm = container.createDiv('vl-history-confirm');
	const list = container.createDiv();
	let folder: HistoryFolder = 'History';
	const selected = new Set<string>();
	let busy = false;
	const openNote = async (path: string) => {
		if (!sessions.app.vault.getAbstractFileByPath(path))
			throw Error('This note has been moved or removed.');
		await sessions.app.workspace.openLinkText(path, '', true);
	};
	const reset = () => {
		selected.clear();
		draw();
	};
	const draw = () => {
		if (!current() || busy) return;
		const locations = sessions.folders;
		const ids = new Set(sessions.ids);
		const available = entries.filter((entry) => ids.has(entry.id));
		const inFolder = (name: HistoryFolder) =>
			available.filter((e) => (locations[e.id] ?? 'History') === name);
		folders.empty();
		for (const name of ['History', 'Archived', 'Trash'] as const) {
			const b = button(folders, `${name} · ${inFolder(name).length}`, () => {
				folder = name;
				query.value = '';
				mode.selectedIndex = status.selectedIndex = 0;
				reset();
			});
			if (folder === name) b.setAttribute('aria-current', 'page');
		}
		const terms = clean(query.value).normalize('NFKC').toLowerCase().split(' ');
		const matches = inFolder(folder).filter(({ round: r, search }) => {
			if (!terms.every((term) => search.includes(term))) return false;
			if (mode.selectedIndex && r?.mode !== mode.value) return false;
			switch (status.value) {
				case 'In progress':
					return r && !r.finished;
				case 'Completed':
					return r?.finished;
				case 'With mistakes':
					return r?.finished && r.mistakes;
				case 'Unavailable':
					return !r;
				default:
					return true;
			}
		});
		if (order.selectedIndex) matches.reverse();
		const actions = () => {
			tools.empty();
			confirm.empty();
			confirm.hidden = true;
			if (!matches.length) return;
			tools.createSpan({
				text: selected.size
					? `${selected.size} selected · ${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`
					: 'Select sessions to manage them',
				attr: { role: 'status' },
			});
			if (selected.size < matches.length)
				button(tools, 'Select all matches', () => {
					for (const entry of matches) selected.add(entry.id);
					draw();
				});
			if (!selected.size) return;
			button(tools, 'Clear selection', reset);
			const move = (target: HistoryFolder) => {
				sessions.move([...selected], target);
				reset();
			};
			if (folder === 'History')
				withIcon(
					button(tools, 'Archive', () => move('Archived')),
					'archive',
				);
			else
				withIcon(
					button(tools, 'Restore', () => move('History')),
					'undo-2',
				);
			if (folder !== 'Trash') {
				withIcon(
					button(tools, 'Move to trash', () => move('Trash')),
					'trash-2',
				).addClass('vl-danger');
				return;
			}
			button(tools, 'Delete permanently', () => {
				const targets = [...selected];
				confirm.empty();
				confirm.hidden = false;
				confirm.createEl('strong', {
					text: `Permanently delete ${targets.length} local ${targets.length === 1 ? 'session' : 'sessions'}?`,
				});
				confirm.createEl('p', {
					text: 'Progress and answers cannot be restored. Markdown reports and worksheets stay in your vault. Deleted sessions can no longer power interactive worksheets. Word lists and recordings are kept.',
				});
				const buttons = line(confirm);
				button(buttons, 'Cancel', actions);
				button(buttons, 'Confirm deletion', async () => {
					if (busy || !current() || !buttons.isConnected) return;
					busy = true;
					container.inert = true;
					try {
						await sessions.erase(targets);
						new Notice('Deleted local practice progress.');
					} finally {
						busy = false;
						container.inert = false;
						reset();
					}
				}).addClass('mod-warning');
			}).addClass('vl-danger');
		};
		actions();
		list.empty();
		if (folder === 'Trash')
			list.createEl('small', {
				text: 'Restore sessions to History or delete local progress permanently. Nothing expires automatically.',
			});
		if (!matches.length) {
			const empty = list.createDiv('vl-empty-state');
			if (!inFolder(folder).length)
				empty.setText(
					folder === 'History' ? 'No practice sessions here yet.' : `${folder} is empty.`,
				);
			else {
				empty.createEl('strong', { text: 'No matching sessions' });
				button(empty, 'Clear filters', () => {
					query.value = '';
					mode.selectedIndex = status.selectedIndex = 0;
					reset();
				});
			}
		}
		for (const { id, round: r, title } of matches) {
			const row = list.createDiv('vl-history-item');
			const box = tick(row, '', selected.has(id), (checked) => {
				if (checked) selected.add(id);
				else selected.delete(id);
				actions();
			});
			box.setAttribute('aria-label', `Select ${title} ${r?.date ?? ''} ${r?.mode ?? ''}`);
			const body = row.createDiv();
			body.createEl('strong', { text: title });
			if (!r) {
				body.createEl('small', { text: 'Missing or unreadable local progress.' });
				continue;
			}
			body.createEl('small', {
				text: `${r.date} · ${r.mode} · ${r.finished ? 'Completed' : 'In progress'}`,
			});
			body.createEl('small', { text: r.progress });
			const links = line(row);
			if (folder !== 'Trash')
				button(
					links,
					r.finished ? (r.mode === 'Listen only' ? 'Answer key' : 'Results') : 'Resume',
					async () => {
						const round = await sessions.get(id);
						if (!current()) return;
						if (!round || sessions.folders[id] === 'Trash')
							throw Error('Session unavailable. Reopen history to refresh.');
						await resume(round);
					},
					!r.finished,
				);
			if (r.report) button(links, 'Report', () => openNote(r.report!));
			if (r.paper && r.finished && folder !== 'Trash')
				button(links, 'Worksheet', () => openNote(r.paper!));
		}
	};
	query.oninput = mode.onchange = status.onchange = order.onchange = reset;
	draw();
}
