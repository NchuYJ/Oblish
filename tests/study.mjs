import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const bundle = await build({
	stdin: {
		contents:
			'export * from "./src/study/core";export * from "./src/study/voice";export * from "./src/study/session";export * from "./src/reading/format";export * from "./src/reading/transfer";export * from "./src/vocabulary";',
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
				b.onResolve(
					{
						filter: /^(obsidian|\.\.\/(?:dictionarySettings|localDictionary)|\.\.?\/attachmentPaths)$/,
					},
					(args) => ({ path: args.path, namespace: 'test' }),
				);
				b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
					contents:
						'export class Notice{}; export class TFile{}; export function sourceLocation(){};export function sourceMatches(){};export function lookupLocal(){};export function ensureAttachmentFolder(){};export function attachmentFile(){};export function attachmentPaths(){}',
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
	assert.match(both,/\[\[Words#Reading vocabulary/);
	const more=m.footer(both,undefined,undefined,{...a,example:'Wir gehen.'});
	assert.match(more,/\[\[Words#Reading vocabulary/);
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
