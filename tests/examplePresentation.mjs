import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const notices = [];
globalThis.__exampleNotices = notices;
const bundle = await build({
  stdin: { contents: 'export * from "./src/examplePresentation";export { MarkdownView } from "obsidian";', resolveDir: process.cwd() },
  platform: 'node', format: 'esm', bundle: true, write: false,
  plugins: [{ name: 'host', setup(b) {
    b.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'host' }));
    b.onLoad({ filter: /.*/, namespace: 'host' }, () => ({ contents: 'export class MarkdownView {} export class Notice { constructor(message) { globalThis.__exampleNotices.push(message); } }' }));
  } }],
});
// eslint-disable-next-line no-unsanitized/method -- Fixed local project modules bundled above.
const m = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

test('Example insertion targets the requested source editor and refuses ambiguous or stale editors', () => {
  const writes = [], cursor = { line: 2, ch: 3 };
  const note = path => Object.assign(new m.MarkdownView(), {
    file: { path }, getMode: () => 'source', editor: { getCursor: () => cursor, replaceRange: (text, at) => writes.push({ path, text, at }) },
  });
  const a = note('A.md'), b = note('B.md');
  let views = [a, b];
  const app = { workspace: { getLeavesOfType: () => views.map(view => ({ view })) } };
  const citation = path => `[[Source#^passage|${path}]]`;
  m.insertExampleQuote(app, 'text', citation);
  m.insertExampleQuote(app, 'text', citation, () => undefined);
  assert.equal(writes.length, 0); assert.equal(notices.length, 2);
  m.insertExampleQuote(app, '**idea**\n<script>', citation, () => b.editor);
  assert.deepEqual(writes, [{ path: 'B.md', text: '\n\n> \\*\\*idea\\*\\*\n> \\<script\\>\n>\n> — [[Source#^passage|B.md]]\n\n', at: cursor }]);
  views = [a];
  m.insertExampleQuote(app, 'single', citation);
  assert.equal(writes.at(-1).path, 'A.md');
  a.getMode = () => 'preview';
  m.insertExampleQuote(app, 'hidden editor', citation, () => a.editor);
  assert.equal(writes.length, 2);
});

test('Highlighting emits text and mark nodes for each occurrence without interpreting HTML', () => {
  const parts = [];
  const host = { appendText: text => parts.push(['text', text]), createEl: (tag, { text }) => parts.push([tag, text]) };
  m.renderHighlightedText(host, '<b>idea</b> idea.', [[3, 7], [12, 16]]);
  assert.deepEqual(parts, [['text', '<b>'], ['mark', 'idea'], ['text', '</b> '], ['mark', 'idea'], ['text', '.']]);
});
