# vocablab

vocablab brings dictionary lookup, vocabulary, and dictation into Obsidian. YouGlish is an optional source for video examples.

## Install from GitHub

1. Download `main.js`, `manifest.json`, and `styles.css` from the [vocablab releases](https://github.com/NchuYJ/Vocablab/releases).
2. Copy the three files into `.obsidian/plugins/vocablab/` inside the vault and reload Obsidian.
3. Enable **vocablab** under **Settings → Community plugins**. The plugin requires Obsidian 1.8.7 or later.

If you used the development installation, disable it before enabling this release. To keep your settings and dictionary source IDs, copy its `data.json` to the new `vocablab` plugin folder before opening vocablab. Keep the vault's attachments folder in place.

## Install from obsidian

The plugin now has been launched in obsidian plugins market. 

## Look up words

1. Open **Settings → vocablab** and add a local MDX dictionary or a web dictionary. Check **In use** for each source you want to query.
2. Select a word or phrase in the editor, Reading view, or another selectable Obsidian view and run **vocablab: Look up selection**. You can also type or paste into the vocablab search field.
3. Use **Insert into note** to add a collapsible definition, or **Add to vocabulary** to save the word and its selected tags.

Local dictionary paths can point to an MDX file or a folder of MDX files. Keep companion MDD archives, audio, and stylesheets beside the dictionary. On mobile, place the files inside the vault and configure a vault-relative path such as `Dictionaries/Oxford`. Use **Device paths** to keep the same dictionary source while mapping a desktop absolute path and a mobile vault path to their respective devices. Obsidian must have access to a local copy of each file. Mobile lookup reads each MDX or MDD file into memory when needed and supports files up to 128 MiB each. Standalone audio files beside the MDX remain usable with a larger MDD.

For web dictionaries, paste an HTTPS search URL such as `https://www.verbformen.com/?w=Bahn`. vocablab substitutes the selected text in known query parameters. Use `{query}` for custom parameters or path segments. Each dictionary can use **Iframe**, **Obsidian tab (desktop)**, or **Browser (auto-open)**. The desktop tab uses Obsidian's **Web viewer** core plugin. On mobile, that mode offers an **Open dictionary in browser** link in the result card. Some sites prohibit iframe embedding.

Run **Reverse dictionary lookup** to search the selected text inside local definitions. In **Settings → vocablab → Dictionaries**, select **Search order** in **Dictionary table** and use the up and down arrows to reorder dictionary cards and YouGlish. New lookups and local reverse lookups use the saved order. Use **Default expansion** to choose which cards start expanded or collapsed. **Automatic** expands a lone local result card or local cards in a reverse lookup. The **YouGlish** row controls the optional video card. On supported desktop clients, expand the card to play videos inside the lookup view. **Open in YouGlish** is available as a manual fallback, including on mobile.

In desktop Web viewer, select text and run **Look up selection**. To look up copied text from any app, click **Look up clipboard** in the search pane or run **vocablab: Look up clipboard text**. If clipboard access is unavailable, paste into the search field and press Enter. In an external browser that supports bookmarklets, run **vocablab: Copy browser lookup bookmarklet** once and paste the copied address into a bookmark's URL field. Select text on a webpage and click the bookmark to open the result in vocablab.

**Back** and **Forward** revisit results from the current view. **Lookup history** keeps the latest distinct queries on this device for the current vault. Set **Lookup history limit** to 10, 25, 50, 100, or 200 (the default). Lowering it removes the oldest entries. Open the history below the dictionary results, or run **vocablab: Open lookup view** first. Search within the history, filter by language, delete individual records, or clear all history. The list scrolls within 30% of the lookup pane height by default. Change the percentage under **Lookup history height**. Select rows, optionally enter shared tags, and click **Add selected to vocabulary**. vocablab keeps existing definitions and audio references and links new words to the first matching enabled local dictionary when available.

## Vocabulary and dictation

Manage saved words, tags, and language filters under **Vocabulary** in settings. **Import format** and **Export format** are saved independently. Use the Eudic CSV preset for import or select JSON, CSV, TSV, or a custom delimiter. Choose whether the input has headers and map fields by heading (`word=Term`) or by column number (`word=2`). Review the source lines and the parsed word, language, and tag columns before confirming. For export, choose the output column order and labels, or select **Anki TSV** to include Anki's column and tag directives. JSON preserves the full vocabulary data, including tags that are not assigned to a word. Vocabulary links keep dictionary references available even if no note links to them.

Select a primary pronunciation in a local result before saving it. In Live Preview, run **Vocabulary dictation**, choose **Word dictation** or **Example sentence dictation**, then choose **Start in note**. Play the recording, type next to `Answer:`, and click **Check** to see a character-by-character comparison and the correct text. Each round shuffles the words. Example mode picks a distinct example with both audio and a transcript.

## Notes and existing installations

Note cards store a reference ID and load the definition, CSS, and audio from the dictionary configured on the current device. Under **Settings → vocablab**, adjust note definition width, maximum expanded height, font size, and padding. Width, font scaling, and padding apply in both card states. Long definitions scroll within the expanded height limit. Existing snapshot-based cards still render. Reference counts update on note edits and deletions. The recovery index lets vocablab restore reference IDs after undoing an edit or restoring a note.

Under **Settings → vocablab → Attachments**, enter a folder path relative to the vault root and click **Save folder**. New installations use `attachments/` by default. Existing folder selections are kept, and installations with data in `YouGlish attachments/` and no saved folder selection continue to use that folder. vocablab moves the vocabulary, reference indexes, and its exports without replacing existing destination files. Older notes that reference snapshots by path still read them from the original folder. When syncing, keep the configured attachments folder and any legacy snapshots with your notes. Configure each device's dictionary paths separately.

## Development

```sh
npm ci
npm run dev
npm run build
```

`npm run dev` watches the TypeScript sources. `npm run build` type-checks and bundles the plugin.

## Data and network access

Local dictionary files, vocabulary, lookup history, and note references stay on the device. Configured web dictionaries receive the current query when opened. The desktop video card uses the official YouGlish widget in a cookie-isolated iframe served on the loopback interface. Opening it sends the query to YouGlish and may load YouTube content. Opening the optional browser link uses the browser's own cookie settings. Disable the relevant sources in **Settings → vocablab → Dictionaries** to avoid those requests. Desktop can read explicitly configured dictionary files outside the vault. Mobile uses files inside the vault.
