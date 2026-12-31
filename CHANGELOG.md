# Changelog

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
