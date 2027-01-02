# Changelog

## 1.2.0 — January 2, 2027

- Tag whole word lists and filter by parent or child tags. Browse all VocabLab tables together by folder, note, language and keyword. Practice selected entries, add words to a chosen table, and edit or undo changes across source notes.

- Edit words directly in Reading view. The sidebar follows edits to its current note and keeps filters, selections and expanded entries.
- Configure popup fields independently of table columns. Adjust note table width, placement, alignment, wrapping and preview lines. Mixed-language rows share column widths.
- Default word tables to compact spacing, with configurable density and font size. Add named-list merge/append previews across notes, preserving source lists, Markdown and recording references. Limit word list file import/export to desktop.

- Save to any existing word table or create one at the editor cursor, including inside native SMN annotations. Add Insert word table at cursor, support multiple tables in parsing and editing, and restrict table practice to its own rows.
- Consolidate UI helpers and dictation algorithms, removing three source files overall and an unused voice interface.
- Add lazy, device-local Vault examples for Markdown and Smart Media Notes transcripts, with phrase highlighting, source navigation, media time links and cited insertion.
- Cache sentences and token postings in IndexedDB, reconcile file stamps on first use, and update through public Vault file events. Add folder/file includes and exclusions, progress, pause/resume, skipped-file details, rebuild and cache clearing.
- Use Vault Markdown exclusively for examples; remove raw EPUB indexing and its settings. Both plugins remain independently usable.
- Align the lookup sidebar with Smart Media Notes: a compact sticky header, understated buttons and consistent folding sections.
- Add configurable double-click lookup in Markdown Reading view, enabled by default, with source capture and editing/link/code exclusions.
- Exclude complete ordinary Markdown reading-note regions (`%%smn-note:start%%` / `%%smn-note:end%%`) and legacy Smart Media Notes callouts from source examples; invalidate existing sentence caches while preserving source line locations.

## [1.1.0] — 2026-12-31

### Reading and vocabulary

- Save a lookup to a separate Markdown word list, a table at the end of the source note, or both. **Insert into notes** remains a separate action.
- Keep multiple examples, tags, personal notes, voice notes and links to the original passages together. In Reading view, hover over or tap a saved word to read its meaning or play its pronunciation.
- Search DRM-free EPUBs in the vault for example sentences and insert a sentence with its book and chapter.
- Import word lists from Eudic, Youdao and Anki exports. Preview field mappings and duplicates, search and edit rows in bulk, undo the last eligible change and export selected entries.

### Dictation

- Scan Markdown notes and folders by topic and heading. Review recognized columns and skipped tables, or start with selected words from a single list.
- Practice interactively, listen without grading, self-check on paper or fill in a Markdown worksheet. Choose prompts by language, including English base forms and German articles and plurals.
- Record pronunciations and sentences. Preview audio availability and set the order for personal recordings, local dictionaries and offline system voices. Missing audio is excluded from scores.
- Resume sessions, review mistakes and compare question accuracy with whole-word accuracy. Search, filter, archive, restore or delete local sessions in batches.

### Dictionaries and settings

- Share relative dictionary names across devices, choose a local root on each device and check paths and mobile file limits.
- Expand a source to edit its settings. Reordering now preserves recent edits. Removing a source asks for confirmation and keeps dictionary files intact.

### Upgrading from 1.0.x

- Requires Obsidian 1.8.7 or later. The plugin ID remains `oblish`. Keep `data.json` and the attachments folder when updating.
- New saves use Markdown. To bring in existing entries, run **Import word list**, select `vocabulary.json` from the attachments folder and preview the field mapping. Keep the original file for older dictionary references.
- Personal recordings and practice progress are local by default. Optional pronunciation sync writes unencrypted batches for your sync tool. Voice notes remain local.

## [1.0.1] — 2026-12-26

- Published the review fixes for the initial release under a dedicated version tag. Retained the `oblish` plugin ID and the desktop YouGlish player.

## [1.0.0] — 2026-12-26

- First public release with local and web dictionary lookup, note definitions, vocabulary, dictation and optional YouGlish examples.

[1.1.0]: https://github.com/NchuYJ/Vocablab/compare/1.0.1...1.1.0
[1.0.1]: https://github.com/NchuYJ/Vocablab/compare/1.0.0...1.0.1
[1.0.0]: https://github.com/NchuYJ/Vocablab/releases/tag/1.0.0
