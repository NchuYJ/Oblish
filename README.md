# VocabLab for Obsidian

Look up a word while reading, save it with the sentence where you found it, then practice it by ear. VocabLab keeps your word lists in Markdown. It supports local MDX dictionaries, web dictionaries and optional YouGlish video examples.

**[Release 1.2.0](https://github.com/NchuYJ/Vocablab/releases/tag/1.2.0)** · [User guide](docs/user-guide.md) · [中文使用手册](docs/guide-zh.md) · [Changelog](CHANGELOG.md) · [Dictionary setup](#look-up-words) · [Import and export](#import-export-and-manage-word-lists) · [Dictation](#topic-dictation)

## Installation

Requires Obsidian 1.8.7 or later on desktop or mobile.

**Community plugins** — Open **Settings → Community plugins → Browse**, search for **VocabLab**, then select **Install** and **Enable**.

**Manual installation** — Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/NchuYJ/Vocablab/releases/latest). Copy these three files into `.obsidian/plugins/oblish/` in your vault. Reload Obsidian and enable **VocabLab**. The folder name matches the original plugin ID, `oblish`.

### Updating from 1.0.x

Keep your existing `data.json`, dictionary files and attachments folder. For a manual update, replace only the three release files. Disable duplicate development installations before enabling the release.

New vocabulary goes into Markdown. If you used the previous vocabulary book, back up `vocabulary.json` in your configured attachments folder. Run **Import word list**, choose a destination such as `Languages/Vocabulary.md`, and select the JSON file. Check the word, language and tag mappings and preview the import. The original file stays in place for legacy dictionary references. Linked definitions are not copied into the new list automatically.

## First practice

1. In **Settings → VocabLab → Dictionaries**, add a dictionary, select its name to configure it and check **In use**.
2. In a Markdown note, select a word and run **Look up selection**. Choose **Save to word list**, check the example sentence and save.
3. Open the word list in Reading view and select **Practice this table**. Choose **Listen only** to write on paper or **Interactive** to type your answers.
4. Select **Check audio & preview**. If a recording is missing, record your own pronunciation or choose an available offline voice.

## Reading vocabulary

1. Run **Open lookup view** and select a language beside **Lookup**. Changing it saves the default and repeats the current lookup if the query is unchanged. Select a word or phrase on one line of a Markdown note in editing or Reading view and run **Look up selection**. Looking up text alone leaves the note unchanged.
2. In **Settings → VocabLab → Word lists**, select **Add to separate word list** (default), **Table in source note** or **Save to both**. The save dialog lets you change this for each word. **Word list in current note** lists its tables by name and line. Choose one, or **New word list at cursor** / **New word list at end of note** and enter a name. With no table, creation is selected automatically; with multiple tables, choose explicitly unless the cursor is inside one. The cursor option also works inside an SMN annotation, with the note open in editing mode. **New word list in current note** switches directly from the separate-file destination to creation. Sidebar lookups retain the most recently active Markdown note without inventing a source passage. Selecting a sense in a local result pre-fills that definition. For a separate list, pick an existing note or type a path such as `Languages/Reading vocabulary.md`. Without an open Markdown note, choose a separate file.
3. Both tables use the same columns. Edit the word, definition, example, optional German plural, personal note and tags before saving. **Include note tags** copies tags from the source. Saving the same word in the same language adds new examples, notes and locations to its row. Click a location in Reading view to select the original passage.
4. In Reading view, select **Details → Edit word** to edit an entry directly in the note. Change the word, meaning or tags, or expand **Examples, notes and plural**. **Add note** opens the notes field at the end of your existing notes. Choose **Save changes** to update the Markdown. Each recording column has a **Record** action. Tap or hover over an underlined word to see its popup.
5. **Practice this table** loads only the displayed rows. Choose Word, Article, Plural or Example, then Listen only for ungraded paper practice. **Practice this reading note** also includes saved passages from separate lists. Meanings, personal notes, tags, links and voice memos are excluded from prompts.

Keep the table headers and `%%vocablab-reading%%` boundary comments intact. Each Voice notes cell has an invisible `%%vl-audio:…%%` identifier. Keep it when editing so recordings stay connected. Separate notes and article tables can be edited independently. Rows created together share a voice identifier. Existing recordings keep their original identifiers. Separate lists are indexed across articles. Article-only entries are highlighted in their own article. The configured attachment folder holds `voice.db`. Voice memos remain local even with pronunciation sync enabled. Markdown follows normal vault sync.

Place the cursor in a Markdown editor and select **Word lists → New list at cursor** in the sidebar. Enter a name and select **Insert table**. You can also run **New word list at cursor** or use the editor right-click menu to name and create an empty table before looking up words. Its title is ordinary **bold text**, keeping the document outline unchanged even inside an annotation. Rename it by editing that bold line. Each table has an invisible `%%vl-wordlist:…%%` ID, separate from its row/voice IDs. Keep this marker and the boundary comments when moving a complete table anywhere in the note. One note can contain several lists, including lists with the same name; their IDs remain independent. Older lists work without migration and receive an ID when selected for a save; their old heading title becomes bold at the same time. Run **Convert word list headings to plain titles** to update all list titles in the current note immediately, preserving document headings and table contents. Select the exact list in the **Word lists** tab before importing vocabulary. Saving to a selected position checks that the note has not changed while the dialog was open; reopen it to refresh the position if needed. Tables must be outside fenced code, properties and hidden comments. SMN annotations use native Markdown regions, so tables belong between their start/end markers.

**Double-click lookup in reading mode** is enabled by default under **Settings → Lookup**. Double-click a word in an ordinary Markdown Reading view to look it up with its source; links, controls, code and editing views keep their normal gestures. Disable the option to use selection commands only. Complete `%%smn-note:start%%` / `%%smn-note:end%%` regions and legacy `> [!smn-note]` callouts are excluded from original Vault examples, including notes written with community plugins. Unmarked personal notes remain searchable. The updated extraction rule invalidates older sentence caches.

### Reading and lookup settings

- **Lookup** sets the language for the next dictionary or video search. The player and web dictionary height is a percentage of the Obsidian window. Pane padding is measured in pixels.
- **Word lists** controls the visible columns for each language, spacing and font size in both the sidebar and Reading view. Hiding a column keeps the Markdown and linked recordings intact.
- **Table width in notes** uses 40–100% of the available reading area. **Table position** places a narrower table at the start, center or end. **Cell text alignment** aligns the text inside each column. These settings apply to Reading view. The Markdown editor uses Obsidian's own table layout.
- **Wrap text in notes** is on by default. **Preview lines per cell** ranges from 1 to 8 and defaults to 3. **Details** reveals the full content without changing column widths. With wrapping off, expand the row and scroll inside a long cell. Narrow tables stack fields vertically.
- **Word popup content** controls the popup independently of the table. The word stays visible. Meaning, pronunciation and voice notes are enabled by default. You can also show examples, notes, tags, source locations, language and plural.
- **Word popup appearance** sets the width, padding, font size and corner radius in pixels. Enter a six-digit hex color such as `#f5f5f5` or clear the field to follow the theme. On narrow screens the popup opens near the bottom.
- **Note definitions** sets the card width relative to the note and the text size relative to the editor. The size also applies to the collapsed title. Expanded definitions scroll inside the card at the configured maximum height.
- **History** controls the height of the history panel and the number of recent queries. Reducing the limit discards the oldest queries. **Restore defaults** resets the language, YouGlish preferences, view dimensions and history settings.
- **Attachments** shows the current vault folder. **Save folder** moves the plugin data and exports to the chosen location. Check the displayed path after saving.

## Import, export and manage word lists

Run **Open lookup view** and select **Word lists**. The **Manage words** action in Reading view and the **Manage word list**, **Import word list** and **Export word list** commands open the same sidebar. Use **Find a word list** to filter by name, list tag or path, then choose a table under **Vault word lists**. Use **Load by note path** to enter a Markdown path manually. Import and export are available on desktop. Mobile supports lookup, saving, list management and practice.

### All word lists

Choose **All word lists** to browse the vault's VocabLab tables together. Each entry shows the note path, table name and starting line. Identical words in different tables stay separate. Edits go directly to the source tables. **Add word** lets you choose the destination, including an empty table. Adding the same word in the same language to that table adds information to its existing row. **Single word list** returns to the individual table picker.

For example, choose the `Books/German` folder to include every chapter in its subfolders. Narrow the results to one note or leave **All notes** selected. Choose `#travel` to include `#travel/rail` and other child tags. Use **Select all matches → Practice selected** to practice the filtered entries across pages and notes.

Use **List tags** when creating a table or to edit an existing table's topics. Enter tags separated by spaces or commas, such as `#travel/rail #chapter-2`. Clear the field and save to remove them. VocabLab stores these tags once in a `%%vl-list-tags:…%%` comment inside the table markers. Each word matches both its own tags and its list's tags. Editing a list's tags leaves individual word tags, exported word fields and Obsidian note properties unchanged.

Each collapsed row shows the word, its first meaning and its language when those fields are enabled. Expand the word to see its other fields. **Look up** uses the word's language when supported. Return to **Word lists** to resume with the same filters and selection. **Open note** takes you to the original row.

The sidebar follows edits in the selected note or across the vault in **All word lists**. It refreshes after a short pause and keeps filters, selection and expanded rows for matching entries. If an editor, recording or management panel is open, close it to apply pending changes. If the note changed while you were editing a draft, copy any text you want to keep before cancelling and reopening the row. Use **Refresh** to rescan the full catalogue.

Under **Settings → VocabLab → Word lists**, choose **Default word list format** for each language. Enable **Pronunciation** or **Voice notes** to show the corresponding recording buttons. Select **Record**, **Stop recording**, then **Preview** and **Save recording** or **Discard**. Play saved clips in the same row. Collapsing the row stops recording and playback. **Word table spacing** defaults to **Compact**. Choose **Comfortable** for more space. **Word table font size** scales entries from 70% to 120% of the surrounding text.

### Merge or append lists

Select **Merge / append lists** to expand the controls below the toolbar. Choose each source by list name, note path and line. Use **Add source list** for more sources or **Remove** to exclude one.

- **Append to existing list** adds words to the destination table you choose. The destination can be another table in the same note. With one source and a destination, **Swap lists** reverses the direction.
- **Merge and save as new note** creates a Markdown file. Enter an unused vault path such as `Languages/Review/Merged.md` and a list name. Missing folders are created when you confirm.
- **New list in existing note** adds a named table at the end of the chosen note and keeps its existing text and tables.

Choose **Merge new details** or **Skip duplicates** for matching words in the same language. **Preview merge** shows counts and the destination. **Confirm merge** saves and opens that table. **Close** leaves the panel without saving. If a source or destination changes, review a fresh preview. Source tables are preserved. Copied entries keep their Markdown, source links and references to existing recordings. Relative links are updated when their targets can be resolved in the vault.

### Vault catalogue

The catalogue includes every named VocabLab table in the vault, including tables inside SMN annotations. It reuses information for unchanged closed files. Unreadable notes are listed under **Skipped notes** and counts are marked incomplete. Closing the manager cancels the scan. Dictionary lookup does not trigger a vault-wide list scan.

### Import

1. Choose a destination note or type a new path such as `Languages/Shopping.md`. A new note becomes a separate word list. Importing into an existing note updates its VocabLab table or appends one below the text.
2. Choose a file or paste text. Select **Read columns** and check the field assignments against the sample. For a plain list containing punctuation, set **File settings → Separator → Lines**. Set **First row is a header** manually when needed.
3. Check **Default language** for entries without a language. A German **Article** column can supply `der`, `die` or `das` before the word. Map **Plural** and **Example** for dictation. Pronunciation text goes into **Notes**.
4. Choose **Merge new details** or **Skip duplicates**. Matching ignores word case and uses the language. Merging adds distinct meanings, examples, notes and tags, keeps the first nonempty plural and preserves existing audio IDs and source links.
5. Select **Preview import**. Check the counts, sample and any skipped rows. Confirm the destination to write the changes.

| Source | Input to try | Export from VocabLab |
| --- | --- | --- |
| Eudic / 欧路词典 | TXT, CSV or XLSX. For a headerless three-column table, choose **Eudic** for word, phonetics and meaning. | **Eudic word list** writes one word per line. |
| Youdao / 有道词典 | Wordbook XML with `item` entries, or a delimited table | **Youdao XML** includes word, definition, tags and language. |
| Anki | Plain text notes. Check field order, tags and the HTML option. | **Anki text** defaults to Word, Meaning and Tags. |
| Other tools | CSV, TSV, TXT, XLSX, JSON arrays or JSON objects with a `words` array | CSV, TSV, JSON or a custom separator |

Import runs locally. The limits are 16 MiB, 50,000 data rows and 128 columns per import. XLSX reads `sheet1.xml` only. Text encoding options include UTF-8, UTF-16 and GB18030. For `.xls`, `.apkg` or proprietary databases, export a supported file from the original app first.

### Filter and edit

Search one or all lists by word, meaning, example, note, tag, list name or source path. Combine language and tag filters with keywords. Select rows individually or use **Select all matches** across pages. Changing a filter clears the selection. **Practice selected** starts dictation with those entries.

Expand a row and choose **Edit word**, or select one row and choose **Edit selected**. Change meanings and tags directly. Open **Examples, notes and plural** for the other fields. Use one line per meaning, example or note and separate tags with spaces. **Save changes** keeps the existing recording references and source links. **Cancel** discards the draft.

Select multiple rows for bulk changes, or use the **Action** menu when editing one selected row. Add or remove word tags, append a note, set the language or replace exact text in one field. **Delete selected** removes rows from their source tables and keeps recordings. Changing a word or language can affect pronunciation matches. Convert legacy cards to a VocabLab table before editing.

Preview bulk changes and check **Affected notes** before confirming. VocabLab checks each note against the preview before writing. If a note changed, refresh and preview again. If saving fails midway, VocabLab tries to restore the earlier edits and identifies any notes it could not restore. **Undo** restores the last edit while the manager is open and all affected notes remain unchanged.

### Export

**Export selected** uses the checked rows. With no rows selected, **Export matches** uses all filtered results. Save to the configured attachment folder or copy to the clipboard. CSV, TSV and custom text prefix potential spreadsheet formulas with an apostrophe. Choose JSON to preserve the text fields and tags without that prefix. Exports omit audio, source links and review history.

## Topic dictation

Run **VocabLab → Topic dictation**. Choose a Markdown note or folder, then **Scan vocabulary**. This reads the note or all Markdown notes in the folder and its subfolders. It leaves notes and word lists unchanged. The filename gives the topic and headings give sections. Open **Scan results** to see file paths, table line numbers, matched columns, word counts and reasons for skipping tables. **Which tables count?** includes a copyable template. **Check audio & preview → Preview prompts** shows the actual questions and audio sources.

By default the scanner accepts VocabLab lists and custom Markdown tables. The header and separator must have the same number of columns. It uses the first matching header from left to right, ignoring case. Accepted headers are `Word`, `单词`, `词汇`, `Deutsch`, `German`, `Wort`, `德语`, `德文`, `English`, `英语` and `英文`. Prose, fenced code, dictation reports and unrelated tables are skipped. In a custom table, the first occurrence of a word per section and language wins. Empty words and words over 200 characters are skipped.

Enable **VocabLab lists only** before scanning to require the standard columns in order (`Word`, `Meaning`, `Example`, `Notes`, `Voice notes`, `Tags`, `Source`, `Language`, `Plural`) or a legacy VocabLab format. This checks structure, so a hand-written copy of that format can also match. To practice specific entries, use **Practice this table** or **Practice selected** directly. Scanning again replaces that selection.

```markdown
## Library
| Word | Language | Base form | Article | Plural | Example |
| --- | --- | --- | --- | --- | --- |
| books | English | book | — | books | I read two books. |
| Buch | German | — | das | Bücher | Ich lese ein Buch. |
| lesen | German | — | — | — | Ich lese gern. |
```

**Language** accepts names or codes such as English, German, en and de. A row's language takes precedence over a language-specific word header (English, 英语, German, Deutsch, Wort or 德语). For a generic Word, 单词 or 词汇 column without a language, choose **Language for unmarked rows** after loading. This starts with German for compatibility. Each language remembers its own prompt selection on this device. Use **Reset** on a customized language to restore its defaults. Existing rounds retain their original questions.

- **English** starts with **Base form** only. Save the headword in the word list. In ordinary Markdown tables, **Base form** or **Lemma** overrides Word for English. VocabLab does not guess inflections.
- **German** starts with **Word**, **Article** and **Plural**. The example above produces `das Buch`, `die Bücher` and `lesen`. You can also put `das Buch` in the Word cell. Full plurals with or without die work. Missing forms are skipped.
- **Other languages** start with **Word**. Select **Example** separately for any language, or **Plural** when provided. Meaning is never read. An example can be a sentence or a number pointing to a numbered list under an Examples heading. Each sentence plays once per section and language. In custom tables, the optional **Dictation**, **Practice** or **听写** column excludes rows marked no, skip, false, 0, off, 否 or 跳过.

**Add to word list** is optional. Off keeps automatic progress and reports. Mistakes only or All practiced words appends entries to a Markdown word list when you finish, merging matching words in the same language. Skipped audio is excluded. Listen only has no mistakes to export.

- **Interactive** prompts for one answer at a time.
- **Listen only** plays each prompt with your repetition count and pauses. Write on paper. At the end, view the answer key or finish without grading. There is no score or mistake sync.
- **Listen & write on paper** adds a self-check at the end. Mark mistakes to save a score.
- **Markdown worksheet** creates a worksheet with playback controls and answer fields. Resume on the originating device under **Resume & history**.

### Manage practice history

Open **Resume & history** on the originating device. Search for a topic, word or date, filter by mode or status (including **With mistakes**) and sort by creation order. Select individual sessions or **Select all matches**. Changing filters clears the selection. **Archive** keeps sessions available under **Archived**. **Move to trash** keeps them in **Trash** until you restore or permanently delete them. **Restore** returns sessions to **History**.

**Delete permanently** requires confirmation in **Trash**. It removes the selected local sessions, answers and progress. Word lists, recordings, Markdown reports and worksheet files are kept. Interactive worksheets for deleted sessions will no longer work.

### Storage and recordings

Worksheets and reports are saved in **Dictation** under the configured attachments folder. **My recordings** is for pronunciation practice. The microphone is used after **Start recording**. Personal audio takes priority by default. Offline German voices depend on the device.

The attachments folder contains `voice.db` (newline-delimited JSON with embedded WAV data) and `.dictation-local/` (session snapshots). VocabLab adds Git ignore rules for these two paths to the folder's `.gitignore`. Git still tracks files that were already committed. Changing the attachment folder in VocabLab moves these files. Back them up with Obsidian closed. The database is read into memory on opening, so large recording collections can strain mobile devices.

**Pronunciation sync is off by default.** Before enabling it in **My recordings** on each device, verify that the vault repository is private and both local paths are untracked and ignored. Exclude them from other two-way sync tools as well. VocabLab writes pronunciation takes, including earlier versions, to unencrypted batches in `voice-sync/`. Obsidian Git transports those batches. Anyone with access to the repository can read them. Voice notes stay in the local database. Disabling sync or removing a batch cannot retract existing copies or erase Git history.

## Look up words

1. Open **Settings → VocabLab** and add a local MDX dictionary or a web dictionary. Check **In use** for each source you want to query.
2. Select a word or phrase in the editor, Reading view, or another selectable Obsidian view and run **vocablab: Look up selection**. You can also type or paste into the vocablab search field.
3. Use **Insert into notes** to insert a collapsible local dictionary entry or a web dictionary link at the original editor cursor. Without an active source editor, choose a note to append the result above its word list. This action works independently of **Save to word list**.

### One dictionary list across devices

In **Settings → VocabLab → Dictionaries**, set **Dictionary folder on this device** once. Use **Browse vault** or enter a path, then **Save folder**. The choice stays in local storage for this vault. **Reset** clears it. The fallback is `Dictionaries` in the vault, unless a compatible `desktopDictionaryFolder` was supplied when migrating a desktop setup. Mobile always ignores that desktop default.

- **Dictionary folder** stores just the shared relative name, such as `Oxford` or `Oxford/English.mdx`. Use `.` for all MDX files directly in the selected folder. Files in nested folders need their own entries.
- Example for `Oxford`: set `F:\Books` on one PC, `D:\My Dictionaries` on another, `/Users/me/Books` on macOS, or `Dictionaries` on mobile. Keep the `Oxford` subfolder under each. Sync the plugin settings, including `data.json`, to share the list. VocabLab does not transfer dictionary files.
- **Direct path** preserves old vault-relative and absolute paths. **Device paths** takes precedence for a single dictionary if its name or layout differs. These exceptions are saved in the shared settings under the chosen device profile. Use distinct profiles for different exceptions.
- On mobile, keep a local copy inside the vault. Use a vault-relative location such as `Dictionaries/Oxford`, without a leading slash, drive letter, `..`, or external URI. Use **Check paths** to see the resolved paths, missing files and oversized archives. This checks file metadata without loading the dictionary contents. Place companion MDD archives, stylesheets, and audio beside the MDX. Mobile loads each MDX or MDD into memory as needed, with a limit of 128 MiB per file. An oversized MDD affects its resources only. Standalone audio and smaller archives can still be used. If you use Git for notes, exclude local dictionary copies from Git before placing them in the vault if you do not intend to upload them.

For web dictionaries, paste an HTTPS search URL such as `https://www.verbformen.com/?w=Bahn`. vocablab substitutes the selected text in known query parameters. Use `{query}` for custom parameters or path segments. Each dictionary can use **Iframe**, **Obsidian tab (desktop)**, or **Browser (auto-open)**. The desktop tab uses Obsidian's **Web viewer** core plugin. On mobile, that mode offers an **Open dictionary in browser** link in the result card. Some sites prohibit iframe embedding.

In **Settings → VocabLab → Dictionaries**, select a dictionary name to edit its location, language, device options and **Default expansion**. Use **In use** to enable or disable a source. Choose **Search order** and use the arrows to move a dictionary or YouGlish. Grouping by language, type, format, status or device keeps the saved lookup order. **Remove** asks for confirmation and keeps dictionary files on disk.

Run **Reverse dictionary lookup** to search the selected text inside local definitions. New lookups and local reverse lookups use the saved order. **Automatic** expands a lone local result card or local cards in a reverse lookup. The **YouGlish** row controls the optional video card. On supported desktop clients, expand the card to play videos inside the lookup view. **Open in YouGlish** is available as a manual fallback, including on mobile.

In desktop Web viewer, select text and run **Look up selection**. To look up copied text from any app, click **Look up clipboard** in the search pane or run **vocablab: Look up clipboard text**. If clipboard access is unavailable, paste into the search field and press Enter. In an external browser that supports bookmarklets, run **vocablab: Copy browser lookup bookmarklet** once and paste the copied address into a bookmark's URL field. Select text on a webpage and click the bookmark to open the result in vocablab.

**Back** and **Forward** revisit results from the current view. **Lookup history** keeps the latest distinct queries on this device for the current vault. Set **Lookup history limit** to 10, 25, 50, 100, or 200 (the default). Lowering it removes the oldest entries. Search within the history, filter by language, delete individual records, or clear all history. Select rows, enter a Markdown list path and optional tags, then click **Save to word list**.

## Vault examples

Look up a word or phrase and expand **Vault examples**. The first expansion builds a device-local index of ordinary vault Markdown through Obsidian's public Vault API. Later lookups query the index; file events update changed notes. There is no disk-wide scan, external service or upload for examples.

**Settings → VocabLab → Vault examples** supports individual files and folders in include/exclude lists. An empty include list covers all normal vault Markdown. Unknown languages remain searchable; the optional result filter accepts language codes such as `en`, `de`, `zh`. Metadata, comments, navigation, formulas, program code blocks and VocabLab word lists are excluded. Set `vocablab-exclude: true` in a note's frontmatter to exclude it. Ordinary prose, lists, quotes and image captions are included.

Smart Media Notes imports are searchable immediately after indexing. Imported block IDs link directly to paragraphs. Ordinary notes use heading, line and sentence context without modifying the note. `smn-transcript` is handled separately: spoken text spans cue boundaries, source configuration and timestamps are omitted from examples, and results can reopen the corresponding media time when Smart Media Notes is enabled. Existing transcript links are also supported.

Results highlight the phrase, prioritize the current note and related imported material, and merge identical sentences with their sources. Click a source to open it or **Insert into note** to add a quoted sentence with a citation. Keep the destination note in editing mode for insertion. Up to 30 distinct examples and 20 locations per sentence are shown.

Progress and partial results are explicit. **Pause indexing**, **Refresh / resume**, skipped-file details, **Rebuild index** and **Clear cache** are available. Device storage errors are reported; current in-memory results still work. Cache is held in per-vault IndexedDB on each device and is not written into or synced with the vault. Mobile builds its own cache after syncing Markdown; it does not need the original ebook or a converter.

To bound mobile memory, the current limits are 2 MiB per note, 64 KiB per source line, 25,000 sentences per note, 250,000 sentences total and 32 million indexed text characters. Skipped notes and limits appear in the result details. Narrow the include folders or split large imported chapters as needed. See [validation and benchmark notes](docs/vault-examples-validation.md).

Examples now use Vault Markdown only. Import EPUB books with Smart Media Notes, or convert PDFs to Markdown externally, then include those notes in this index. VocabLab no longer opens or indexes raw EPUB files. Existing source books are left in place; old EPUB settings and caches are no longer used.

For desktop dictionary conversion and mobile offline setup, see [offline dictionaries](docs/offline-dictionaries.md).

## Notes and existing installations

Run **Open vocabulary book** for the most recently saved list. Use **Vocabulary dictation** from a list to practice its entries, or **Topic dictation** to scan other Markdown files.

Note cards store a reference ID and load the definition, CSS, and audio from the dictionary configured on the current device. Under **Settings → VocabLab**, adjust note definition width, maximum expanded height, font size, and padding. Width, font scaling, and padding apply in both card states. Long definitions scroll within the expanded height limit. Existing snapshot-based cards still render. Reference counts update on note edits and deletions. The recovery index lets VocabLab restore reference IDs after undoing an edit or restoring a note.

Under **Settings → VocabLab → Attachments**, enter a folder path relative to the vault root and click **Save folder**. New installations use `attachments/` by default. Existing folder selections are kept, and installations with data in `YouGlish attachments/` and no saved folder selection continue to use that folder. VocabLab moves the vocabulary, reference indexes, and its exports without replacing existing destination files. Older notes that reference snapshots by path still read them from the original folder. When syncing, keep the configured attachments folder and any legacy snapshots with your notes. Configure each device's dictionary paths separately.

## Data and network access

VocabLab reads local dictionaries on the device. Desktop can read explicitly configured files outside the vault. Mobile uses files inside the vault. Lookup history is device-local. Markdown word lists, reports, worksheets, attachments and settings may be shared by your vault sync tools. Review [recording storage and sync](#storage-and-recordings) before sharing a vault.

Configured web dictionaries receive the query when opened. The desktop YouGlish widget runs in a cookie-isolated iframe served from a local loopback address. Opening the player or browser link sends the query to YouGlish and may load YouTube content. Disable unwanted sources in **Settings → VocabLab → Dictionaries**.

## Development

```sh
npm ci
npm test
npm run lint
npm run build
```

`npm run dev` watches the TypeScript sources. `npm run build` type-checks and bundles the plugin. See the [license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).

Source layout follows the feature being changed: `reading/` owns Markdown word lists and their import/export; `study/` owns practice, history and recordings; `vaultExamples*`, `vaultText.ts` and `vaultCache.ts` own vault example search. Shared UI helpers live in `ui.ts`, and the shared dictation comparison and ordering algorithms live in `study/algorithms.ts`. Keep dictionary parsing, device file access and presentation separate because desktop and mobile use different file adapters. `mobileMdictScanner.ts` is also injected into js-mdict by `esbuild.mobile-mdict.mjs`; it is required even where static references appear sparse.
