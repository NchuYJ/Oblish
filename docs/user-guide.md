# VocabLab 1.2 user guide

[中文使用手册](guide-zh.md) · [Installation](../README.md#installation) · [Release notes](../releases/1.2.0.md)

## Set up a first lookup

1. Use Obsidian 1.8.7 or later. For a manual update replace `main.js`, `manifest.json` and `styles.css` in your existing plugin folder. The internal ID remains `oblish` so existing installations retain their settings. Avoid enabling two copies.
2. In **Settings → VocabLab → Dictionaries**, add a local MDX dictionary or a web dictionary and enable **In use**. Set **Dictionary folder on this device** for each device. Use vault paths on mobile. See [offline dictionary setup](offline-dictionaries.md) for MDD resources and conversion.
3. Run **Open lookup view**. Select a language in **Lookup**, type a word, or select a phrase in a note and run **Look up selection**. In Reading view you can double-click a word if the option is enabled. **Look up clipboard text** is useful when switching from another app.
4. Choose **Save to word list**. Review the spelling, language, meaning, example and tags. Save to a named table in the current note or a separate vocabulary note. **Include note tags** copies the source note's tags to the entry at save time.

## Organize a book by chapter

Imagine a course with two notes, `Books/German/01 Station.md` and `Books/German/02 Hotel.md`.

1. Place the cursor under a passage in the first note. In the sidebar select **Word lists → New list at cursor**. Give the table a name such as *Station*. Enter `#travel/rail #course/week-1` under **List tags** and choose **Insert table**.
2. Open the second note and create *Hotel* with `#travel/hotel #course/week-1`. A note can contain multiple independent tables. The table name, path and line identify each destination.
3. Use **Add word** to enter *der Zug* in the first list. Set the language to German, enter *train* as its meaning and *Züge* as the plural. Tag this word `#review`. Save another word to the second table.
4. Choose **All word lists**, select the folder `Books/German`, leave **All notes** selected and choose `#travel`. Both lists contribute entries. Choosing `#review` shows only entries carrying that tag or inheriting it from their list. Type a word or meaning to narrow the results further.
5. Choose **Select all matches → Practice selected**. This includes matching words on other pages. Changing a filter clears the selection. Scanning another source in the practice view replaces the selected words.

### How tags and sources work

| Scope | Where to edit | Effect |
| --- | --- | --- |
| List | **List tags** in the sidebar or the new-list form | Every entry in that table matches the topic, including words added later. Clear the field and save to remove the list tags. |
| Word | **Edit word → Tags** or **Edit selected** | Only selected entries change. Use **Add tags** or **Remove tags** for bulk updates. |
| Note | Obsidian properties or inline note tags | Copy them when saving an entry with **Include note tags**. Later note changes do not rewrite saved words. |

Enter tags separated by spaces or commas. A leading `#` is optional. Use `/` for nested topics. Choosing a parent tag includes descendants. Folder filters include subfolders. **Vault root** selects notes directly in the root. The note picker follows the folder filter.

**All word lists** is a live view of VocabLab tables. It does not create a second vocabulary file. The same spelling in two tables produces two entries with distinct sources. **Open note** jumps to the selected row. When adding from this view, choose the destination table explicitly if several exist. A repeated word in the same language in that destination gains the additional information.

## Edit, undo and merge

Expand a word and choose **Edit word** in the sidebar or **Details → Edit word** in Reading view. Put each meaning or example on its own line. Expand **Examples, notes and plural** for additional fields. Save to update the source Markdown. If another editor changes the source, keep a copy of the draft, close it, then reopen the updated row.

For multiple entries, use **Edit selected** or **Delete selected**. Preview the changes and review **Affected notes**. VocabLab checks the snapshots before writing and attempts to roll back earlier writes if a save fails. **Undo** is available for the most recent eligible edit while the manager is open and all affected notes are unchanged. Keep backups for larger edits.

Use **Merge / append lists** for a permanent combined table. Select sources and destination, choose whether to merge new details or skip duplicates, and review **Preview merge** before confirming. A new note requires an unused path. **New list in existing note** appends another named table. File import and export are desktop actions. See [formats and mapping](../README.md#import).

## Reading layout and examples

**Word lists** settings control visible columns by language, density and font size. Note width, table position, text alignment, wrapping and preview lines affect Reading view. **Word popup content** and appearance are separate. Hiding a field leaves its Markdown intact.

Open **Vault examples** after a lookup to index Markdown on this device. Limit the scan to a book folder or exclude private notes. Select a source to return to the passage, or insert a cited quotation. Smart Media Notes transcripts can provide playback times. Imported chapters work as Markdown. Convert raw ebooks before indexing. **Clear cache** removes the local index and leaves notes untouched.

## Practice and review

| Goal | Starting point |
| --- | --- |
| One table | **Practice this table** in Reading view |
| Filtered words across notes | **All word lists → Select all matches → Practice selected** |
| An entire note or folder | **Topic dictation → Scan vocabulary**. Review scan results and enable **VocabLab lists only** to narrow recognition. |
| Resume a session | **Resume & history** on the device where you started |

Check prompts and audio before starting. Choose **Interactive** for typed answers, **Listen only** for an ungraded pass, **Listen & write on paper** for self-checking or **Markdown worksheet** for a saved exercise. For German, review articles and plurals. For English, enter the intended base form. Meanings remain available for review.

## Storage and troubleshooting

- **No list appears.** Use **Refresh** and inspect **Skipped notes**. Keep the `%%vocablab-reading%%` boundaries, `%%vl-wordlist:…%%` ID, `%%vl-list-tags:…%%` comment, column headers and `%%vl-audio:…%%` references intact. An ordinary Markdown table can work for **Topic dictation** without appearing in the VocabLab catalogue.
- **A change has not appeared.** Finish the active edit, close the management panel or stop recording. The sidebar delays refresh to protect drafts.
- **No offline audio.** Verify the dictionary folder on this device, the resource files and the selected language. A web dictionary or video provider needs network access.
- **Moving to mobile.** Sync Markdown and the required dictionaries and resources. File import and export stay on desktop. History, the sentence index and active sessions are device-local. Keep `.dictation-local/` and `voice.db` private. Read the [recording sync guidance](../README.md#storage-and-recordings) before enabling optional pronunciation sync.

## Development

`src/reading/format.ts` owns the Markdown format. `collection.ts` combines sources and filters, `manager.ts` controls the sidebar and `store.ts` checks and writes notes. `src/study/` handles prompts, audio and progress. `src/vaultExamplesIndex.ts` and `src/vaultCache.ts` maintain the local sentence index. Run `npm ci`, `npm test`, `npm run lint` and `npm run build`. The optional `npm run test:vault-benchmark` exercises the generated 10,000-note index.
