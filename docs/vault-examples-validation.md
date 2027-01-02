# Vault examples validation

Run `npm test`, `npm run lint`, `npm run build`. Run `npm run test:vault-benchmark` for the opt-in 10,000-note test.

The tests cover prose/markup cleaning, hidden metadata/comments, equations and code, navigation and vocabulary exclusion, block/page locations, transcript sentences crossing cues, legacy subtitle links, Chinese/English/German phrases, Unicode normalization, duplicate sentences, current-source ranking, lazy startup, repeated lookups without body reads, persistent resume, create/modify/rename/delete, include/exclude rules, pause/resume, concurrent source edits and storage failures. The IndexedDB adapter is exercised using fake-indexeddb. Runtime index code does not use Node APIs or another plugin's modules.

## Measured synthetic workload

Windows / Node test harness, 10,000 generated notes, 110,000 sentences, mixed English/German/Chinese, a numbered chapter heading and realistic repeated paragraph text. First pass reads 10,000 source bodies. Twenty repeated searches after indexing read zero additional source bodies; restoring from the cache also reads zero source bodies.

The final local run measured 9.71 seconds initial indexing, 4.70 seconds restore, 18.75 ms average repeated phrase lookup, and a 24.3 ms maximum 10 ms timer gap during initial indexing. Heap growth was about 167.9 MiB, including the synthetic vault, fake IndexedDB and index allocations; this is not an isolated production index-memory measurement. The benchmark prints fresh measurements on every run.

The workload runs against in-memory mock Vault files and fake IndexedDB, not real filesystem I/O or Obsidian on a phone. Device performance, storage quotas and UI timing will differ. No mobile UI, microphone or native Obsidian interaction is claimed as validated by these automated tests. Sync a small imported book and transcript to a target phone, expand Vault examples there, verify source links/media times, then test the intended library size before release.

## Sidebar browser checks

The lookup ItemView and Vault examples renderer were also bundled with a minimal synthetic Obsidian host and exercised in a real browser at 320, 390 and 720 CSS pixels, including a dark theme fixture. Thirty checks passed: no raw ebook UI, lazy indexing, one initial subscription, highlighted sentences, no horizontal pane overflow, stable summary font size across folding, reuse on reopening and cleanup on navigation/close. Four further checks passed for a self-authored three-entry MDX2 through the real mobile dictionary parser and a mock Vault adapter, including raw-file cache reuse. These fixtures do not load a native Obsidian app, real notes, large dictionaries or a physical phone.
