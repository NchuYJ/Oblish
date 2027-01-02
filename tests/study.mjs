import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const bundle = await build({
	stdin: {
		contents:
			'export { VocabLabView } from "./src/VocabLabView";' +
			'export * from "./src/study/core";export * from "./src/study/voice";export * from "./src/study/session";export * from "./src/reading/format";export * from "./src/reading/preferences";export * from "./src/reading/presentation";export * from "./src/reading/reader";export * from "./src/reading/manager";export * from "./src/reading/store";export * from "./src/reading/dialog";export * from "./src/reading/transfer";export * from "./src/reading/merge";export * from "./src/reading/mergeDialog";export * from "./src/reading/transferDialog";export * from "./src/vocabulary";export { TFile, MarkdownView, notices, Platform } from "obsidian";',
		resolveDir: process.cwd(),
	},
	platform: 'node',
	bundle: true,
	format: 'esm',
	write: false,
	plugins: [
		{
			name: 'host',
			setup(b) {
				b.onResolve({ filter: /^\.\/(dictionaryResults|localDictionary|dictionarySettings|lookupHistoryPanel|youGlishPlayerServer|vaultExamples|settings)$/ },
					args => /(?:VocabLabView|lookupHistory)\.ts$/.test(args.importer) ? { path: args.path, namespace: 'sidebar' } : undefined);
				b.onLoad({ filter: /.*/, namespace: 'sidebar' }, () => ({
					contents: `export const LANGUAGES={english:"English",german:"German",french:"French"}, MAX_HISTORY=200;
						export const isYouGlishLanguage = value => Object.hasOwn(LANGUAGES,value);
						export function renderDictionaries(){} export function renderVaultExamples(){} export function createLookupHistoryPanel(){}
						export function startPlayerServer(){} export function reverseLookupLocal(){} export function isResultExpanded(){}
						export function sourceLocation(){} export function sourceMatches(){}`,
				}));
				b.onResolve(
					{
						filter: /^(obsidian|\.\.\/(?:dictionarySettings|localDictionary)|\.\.?\/attachmentPaths)$/,
					},
					(args) => ({ path: args.path, namespace: 'test' }),
				);
				b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
					contents:
						`export const notices=[]; export class Notice{constructor(message){notices.push(message);}}
						export class Setting{};export class MarkdownRenderChild{};export class ItemView{constructor(leaf){Object.assign(this,leaf);}registerEvent(){}}
						export class TFile{constructor(path){this.path=path;this.extension=path.split('.').pop();}}
						export const Platform={isDesktopApp:true};export class MarkdownView{};export class Modal{constructor(app){this.app=app;this.contentEl=app.modalEl;this.modalEl=app.modalEl;}setTitle(title){this.title=title;}open(){this.onOpen();}close(){this.onClose?.();}}
						export function setIcon(){};export function getAllTags(){return [];}export function parseAttachmentsFolder(v){return v;}export function sourceLocation(){};export function sourceMatches(){};export function lookupLocal(){};export function ensureAttachmentFolder(){};export function attachmentFile(){};export function attachmentPaths(){}`,
				}));
			},
		},
	],
});
// eslint-disable-next-line no-unsanitized/method -- Only project modules are bundled above, before any fixture is read.
const m = await import(
	'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);
const sample =
	'# Kurs\n## A1\n| 德语 | 复数 | 中文 | 例句 |\n|---|---|---|---|\n| **das Buch** | die Bücher | 书 | 1 |\n| lesen | — | 阅读 | 1 |\n### A1 例句\n1. Ich lese ein Buch.';
const options = { ...m.defaults, kinds: m.types };
test('Merging named lists preserves Markdown, sources and all recording references, and targets one list', () => {
	const a = { word: 'read', language: 'english', meaning: 'study', note: 'my note', tags: ['one'], example: 'I read.', source: { path: 'Book.md', line: 1, col: 2, form: 'read', context: 'I read.' } };
	const sourceId = crypto.randomUUID(), targetId = crypto.randomUUID();
	const source = m.addCard('', a, sourceId).replace('my note', '**my note** ![[image.png]]');
	for (const eol of ['\n', '\r\n']) {
		const first = m.addCard('', { ...a, note: 'first untouched' }, crypto.randomUUID());
		const second = m.addCard('', { ...a, note: 'target', tags: ['two'] }, targetId);
		const before = ['# Journal', first, '%%smn-note:start%%', second, '%%smn-note:end%%', 'Tail'].join('\n').replace(/\n/g, eol);
		const table = m.wordTables(before)[1];
		const result = m.mergeWordLists(before, [source], { snapshot: before, offset: table.from });
		assert.equal(result.added, 0); assert.equal(result.merged, 1);
		assert.equal(result.text.slice(0, table.from), before.slice(0, table.from)); assert.ok(result.text.endsWith('Tail'));
		const row = m.parseBook(result.text)[1];
		assert.equal(row.id, targetId); assert.ok(row.audioIds.includes(sourceId));
		assert.ok(result.text.includes('**my note** ![[image.png]]'));
		assert.deepEqual(row.tags, ['two', 'one']); assert.equal(row.sources[0].path, 'Book.md');
		assert.equal(m.mergeWordLists(before, [source], { snapshot: before, offset: table.from }, true).skipped, 1);
		const fresh = m.mergeWordLists('', [source, second], { snapshot: '', offset: 0, create: true, name: 'Collected' });
		assert.equal(m.wordTables(fresh.text)[0].name, 'Collected');
		const copied = m.parseBook(fresh.text)[0]; assert.notEqual(copied.id, sourceId);
		assert.ok(copied.audioIds.includes(sourceId)); assert.ok(copied.audioIds.includes(targetId));
		assert.equal(m.parseBook(fresh.text).length, 1);
		assert.throws(() => m.mergeWordLists(before + 'edit', [source], { snapshot: before, offset: table.from }), /changed/);
	}
});
test('Merge link rebasing preserves aliases, images and external links', () => {
	const list = m.addCard('', { word: 'word', language: 'english', meaning: '', note: '', tags: [], example: '' }, crypto.randomUUID())
		.replace('| word |', '| word ![[../images/a.png\\|cover]] [paper](../paper.md#Methods) [site](https://example.test) |');
	const result = m.rebaseMergeLinks(list, link => ({ '../images/a.png': 'images/a.png', '../paper.md#Methods': 'paper.md#Methods' })[link]);
	assert.ok(result.includes('![[images/a.png\\|cover]]')); assert.ok(result.includes('[paper](</paper.md#Methods>)'));
	assert.ok(result.includes('[site](https://example.test)'));
});
test('Legacy dictionary references retain the last valid ID per normalized word and language', () => {
	const a = crypto.randomUUID(), b = crypto.randomUUID();
	const entry = {word:'Gift', language:'german', tags:['Old'], referenceId:a};
	const words = [entry, {...entry, word:' gift ', referenceId:b}, {...entry, referenceId:''},
		{...entry, language:'english'}, {...entry, word:'Present'}];
	assert.deepEqual(m.parseLegacyReferenceIds(JSON.stringify({tags:[],words})), [b,a,a]);
	assert.throws(()=>m.parseLegacyReferenceIds('{"words":[{}],"tags":[]}'));
	assert.deepEqual(m.parseLegacyReferenceIds(''), []);
});
test('Batch saves match repeated saves and preserve existing notes, sources and audio IDs', () => {
	const a = {word:'das Buch',language:'german',plural:'Bücher',tags:['old'],example:'Ich lese.',meaning:'book',note:'personal'};
	const id = crypto.randomUUID();
	const before = m.addCard('Preamble\r\n',a,id).replace('personal','**my note**')+'Afterword\r\n';
	const extra = {...a, word:'das BUCH',tags:['new'],meaning:'volume',example:'Ein Buch.',note:'two',
		source:m.locate('Ein Buch.', 'Story.md','Buch')[0]};
	const batch = [extra,{...a,word:'lesen',plural:''},{...a,word:'lesen',plural:'',example:'Wir lesen.'},
		{...a,language:'english'},extra];
	const saved = m.addCards(before,batch);
	const rows = m.parseBook(saved);
	const sequential = batch.reduce((text,item,i)=>m.addCard(text,item,rows[[0,1,1,2,0][i]].id),before);
	assert.equal(saved,sequential);
	assert.equal(m.addCards(saved,batch),saved);
	assert.equal(rows[0].id,id);
	assert.equal(rows[0].sources.length,1);
	assert.deepEqual(rows[0].notes,['**my note**','two']);
	assert.equal(rows.length,3);
	assert.equal(m.addCards(before,[]),before);
	assert.throws(()=>m.addCards(before.replace('%%/vocablab-reading%%',''),batch));
});
test('Inserting a dictionary result keeps the generated word list at the end of the note',()=>{
	const a={word:'lesen',language:'german',meaning:'read',example:'',tags:[],note:''};
	for(const eol of ['\n','\r\n']){
		const prefix=['# Reading','```','%%vocablab-reading%%','%%/vocablab-reading%%','```','Text'].join(eol);
		assert.equal(m.insertionOffset(prefix),prefix.length);
		const md=m.footer(prefix,undefined,undefined,a);
		const at=m.insertionOffset(md);
		assert.equal(md.slice(0,at),prefix+eol+eol);
		assert.equal(m.readingTable(md.slice(at)),m.readingTable(md));
		assert.equal(m.insertionOffset(m.addCard('',a,crypto.randomUUID())),0);
	}
});
test('Both destinations append the same Markdown columns and preserve hand edits and audio IDs',()=>{
	const a={word:'das Buch',plural:'Bücher',language:'german',meaning:'book | volume',example:'Ich lese ein Buch.',tags:['Library'],note:'private'};
	const id=crypto.randomUUID();
	const list=m.addCard('',a,id);
	const article=m.footer('My article','List.md',m.parseBook(list)[0],a);
	for(const original of [list,article]){
		assert.ok(original.includes('| Word | Meaning | Example | Notes | Voice notes | Tags | Source | Language | Plural |'));
		const manual=original.replace('private','manual **note**');
		const saved=m.updateRow(manual,m.parseBook(manual)[0],'extra | note').text;
		const updated=m.addCard(saved,{...a,example:'Ein neues Buch.',note:''},crypto.randomUUID());
		const next=m.addCard(updated,{...a,word:'lesen',plural:'',example:'',note:''},crypto.randomUUID());
		const rows=m.parseBook(next);
		assert.deepEqual(rows.map(r=>r.word),['das Buch','lesen']);
		assert.equal(rows[0].id,id);
		assert.deepEqual(rows[0].notes,['manual **note**','extra | note']);
		const words=m.parseWords('Test.md',next);
		assert.equal(words.length,2);
		assert.deepEqual(m.generate([words[0]],options).map(q=>q.text),['das Buch','die Bücher','Ich lese ein Buch.','Ein neues Buch.']);
		assert.equal(m.parseWords('Test.md','```\n'+next+'\n```').length,0);
		assert.throws(()=>m.updateRow(next.replace('das Buch','ein Buch'),rows[0],'oops'));
	}
});
test('Multiple word tables stay inside annotation regions and update only the chosen table', () => {
	const a = { word: 'read', language: 'english', meaning: 'study', example: '', tags: [], note: '' };
	for (const eol of ['\n', '\r\n']) {
		const first = m.footer('# First', undefined, undefined, a).replace(/\n/g, eol);
		const before = first + eol + ['# Close reading', '%%smn-note:start%%', '', 'My personal note.', '', '%%smn-note:end%%', '', 'Original continues.'].join(eol);
		const at = before.indexOf('My personal note.') + 'My personal note.'.length;
		const inserted = m.footer(before, undefined, undefined, { ...a, meaning: 'interpret' }, { snapshot: before, offset: at, create: true });
		const tables = m.wordTables(inserted);
		assert.equal(tables.length, 2);
		assert.equal(inserted.slice(0, tables[0].to), before.slice(0, tables[0].to));
		assert.ok(tables[1].from > inserted.indexOf('%%smn-note:start%%'));
		assert.ok(tables[1].to < inserted.indexOf('%%smn-note:end%%'));
		assert.ok(inserted.endsWith('Original continues.'));
		const updated = m.footer(inserted, undefined, undefined, { ...a, note: 'second table only' }, { snapshot: inserted, offset: tables[1].from });
		const rows = m.parseBook(updated);
		assert.equal(rows.length, 2);
		assert.deepEqual(rows[0].notes, []);
		assert.deepEqual(rows[1].notes, ['second table only']);
		assert.notEqual(rows[0].id, rows[1].id);
		assert.equal(m.parseBook(m.readingTable(updated)).length, 2);
		assert.equal(m.insertionOffset(updated), updated.length, 'ordinary result insertion must not jump to a middle table');
		const withAudioNote = m.updateRow(updated, rows[1], 'voice thought').text;
		assert.deepEqual(m.parseBook(withAudioNote)[1].notes, ['second table only', 'voice thought']);
		const deleted = m.batchEdit(withAudioNote, new Set([rows[1].row]), { action: 'Delete' }).text;
		assert.equal(m.parseBook(deleted).length, 1);
		assert.match(deleted, /My personal note/);
		assert.match(deleted, /%%smn-note:end%%/);
	}
});
test('Word table placement rejects stale text, fences, metadata and positions inside another table', () => {
	const a = { word: 'word', language: 'english', meaning: '', example: '', tags: [], note: '' };
	const md = 'Before.\n\n%%smn-note:start%%\n\nThought.\n\n%%smn-note:end%%\n\nAfter.';
	const withTable = m.insertWordTable(md, md.indexOf('Thought.'));
	assert.equal(m.wordTables(withTable).length, 1);
	assert.deepEqual(m.parseBook(withTable), []);
	assert.throws(() => m.footer(md + ' edit', undefined, undefined, a, { snapshot: md, offset: 0, create: true }), /changed/);
	assert.throws(() => m.insertWordTable(withTable, m.wordTables(withTable)[0].from + 4), /outside an existing/);
	assert.throws(() => m.insertWordTable('```js\ncode\n```', 9), /outside code/);
	assert.throws(() => m.insertWordTable('---\nproperty: value\n---\nText', 8), /outside code/);
	assert.throws(() => m.insertWordTable('%%smn-note:meta hidden%%\nText', 10), /outside code/);
	assert.throws(() => m.insertWordTable('%%vocablab-reading%%\nBroken', 0), /markers/);
	assert.equal(m.wordTables('````md\n```\n' + m.emptyWordTable() + '\n````').length, 0);
});
test('Table-only saves return the chosen row when the same word exists elsewhere', async () => {
	const a = { word: 'read', language: 'english', meaning: 'first', example: '', tags: [], note: '' };
	let text = m.footer('Article.', undefined, undefined, a) + '\n\n%%smn-note:start%%\n\nThought.\n\n%%smn-note:end%%';
	const file = new m.TFile('Article.md');
	const books = new m.Books({ settings: { readingBooks: [] }, app: {
		workspace: { getLeavesOfType: () => [], getActiveViewOfType: () => null }, vault: { getAbstractFileByPath: path => path === file.path ? file : undefined,
			read: async () => text, process: async (_, change) => { text = change(text); } },
	} });
	const first = m.parseBook(text)[0];
	const saved = await books.save({ table: true, note: file.path, placement: { snapshot: text, offset: text.indexOf('Thought.'), create: true } }, { ...a, meaning: 'second' }, false);
	assert.notEqual(saved.id, first.id);
	assert.deepEqual(saved.meanings, ['second']);
	const snapshot = text, table = m.wordTables(text)[1];
	const again = await books.save({ table: true, note: file.path, placement: { snapshot, offset: table.from } }, { ...a, note: 'extra' }, false);
	assert.equal(again.id, saved.id);
	assert.deepEqual(m.parseBook(text)[0].notes, []);
	assert.deepEqual(again.notes, ['extra']);
});
test('Named lists keep independent identities through renames and repair selected legacy or copied lists', () => {
	const a = { word: 'read', language: 'english', meaning: '', example: '', tags: [], note: '' };
	for (const eol of ['\n', '\r\n']) {
		const name = 'Journal #1 & %%markers%%';
		const first = m.emptyWordTable(eol, name), second = m.emptyWordTable(eol, name);
		const text = first + eol + second;
		const tables = m.wordTables(text);
		assert.equal(tables[0].name, name);
		assert.notEqual(tables[0].id, tables[1].id);
		assert.match(tables[0].id, /^[a-f0-9-]{36}$/);
		assert.notEqual(tables[0].label, tables[1].label);
		assert.doesNotMatch(first, /^#{1,6}\s/m);
		const renamed = 'New paragraph.' + eol + text.replace(/^\*\*.*\*\*\r?$/m, '**Renamed**' + (eol === '\r\n' ? '\r' : ''));
		assert.equal(m.wordTables(renamed)[0].id, tables[0].id);
		assert.equal(m.wordTables(renamed)[0].name, 'Renamed');
		const copied = first + eol + first, copy = m.wordTables(copied)[1];
		const fixed = m.footer(copied, undefined, undefined, a, { snapshot: copied, offset: copy.from, id: copy.id });
		assert.equal(fixed.slice(0, copy.from), copied.slice(0, copy.from));
		assert.notEqual(m.wordTables(fixed)[1].id, copy.id);
		const legacy = first.replace(/^%%vl-wordlist:.*?%%\r?\n/m, '');
		const updated = m.footer(legacy, undefined, undefined, a, { snapshot: legacy, offset: 0 });
		assert.ok(m.wordTables(updated)[0].id);
		assert.equal(m.parseBook(updated)[0].word, 'read');
		assert.throws(() => m.footer(first, undefined, undefined, a, { snapshot: first, offset: 0, id: tables[1].id }), /changed/);
	}
	assert.throws(() => m.emptyWordTable('\n', 'x'.repeat(121)), /120/);
});
test('Plain list titles preserve the document outline and convert only legacy list headings', () => {
	const a = { word: 'read', language: 'english', meaning: 'study', example: '', tags: [], note: '## Keep this note' };
	for (const eol of ['\n', '\r\n']) {
		const first = m.emptyWordTable(eol, 'Expressions');
		assert.doesNotMatch(first, /^#{1,6}\s/m);
		const legacy = first.replace('**Expressions**', '## Expressions');
		const sample = ['# Real document title', '', '```md', legacy, '```', '', '%%smn-note:start%%', '', legacy, '', '%%smn-note:end%%', '', '## Real section'].join(eol);
		const changed = m.normalizeWordListTitles(sample);
		assert.deepEqual(changed.split(eol).filter(line => /^#{1,6}\s/.test(line)), ['# Real document title', '## Expressions', '## Real section']);
		assert.ok(changed.includes(['```md', legacy, '```'].join(eol)));
		assert.equal(m.wordTables(changed)[0].name, 'Expressions');
		assert.equal(m.wordTables(changed)[0].id, m.wordTables(sample)[0].id);
		assert.equal(m.normalizeWordListTitles(changed), changed);
		const selected = m.wordTables(sample)[0];
		const saved = m.footer(sample, undefined, undefined, a, { snapshot: sample, offset: selected.from, id: selected.id });
		assert.ok(saved.includes('**Expressions**')); assert.equal(m.parseBook(saved)[0].notes[0], a.note);
		const before = 'Before.' + eol + eol + 'After.';
		const inserted = m.insertWordTable(before, before.indexOf('After.'), 'Compact');
		assert.doesNotMatch(inserted, /(?:\r?\n){3}/);
		assert.ok(inserted.endsWith('After.'));
	}
});

// Small host contract for exercising the real dialogs without an Obsidian installation.
class FormElement {
	setCssProps(values) { Object.assign(this.style, values); }
	setCssStyles(styles) { Object.assign(this.style, styles); }
	get offsetWidth() { return 300; }
	get offsetHeight() { return 190; }
	constructor(tag, options = {}) {
		this.tag = tag; this.text = options.text ?? ''; this.value = options.value ?? '';
		this.attr = options.attr ?? {}; this.children = []; this.isConnected = true; this.dataset = {};
		this.classes = new Set((options.cls ?? '').split(' ').filter(Boolean));
		this.classList = { add: (...names) => names.forEach(name => this.classes.add(name)), remove: (...names) => names.forEach(name => this.classes.delete(name)),
			toggle: (name, enabled) => { const on = enabled ?? !this.classes.has(name); if (on) this.classes.add(name); else this.classes.delete(name); return on; } };
		this.style = { setProperty: (name, value) => { this.style[name] = value; } };
	}
	createEl(tag, options) { const child = new FormElement(tag, options); child.parentElement = this; this.children.push(child); return child; }
	createDiv(options) { return this.createEl('div', typeof options === 'string' ? { cls: options } : options); }
	createSpan(options) { return this.createEl('span', options); }
	setAttribute(name, value) { this.attr[name] = value; }
	addClass(...names) { this.classList.add(...names); }
	setText(text) { this.text = text; }
	addEventListener() {}
	removeEventListener() {}
	getBoundingClientRect() { return { left: 20, top: 20, bottom: 40 }; }
	append(...children) { for (const child of children) { child.remove(); child.parentElement = this; this.children.push(child); } }
	prepend(...children) { for (const child of children.reverse()) { child.remove(); child.parentElement = this; this.children.unshift(child); } }
	remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); }
	focus() {}
	empty() { this.children = []; }
	all() { return this.children.flatMap(child => [child, ...child.all()]); }
	input(label) { return this.all().find(child => child.tag === 'label' && child.children.some(span => span.text === label)).children.find(child => ['input', 'textarea'].includes(child.tag)); }
	select(label) { return this.all().find(child => child.tag === 'select' && child.attr['aria-label'] === label); }
	async click(text) {
		const target = this.all().find(child => child.tag === 'button' && child.text === text);
		assert.ok(target, text); target.onclick();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(target.disabled, false);
	}
}
function wordListHost(text) {
	const notes = [], state = { active: undefined, recent: undefined, writes: 0 };
	const note = (path, value) => {
		const view = Object.assign(new m.MarkdownView(), { file: new m.TFile(path), text: value, cursor: 0, getMode: () => 'source', save: async () => { state.writes++; } });
		view.editor = {
			getValue: () => view.text, getCursor: () => ({ line: 0, ch: view.cursor }), posToOffset: pos => pos.ch, offsetToPos: ch => ({ line: 0, ch }),
			replaceRange: (value, from, to = from) => { view.text = view.text.slice(0, from.ch) + value + view.text.slice(to.ch); },
		};
		notes.push(view); return view;
	};
	const view = note('Journal.md', text);
	state.recent = view;
	const events = {};
	const app = {
		modalEl: new FormElement('div'), metadataCache: { getFileCache: () => undefined },
		workspace: {
			on(name, listener) { events[name] = listener; },
			getLeavesOfType: () => notes.map(view => ({ view })), getActiveViewOfType: () => state.active,
			getMostRecentLeaf: () => state.recent ? { view: state.recent } : null, getActiveFile: () => state.active?.file ?? null,
		},
		vault: {
			on(name, listener) { events[name] = listener; },
			getAbstractFileByPath: path => notes.find(view => view.file.path === path)?.file,
			create: async (path, value) => { if (notes.some(view => view.file.path === path)) throw Error('Already exists'); state.writes++; return note(path, value).file; },
			getMarkdownFiles: () => notes.map(view => view.file),
			read: async file => notes.find(view => view.file === file).text,
			process: async (file, change) => { const view = notes.find(view => view.file === file); view.text = change(view.text); state.writes++; },
		},
	};
	const plugin = { app, settings: { readingBooks: [], wordListDestination: 'table' } };
	plugin.updateSettings = async changes => { Object.assign(plugin.settings, changes); };
	const books = new m.Books(plugin);
	const dialog = async () => {
		app.modalEl = new FormElement('div');
		const modal = new m.SaveDialog(books, undefined, [], 'english', '', () => {}, 'read');
		modal.open(); await new Promise(resolve => setImmediate(resolve));
		assert.ok(app.modalEl.select('Save destination'));
		return { modal, el: app.modalEl };
	};
	return { app, books, state, view, notes, note, dialog, events };
}

test('Language-specific reading columns keep required Word and separate pronunciation from memos without touching Markdown', () => {
	const preferences = m.readColumns({ english: ['Meaning', 'Pronunciation', 'bad'], german: ['Word', 'Plural', 'Notes', 'Voice notes'], invalid: 'bad' });
	assert.deepEqual(preferences.english, ['Word', 'Meaning', 'Pronunciation']);
	assert.deepEqual(m.visibleColumns(preferences, 'german'), ['Word', 'Notes', 'Voice notes', 'Plural']);
	assert.ok(m.visibleColumns(preferences, 'french').includes('Pronunciation'));
	const cells = m.columns.map(() => new FormElement('td'));
	m.applyColumns(cells, 'english', preferences);
	assert.equal(cells[0].classes.has('vl-column-hidden'), false);
	assert.equal(cells[4].classes.has('vl-column-hidden'), true, 'memo column hidden independently');
	assert.equal(cells[9].classes.has('vl-column-hidden'), false, 'pronunciation column shown');
	const markdown = m.addCard('', { word: 'read', language: 'english', meaning: 'study', note: 'retained', tags: [], example: '' }, crypto.randomUUID());
	m.applyColumns(cells, 'german', preferences);
	assert.equal(m.parseBook(markdown)[0].notes[0], 'retained');
	assert.deepEqual(m.readPopup({ width: 9999, fontSize: 2, padding: NaN, radius: -1, background: 'url(bad)' }), { width: 640, fontSize: 10, padding: 10, radius: 0, background: '' });
});

test('Vault catalogue finds every named table, uses unsaved editor text, caches closed files and handles rename/delete/failure/cancellation', async () => {
	const first = m.addCard('', { word: 'read', language: 'english', meaning: '', note: '', tags: [], example: '' }, crypto.randomUUID());
	const h = wordListHost(first + '\n\n' + m.emptyWordTable('\n', 'Second'));
	const other = h.note('Other.md', m.emptyWordTable('\n', 'Third'));
	const progress = [];
	let result = await h.books.catalogue(() => false, (done, total) => progress.push([done, total]));
	assert.deepEqual(result.lists.map(list => [list.name, list.count]), [['Reading vocabulary', 1], ['Second', 0], ['Third', 0]]);
	assert.deepEqual(progress.at(-1), [2, 2]);
	other.text = other.text.replace('Third', 'Renamed');
	result = await h.books.catalogue(); assert.equal(result.lists[2].name, 'Renamed');
	let reads = 0; other.file.stat = { mtime: 1, size: other.text.length };
	h.app.workspace.getLeavesOfType = () => [{ view: h.view }];
	h.app.vault.read = async () => { reads++; return other.text; };
	await h.books.catalogue(); const initial = reads;
	await h.books.catalogue(); assert.equal(reads, initial, 'closed unchanged file body is not read twice');
	other.file.path = 'Moved.md'; await h.books.catalogue(); assert.equal(reads, initial + 1);
	other.file.stat.mtime++; other.text = other.text.replace('Renamed', 'New name');
	result = await h.books.catalogue(); assert.equal(result.lists[2].name, 'New name');
	h.notes.splice(h.notes.indexOf(other), 1); result = await h.books.catalogue(); assert.equal(result.lists.length, 2);
	h.note('Unreadable.md', ''); h.app.vault.read = async () => { throw Error('unreadable'); };
	result = await h.books.catalogue(); assert.deepEqual(result.failures, ['Unreadable.md']);
	result = await h.books.catalogue(() => true); assert.equal(result.cancelled, true); assert.equal(result.lists.length, 0);
});

test('Lookup view opens the requested table, follows the word language and preserves list state', async () => {
	const first = m.emptyWordTable('\n', 'First');
	const second = m.addCard('', { word: 'lesen', language: 'german', meaning: 'read', note: '', tags: [], example: '' }, crypto.randomUUID());
	const h = wordListHost(first + '\n\n' + second);
	const el = new FormElement('section'), settings = h.books.plugin.settings;
	Object.assign(settings, { language: 'english', lookupHistoryLimit: 10 });
	let history = [];
	h.app.loadLocalStorage = () => history;
	h.app.saveLocalStorage = (_, entries) => { history = entries; };
	const observer = globalThis.ResizeObserver;
	globalThis.ResizeObserver = class { observe() {} disconnect() {} };
	const view = new m.VocabLabView({ app: h.app, contentEl: el }, () => settings, () => ({}), null, null, null, { books: h.books }, {});
	try {
		await view.onOpen();
		const language = el.select('Lookup language');
		assert.equal(language.value, 'english');
		assert.equal(el.select('Vault word lists'), undefined);
		await view.showWordLists('Journal.md', 'manage', m.parseBook(h.view.text)[0].row);
		const picker = el.select('Vault word lists');
		assert.equal(picker.value, '1');
		assert.equal(language.hidden, true);
		await el.click('Look up');
		assert.equal(language.hidden, false);
		assert.equal(language.value, 'german');
		assert.equal(settings.language, 'english');
		assert.equal(history[0].query, 'lesen');
		language.value = 'french'; language.onchange();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(settings.language, 'french');
		assert.equal(history[0].language, 'french');
		el.all().find(node => node.attr['aria-label'] === 'Lookup text').value = 'unfinished draft';
		language.value = 'english'; language.onchange();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(history.length, 2);
		el.all().find(node => node.text === 'Word lists').onclick();
		assert.equal(el.select('Vault word lists'), picker);
		assert.equal(language.hidden, true);
	} finally {
		await view.onClose();
		globalThis.ResizeObserver = observer;
	}
});

const sampleList = () => m.addCard('', { word: 'read', language: 'english', meaning: 'old', note: '', tags: ['one'], example: '' }, crypto.randomUUID());
function chooseFilter(el, label, value) {
	const select = el.select(label);
	assert.ok(select.children.some(option => option.value === value), `${label} ${value}`);
	select.value = value;
	select.onchange();
}
const visibleWords = el => el.all().filter(n => n.classes.has('vl-word-row'));

test('List tags round-trip on exactly one table, preserving CRLF, word tags, IDs and nearby text', () => {
	const original = ('Intro\n' + sampleList() + '\nBody\n' + sampleList() + '\nEnd').replace(/\n/g, '\r\n');
	const offset = m.wordTables(original)[1].from;
	const tagged = m.setListTags(original, offset, ['旅行/交通', 'books', 'books']);
	assert.deepEqual(m.wordTables(tagged).map(list => list.tags), [[], ['旅行/交通', 'books']]);
	assert.deepEqual(m.parseBook(tagged).map(card => card.tags), [['one'], ['one']]);
	assert.doesNotMatch(tagged, /(?<!\r)\n/);
	const updated = m.setListTags(tagged, offset, ['new']);
	assert.equal(updated.match(/%%vl-list-tags:/g).length, 1);
	assert.equal(m.setListTags(updated, offset, []), original);
	assert.throws(() => m.setListTags(original, offset, ['bad:tag']), /tags/);
	assert.throws(() => m.wordTables(tagged.replace('books%%', 'books'), true), /tags/);
});

test('All word lists combines folder, note, parent tag, language and search, then edits the exact source', async () => {
	const text = sampleList(), h = wordListHost(text), el = new FormElement('section');
	const chapter = h.note('Books/A/Ch1.md', text + '\n' + text);
	const other = h.note('Bookshelf/Ch1.md', text);
	const manager = new m.WordListManager(h.books, el, () => {});
	await manager.open();
	await el.click('All word lists');
	assert.equal(visibleWords(el).length, 4);
	await el.click('List tags');
	chooseFilter(el, 'Word list to tag', '2');
	el.input('List tags').value = '#travel/rail #旅行';
	await el.click('Save list tags');
	assert.deepEqual(m.wordTables(chapter.text).map(list => list.tags), [[], ['travel/rail', '旅行']]);
	assert.deepEqual(m.parseBook(chapter.text).map(card => card.tags), [['one'], ['one']]);
	chooseFilter(el, 'Filter folder', '/');
	assert.equal(visibleWords(el).length, 1);
	chooseFilter(el, 'Filter folder', 'Books');
	assert.equal(visibleWords(el).length, 2);
	assert.ok(!el.select('Filter note').children.some(n => n.value === other.file.path));
	chooseFilter(el, 'Filter note', chapter.file.path);
	chooseFilter(el, 'Filter language', 'english');
	chooseFilter(el, 'Filter tag', 'one');
	assert.equal(visibleWords(el).length, 2);
	chooseFilter(el, 'Filter tag', 'travel');
	assert.equal(visibleWords(el).length, 1);
	const search = el.all().find(n => n.attr['aria-label'] === 'Search entries');
	search.value = 'Ch1 #旅行 read'; search.oninput();
	assert.ok(visibleWords(el)[0].all().some(n => n.text.includes('Books/A/Ch1.md') && n.text.includes('#travel/rail')));
	await el.click('Edit word'); el.input('Meaning').value = 'updated'; await el.click('Save changes');
	assert.deepEqual(m.parseBook(chapter.text).map(card => card.meanings), [['old'], ['updated']]);
	assert.equal(el.select('Filter note').value, chapter.file.path);
	assert.equal(el.select('Filter tag').value, 'travel');
	await el.click('Select all matches'); await el.click('Delete');
	await el.click('Preview changes'); await el.click('Delete 1 row');
	assert.deepEqual(m.parseBook(chapter.text).map(card => card.meanings), [['old']]);
	await el.click('Undo · Delete');
	assert.deepEqual(m.parseBook(chapter.text).map(card => card.meanings), [['old'], ['updated']]);
	assert.equal(h.view.text, text); assert.equal(other.text, text);
	manager.close();
});

test('All word lists requires an explicit destination and can add to an empty table', async () => {
	const h = wordListHost(sampleList()), el = new FormElement('section');
	const chapter = h.note('Book.md', h.view.text + '\n' + m.emptyWordTable('\n', 'Empty'));
	const manager = new m.WordListManager(h.books, el, () => {});
	await manager.open(); await el.click('All word lists'); await el.click('Add word');
	el.input('Word').value = 'train'; el.input('Meaning').value = 'rail transport'; el.input('Tags').value = '#travel';
	await el.click('Save word');
	assert.equal(h.state.writes, 0);
	chooseFilter(el, 'Destination list', '2');
	await el.click('Save word');
	const cards = m.parseBook(chapter.text);
	assert.equal(cards.length, 2);
	assert.ok(cards[1].row > m.wordTables(chapter.text)[1].line);
	assert.equal(cards[1].language, 'english');
	assert.deepEqual(cards[1].tags, ['travel']);
	assert.equal(m.parseBook(h.view.text).length, 1);
	chooseFilter(el, 'Filter tag', 'travel');
	assert.equal(visibleWords(el).length, 1);
	manager.close();
});

test('Copied tables stay distinct in dictation, multi-note bulk edits, undo and stale previews', async () => {
	const text = sampleList(), h = wordListHost(text), el = new FormElement('section');
	const original = text + '\n' + text;
	const chapter = h.note('Books/A.md', original);
	let practice;
	h.books.plugin.openStudy = async source => { practice = source; };
	const manager = new m.WordListManager(h.books, el, () => {});
	await manager.open(); await el.click('All word lists');
	h.books.catalogue = async () => { throw Error('Unexpected scan during save or undo'); };
	await el.click('Select all matches'); await el.click('Practice');
	assert.equal(practice.path, '');
	assert.deepEqual(practice.words.map(word => word.topic), ['Journal', 'Books/A', 'Books/A']);
	assert.equal(new Set(practice.words.map(word => word.key)).size, 3);
	await el.click('Edit'); el.input('Tags (space separated)').value = 'batch';
	await el.click('Preview changes'); await el.click('Apply to 3 rows');
	assert.equal(h.state.writes, 2);
	assert.deepEqual(m.parseBook(chapter.text).map(card => card.tags), [['one', 'batch'], ['one', 'batch']]);
	assert.deepEqual(m.parseBook(h.view.text)[0].tags, ['one', 'batch']);
	await el.click('Undo · Add tags');
	assert.equal(chapter.text, original); assert.equal(h.view.text, text);
	await el.click('Select all matches'); await el.click('Delete'); await el.click('Preview changes');
	chapter.text += '\nNew paragraph.';
	await el.click('Delete 3 rows');
	assert.equal(h.state.writes, 4); assert.equal(h.view.text, text);
	assert.equal(chapter.text, original + '\nNew paragraph.');
	assert.match(m.notices.at(-1), /note changed/i);
	manager.close();
});

test('A failed editor save restores the affected drafts including earlier notes', async () => {
	const h = wordListHost('First'), second = h.note('Book.md', 'Second');
	let attempts = 0;
	second.save = async () => { if (!attempts++) throw Error('Save failed'); };
	await assert.rejects(h.books.commitEdits(h.notes.map(view => ({ path: view.file.path, before: view.text, after: 'Changed' }))), /Save failed/);
	assert.deepEqual(h.notes.map(view => view.text), ['First', 'Second']);
});

test('All word lists refreshes multiple changed notes after a draft closes without rescanning', async () => {
	const oldWindow = globalThis.window, timers = new Set();
	globalThis.window = { setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); } };
	const flush = async () => {
		for (const fn of [...timers]) { timers.delete(fn); fn(); }
		await new Promise(resolve => setImmediate(resolve));
	};
	const text = sampleList(), h = wordListHost(text), el = new FormElement('section');
	const other = h.note('Books/Ch1.md', text);
	const manager = new m.WordListManager(h.books, el, () => {});
	try {
		await manager.open(); await el.click('All word lists');
		h.books.catalogue = async () => { throw Error('Unexpected scan'); };
		await el.click('Edit word'); el.input('Meaning').value = 'draft';
		other.text = text.replace('old', 'external');
		const newNote = h.note('Books/Ch2.md', text);
		manager.noteChanged(other.file.path); manager.noteChanged(newNote.file.path);
		await flush();
		assert.equal(el.input('Meaning').value, 'draft');
		await el.click('Cancel'); await flush();
		assert.equal(visibleWords(el).length, 3);
		assert.ok(el.all().some(n => n.text === 'external'));
		h.notes.pop(); manager.noteChanged(newNote.file.path); await flush();
		assert.equal(visibleWords(el).length, 2);
	} finally { manager.close(); globalThis.window = oldWindow; }
});

test('Note edits refresh the selected sidebar table without rescanning or discarding a draft', async () => {
	const oldWindow = globalThis.window, oldObserver = globalThis.ResizeObserver;
	const timers = new Map(); let serial = 0;
	globalThis.window = { setTimeout(fn) { timers.set(++serial, fn); return serial; }, clearTimeout(id) { timers.delete(id); } };
	globalThis.ResizeObserver = class { observe() {} disconnect() {} };
	const flush = async () => {
		const callbacks = [...timers.values()]; timers.clear();
		for (const fn of callbacks) fn();
		await new Promise(resolve => setImmediate(resolve));
	};
	const head = m.emptyWordTable('\n','First') + '\n';
	const word = { word: 'read', language: 'english', meaning: 'old', note: '', tags: ['one'], example: '' };
	const h = wordListHost(head + m.addCard('', word, crypto.randomUUID())), el = new FormElement('section');
	const sidebar = new m.VocabLabView({ app: h.app, contentEl: el }, () => h.books.plugin.settings, () => ({}), null, null, null, { books: h.books }, {});
	const find = label => el.all().find(n => n.attr['aria-label'] === label);
	const details = () => el.all().find(n => n.classes.has('vl-word-row')).all().find(n => n.tag === 'details');
	try {
		await sidebar.onOpen();
		await sidebar.showWordLists('Journal.md', 'manage', m.parseBook(h.view.text)[0].row);
		h.books.catalogue = async () => { throw Error('Unexpected scan'); };
		const search = find('Search entries'); search.value = 'read'; search.oninput();
		await el.click('Select all matches'); details().open = true;
		h.view.text = '\nAdded above\n' + h.view.text.replace('old', 'new');
		h.events['editor-change'](h.view.editor, h.view);
		h.events.modify(h.view.file); h.events.modify(new m.TFile('Unrelated.md'));
		assert.equal(timers.size, 1);
		await flush();
		assert.equal(el.select('Vault word lists').value, '1');
		assert.equal(find('Search entries').value, 'read');
		assert.ok(find('Select read').checked && details().open);
		assert.ok(el.all().some(node => node.text === 'new'));
		await el.click('Edit word'); el.input('Meaning').value = 'draft';
		h.view.text = h.view.text.replace('new', 'external');
		h.events.modify(h.view.file); await flush();
		assert.equal(el.input('Meaning').value, 'draft');
		await el.click('Save changes'); assert.equal(h.state.writes, 0);
		await el.click('Cancel'); await flush();
		assert.ok(el.all().some(node => node.text === 'external'));
		const restored = h.view.text;
		h.view.text = head; h.events.modify(h.view.file); await flush();
		assert.equal(el.select('Vault word lists').value, '');
		assert.ok(el.all().some(node => node.text.includes('list is missing')));
		h.view.text = restored; h.events.modify(h.view.file); await flush();
		assert.equal(el.select('Vault word lists').value, '1');
		assert.ok(find('Select read'));
		h.events.modify(h.view.file);
	} finally {
		await sidebar.onClose(); globalThis.window = oldWindow; globalThis.ResizeObserver = oldObserver;
	}
	assert.equal(timers.size, 0);
});

test('With two panes for the same note, use the active editor and refuse conflicting writes', async () => {
	const h = wordListHost('Original');
	const second = h.note('Another.md', 'Active edit');
	second.file = h.view.file;
	h.state.active = second;
	assert.equal(await h.books.text(h.view.file), 'Active edit');
	await assert.rejects(h.books.commitTable('Journal.md', 'Active edit', 'Replaced'), /note changed/i);
	assert.equal(h.view.text, 'Original');
	assert.equal(second.text, 'Active edit');
});

test('Reading view edits word fields inline, preserves audio IDs and rejects stale writes', async () => {
	const id = crypto.randomUUID();
	const h = wordListHost(m.addCard('', { word: 'read', language: 'english', meaning: 'old', note: 'one', tags: [], example: 'read it' }, id));
	const tr = new FormElement('tr'); tr.querySelector = () => null;
	const reader = Object.assign(Object.create(m.Reader.prototype), { books: h.books, refresh: async () => {} });
	const card = () => ({...m.parseBook(h.view.text)[0], book: 'Journal.md'});
	await reader.editRow(tr, card(), false);
	tr.input('Word').value = 'reading'; tr.input('Meaning').value = 'new'; tr.input('Tags').value = 'study';
	await tr.click('Save changes');
	assert.equal(card().word, 'reading'); assert.deepEqual(card().meanings, ['new']);
	assert.deepEqual(card().tags, ['study']); assert.equal(card().id, id);
	assert.equal(tr.children.length, 0);
	await reader.editRow(tr, card(), true);
	assert.ok(tr.all().find(n => n.tag === 'details').open);
	tr.input('Notes').value += 'two';
	await tr.click('Save changes');
	assert.deepEqual(card().notes, ['one', 'two']);
	await reader.editRow(tr, card(), false);
	tr.input('Meaning').value = 'conflict'; h.view.text += '\nOther changes.';
	await tr.click('Save changes');
	assert.deepEqual(card().meanings, ['new']);
	assert.equal(tr.input('Meaning').value, 'conflict');
	assert.equal(h.app.modalEl.children.length, 0);
});

test('Note table layout clamps settings and reserves missing fields for multilingual alignment', () => {
	assert.deepEqual(m.readLayout({ width: 1000, lines: -1, position: 'x', align: 'center', wrap: 'bad' }),
		{ width: 100, lines: 1, position: 'start', align: 'center', wrap: 'wrap' });
	const layout = m.readLayout({ width: 85, lines: 5, position: 'center', align: 'end', wrap: 'nowrap' });
	const table = new FormElement('table'), caption = table.createEl('caption');
	const fields = ['Word', 'Meaning', 'Notes', 'Word', 'Plural'];
	m.prepareTable(table, caption, 2, fields, 'comfortable', 105, layout);
	assert.equal(table.style['--vl-table-width'], '85%'); assert.equal(table.style['--vl-table-font-size'], '105%');
	assert.equal(table.style['--vl-table-align'], 'end'); assert.equal(table.style['--vl-preview-lines'], '5');
	assert.equal(table.dataset.vlWrap, 'nowrap'); assert.equal(table.dataset.vlPosition, 'center');
	assert.equal(table.style['--vl-columns'].split(' ').length, 4);
	const cells = m.columns.map(() => new FormElement('td'));
	m.applyColumns(cells, 'english', { english: ['Word','Notes'] }, fields);
	assert.ok(cells[1].classes.has('vl-column-reserved'));
	assert.ok(cells[2].classes.has('vl-column-hidden'));
	assert.ok(!cells[3].classes.has('vl-column-hidden'));
	assert.ok(cells[8].classes.has('vl-column-reserved'));
});

test('Sidebar inserts a named list at the captured cursor and returns from merge without a modal', async () => {
	const h = wordListHost('Text.\n\nNext.');
	h.view.cursor = 5;
	const el = new FormElement('section');
	const manager = new m.WordListManager(h.books, el, () => {});
	await manager.open();
	await el.click('New list at cursor');
	h.view.cursor = 0;
	el.input('Word list name').value = 'German';
	await el.click('Insert table');
	const [table] = m.wordTables(h.view.text);
	assert.equal(table.name, 'German');
	assert.ok(h.view.text.startsWith('Text.') && h.view.text.endsWith('Next.'));
	await el.click('Merge / append lists');
	assert.equal(el.select('Source list 1').value, '0');
	assert.ok(el.select('Vault word lists'));
	await el.click('Close');
	assert.equal(el.select('Source list 1'), undefined);
	assert.ok(el.select('Vault word lists'));
	assert.equal(h.app.modalEl.children.length, 0);
	assert.equal(m.wordTables(h.view.text).length, 1);
	manager.close();
	assert.equal(el.children.length, 0);
});

test('Word list manager selects one of multiple tables and exports only that table', async () => {
	const addition = { word: 'firstword', language: 'english', meaning: 'First meaning', note: '', tags: [], example: '' };
	const first = m.addCard('', addition, crypto.randomUUID()).replace('**Reading vocabulary**', '**First list**');
	const second = m.addCard('', { ...addition, word: 'secondword' }, crypto.randomUUID()).replace('**Reading vocabulary**', '**Second list**');
	const h = wordListHost(first + '\n\n' + second); h.plugin = h.books.plugin;
	h.plugin.reader = { record() {} };
	const el = new FormElement('section'), queries = [];
	const manager = new m.WordListManager(h.books, el, (...args) => queries.push(args)); await manager.open();
	assert.equal(h.app.modalEl.children.length, 0);
	await el.click('Look up'); assert.deepEqual(queries, [['firstword', 'english']]);
	assert.ok(el.all().some(node => node.text === 'firstword'));
	assert.ok(!el.all().some(node => node.text === 'secondword'));
	let picker = el.select('Vault word lists'); picker.value = '1'; picker.onchange();
	await new Promise(resolve => setImmediate(resolve));
	assert.ok(el.all().some(node => node.text === 'secondword'));
	assert.ok(!el.all().some(node => node.text === 'firstword'));
	assert.ok(el.all().some(node => node.text === 'Voice note'));
	assert.ok(el.all().some(node => node.tag === 'button' && node.text.startsWith('Export')));
	const original = m.ExportList.prototype.onOpen; let exported;
	try {
		m.ExportList.prototype.onOpen = function () { exported = this.rows; };
		await el.click('Export matches');
		assert.deepEqual(exported.map(card => card.word), ['secondword']);
	} finally { m.ExportList.prototype.onOpen = original; }
});

test('Sidebar respects language columns, edits in place and keeps existing voice references through save and undo', async () => {
	const id = crypto.randomUUID(), merged = crypto.randomUUID();
	const text = m.addCard('', { word: 'read', language: 'english', meaning: 'before', note: 'private', tags: ['one'], example: 'I read.' }, id)
		.replace(`%%vl-audio:${id}%%`, `%%vl-audio:${id}%% %%vl-audio:${merged}%%`);
	const h = wordListHost(text), el = new FormElement('section'), calls = [];
	const { settings } = h.books.plugin;
	Object.assign(settings, { wordTableFontScale: 105, wordTableDensity: 'comfortable', wordListColumns: { english: ['Word', 'Meaning', 'Pronunciation'] } });
	h.books.plugin.reader = { recordInline(host, card, kind) {
		assert.ok(host.classes.has('vl-row-audio'));
		assert.deepEqual(card.audioIds, [id, merged]);
		calls.push(kind); return () => calls.push('stop');
	} };
	const manager = new m.WordListManager(h.books, el, () => {});
	await manager.open();
	assert.equal(el.style['--vl-table-font-size'], '105%');
	assert.equal(el.dataset.vlDensity, 'comfortable');
	const wordRow = () => el.all().find(node => node.classes.has('vl-word-row'));
	assert.deepEqual(wordRow().all().find(node => node.tag === 'summary').children.map(node => node.text), ['read', 'before']);
	assert.ok(!el.all().some(node => ['private', 'Voice note', 'I read.'].includes(node.text)));
	await el.click('Pronunciation');
	settings.wordListColumns.english.push('Voice notes', 'Notes');
	manager.refreshAppearance();
	assert.ok(el.all().some(node => node.text === 'private'));
	await el.click('Voice note');
	const details = wordRow().all().find(node => node.tag === 'details');
	details.open = false; details.ontoggle();
	assert.deepEqual(calls, ['pronunciation', 'stop', 'memo', 'stop']);
	await el.click('Edit word');
	el.input('Meaning').value = 'new | meaning\nsecond';
	el.input('Tags').value = 'two #three';
	settings.wordTableFontScale = 95; manager.refreshAppearance(false);
	assert.equal(el.input('Meaning').value, 'new | meaning\nsecond');
	await el.click('Save changes');
	const [card] = m.parseBook(h.view.text);
	assert.deepEqual(card.meanings, ['new | meaning', 'second']);
	assert.deepEqual(card.tags, ['two', 'three']);
	assert.deepEqual(card.notes, ['private']);
	assert.deepEqual(card.examples, ['I read.']);
	assert.deepEqual(card.audioIds, [id, merged]);
	await el.click('Undo · Edit word');
	assert.equal(h.view.text, text);
	await el.click('Select all matches'); await el.click('Edit');
	assert.equal(el.input('Meaning').value, 'before');
	el.input('Meaning').value = 'after';
	await el.click('Save changes');
	assert.deepEqual(m.parseBook(h.view.text)[0].meanings, ['after']);
	assert.equal(h.app.modalEl.children.length, 0);
	manager.close();
});

test('An inline batch preview cannot overwrite a new voice ID or a later note edit', async () => {
	const value = { word: 'read', language: 'english', meaning: 'study', note: '', tags: [], example: '' };
	const text = m.addCard(m.addCard('', value, crypto.randomUUID()), { ...value, word: 'write' }, crypto.randomUUID())
		.replace(/%%vl-audio:[\da-f-]+%%/g, '');
	const h = wordListHost(text), el = new FormElement('section');
	h.books.plugin.reader = { recordInline: () => () => {} };
	const manager = new m.WordListManager(h.books, el, () => {});
	await manager.open();
	await el.click('Select all matches'); await el.click('Edit');
	el.input('Tags (space separated)').value = 'batch';
	await el.click('Preview changes'); await el.click('Voice note');
	const id = m.parseBook(h.view.text)[0].id;
	assert.ok(id);
	await el.click('Apply to 2 rows');
	assert.match(m.notices.at(-1), /note changed/i);
	assert.equal(m.parseBook(h.view.text)[0].id, id);
	assert.equal(h.state.writes, 1);
	await el.click('Close'); await el.click('Edit');
	el.input('Tags (space separated)').value = 'batch';
	await el.click('Preview changes'); await el.click('Apply to 2 rows');
	assert.deepEqual(m.parseBook(h.view.text).map(card => card.tags), [['batch'], ['batch']]);
	assert.equal(m.parseBook(h.view.text)[0].id, id);
	await el.click('Edit word'); el.input('Meaning').value = 'updated';
	h.view.text += '\nAnother edit.';
	await el.click('Save changes');
	assert.match(m.notices.at(-1), /note changed/i);
	assert.ok(h.view.text.endsWith('Another edit.'));
	assert.equal(el.input('Meaning').value, 'updated');
	assert.equal(h.app.modalEl.children.length, 0);
	manager.close();
});

test('Desktop import and export expand below the toolbar without opening a dialog', async () => {
	const h = wordListHost(m.addCard('', { word: 'read', language: 'english', meaning: 'study', note: '', tags: [], example: '' }, crypto.randomUUID()));
	const el = new FormElement('section');
	Object.assign(h.books.plugin.settings, { language: 'english', attachmentsFolder: 'Attachments' });
	const manager = new m.WordListManager(h.books, el, () => {});
	await manager.open(); await el.click('Import');
	assert.ok(el.select('Source')); assert.equal(el.input('Destination note').readOnly, true);
	await el.click('Export matches');
	assert.equal(el.select('Source'), undefined); assert.equal(el.select('Format').value, 'CSV');
	await el.click('Export matches');
	assert.equal(el.select('Format'), undefined);
	assert.equal(h.app.modalEl.children.length, 0);
	manager.close();
});

test('Reading popup uses independent field settings, preserves default content and filters audio by type', async () => {
	const oldWindow = globalThis.window; globalThis.window = { clearTimeout, setTimeout };
	try {
		const doc = { body: new FormElement('body'), documentElement: { clientWidth: 1200, clientHeight: 800 }, addEventListener() {}, removeEventListener() {} };
		const span = new FormElement('span'); span.textContent = 'read'; span.ownerDocument = doc;
		const c = { id: 'row', audioIds: ['row', 'merged'], word: 'read', language: 'english', book: 'Book.md', meanings: ['study text'], notes: ['private text note'], examples: ['private example'], tags: ['private-tag'], plural: 'reads', sources: [{ path: 'private-source' }] };
		const player = { stop() {}, output() {} };
		const reader = Object.assign(Object.create(m.Reader.prototype), {
			plugin: { settings: { language: 'english', wordPopup: { width: 300, fontSize: 16, padding: 6, radius: 4, background: '#eeeeee' } } },
			entries: () => [c], recordingsReady: async () => true, player,
			sessions: { db: { selected: () => ({ audio: 'pronunciation' }), list: id => [{ audio: 'memo:' + id }] } },
		});
		reader.popup(span, 'Book.md', true); await new Promise(resolve => setImmediate(resolve));
		const popup = doc.body.children[0], text = popup.all().map(node => node.text).join(' ');
		assert.match(text, /study text/); assert.match(text, /My pronunciation/); assert.match(text, /Voice note 1/); assert.match(text, /Voice note 2/);
		assert.doesNotMatch(text, /private|Dictionary|Record|Open entry|Plural|reads/);
		assert.equal(popup.style['--vl-pop-width'], '300px'); assert.equal(popup.style['--vl-pop-fontSize'], '16px');
		assert.equal(popup.style.top, '45px');
		reader.dismiss();
		span.getBoundingClientRect = () => ({ left: 1100, top: 720, bottom: 740 });
		reader.popup(span, 'Book.md', true);
		assert.equal(doc.body.children[0].style.bottom, '85px');
		assert.equal(doc.body.children[0].style.left, '890px');
		reader.dismiss();
		doc.documentElement.clientWidth = 360;
		doc.documentElement.clientHeight = 400;
		reader.popup(span, 'Book.md', true);
		assert.equal(doc.body.children[0].style.maxHeight, '380px');
		reader.dismiss(); assert.equal(doc.body.children.length, 0);
		assert.deepEqual(m.readPopupFields(['Tags', 'Notes', 'invalid', 'Tags']), ['Word', 'Notes', 'Tags']);
		reader.plugin.settings.wordPopupFields = m.readPopupFields(['Example', 'Notes', 'Tags', 'Language', 'Plural', 'Source', 'Voice notes']);
		c.sources[0].line = 2;
		reader.popup(span, 'Book.md', true); await new Promise(resolve => setImmediate(resolve));
		const changed = doc.body.children[0].all().map(node => node.text).join(' ');
		for (const field of ['private example', 'private text note', '#private-tag', 'english', 'reads', 'private-source · L3', 'Voice note 2'])
			assert.ok(changed.includes(field), field);
		assert.doesNotMatch(changed, /My pronunciation|study text/);
		reader.dismiss();
		reader.plugin.settings.wordPopupFields = ['Word', 'Pronunciation'];
		reader.popup(span, 'Book.md', true); await new Promise(resolve => setImmediate(resolve));
		const sound = doc.body.children[0].all().map(node => node.text).join(' ');
		assert.match(sound, /My pronunciation/); assert.doesNotMatch(sound, /Voice note|private|study text/);
		reader.dismiss();
		reader.plugin.settings.wordPopupFields = ['Word', 'Meaning'];
		let reads = 0; reader.recordingsReady = async () => { reads++; return true; };
		reader.popup(span, 'Book.md', true); await new Promise(resolve => setImmediate(resolve));
		assert.equal(reads, 0); reader.dismiss();
	} finally { globalThis.window = oldWindow; }
});
test('Merge commit rejects changed sources and destinations before writing', async () => {
	const h = wordListHost('Source text.'), target = h.note('Target.md', 'Target text.');
	const snapshots = [{ path: h.view.file.path, text: h.view.text }];
	h.view.text += ' edit';
	await assert.rejects(h.books.commitMerge(snapshots, target.file.path, target.text, 'Merged'), /source list changed/);
	assert.equal(h.state.writes, 0);
	h.view.text = snapshots[0].text;
	await assert.rejects(h.books.commitMerge(snapshots, target.file.path, 'Old version', 'Merged'), /note changed/);
	assert.equal(h.state.writes, 0);
	await h.books.commitMerge(snapshots, target.file.path, target.text, 'Merged');
	assert.equal(target.text, 'Merged'); assert.equal(h.view.text, snapshots[0].text);
});
test('Inline merge selects individual lists and appends without touching a sibling table', async () => {
	const a = { word: 'read', language: 'english', meaning: 'study', note: '', tags: [], example: '' };
	const first = m.footer('', undefined, undefined, a, { snapshot: '', offset: 0, create: true, name: 'First' });
	const text = m.footer(first, undefined, undefined, { ...a, word: 'write' }, { snapshot: first, offset: first.length, create: true, name: 'Second' });
	const h = wordListHost(text); let saved = 0;
	const el = new FormElement('section'); const merge = new m.MergeLists(h.books, (await h.books.catalogue()).lists, 0, async () => { saved++; }); merge.open(el);
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(el.select('Source list 1').value, '0');
	const target = el.select('Destination list');
	assert.ok(!target.children.some(option => option.value === '0'));
	target.value = '1'; target.onchange();
	await el.click('Swap lists');
	assert.equal(el.select('Source list 1').value, '1');
	assert.equal(el.select('Destination list').value, '0');
	await el.click('Swap lists');
	await el.click('Preview merge'); await el.click('Confirm merge');
	assert.equal(saved, 1);
	const tables = m.wordTables(h.view.text); assert.equal(tables.length, 2);
	assert.deepEqual(m.parseBook(h.view.text.slice(tables[1].from, tables[1].to)).map(card => card.word), ['write', 'read']);
	assert.equal(h.view.text.slice(0, tables[0].to), text.slice(0, m.wordTables(text)[0].to));
});
test('Merge two same-name lists into a new table in an existing note, invalidating stale previews', async () => {
	const value = { word: 'read', language: 'english', meaning: 'study', note: '', tags: [], example: '' };
	const h = wordListHost(m.addCard('', value, crypto.randomUUID()));
	const other = h.note('Other.md', m.addCard('', { ...value, word: 'write' }, crypto.randomUUID()));
	const prefix = 'My original text\n\n' + m.emptyWordTable('\n', 'Existing');
	const dest = h.note('Work.md', prefix);
	const lists = (await h.books.catalogue()).lists;
	const el = new FormElement('section'); let saved;
	new m.MergeLists(h.books, lists, 0, async (path, offset) => { saved = { path, offset }; }).open(el);
	const mode = el.select('Operation'); mode.value = 'New list in existing note'; mode.onchange();
	const second = el.select('Source list 2');
	second.value = String(lists.findIndex(list => list.path === 'Other.md')); second.onchange();
	el.input('Destination note').value = 'Work.md';
	await el.click('Preview merge');
	el.input('New list name').value = 'Combined'; el.input('New list name').oninput();
	assert.ok(!el.all().some(node => node.text === 'Confirm merge'));
	await el.click('Preview merge'); other.text += '\nChanged.';
	await el.click('Confirm merge');
	assert.equal(dest.text, prefix);
	assert.match(m.notices.at(-1), /source list changed/);
	await el.click('Preview merge'); await el.click('Confirm merge');
	const tables = m.wordTables(dest.text);
	assert.equal(tables.length, 2); assert.equal(tables[1].name, 'Combined');
	assert.deepEqual(saved, { path: 'Work.md', offset: tables[1].from });
	assert.ok(dest.text.startsWith(prefix));
	assert.deepEqual(m.parseBook(dest.text).map(card => card.word), ['read', 'write']);
});
test('Mobile refuses word list file transfer panels before rendering inputs', () => {
	const h = wordListHost('Text.'); m.Platform.isDesktopApp = false;
	try {
		new m.ImportList(h.books, 'Words.md', async () => {}).onOpen();
		new m.ExportList(h.books, []).onOpen();
		assert.equal(h.app.modalEl.children.length, 0); assert.match(m.notices.at(-1), /desktop/);
	} finally { m.Platform.isDesktopApp = true; }
});
test('Merge save-as combines multiple notes, names the new list and never replaces an existing note', async () => {
	const a = { word: 'read', language: 'english', meaning: 'study', note: '', tags: [], example: '' };
	const text = m.addCard('', a, crypto.randomUUID()), otherText = m.addCard('', { ...a, language: 'german' }, crypto.randomUUID());
	const h = wordListHost(text), other = h.note('Other.md', otherText); let destination;
	const el = new FormElement('section'); const merge = new m.MergeLists(h.books, (await h.books.catalogue()).lists, 0, async path => { destination = path; }); merge.open(el);
	await new Promise(resolve => setImmediate(resolve));
	const mode = el.select('Operation'); mode.value = 'Merge and save as new note'; mode.onchange();
	const second = el.select('Source list 2'); second.value = '1'; second.onchange();
	el.input('Destination note').value = 'Languages/Merged.md'; el.input('Destination note').oninput();
	el.input('New list name').value = 'Collected'; el.input('New list name').oninput();
	await el.click('Preview merge'); await el.click('Confirm merge');
	assert.equal(destination, 'Languages/Merged.md'); const merged = h.notes.find(view => view.file.path === destination).text;
	assert.equal(m.wordTables(merged)[0].name, 'Collected'); assert.equal(m.parseBook(merged).length, 2);
	assert.equal(h.view.text, text); assert.equal(other.text, otherText);
	await assert.rejects(h.books.commitMerge([{ path: h.view.file.path, text }], destination, null, 'Overwrite'), /created after the preview/);
	assert.equal(h.notes.find(view => view.file.path === destination).text, merged);
});
test('Sidebar saves resolve the recent note and respect explicit origins without guessing between unrelated notes', () => {
	const h = wordListHost('Text.'), other = h.note('Other.md', 'Other text.');
	assert.equal(h.books.noteContext().editor, h.view.editor);
	assert.equal(h.books.noteContext(other.file).file, other.file);
	h.state.active = other;
	assert.equal(h.books.noteContext().file, other.file);
	h.state.active = undefined; h.state.recent = undefined;
	assert.equal(h.books.noteContext(), undefined);
	h.notes.pop();
	assert.equal(h.books.noteContext().file, h.view.file);
	h.view.getMode = () => 'preview';
	assert.equal(h.books.noteContext().editor, undefined);
	assert.equal(h.books.noteContext(new m.TFile('Deleted.md')), undefined);
});
test('The creation dialog makes a named empty list at the captured annotation cursor and rejects changed notes', async () => {
	const h = wordListHost('Original.\n\n%%smn-note:start%%\n\nThought.\n\n%%smn-note:end%%');
	h.view.cursor = h.view.text.indexOf('Thought.');
	let modal = new m.NewWordListDialog(h.books, h.view.file, h.view.editor);
	modal.open(); h.app.modalEl.input('Word list name').value = 'Writing';
	await h.app.modalEl.click('Create word list');
	const [table] = m.wordTables(h.view.text);
	assert.equal(table.name, 'Writing'); assert.ok(table.id);
	assert.ok(table.from > h.view.text.indexOf('%%smn-note:start%%'));
	assert.ok(table.to < h.view.text.indexOf('%%smn-note:end%%'));
	assert.deepEqual(m.parseBook(h.view.text), []);
	h.app.modalEl = new FormElement('div'); h.view.cursor = h.view.text.length;
	modal = new m.NewWordListDialog(h.books, h.view.file, h.view.editor); modal.open();
	h.view.text += '\nAn edit while the dialog was open.';
	const changed = h.view.text;
	await h.app.modalEl.click('Create word list');
	assert.equal(h.view.text, changed); assert.match(m.notices.at(-1), /note changed/i);
});
test('Saving from the sidebar creates a list without a separate file, then selects among named lists independently', async () => {
	const h = wordListHost('Original.\n\n%%smn-note:start%%\n\nThought.\n\n%%smn-note:end%%');
	h.books.plugin.settings.wordListDestination = 'book';
	h.view.cursor = h.view.text.indexOf('Thought.');
	let form = await h.dialog();
	assert.equal(form.el.select('Save destination').value, 'book');
	await form.el.click('New word list in current note');
	assert.equal(form.el.select('Save destination').value, 'table');
	assert.equal(form.el.select('Word table position').value, 'cursor');
	form.el.input('New word list name').value = 'Writing';
	await form.el.click('Save to word list');
	assert.equal(m.wordTables(h.view.text)[0].name, 'Writing');
	const first = m.parseBook(h.view.text)[0];
	assert.equal(first.word, 'read'); assert.equal(h.notes.length, 1);
	h.books.plugin.settings.wordListDestination = 'table';
	h.view.cursor = h.view.text.indexOf('Thought.');
	form = await h.dialog();
	form.el.select('Word table position').value = 'cursor'; form.el.select('Word table position').onchange();
	form.el.input('New word list name').value = 'Expressions'; form.el.input('Personal note').value = 'Second list.';
	await form.el.click('Save to word list');
	let tables = m.wordTables(h.view.text), rows = m.parseBook(h.view.text);
	assert.deepEqual(tables.map(table => table.name), ['Writing', 'Expressions']);
	assert.notEqual(rows[0].id, rows[1].id);
	h.view.cursor = 0;
	form = await h.dialog();
	const choice = form.el.select('Word table position');
	assert.equal(choice.value, '');
	assert.ok(choice.children.some(option => option.text === tables[1].label));
	const unchanged = h.view.text;
	await form.el.click('Save to word list');
	assert.equal(h.view.text, unchanged); assert.match(m.notices.at(-1), /Choose a word list/);
	choice.value = String(tables[1].from); choice.onchange();
	form.el.input('Personal note').value = 'Only here.';
	await form.el.click('Save to word list');
	rows = m.parseBook(h.view.text);
	assert.equal(rows[0].id, first.id); assert.deepEqual(rows[0].notes, []);
	assert.deepEqual(rows[1].notes, ['Second list.', 'Only here.']);
	tables = m.wordTables(h.view.text);
	h.view.cursor = tables[1].from + 5;
	form = await h.dialog();
	assert.equal(form.el.select('Word table position').value, String(tables[1].from));
});
test('Reading mode without a cursor can create a list at note end and save only there', async () => {
	const h = wordListHost('Read this article.');
	h.view.getMode = () => 'preview';
	const { el } = await h.dialog();
	assert.equal(el.select('Word table position').value, 'end');
	assert.ok(!el.select('Word table position').children.some(option => option.value === 'cursor'));
	el.input('New word list name').value = 'Article vocabulary';
	await el.click('Save to word list');
	assert.ok(h.view.text.startsWith('Read this article.'));
	assert.equal(m.wordTables(h.view.text)[0].name, 'Article vocabulary');
	assert.equal(m.parseBook(h.view.text)[0].word, 'read');
});
test('Handwritten rows can be practiced before attaching a first voice note',()=>{
	const a={word:'lesen',language:'german',meaning:'read',example:'',tags:[],note:''};
	const md=m.addCard('',a,crypto.randomUUID()).replace(/%%vl-audio:.*?%%/,'');
	assert.equal(m.parseWords('Test.md',md)[0].word,'lesen');
	const c=m.parseBook(md)[0];
	assert.equal(c.id,'');
	const changed=m.updateRow(md,c);
	assert.match(changed.card.id,/^[a-f0-9-]{36}$/);
	assert.equal(m.updateRow(changed.text,changed.card,'note').card.id,changed.card.id);
});
test('Legacy cards convert losslessly, custom text is protected, older footers keep audio',()=>{
	const id=crypto.randomUUID();
	const old=`Preamble\n%%vl-card ${id} english%%\n**star** · english ^vl-${id}\n\n- **Meaning** a star\n- **Note** my note\n- **Example** A star.\n- **Tags** #space\n%%/vl-card%%\nAfterword`;
	const migrated=m.convertCards(old);
	assert.ok(migrated.startsWith('Preamble\n\nAfterword'));
	assert.equal(m.convertCards(migrated),migrated);
	assert.doesNotMatch(migrated,/vl-card/);
	const {row,plural,...entry}=m.parseBook(migrated)[0];
	assert.deepEqual(entry,m.legacyCards(old)[0]);
	assert.throws(()=>m.convertCards(old.replace('my note','my note\ncustom text')));
	const footer=`Text\n%%vocablab-reading%%\n\n## Reading vocabulary\n\n| Word | Meaning | Example | Language | Entry |\n| --- | --- | --- | --- | --- |\n| star | a star | A star. | english | [[List#^vl-${id}\\|Open]] |\n\n%%/vocablab-reading%%`;
	const changed=m.footer(footer,undefined,undefined,{word:'sky',language:'english',meaning:'sky',note:'',tags:[],example:''});
	assert.equal(m.parseBook(changed)[0].id,id);
	assert.equal(m.parseWords('Test.md',changed).length,2);
});
test('A standalone book is a dictation source and does not require a source note or table',()=>{
	const a={word:'gehen',language:'german',meaning:'walk',example:'Ich gehe.',tags:[],note:'Personal note'};
	const book=m.addCard('',a,crypto.randomUUID());
	assert.equal(m.parseBook(book)[0].sources.length,0);
	assert.deepEqual(m.generate(m.parseWords('Words.md',book),options).map(q=>q.text),['gehen','Ich gehe.']);
});
test('Table-only saves have no book dependency and can be linked later without duplicating words',()=>{
	const a={word:'gehen',language:'german',meaning:'walk',example:'Ich gehe.',tags:[],note:''};
	const article='Ich gehe.';
	const table=m.footer(article,undefined,undefined,a);
	assert.ok(table.startsWith(article));
	assert.doesNotMatch(table,/\[\[|vl-card/);
	assert.equal(m.footer(table,undefined,undefined,a),table);
	const card=m.parseBook(m.addCard('',a,crypto.randomUUID()))[0];
	const both=m.footer(table,'Words.md',card,a);
	assert.match(both,/\[\[Words\\\|Word list\]\]/);
	const more=m.footer(both,undefined,undefined,{...a,example:'Wir gehen.'});
	assert.match(more,/\[\[Words\\\|Word list\]\]/);
	const words=m.parseWords('Story.md',more);
	assert.equal(words.length,1);
	assert.deepEqual(words[0].examples,['Ich gehe.','Wir gehen.']);
});
test('A reading card keeps multiple locations and one word row per article', () => {
	const article = '# Reading\n\nShe went home. They went away.\n\n| Word |\n| --- |\n| Unrelated |';
	const [first, second] = m.locate(article, 'Day one.md', 'went');
	assert.equal(first.context, 'She went home.');
	assert.equal(second.context, 'They went away.');
	const a = {word:'go',language:'english',example:first.context,source:first,tags:['reading/A2'],meaning:'go | travel',note:'a *note* [[x]]'};
	const b = {...a, source:second, example:second.context};
	const book = m.addCard('My notes\r\n',a,crypto.randomUUID());
	const next = m.addCard(book,b,crypto.randomUUID());
	assert.equal(m.addCard(next,b,crypto.randomUUID()),next);
	const more = {...a,source:m.locate('They went.', 'Day two.md','went')[0]};
	const [card] = m.parseBook(m.addCard(next,more,crypto.randomUUID()));
	assert.equal(card.sources.length,3);
	assert.deepEqual(card.tags,['reading/A2']);
	assert.deepEqual(card.notes,[a.note]);
	assert.deepEqual(card.meanings,[a.meaning]);
	assert.deepEqual(m.relocate('New\n'+article,second),{...second,line:second.line+1});
	const save = (md, add) => m.footer(md,'Books/English.md',card,add);
	const updated = save(save(article,a),b);
	assert.equal(save(updated,b),updated);
	assert.ok(updated.startsWith(article));
	const saved = m.parseWords('Day one.md',m.readingTable(updated));
	assert.equal(saved.length,1);
	assert.equal(saved[0].language,'english');
	assert.equal(saved[0].meaning,a.meaning);
	assert.deepEqual(m.generate(saved,options).map(q=>q.text),['go',first.context,second.context]);
	assert.throws(()=>save(updated.replace('%%/vocablab-reading%%',''),a));
	assert.throws(()=>m.addCard(next.replace('%%/vocablab-reading%%',''),a,crypto.randomUUID()));
});
test('Vocabulary cards and article prompts separate languages and skip duplicates',()=>{
	const md='Gift Gift';
	const a={word:'Gift',language:'german',example:md,source:m.locate(md,'Intro.md','Gift')[1],tags:[],meaning:'',note:''};
	const b={...a,language:'english'};
	const book=m.addCard(m.addCard('',a,crypto.randomUUID()),b,crypto.randomUUID());
	const cards=m.parseBook(book);
	assert.equal(cards.length,2);
	const updated=m.footer(m.footer(md,'Words.md',cards[0],a),'Words.md',cards[1],b);
	assert.equal(m.parseWords('Intro.md',updated).length,2);
	assert.equal(m.locate(updated,'Intro.md','Gift').length,2);
});
test('Voice notes remain local and never match pronunciations',async()=>{
	const shared=new Map(), p=device(shared), db=new m.VoiceDB(p);
	const audio='data:audio/wav;base64,UklGRg==';
	await db.save('gift',audio,'english');
	await db.save('gift',audio,'memo');
	assert.equal(db.selected('gift'),undefined);
	assert.ok(db.selected('gift','memo'));
	p.app.saveLocalStorage('vl-private-sync',true);
	await db.sync();
	const other=device(shared),remote=new m.VoiceDB(other);
	other.app.saveLocalStorage('vl-private-sync',true);
	await remote.sync();
	assert.ok(remote.selected('gift','english'));
	assert.equal(remote.selected('gift','memo'),undefined);
});
const words = m.parseWords('借书.md', sample);
test('English headers, explicit opt out, examples and template fences', () => {
 const data=[
  '## Books',
  '| Word | Plural | Meaning | Example | Dictation |',
  '|---|---|---|---|---|',
  '| das Buch | Bücher | book | 1 | yes |',
  '| schreiben | — | write | Never read this. | no |',
  '| lesen | — | read | Ich lese ein Buch. | |',
  '### Examples','1. Ich lese ein Buch.',
  '~~~md',sample,'~~~'
 ].join('\n');
 const rows=m.parseWords('Library.md',data);
 assert.deepEqual(rows.map(w=>w.word),['das Buch','lesen']);
 assert.equal(rows[0].example,'Ich lese ein Buch.');
 assert.equal(rows[0].plural,'die Bücher');
 assert.deepEqual(m.generate(rows,{...options,kinds:['Example']}).map(q=>q.text),['Ich lese ein Buch.']);
 assert.equal(m.generate(rows,{...options,kinds:['Article']})[0].text,'das');
 assert.deepEqual(m.generate(rows,{...options,kinds:['Word']}).map(q=>q.text).sort(),['Buch','lesen']);
});
test('Old option values are translated without changing user content',()=>{
 const legacy=m.restoreOptions({mode:'连续播放',kinds:['单词','冠词'],sync:'不同步',priority:['本人录音','本地词典','系统语音']});
 assert.equal(legacy.mode,'Listen & write on paper');
 assert.deepEqual(legacy.kinds,['Word','Article']);
 assert.deepEqual(legacy.priority,m.defaults.priority);
 const q={kind:'单词',text:'单词',answer:'单词',source:'本人录音'};
 m.restoreQuestion(q);
 assert.deepEqual(q,{kind:'Word',text:'单词',answer:'单词',source:'My recordings',failures:undefined});
});
test('Different subjects in one note stay separate and reports do not become exercises', () => {
	const rows = m.parseWords('课程.md', sample + '\n' + sample.replace('# Kurs', '# Lesen'));
	const qs = m.generate(rows, { ...options, order: 'Shuffle within topics' });
	assert.equal(qs.length, 8);
	assert.ok(qs.slice(0, 4).every((q) => q.item.section.includes('Kurs')));
	assert.ok(qs.slice(4).every((q) => q.item.section.includes('Lesen')));
	assert.deepEqual(
		m.parseWords('成绩.md', '| 单词 | 题型 | 正确答案 |\n|---|---|---|\n| Haus | 复数 | Häuser |'),
		[],
	);
});
test('Each topic stays grouped in all three orders', () => {
	for (const order of ['Group by word', 'Shuffle within topics', 'Group by type']) {
		const qs = m.generate(words.concat(m.parseWords('阅读.md', sample)), { ...options, order });
		assert.equal(qs.length, 8);
		assert.deepEqual(
			qs.map((q) => q.item.topic),
			[...Array(4).fill('借书'), ...Array(4).fill('阅读')],
		);
		assert.deepEqual(
			qs
				.slice(0, 4)
				.map((q) => q.text)
				.sort(),
			['das Buch', 'die Bücher', 'lesen', 'Ich lese ein Buch.'].sort(),
		);
	}
});
test('German grading and independent missing audio', () => {
	const qs = m.generate(words.slice(0, 1), options);
	assert.equal(m.grade({ ...qs[0], answer: 'der Buch' }, m.strict), 'Article');
	assert.equal(m.grade({ ...qs[1], answer: 'die Buecher' }, m.loose), '');
	assert.equal(m.grade({ ...qs[1], answer: 'die Bucher' }, m.strict), 'Umlaut or ß');
	qs[2].missing = true;
	assert.match(m.stats(qs), /2\/2.*1\/1/);
	qs[0].wrong = true;
	assert.match(m.stats(qs), /1\/2.*0\/1/);
	qs.forEach((q) => (q.missing = true));
	assert.match(m.stats(qs), /No scorable questions/);
});
function device(shared) {
	const files = new Map(),
		storage = new Map();
	const map = (p) => (p.startsWith('vocabs/voice-sync') ? shared : files);
	const adapter = {
		exists: async (p) => map(p).has(p),
		mkdir: async (p) => map(p).set(p, ''),
		read: async (p) => map(p).get(p),
		write: async (p, s) => map(p).set(p, s),
		append: async (p, s) => map(p).set(p, (map(p).get(p) ?? '') + s),
		list: async (p) => ({ files: [...map(p).keys()].filter((k) => k.startsWith(p + '/')) }),
		stat: async (p) => ({ size: map(p).get(p).length }),
		remove: async (p) => map(p).delete(p),
		rename: async (p, k) => {
			map(k).set(k, map(p).get(p));
			map(p).delete(p);
		},
	};
	return {
		settings: { attachmentsFolder: 'vocabs', dictionaries: [] },
		manifest: { id: 'oblish' },
		app: {
			vault: { configDir: '.obsidian', adapter },
			loadLocalStorage: (k) => storage.get(k),
			saveLocalStorage: (k, v) => storage.set(k, v),
		},
	};
}
test('Offline devices merge once and retain competing takes', async () => {
	const shared = new Map(),
		a = device(shared),
		b = device(shared);
	const x = new m.VoiceDB(a),
		y = new m.VoiceDB(b);
	const blob = 'data:audio/wav;base64,UklGRg==';
	await x.save('das Buch', blob);
	await y.save('lesen', blob);
	await x.sync();
	assert.equal(shared.size, 0);
	for (const p of [a, b]) p.app.saveLocalStorage('vl-private-sync', true);
	await x.sync();
	await y.sync();
	await x.sync();
	assert.ok(x.selected('lesen'));
	assert.ok(y.selected('das Buch'));
	await y.save('das Buch', blob);
	await y.sync();
	await x.sync();
	await x.sync();
	assert.equal(x.list('das Buch').length, 2);
	const reloaded = new m.VoiceDB(a);
	await reloaded.open();
	assert.equal(reloaded.list('das Buch').length, 2);
	const q = m.generate(words, options).find((q) => q.text === 'das Buch');
	assert.ok(await new m.Player(reloaded).run(q, options, true));
	assert.equal(q.source, 'My recordings');
});
test('Old recordings and progress move inside the configured folder, conflicts are safe',async()=>{
 const p=device(new Map()), fs=p.app.vault.adapter;
 const id=crypto.randomUUID();
 const old='.vocablab-local';
 const clip={id,key:'de/das Buch',audio:'data:audio/wav;base64,UklGRg==',time:1};
 await fs.mkdir(old);
 await fs.write(old+'/voice.db',JSON.stringify(clip));
 await fs.write(old+'/'+id+'.json','{}');
 await fs.write('vocabs/.gitignore','# custom');
 fs.list=async()=>({files:[old+'/voice.db',old+'/'+id+'.json']});
 const db=new m.VoiceDB(p);
 await db.open();
 assert.equal(db.selected('das Buch').id,id);
 assert.equal(await fs.exists(old+'/voice.db'),false);
 assert.equal(await fs.read('vocabs/voice.db'),JSON.stringify(clip));
 assert.equal(await fs.read('vocabs/.dictation-local/'+id+'.json'),'{}');
 assert.match(await fs.read('vocabs/.gitignore'),/^# custom\n\/voice.db/);
 await fs.write('occupied/voice.db','unrelated');
 await assert.rejects(db.relocate('occupied',async()=>{}),/already contains/);
 assert.equal(await fs.read('occupied/voice.db'),'unrelated');
 await assert.rejects(db.relocate('elsewhere',async()=>{throw Error('cancel');}),/cancel/);
 assert.equal(await fs.read(db.path),JSON.stringify(clip));
 await db.relocate('new',async()=>{p.settings.attachmentsFolder='new';});
 assert.equal(db.path,'new/voice.db');
 assert.equal(await fs.read(db.path),JSON.stringify(clip));
});
test('Save, close and resume isolated rounds', async () => {
	const p = device(new Map()),
		s = new m.Sessions(p);
	for (const mode of m.modes) {
		const r = {
			id: crypto.randomUUID(),
			date: 'today',
			options: { ...options, mode },
			questions: m.generate(words, options),
			cursor: 1,
		};
		s.save(r);
		s.answer(r, r.questions[0], mode);
		await s.pending;
	}
	const next = new m.Sessions(p);
	assert.equal(next.ids.length, m.modes.length);
	for (const id of next.ids) {
		const r = await next.get(id);
		assert.equal(r.cursor, 1);
		assert.equal(r.questions[0].answer, r.options.mode);
	}
});
test('Scan explains table selection, handles fenced examples and respects custom opt-outs', () => {
	const md = [
		'# Reading', '## Library', '| Date | Task |', '|---|---|', '| Today | Read |', '',
		'```md', '| Word |', '|---|', '| ignored |', '```', '',
		'Deutsch | English | Plural | Example | 听写', ':--- | ---: | --- | --- | ---',
		'Buch | book | Bücher | 1 | yes', 'Buch | duplicate | — | — | yes',
		'lesen | read | — | — | 否', 'lernen | learn | — | — | skip', '| | — | — | — | yes |',
		'', '### Examples', '1. Das Buch ist neu.', '',
		'| Word | Type | Correct answer |', '|---|---|---|', '| ignored | Word | ignored |', '',
		'| Word | Language |', '|---|', '| ignored | en |',
	].join('\n');
	const scan = m.scanVocabulary('German/Reading.md', md);
	assert.equal(scan.tables.length, 4);
	assert.equal(scan.tables[0].reason, 'No word column');
	assert.deepEqual(scan.tables[1], {
		line: 13, section: 'Library', columns: ['Deutsch', 'Plural', 'Example', '听写'],
		accepted: 1, excluded: 2, invalid: 1, duplicates: 1,
	});
	assert.equal(scan.tables[2].reason, 'Dictation report');
	assert.match(scan.tables[3].reason, /column counts/);
	assert.deepEqual(scan.words, m.parseWords(scan.path, md));
	assert.deepEqual(scan.words.map(w => [w.word, w.example, w.language]), [['Buch', 'Das Buch ist neu.', 'german']]);
	const list = m.addCard('', { word: 'lesen', language: 'german', tags: [], meaning: 'read', example: '', note: '' }, crypto.randomUUID());
	const only = m.scanVocabulary(scan.path, md + '\n\n' + list, true);
	assert.match(only.tables[1].reason, /Custom table/);
	assert.deepEqual(only.words.map(w => w.word), ['lesen']);
});
test('History folders persist, deletion drains queued saves and keeps other files intact', async () => {
	const p = device(new Map()), fs = p.app.vault.adapter;
	const first = new m.Sessions(p);
	const r = { id: crypto.randomUUID(), date: '2026-12-31', options, questions: m.generate(words, options), cursor: 0 };
	first.save(r);
	await first.pending;
	const ids = [r.id];
	first.move(ids, 'Archived');
	const s = new m.Sessions(p);
	assert.equal(s.folders[r.id], 'Archived');
	assert.equal((await s.get(r.id)).id, r.id);
	await assert.rejects(s.erase(ids), /Trash/);
	s.move(ids, 'Trash');
	s.move(ids, 'History');
	assert.equal(s.folders[r.id], undefined);
	await assert.rejects(s.erase(ids), /Trash/);
	const keep = ['vocabs/Dictation/report.md', 'vocabs/Dictation/worksheet.md', 'vocabs/voice.db', 'words.md'];
	for (const path of keep) await fs.write(path, 'preserved');
	const path = `${s.db.dir}/${r.id}.json`;
	assert.ok(await fs.exists(path));
	await fs.write(path + '.old', 'old');
	await fs.write(path + '.new', 'new');
	const another = { ...r, id: crypto.randomUUID() };
	s.save(another);
	s.move([r.id, another.id], 'Trash');
	await s.erase([r.id, another.id]);
	s.save(r);
	s.answer(r, r.questions[0], 'stale input');
	await assert.rejects(s.finish(r), /deleted/);
	await s.pending;
	assert.deepEqual(s.ids, []);
	assert.deepEqual(s.folders, {});
	assert.equal(await new m.Sessions(p).get(r.id), undefined);
	for (const file of [path, path + '.new', path + '.old', `${s.db.dir}/${another.id}.json`])
		assert.equal(await fs.exists(file), false);
	for (const file of keep) assert.equal(await fs.read(file), 'preserved');
});
test('Partial deletion leaves failed sessions in Trash and allows retry', async () => {
	const p = device(new Map()), fs = p.app.vault.adapter, s = new m.Sessions(p);
	const ids = [crypto.randomUUID(), crypto.randomUUID()];
	for (const id of ids) s.save({ id, options, questions: [], cursor: 0 });
	await s.pending;
	s.move(ids, 'Trash');
	const remove = fs.remove;
	fs.remove = async (file) => {
		if (file.endsWith(ids[1] + '.json')) throw Error('Disk busy');
		return remove(file);
	};
	await assert.rejects(s.erase(ids), /Disk busy/);
	assert.deepEqual(s.ids, [ids[1]]);
	assert.equal(s.folders[ids[1]], 'Trash');
	fs.remove = remove;
	await s.erase([ids[1]]);
	assert.deepEqual(s.ids, []);
});
if (process.env.STUDY_FIXTURE)
	test('Full German course fixture', () => {
		const p = process.env.STUDY_FIXTURE;
		const all = readdirSync(p)
			.filter((x) => x.endsWith('.md'))
			.flatMap((x) => m.parseWords(x, readFileSync(join(p, x), 'utf8')));
		assert.equal(all.length, 480);
		assert.equal(new Set(all.map((w) => w.topic)).size, 24);
		assert.equal(new Set(m.generate(all, options).map((q) => q.text)).size, 954);
	});

test('Mixed-language lists keep English headwords and combine German articles and plurals', () => {
	const md = [
		'| Word | Language | Article | Plural | Base form | Example |',
		'|---|---|---|---|---|---|',
		'| books | en-US | the | books | book | Read books. |',
		'| Buch | de | das | Bücher | — | Ich lese. |',
		'| lesen | Deutsch | — | — | — | Ich lese. |',
		'| livre | french | le | livres | — | — |',
	].join('\n');
	const terms = m.parseWords('Library.md', md);
	const prompts = (opts) => m.generate(terms, opts).map(q => q.text).sort();
	assert.deepEqual(prompts(m.defaults), ['book', 'das Buch', 'die Bücher', 'lesen', 'livre'].sort());
	const opt = m.practiceOptions({prompts:{ english:['Word','Example'], german:['Article'] }});
	assert.deepEqual(prompts(opt), ['book','Read books.','das','livre'].sort());
	assert.deepEqual(prompts(m.restoreOptions(JSON.parse(JSON.stringify(opt)))), prompts(opt));
	assert.equal(terms[0].language,'english');
	assert.equal(terms[0].plural,'books');
	assert.equal(terms[1].word,'das Buch');
	assert.equal(terms[1].plural,'die Bücher');
});
test('Language headers, unmarked rows, and homographs keep independent prompts', () => {
	const md = [
		'| 英语 | 复数 |','|---|---|','| child | children |','',
		'| German | Language | Plural |','|---|---|---|','| Gift | en | gifts |','| Gift | German | Gifte |','',
		'| Word | Lemma | Plural |','|---|---|---|','| mice | mouse | mice |',
	].join('\n');
	const terms=m.parseWords('Language.md',md);
	assert.equal(terms.length,4);
	assert.notEqual(terms[1].key,terms[2].key);
	const qs=m.generate(terms,{...m.defaults,fallbackLanguage:'english'});
	assert.deepEqual(qs.map(q=>q.text).sort(),['Gift','Gift','die Gifte','mouse','child'].sort());
	assert.equal(qs.find(q=>q.text==='mouse').item.language,'english');
	assert.equal(terms[3].word,'mice');
	assert.equal(terms[0].plural,'children');
});
test('New sessions use language defaults and existing rounds retain their original selection',()=>{
	const old={kinds:['Word','Article'],speed:0.75,mode:'Listen only'};
	const fresh=m.practiceOptions(old);
	assert.equal(fresh.speed,0.75);
	assert.equal(fresh.mode,'Listen only');
	assert.deepEqual(m.promptKinds(fresh,'english'),['Word']);
	assert.deepEqual(m.promptKinds(fresh,'german'),['Word','Article','Plural']);
	assert.deepEqual(m.promptKinds(m.restoreOptions(old),'german'),old.kinds);
});
test('Reports and word list additions are independent and skipped prompts are excluded',async()=>{
	const p=device(new Map()), calls=[];
	p.reader={books:{saveBatch:async(path,items)=>calls.push({path,items})}};
	const s=new m.Sessions(p);
	let reports=0;
	s.note=async()=>`report-${++reports}.md`;
	for(const [mode,sync] of [['Interactive','Do not sync'],['Listen only','Sync mistakes only'],['Listen only','Sync all'],['Listen & write on paper','Sync mistakes only']]){
		const qs=m.generate(words,m.defaults);
		for(const q of qs){q.missing=q.kind==='Plural';q.wrong=q.item.word==='das Buch';}
		const round={id:crypto.randomUUID(),cursor:0,options:{...m.defaults,mode,sync,syncBook:'Review.md'},questions:qs};
		await s.finish(round);
		assert.equal(round.finished,true);
		assert.ok(round.report);
	}
	await s.pending;
	assert.equal(reports,4);
	assert.equal(calls.length,2);
	assert.equal(calls[0].path,'Review.md');
	assert.deepEqual(calls[0].items.map(a=>a.word).sort(),['das Buch','lesen']);
	assert.deepEqual(calls[1].items.map(a=>a.word),['das Buch']);
});

const sourceCard = {
	word:'das Buch',language:'german',plural:'die Bücher',tags:['German/A1','Library'],
	meanings:['书 | 书籍','volume, "book"'],examples:['Ein Buch.','Zwei Bücher.'],notes:['A & B','*private*'],sources:[],id:''
};
test('CSV, TSV, JSON, Anki and custom multi-field transfers preserve vocabulary and exclude audio/source IDs',()=>{
	for (const format of ['CSV','TSV','JSON','Anki text','Custom text']) {
		const out=m.exportRows([{...sourceCard,id:'never-export-id',sources:[{path:'Secret.md'}]}],format);
		assert.doesNotMatch(out.text,/never-export-id|Secret.md/);
		const result=m.mappedCards(m.parseSheet(out.text),'english');
		assert.deepEqual(result.errors,[],format);
		assert.deepEqual(result.cards,[sourceCard],format);
		const md=m.importRows('',result.cards,false).text;
		assert.deepEqual(m.generate(m.parseWords('List.md',md),m.defaults).map(q=>q.text),['das Buch','die Bücher']);
	}
});
test('Eudic, Chinese CSV and Anki exports allow field mapping, phonetics, tags and explicit article fields',()=>{
	const e=m.parseSheet('book\t/bʊk/\t书\r\nchair\t/tʃeə/\t椅子','Auto','Auto','Eudic');
	const {cards}=m.mappedCards(e,'English');
	assert.deepEqual(cards[0].notes,['/bʊk/']);
	assert.deepEqual(cards[1].meanings,['椅子']);
	assert.equal(m.exportRows(cards,'Eudic word list').text,'book\r\nchair\r\n');
	const csv=m.parseSheet('单词,释义,语言,冠词,复数,标签\nBuch,书,de,das,Bücher,A1|Books\n,empty,en,,,');
	const parsed=m.mappedCards(csv,'english');
	assert.equal(parsed.cards[0].word,'das Buch');
	assert.equal(parsed.errors.length,1);
	const a=m.parseSheet('#separator:tab\n#html:true\n#tags column:3\n<b>book</b>\t书<br>本 [sound:b.mp3]\tReading::Level1');
	const anki=m.mappedCards(a,'en').cards[0];
	assert.deepEqual([anki.word,anki.tags,anki.meanings],['book',['Reading/Level1'],['书 本']]);
	const manual=m.parseSheet('one;two;three\nDefinition;Word;abc','Semicolon','Yes');
	manual.mapping={Word:1,Meaning:0,Tags:2};
	assert.equal(m.mappedCards(manual,'en').cards[0].word,'Word');
	assert.throws(()=>m.parseSheet('Word,Meaning\nbad,"unclosed'));
	assert.match(m.exportRows([{...sourceCard,word:'=SUM(A1)'}],'CSV').text,/'=SUM/);
});
test('Anki keeps special columns separate even when field names are blank or custom',()=>{
	const meta='#separator:tab\n#guid column:1\n#notetype column:2\n#deck column:3\n#tags column:6\n';
	for(const header of ['', '#columns:\t\t\tFront\tBack\t\n', '#columns:ID\tType\tBook\tQuestion\tResponse\tTags\n']){
		const s=m.parseSheet(meta+header+'123\tBasic\tSchool\tbook\t书\tSchool::A1');
		assert.deepEqual(s.mapping,{Word:3,Meaning:4,Tags:5});
		const [c]=m.mappedCards(s,'English').cards;
		assert.deepEqual([c.word,c.meanings,c.tags],['book',['书'],['School/A1']]);
	}
});
test('Word-only exports round trip without losing plain TXT entries named Word',()=>{
	const words=['Word','das Buch','one, two','a "quote"','#hello'];
	for(const format of ['CSV','TSV','Custom text','Anki text']){
		const {text}=m.exportRows(words.map(word=>({...sourceCard,word})),format,';',['Word']);
		assert.deepEqual(m.mappedCards(m.parseSheet(text),'en').cards.map(c=>c.word),words);
	}
	assert.deepEqual(m.parseSheet('Word\nbook\nchair').rows,[['Word'],['book'],['chair']]);
});
test('Duplicate decisions are language-specific and merging keeps audio IDs, sources and user notes',()=>{
	const a={word:'das Buch',language:'german',plural:'Bücher',example:'',meaning:'',note:'My note',tags:[],source:m.locate('das Buch','A.md','Buch')[0]};
	const id=crypto.randomUUID();const initial=m.addCard('Original',a,id);
	const extra={...sourceCard,language:'english'};
	const skipped=m.importRows(initial,[sourceCard,extra,extra],true);
	assert.equal(skipped.skipped,2);assert.equal(skipped.added,1);
	const merged=m.importRows(initial,[sourceCard],false);
	const row=m.parseBook(merged.text)[0];
	assert.equal(row.id,id);assert.equal(row.plural,'Bücher');assert.deepEqual(row.sources,[a.source]);
	assert.deepEqual(row.notes,['My note',...sourceCard.notes]);
	assert.equal(m.importRows(merged.text,[sourceCard],false).text,merged.text);
	const many=m.importRows('',Array.from({length:1000},(_,i)=>({...sourceCard,notes:[`memo ${i}`]})),false);
	assert.deepEqual([many.added,many.merged,many.skipped],[1,999,0]);
	const [combined]=m.parseBook(many.text);
	assert.equal(combined.notes.length,1000);
	assert.deepEqual(combined.tags,sourceCard.tags);
	assert.deepEqual(combined.meanings,sourceCard.meanings);
});
test('Batch edits target only selected rows and refuse duplicate or stale row IDs',()=>{
	const base=m.importRows('Article\r\nKeep this.',[sourceCard,{...sourceCard,word:'das Haus'}],false).text+'\r\nTail';
	const [first,second]=m.parseBook(base);const ids=new Set([first.row]);
	const op=edit=>m.batchEdit(base,ids,edit).text;
	const tags=m.parseBook(op({action:'Add tags',tags:['new']}));
	assert.ok(tags[0].tags.includes('new'));assert.deepEqual(tags[1],second);
	assert.equal(tags[0].id,first.id);
	assert.deepEqual(m.parseBook(op({action:'Remove tags',tags:['Library']}))[0].tags,['German/A1']);
	assert.equal(m.parseBook(op({action:'Set language',language:'english'}))[0].language,'english');
	assert.equal(m.parseBook(op({action:'Add note',note:'new | note'}))[0].notes.at(-1),'new | note');
	const replace={action:'Find and replace',field:'Word',find:'Buch',replace:'Auto'};
	assert.equal(m.parseBook(op(replace))[0].word,'das Auto');
	const handwritten=base.replace('A &#38; B','**an old note**');
	const replaced=m.batchEdit(handwritten,ids,{...replace,field:'Notes',find:'old',replace:'updated | new'});
	assert.ok(replaced.text.includes('**an updated &#124; new note**'));
	assert.throws(()=>op({...replace,replace:'Haus'}),/duplicate/);
	assert.throws(()=>m.batchEdit(base,new Set([0]),{action:'Delete'}),/selection/);
	const kept=op({action:'Delete'});
	assert.equal(kept,base.split('\r\n').filter((_,i)=>i!==first.row).join('\r\n'));
	assert.equal(m.parseBook(kept)[0].id,second.id);
});
