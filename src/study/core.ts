import { languageCode } from './languages';
import { shuffled } from '../dictationOrder';
import { decode, headings, legacyCards, parseRow, type Card } from '../reading/format';

export interface Word {
	topic: string;
	section: string;
	key: string;
	word: string;
	plural: string;
	meaning: string;
	example: string;
	examples?: string[];
	language?: string;
	unmarked?: { word: string; plural: string; article: string; base: string };
}
export const types = ['Word', 'Article', 'Plural', 'Example'] as const;
export type Kind = (typeof types)[number];
export const sources = ['My recordings', 'Local dictionary', 'System voice'] as const;
export type Source = (typeof sources)[number];
export const modes = ['Interactive', 'Listen only', 'Listen & write on paper', 'Markdown worksheet'] as const;
export type Mode = (typeof modes)[number];
export interface Rules {
	strictCase: boolean;
	punctuation: boolean;
	spaces: boolean;
	article: boolean;
	alternative: boolean;
}
export interface Options extends Rules {
	kinds?: Kind[];
	prompts?: Record<string, Kind[]>;
	fallbackLanguage?: string;
	order: string;
	mode: Mode;
	priority: Source[];
	sync: string;
	syncBook?: string;
	speed: number;
	repeat: number;
	gap: number;
	preset: string;
	voice: string;
}
export const strict = {
	strictCase: true,
	punctuation: true,
	spaces: true,
	article: true,
	alternative: false,
};
export const loose = {
	strictCase: false,
	punctuation: false,
	spaces: false,
	article: true,
	alternative: true,
};
export const defaults: Options = {
	...strict,
	spaces: false,
	fallbackLanguage: 'german',
	order: 'Group by word',
	mode: 'Interactive',
	priority: [...sources],
	sync: 'Do not sync',
	speed: 1,
	repeat: 1,
	gap: 3,
	preset: 'Smart',
	voice: '',
};
export interface Question {
	item: Word;
	kind: Kind;
	text: string;
	answer?: string;
	source?: Source;
	missing?: boolean;
	wrong?: boolean;
	failures?: string[];
}
export interface Round {
	id: string;
	date: string;
	options: Options;
	questions: Question[];
	cursor: number;
	review?: boolean;
	finished?: boolean;
	report?: string;
	paper?: string;
}
export const clean = (s: string) => s.normalize('NFC').trim().replace(/\s+/gu, ' ');
const cells = (s: string) =>
	s
		.trim()
		.replace(/^\||\|$/g, '')
		.replace(/\\\|/g, '\u0001')
		.split('|')
		.map((x) =>
			clean(
				x
					.replace(/[*_\x60]/g, '')
					.split('\u0001')
					.join('|'),
			),
		);
const prefix = /^(der|die|das) /i;
function germanPlural(p: string) {
	return /^(?:die )?[A-ZÄÖÜ][\p{L}-]*(?: [\p{L}-]+)*$/u.test(p)
		? p.startsWith('die ')
			? p
			: 'die ' + p
		: '';
}
export function promptKinds(opt: Options, language: string): readonly Kind[] {
	return (
		opt.kinds ??
		(Array.isArray(opt.prompts?.[language]) ? opt.prompts[language] : undefined) ??
		(language === 'german' ? ['Word', 'Article', 'Plural'] : ['Word'])
	);
}

function forms(raw: NonNullable<Word['unmarked']>, language: string) {
	const german = language === 'german';
	const article =
		german && /^(der|die|das)$/i.test(raw.article) && !prefix.test(raw.word)
			? raw.article.toLowerCase() + ' '
			: '';
	return {
		language,
		word: language === 'english' && raw.base && !/^[—–-]$/.test(raw.base) ? raw.base : article + raw.word,
		plural: german ? germanPlural(raw.plural) : raw.plural.replace(/^[—–-]$/, ''),
	};
}
export function withFallback(item: Word, language = 'german'): Word {
	if (!item.unmarked) return item;
	const { unmarked, ...word } = item;
	return { ...word, ...forms(unmarked, language) };
}
export function bookWord(card: Card, topic: string, section: string, examples = card.examples): Word {
	const language = languageCode(card.language) ?? card.language;
	return {
		key: card.id || JSON.stringify([topic, section, card.word, card.language]),
		word: card.word,
		language,
		meaning: card.meanings.join(' · '),
		topic,
		section,
		plural:
			language === 'german'
				? germanPlural(card.plural ?? '')
				: (card.plural ?? '').replace(/^[—–-]$/, ''),
		example: examples[0] ?? '',
		examples,
	};
}
export interface TableScan {
	line: number;
	section: string;
	columns: string[];
	reason?: string;
	accepted: number;
	excluded: number;
	invalid: number;
	duplicates: number;
}
export interface Scan {
	path: string;
	tables: TableScan[];
	legacy: number;
	words: Word[];
}
export const wordHeaders = [
	'Word',
	'单词',
	'词汇',
	'Deutsch',
	'German',
	'Wort',
	'德语',
	'德文',
	'English',
	'英语',
	'英文',
];
const wordNames = new Set(wordHeaders.map((name) => name.toLowerCase()));
const divider = (line = '') => line.includes('|') && cells(line).every((c) => /^:?-+:?$/.test(c));

export function parseWords(path: string, md: string): Word[] {
	return scanVocabulary(path, md).words;
}
export function scanVocabulary(path: string, md: string, onlyLists = false): Scan {
	const tables: TableScan[] = [];
	const result = new Map<string, Word>();
	const topic = path
		.split('/')
		.pop()!
		.replace(/\.md$/i, '')
		.replace(/\s*·\s*德语$/, '');
	const lines = md
		.replace(/^\uFEFF/, '')
		.replace(/\r/g, '')
		.split('\n');
	let heads: string[] = [],
		fence = '';
	// Mask code before inspecting either tables or legacy card markers. Keep line numbers intact.
	for (const [i, raw] of lines.entries()) {
		const marker = /^(`{3,}|~{3,})/.exec(raw.trim())?.[1];
		if (fence) {
			if (marker?.startsWith(fence) && raw.trim() === marker) fence = '';
			lines[i] = '';
		} else if (marker) {
			fence = marker;
			lines[i] = '';
		}
	}
	const refs = new Map<string, string>();
	const pending = new Map<Word, string>();
	let scope = 0,
		lastTable = 0;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!.trim();
		const h = /^(#{1,6})\s+(.+)/.exec(line);
		if (h) {
			const depth = h[1]!.length;
			heads = heads.slice(0, depth - 1);
			heads[depth - 1] = h[2]!;
			continue;
		}
		const ex = /^(\d+)[.)]\s+(.+)/.exec(line);
		if (ex && lastTable && /例句|Beispiele|Examples/i.test(heads[heads.length - 1] ?? '')) {
			refs.set(lastTable + '/' + ex[1], clean(ex[2]!.replace(/\*\*/g, '')));
			continue;
		}
		if (!line.includes('|') || !divider(lines[i + 1])) continue;
		const cols = cells(line);
		const section = heads
			.filter((h, i) => h && (i !== 0 || !clean(h).startsWith(clean(topic))))
			.join(' / ');
		const table: TableScan = {
			line: i + 1,
			section,
			columns: [],
			accepted: 0,
			excluded: 0,
			invalid: 0,
			duplicates: 0,
		};
		tables.push(table);
		lastTable = 0;
		if (cells(lines[i + 1]!).length !== cols.length) {
			table.reason = 'Header and separator have different column counts';
			continue;
		}
		if (
			(cols.some((c) => /^type$/i.test(c)) && cols.some((c) => /^correct answer$/i.test(c))) ||
			(cols.includes('题型') && cols.includes('正确答案'))
		) {
			table.reason = 'Dictation report';
			continue;
		}
		const wi = cols.findIndex((c) => wordNames.has(c.toLowerCase()));
		if (wi < 0) {
			table.reason = 'No word column';
			continue;
		}
		const headerLanguage = languageCode(cols[wi]);
		const li = cols.findIndex((c) => /^(language|lang|sprache|语言|语种)$/i.test(c));
		const ai = cols.findIndex((c) => /^(article|artikel|冠词)$/i.test(c));
		const bi = cols.findIndex((c) => /^(base form|lemma|原形|原型|词元)$/i.test(c));
		const enabled = cols.findIndex((c) => /^(dictation|practice|听写)$/i.test(c));
		const reading = cols.join('/') === 'Word/Meaning/Example/Language/Entry';
		const wordList = cols.join('/') === headings.join('/');
		if (onlyLists && !wordList && !reading) {
			table.reason = 'Custom table excluded by VocabLab lists only';
			continue;
		}
		lastTable = ++scope;
		const pi = cols.findIndex((c) => /复数|plural/i.test(c));
		const zi = cols.findIndex((c) => /中文|释义|意思|meaning/i.test(c));
		const ei = cols.findIndex((c) => /例句|Beispiel|example|^sentence$/i.test(c));
		table.columns = [wi, li, bi, ai, pi, ei, zi, enabled].filter((n) => n >= 0).map((n) => cols[n]!);
		const accept = (entry: Word) => {
			if (result.has(entry.key)) {
				table.duplicates++;
				return;
			}
			result.set(entry.key, entry);
			table.accepted++;
		};
		i++;
		while (lines[i + 1]?.includes('|') && !divider(lines[i + 2])) {
			const raw = lines[++i]!;
			if (wordList) {
				const card = parseRow(raw, i);
				if (card?.word && card.word.length <= 200) {
					accept(bookWord(card, topic, section));
				} else table.invalid++;
				continue;
			}
			const row = cells(raw);
			if (/^(no|false|off|0|skip|否|跳过)$/i.test(row[enabled] ?? '')) {
				table.excluded++;
				continue;
			}
			const word = reading ? decode(row[wi] ?? '') : row[wi];
			if (!word || word.length > 200) {
				table.invalid++;
				continue;
			}
			const language = languageCode(row[li]) ?? headerLanguage;
			const input = { word, plural: row[pi] ?? '', article: row[ai] ?? '', base: row[bi] ?? '' };
			const term = forms(input, language ?? 'german');
			if (term.word.length > 200) {
				table.invalid++;
				continue;
			}
			const example = /^(—|-|–)$/.test(row[ei] ?? '') ? '' : (row[ei] ?? '');
			const item: Word = {
				topic,
				section,
				key: JSON.stringify([path, section, language ?? '', term.word]),
				...term,
				unmarked: language ? undefined : input,
				meaning: row[zi] ?? '',
				example,
			};
			if (reading) {
				item.meaning = decode(item.meaning);
				item.examples = example.split(' <br> ').filter(Boolean).map(decode);
				item.example = item.examples[0] ?? '';
			} else if (/^\d+$/.test(example)) {
				pending.set(item, scope + '/' + example);
				item.example = '';
			}
			accept(item);
		}
	}
	for (const [w, id] of pending) w.example = refs.get(id) ?? '';
	const legacy = md.includes('%%vl-card ') ? legacyCards(lines.join('\n')) : [];
	return {
		path,
		tables,
		legacy: legacy.length,
		words: [...result.values(), ...legacy.map((card) => bookWord(card, topic, card.language))],
	};
}

export function generate(words: Word[], opt: Options): Question[] {
	const groups = new Map<string, Question[][]>();
	const seen = new Set<string>();
	for (const raw of words) {
		const item = withFallback(raw, opt.fallbackLanguage);
		if (item.word.length > 200) continue;
		// Different subject headings in the same file must not be interleaved.
		const groupId = item.topic + '/' + item.section.replace(/(?:^| \/ )[ABC][12]\b.*$/i, '');
		const group = groups.get(groupId) ?? [];
		const set: Question[] = [];
		const kinds = promptKinds(opt, item.language ?? 'german');
		const has = (k: Kind) => kinds.includes(k);
		const add = (kind: Kind, text: string) => {
			if (text && text.length <= 1000) set.push({ item, kind, text });
		};
		const german = !item.language || item.language === 'german';
		if (has('Word')) add('Word', has('Article') || !german ? item.word : item.word.replace(prefix, ''));
		else if (german && has('Article') && prefix.test(item.word)) add('Article', item.word.split(' ')[0]!);
		if (has('Plural')) add('Plural', item.plural);
		if (has('Example'))
			for (const example of item.examples ?? [item.example]) {
				const id = JSON.stringify([item.topic, item.section, item.language, example]);
				if (!seen.has(id)) add('Example', example);
				seen.add(id);
			}
		if (set.length) group.push(set);
		groups.set(groupId, group);
	}
	return [...groups.values()].flatMap((list) => {
		if (opt.order === 'Shuffle within topics') return shuffled(list.flat());
		if (opt.order === 'Group by type')
			return types.flatMap((k) => shuffled(list.flat().filter((q) => q.kind === k)));
		return shuffled(list).flat();
	});
}

function normalized(text: string, r: Rules, kind: Kind) {
	let s = text.trim().normalize('NFC');
	if (!r.article && (kind === 'Word' || kind === 'Plural')) s = s.replace(prefix, '');
	if (!r.punctuation) s = s.replace(/\p{P}/gu, '');
	if (!r.spaces) s = s.replace(/\s+/gu, ' ').trim();
	if (!r.strictCase) s = s.toLowerCase();
	if (r.alternative)
		s = s
			.replace(/ä/g, 'ae')
			.replace(/ö/g, 'oe')
			.replace(/ü/g, 'ue')
			.replace(/ß/g, 'ss')
			.replace(/Ä/g, 'Ae')
			.replace(/Ö/g, 'Oe')
			.replace(/Ü/g, 'Ue')
			.replace(/ẞ/g, 'SS');
	return s;
}
export function grade(q: Question, r: Rules): string {
	const german = !q.item.language || q.item.language === 'german';
	if (!german) r = { ...r, article: true, alternative: false };
	const a = q.answer ?? '';
	const same = (o: Rules) => normalized(a, o, q.kind) === normalized(q.text, o, q.kind);
	if (!a.trim()) return 'Unanswered';
	if (same(r)) return '';
	if (same({ ...r, strictCase: false })) return 'Capitalization';
	if (!german) return same({ ...r, punctuation: false }) ? 'Punctuation' : 'Spelling';
	if (
		same({ ...r, alternative: true }) ||
		normalized(a, r, q.kind)
			.toLowerCase()
			.replace(/[äöü]/g, (c) => 'aou'['äöü'.indexOf(c)]!) ===
			normalized(q.text, r, q.kind)
				.toLowerCase()
				.replace(/[äöü]/g, (c) => 'aou'['äöü'.indexOf(c)]!)
	)
		return 'Umlaut or ß';
	if (q.kind === 'Article' || same({ ...r, article: false })) return 'Article';
	if (same({ ...r, punctuation: false })) return 'Punctuation';
	if (same({ ...r, spaces: false })) return 'Spacing';
	return q.kind === 'Plural' ? 'Plural' : 'Spelling';
}
export function stats(qs: Question[]) {
	const active = qs.filter((q) => !q.missing);
	const keys = (rows: Question[]) => new Set(rows.map((q) => q.item.key)).size;
	const wrong = active.filter((q) => q.wrong);
	const rate = (n: number, d: number) =>
		d ? n + '/' + d + ' (' + Math.round((n / d) * 1000) / 10 + '%)' : 'No scorable questions';
	return (
		'Accuracy ' +
		rate(active.length - wrong.length, active.length) +
		' · Words mastered ' +
		rate(keys(active) - keys(wrong), keys(active)) +
		' · Missing audio ' +
		(qs.length - active.length)
	);
}

// Translate legacy option labels only. Never change words, answers or note paths.
const legacy: Record<string, string> = {
	单词: 'Word',
	冠词: 'Article',
	复数: 'Plural',
	例句: 'Example',
	本人录音: 'My recordings',
	本地词典: 'Local dictionary',
	系统语音: 'System voice',
	逐题练习: 'Interactive',
	'Markdown 试卷': 'Markdown worksheet',
	连续播放: 'Listen & write on paper',
	按词组合: 'Group by word',
	不同步: 'Do not sync',
	智能分类: 'Smart',
	完全随机: 'Shuffle within topics',
	按题型分轮: 'Group by type',
	全部同步: 'Sync all',
	严格匹配: 'Strict',
	宽松匹配: 'Relaxed',
	自定义: 'Custom',
	仅同步错词: 'Sync mistakes only',
	自动: 'Automatic',
};

function translated<T extends string>(value: T): T {
	return (Object.hasOwnProperty.call(legacy, value) ? legacy[value] : value) as T;
}
export function restoreOptions(raw?: Partial<Options>): Options {
	const opt = { ...defaults, ...raw };
	if (opt.kinds) opt.kinds = opt.kinds.map(translated);
	opt.fallbackLanguage = languageCode(opt.fallbackLanguage) ?? 'german';
	opt.priority = opt.priority.map(translated);
	opt.mode = translated(opt.mode);
	opt.preset = translated(opt.preset);
	opt.order = translated(opt.order);
	opt.sync = translated(opt.sync);
	opt.voice = translated(opt.voice);
	return opt;
}
// Keep the original question selection when resuming an older round.
export function practiceOptions(raw?: Partial<Options>) {
	const opt = restoreOptions(raw);
	delete opt.kinds;
	return opt;
}
export function wordListAction(options: Options) {
	if (options.sync === 'Sync all') return 'All practiced words';
	if (options.sync === 'Sync mistakes only' && options.mode !== 'Listen only') return 'Mistakes only';
	return 'Off';
}
export function restoreQuestion(q: Question) {
	q.kind = translated(q.kind);
	if (q.source) q.source = translated(q.source);
	q.failures = q.failures?.map(translated);
}
