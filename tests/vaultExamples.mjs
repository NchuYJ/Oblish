import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'yaml';
import { indexedDB } from 'fake-indexeddb';

globalThis.window = globalThis;
globalThis.indexedDB = indexedDB;
const bundle = await build({
  stdin: { contents: `export * from './src/vaultText';export * from './src/vaultExamplesIndex';export * from './src/vaultCache';export * from './src/textIndex';export * from './src/reading/doubleClick';export { TFile } from 'obsidian';`, resolveDir: process.cwd() },
  platform: 'node', format: 'esm', bundle: true, write: false,
  plugins: [{ name: 'obsidian-host', setup(b) {
    b.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'host' }));
    b.onLoad({ filter: /.*/, namespace: 'host' }, () => ({ contents: `export const parseYaml = globalThis.__vaultYaml; export class TFile { constructor(path) {this.path=path;this.basename=path.split('/').pop().replace(/\\.md$/,'');this.extension='md';this.stat={mtime:1,size:0};} }` }));
  } }],
});
globalThis.__vaultYaml = parse;
// eslint-disable-next-line no-unsanitized/method -- Fixed test bundle; no downloaded or user scripts execute.
const m = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
delete globalThis.__vaultYaml;

function vaultFixture(input = {}) {
  const files = new Map(), texts = new Map(), events = new Map();
  let reads = 0, enumerations = 0;
  const emit = (event, ...args) => { for (const callback of events.get(event) || []) callback(...args); };
  const add = (path, text, notify = false) => {
    const file = new m.TFile(path); file.stat.size = Buffer.byteLength(text);
    files.set(path, file); texts.set(path, text); if (notify) emit('create', file); return file;
  };
  for (const [path, text] of Object.entries(input)) add(path, text);
  const local = new Map();
  const vault = {
    getMarkdownFiles() { enumerations++; return [...files.values()]; },
    getAbstractFileByPath(path) { return files.get(path); },
    async cachedRead(file) { reads++; return texts.get(file.path); },
    on(event, callback) { const listeners = events.get(event) || []; listeners.push(callback); events.set(event, listeners); return { event, callback }; },
  };
  const app = { vault, loadLocalStorage: key => local.get(key), saveLocalStorage: (key, value) => local.set(key, value) };
  const cleanups = [];
  const plugin = { registerEvent() {}, register(cleanup) { cleanups.push(cleanup); } };
  return {
    app, plugin, files, texts, add, emit, get reads() { return reads; }, get enumerations() { return enumerations; },
    modify(path, text) { const file = files.get(path); texts.set(path, text); file.stat = { mtime: file.stat.mtime + 1, size: Buffer.byteLength(text) }; emit('modify', file); },
    rename(path, target) { const file = files.get(path); file.path = target; files.delete(path); files.set(target, file); texts.set(target, texts.get(path)); texts.delete(path); emit('rename', file, path); },
    delete(path) { const file = files.get(path); files.delete(path); texts.delete(path); emit('delete', file); },
    close() { cleanups.forEach(fn => fn()); },
  };
}
function memoryCache() {
  const data = new Map();
  return { data, async get(paths) { return new Map(paths.filter(path => data.has(path)).map(path => [path, structuredClone(data.get(path))])); }, async put(values) { for (const [path, value] of values) data.set(path, structuredClone(value)); }, async prune(paths) { for (const path of data.keys()) if (!paths.has(path)) data.delete(path); }, async clear() { data.clear(); }, close() {} };
}
function indexFor(fixture, cache = memoryCache(), options = () => ({ include: [], exclude: [] })) {
  const index = new m.VaultExamplesIndex(fixture.app, options, cache); index.watch(fixture.plugin); return index;
}

test('Shared sentence segmentation preserves multilingual sentences and has a fallback without Intl.Segmenter', () => {
  for (const [text, locale, expected] of [['First idea. Next idea!', 'en', ['First idea.', 'Next idea!']], ['Eine Idee. Noch eine!', 'de', ['Eine Idee.', 'Noch eine!']], ['第一句。第二句！', 'zh', ['第一句。', '第二句！']]]) {
    assert.deepEqual(m.sentences(text, locale).map(part => part.text), expected);
  }
  const original = Intl.Segmenter;
  try {
    Intl.Segmenter = undefined;
    assert.deepEqual(m.sentences('第一句。 Next idea!'), [{ text: '第一句。', offset: 0 }, { text: 'Next idea!', offset: 4 }]);
    assert.deepEqual(m.words('Eine gute Idee.', 'de').map(word => word.value), ['eine', 'gute', 'idee']);
  } finally { Intl.Segmenter = original; }
});

test('Markdown includes prose, lists, quotes and captions, excludes metadata, formulas, comments, code and vocabulary', () => {
  const raw = ['---', 'title: Reading', 'language: de', 'smn-document-id: book-id', '---', '# Chapter', '', 'A **useful** [sentence](https://example.com).', '', '> Eine gute Idee.', '', '- Useful list text.', '', '![Useful caption](image.png)', '', '%% hidden sentence %%', '<!-- hidden HTML -->', '$$hidden formula$$', '```js', 'hidden code', '```', '', '    hidden indented code', '', '%%vocablab-reading%%', '| Word | Meaning |', '| useful | loop |', '%%/vocablab-reading%%', '', '%%vl-card id english%%', 'hidden card', '%%/vl-card%%', '', '| Word | Meaning | Example |', '| ---- | ------- | ------- |', '| hidden | list | loop |'].join('\n');
  const note = m.extractVaultText(raw, 'Fallback');
  assert.equal(note.title, 'Reading'); assert.equal(note.language, 'de'); assert.equal(note.document, 'book-id');
  const text = note.sentences.map(item => item.text).join(' ');
  for (const value of ['A useful sentence.', 'Eine gute Idee.', 'Useful list text.', 'Useful caption']) assert.ok(text.includes(value), value);
  assert.doesNotMatch(text, /hidden|language:|Word|loop|book-id|https:/);
  assert.equal(note.sentences[0].heading, 'Chapter');
  assert.equal(note.sentences[0].line, raw.split('\n').indexOf('A **useful** [sentence](https://example.com).'));
  assert.ok(m.extractVaultText('---\nsmn-role: index\n---\nContents text.', 'Index').skipped);
  assert.ok(m.extractVaultText('---\nvocablab-exclude: true\n---\nPrivate text.', 'Index').skipped);
});
test('Imported blocks and publisher pages retain locations without indexing navigation', () => {
  const note = m.extractVaultText('---\nsmn-role: body\nsmn-source: Books/original.epub\n---\n%%smn-navigation%%\n[Next](next.md)\n%%/smn-navigation%%\n# Chapter\n\n%%smn-page:12%%\n\nFirst useful sentence. Second useful sentence.\n\n^smn-paragraph\n\n%%smn-page:13%%\n\nAnother useful sentence.\n', 'Book');
  assert.equal(note.sentences.length, 3);
  assert.deepEqual(note.sentences.slice(0, 2).map(s => [s.block, s.page]), [['smn-paragraph', '12'], ['smn-paragraph', '12']]);
  assert.equal(note.sentences[2].page, '13'); assert.equal(note.source, 'Books/original.epub');
  assert.doesNotMatch(note.sentences.map(s => s.text).join(' '), /Next|smn-page/);
});
test('Wrapped list items keep continuation text while isolated indented code stays excluded', () => {
  const note = m.extractVaultText('- A useful\n    wrapped sentence.\n- Another useful\n  continuation.\n\n    hiddenCode();\n', 'Lists');
  assert.deepEqual(note.sentences.map(item => item.text), ['A useful wrapped sentence.', 'Another useful continuation.']);
});
test('Reading annotations do not pollute original examples and preserve following source coordinates', () => {
  const raw = ['Original sentence. ^first', '', '> [!smn-note] Reading note', '> **Passage:** Original sentence.', '>', '> My interpretation.', '> - My detail.', '', '> [!quote] Keep ordinary quotes', '> A quoted source sentence.', '', 'Next original sentence. ^second'].join('\n');
  const result = m.extractVaultText(raw, 'Book');
  const text = result.sentences.map(sentence => sentence.text).join(' ');
  assert.doesNotMatch(text, /interpretation|My detail|Passage|Reading note/);
  assert.equal(result.sentences.filter(sentence => sentence.text === 'Original sentence.').length, 1);
  assert.match(text, /quoted source sentence/);
  const next = result.sentences.find(sentence => sentence.text === 'Next original sentence.');
  assert.equal(next.block, 'second'); assert.equal(next.line, 11);
});
test('Ordinary Markdown note regions, including transcripts and voice references, stay out of original examples', () => {
  const raw = ['# Source chapter', '', 'Original useful sentence. ^one', '', '%%smn-note:start%%', '', '# My note heading', '', 'My useful interpretation.', '', '```smn-transcript', 'source: media.mp4', '[00:01] My useful audio text.', '```', '', '%%smn-note:end%%', '', 'Following useful sentence. ^two'].join('\n');
  const result = m.extractVaultText(raw, 'Book');
  assert.deepEqual(result.sentences.map(s => s.text), ['Original useful sentence.', 'Following useful sentence.']);
  assert.equal(result.sentences[1].line, 17); assert.equal(result.sentences[1].heading, 'Source chapter'); assert.equal(result.sentences[1].block, 'two');
  const unfinished = m.extractVaultText('%%smn-note:start%%\nAn original must remain visible.', 'Book');
  assert.match(unfinished.sentences.map(s => s.text).join(' '), /remain visible/);
  const ordinary = m.extractVaultText('My ordinary useful personal note.', 'Note');
  assert.equal(ordinary.sentences.length, 1, 'unmarked personal notes remain eligible');
});
test('Double-click lookup requires an enabled reading view, a word selection and a noninteractive target', () => {
  const node = {}, outside = {};
  let reading = true, blocked = false, word = 'Wörter', focusNode = node;
  const element = { closest: () => reading ? {} : null, contains: value => value === node,
    ownerDocument: { getSelection: () => ({ anchorNode: node, focusNode, toString: () => word }) } };
  const event = { button: 0, target: { closest: () => blocked ? {} : null } };
  assert.equal(m.readingDoubleClickQuery(element, event, true), 'Wörter');
  assert.equal(m.readingDoubleClickQuery(element, event, false), undefined);
  assert.equal(m.readingDoubleClickQuery(element, { ...event, ctrlKey: true }, true), undefined);
  assert.equal(m.readingDoubleClickQuery(element, { ...event, button: 2 }, true), undefined);
  reading = false; assert.equal(m.readingDoubleClickQuery(element, event, true), undefined); reading = true;
  blocked = true; assert.equal(m.readingDoubleClickQuery(element, event, true), undefined); blocked = false;
  focusNode = outside; assert.equal(m.readingDoubleClickQuery(element, event, true), undefined); focusNode = node;
  word = 'a phrase'; assert.equal(m.readingDoubleClickQuery(element, event, true), undefined);
  word = ''; assert.equal(m.readingDoubleClickQuery(element, event, true), undefined);
  word = '精读'; assert.equal(m.readingDoubleClickQuery(element, event, true), '精读');
});
test('Transcript sentences span cues with correct start time; legacy links preserve per-sentence time', () => {
  const raw = '```smn-transcript\nsource: "Videos/lesson.mp4"\ntitle: "Lesson"\n\n[00:01.250 --> 00:04.000] A useful\n[00:04.500 --> 00:08.000] sentence. Another\n[00:08.000 --> 00:10.000] example.\n\n[00:11.000] 中文\n[00:12.000] 例句。\n```';
  const note = m.extractVaultText(raw, 'Lesson');
  assert.equal(note.sentences[0].text, 'A useful sentence.');
  assert.equal(note.sentences[0].time, 1.25); assert.equal(note.sentences[0].media, 'Videos/lesson.mp4');
  assert.equal(note.sentences[1].time, 4.5); assert.equal(note.sentences[2].text, '中文例句。');
  const legacy = m.extractVaultText('[First sentence\\.](obsidian://smart-media-notes?source=video.mp4&time=2) [Next sentence\\.](obsidian://smart-media-notes?source=video.mp4&time=5)', 'Legacy');
  assert.deepEqual(legacy.sentences.map(s => [s.text, s.time]), [['First sentence.', 2], ['Next sentence.', 5]]);
});
test('Phrase matching uses word boundaries and works with Chinese, German, Unicode widths and quotes', () => {
  for (const [text, query, expected] of [['A useful phrase.', 'useful phrase', true], ['usefulness', 'useful', false], ['中文例句。', '文例', true], ['Eine schöne Straße.', 'SCHÖNE STRAßE', true], ['An author’s ＢＯＯＫ.', "author's book", true]]) {
    const ranges = m.phraseRanges(text, m.words(query).map(w => w.value)); assert.equal(ranges.length > 0, expected, query);
  }
});
test('Index is lazy; repeated queries read no bodies or directory listings, deduplicate, and rank current material', async () => {
  const fixture = vaultFixture({ 'Other.md': 'A useful sentence.', 'Books/One.md': '---\nsmn-document-id: same\n---\nA useful sentence.\n\nCurrent useful text.', 'Books/Two.md': '---\nsmn-document-id: same\n---\nRelated useful text.', 'Chinese.md': '中文例句。' });
  const index = indexFor(fixture);
  assert.equal(fixture.reads, 0); assert.equal(fixture.enumerations, 0);
  await index.ensure(); assert.equal(index.status.complete, true);
  const reads = fixture.reads, enumerations = fixture.enumerations;
  const results = index.search('useful', 'Books/One.md');
  assert.equal(results[0].sources[0].path, 'Books/One.md');
  assert.equal(results[0].sources.length, 2); assert.equal(index.search('文例').length, 1);
  for (let i = 0; i < 10; i++) { await index.ensure(); index.search('useful sentence'); }
  assert.equal(fixture.reads, reads); assert.equal(fixture.enumerations, enumerations); fixture.close();
});
test('Persistence restarts from per-file stamps, then incrementally updates create/modify/rename/delete', async () => {
  const fixture = vaultFixture({ 'One.md': 'Original example.', 'Two.md': 'Another example.' });
  const cache = memoryCache(), initial = indexFor(fixture, cache); await initial.ensure(); initial.close();
  const reads = fixture.reads;
  const index = indexFor(fixture, cache); await index.ensure(); assert.equal(fixture.reads, reads);
  fixture.modify('One.md', 'Changed sentence.'); await index.ensure(); assert.equal(fixture.reads, reads + 1);
  assert.equal(fixture.enumerations, 2, 'editing a note must not enumerate the vault again');
  assert.equal(index.search('Original').length, 0); assert.equal(index.search('Changed').length, 1);
  fixture.rename('One.md', 'Folder/Moved.md'); await index.ensure();
  assert.equal(index.search('Changed')[0].sources[0].path, 'Folder/Moved.md');
  fixture.delete('Two.md'); await index.ensure(); assert.equal(index.search('Another').length, 0);
  fixture.add('New.md', 'New example.', true); await index.ensure(); assert.equal(index.search('New').length, 1);
  assert.equal(cache.data.has('One.md'), false); fixture.close();
});
test('Cancel/resume, folder scope, unknown language and storage failures show partial/issue state', async () => {
  const input = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`Books/${i}.md`, 'A useful sentence.']));
  const fixture = vaultFixture({ ...input, 'Private/skip.md': 'Private useful sentence.' });
  let options = { include: ['Books'], exclude: ['Books/1.md'] };
  const index = indexFor(fixture, memoryCache(), () => options);
  const unsubscribe = index.subscribe(() => { if (index.status.running && index.status.done >= 8) index.cancel(); });
  await index.ensure(); assert.equal(index.status.complete, false); assert.ok(index.status.done < index.status.total);
  unsubscribe(); await index.ensure(); assert.equal(index.status.complete, true);
  assert.equal(index.status.indexed, 89); assert.equal(index.search('useful', '', 'en').length, 1);
  options = { include: [], exclude: ['Books'] }; index.settingsChanged(); await index.ensure();
  assert.equal(index.search('useful')[0].sources[0].path, 'Private/skip.md');
  fixture.close();
  const broken = vaultFixture({ 'Good.md': 'A usable sentence.', 'Large.md': 'not read' });
  broken.files.get('Large.md').stat.size = 3 * 1024 * 1024;
  const cache = memoryCache(); cache.put = async () => { throw new Error('Storage quota exceeded'); };
  const fallback = indexFor(broken, cache); await fallback.ensure();
  assert.equal(fallback.search('usable').length, 1); assert.match(fallback.status.cacheWarning, /quota/); assert.ok(fallback.status.skipped.has('Large.md')); broken.close();
});
test('A file changed during cachedRead cannot leave a stale searchable sentence', async () => {
  const fixture = vaultFixture({ 'One.md': 'Old sentence.' });
  const read = fixture.app.vault.cachedRead;
  let first = true;
  fixture.app.vault.cachedRead = async file => { const text = await read(file); if (first) { first = false; fixture.modify(file.path, 'New sentence.'); } return text; };
  const index = indexFor(fixture); await index.ensure(); assert.equal(index.search('Old').length, 0); assert.equal(index.status.complete, false);
  await index.ensure(); assert.equal(index.search('New').length, 1); fixture.close();
});
test('Same-size, same-mtime changes invalidate cache, and files created during the first pass are indexed', async () => {
  const fixture = vaultFixture({ 'One.md': 'Old sentence.' });
  const cache = memoryCache(), index = indexFor(fixture, cache);
  await index.ensure();
  fixture.texts.set('One.md', 'New sentence.'); fixture.emit('modify', fixture.files.get('One.md'));
  await index.ensure(); assert.equal(index.search('Old').length, 0); assert.equal(index.search('New').length, 1);
  fixture.close();
  const growing = vaultFixture({ 'First.md': 'First sentence.' });
  const read = growing.app.vault.cachedRead;
  let added = false;
  growing.app.vault.cachedRead = async file => { if (!added) { added = true; growing.add('Later.md', 'Later sentence.', true); } return read(file); };
  const dynamic = indexFor(growing); await dynamic.ensure(); assert.equal(dynamic.status.complete, false);
  await dynamic.ensure(); assert.equal(dynamic.search('Later').length, 1); assert.equal(dynamic.status.complete, true);
  growing.close();
});
test('Real IndexedDB adapter roundtrips, prunes and clears only this vault/device database', async () => {
  const first = new m.VaultCache('test-first-' + crypto.randomUUID()), second = new m.VaultCache('test-second-' + crypto.randomUUID());
  const record = { stamp: '1:1:1', note: m.extractVaultText('A cached sentence.', 'Cache') };
  await first.put(new Map([['One.md', record], ['Two.md', record]]));
  await second.put(new Map([['Two.md', record]]));
  assert.deepEqual((await first.get(['One.md'])).get('One.md'), record);
  await first.prune(new Set(['One.md'])); assert.equal((await first.get(['Two.md'])).size, 0);
  await first.clear(); assert.equal((await first.get(['One.md'])).size, 0); assert.equal((await second.get(['Two.md'])).size, 1);
  first.close(); second.close();
});

test('10,000-note performance: responsive build, persistent resume and no body reads on repeat lookup', { skip: !process.argv.includes('--benchmark') }, async t => {
  const fixture = vaultFixture(Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`Books/Note ${i}.md`, `---\nsmn-document-id: book-${Math.floor(i / 20)}\n---\n# Chapter ${i}\n\nA useful example about reading material ${i}.\n\nEine schöne deutsche Beispielsatz.\n\n这是一段中文例句。\n\n${'This paragraph adds realistic reading material to the note. '.repeat(8)}`])));
  const cacheId = 'benchmark-' + crypto.randomUUID();
  const cache = new m.VaultCache(cacheId), index = indexFor(fixture, cache);
  const before = process.memoryUsage().heapUsed, started = performance.now();
  let ticks = 0, maxGap = 0, previous = performance.now();
  const timer = setInterval(() => { const now = performance.now(); maxGap = Math.max(maxGap, now - previous); previous = now; ticks++; }, 10);
  await index.ensure(); clearInterval(timer);
  const buildMs = performance.now() - started, reads = fixture.reads;
  const queryStart = performance.now();
  for (let i = 0; i < 20; i++) { await index.ensure(); index.search('useful example', 'Books/Note 200.md'); }
  const queryMs = (performance.now() - queryStart) / 20;
  assert.equal(fixture.reads, reads); assert.equal(index.status.indexed, 10_000); assert.ok(ticks > 20);
  const heapMiB = (process.memoryUsage().heapUsed - before) / (1024 * 1024);
  index.close();
  const reopenedCache = new m.VaultCache(cacheId);
  const restored = indexFor(fixture, reopenedCache), restart = performance.now();
  // A fresh adapter simulates opening the same IndexedDB on restart.
  await restored.ensure(); assert.equal(fixture.reads, reads);
  t.diagnostic(JSON.stringify({ notes: 10_000, sentences: restored.status.sentences, buildMs: Math.round(buildMs), meanQueryMs: Number(queryMs.toFixed(2)), heapGrowthMiB: Number(heapMiB.toFixed(1)), maxTimerGapMs: Number(maxGap.toFixed(1)), restartMs: Math.round(performance.now() - restart), bodyReads: reads, extraQueryBodyReads: fixture.reads - reads }));
  await reopenedCache.clear(); fixture.close();
});
