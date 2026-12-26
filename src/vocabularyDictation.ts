import { asyncUi } from "./asyncUi";
import { MarkdownRenderChild, MarkdownView, Modal, Platform } from "obsidian";
import type { Editor } from "obsidian";
import type OblishPlugin from "./main";
import { readVocabulary } from "./vocabulary";
import type { VocabularyWord } from "./vocabulary";
import { resolveVocabularyEntry, WEB_DICTIONARY } from "./noteDictionaryEntry";
import { compareDictation } from "./dictationCheck";
import { exampleTracks, shuffled } from "./dictationOrder";

export const DICTATION_BLOCK = "youglish-dictation";
const ANSWER_PREFIX = "Answer: ";
type Mode = "word" | "example";

interface Exercise {
  id: string;
  reference: string;
  mode: Mode;
  pronunciation?: string;
}

interface Round {
  words: VocabularyWord[];
  nextIndex: number;
}

export type DictationRounds = Map<string, Round>;

export class VocabularyDictation extends Modal {
  private closed = false;

  constructor(private plugin: OblishPlugin, private getEditor: () => Editor | undefined,
    private rounds: DictationRounds) {
    super(plugin.app);
  }

  onOpen(): void {
    this.setTitle("Vocabulary dictation");
    this.contentEl.setText("Loading vocabulary…");
    void this.display().catch((error: unknown) => {
      if (!this.closed) this.contentEl.setText(message(error));
    });
  }

  onClose(): void {
    this.closed = true;
    this.contentEl.empty();
  }

  private async display(): Promise<void> {
    const data = await readVocabulary(this.app.vault);
    if (this.closed) return;
    this.contentEl.empty();
    const controls = this.contentEl.createDiv({ cls: "youglish-dictionary-actions" });
    const mode = controls.createEl("select", { attr: { "aria-label": "Dictation mode" } });
    mode.createEl("option", { value: "word", text: "Word dictation" });
    mode.createEl("option", { value: "example", text: "Example sentence dictation" });
    const language = controls.createEl("select", { attr: { "aria-label": "Dictation language" } });
    language.createEl("option", { value: "", text: "All languages" });
    for (const [value, text] of Object.entries(this.plugin.dictionaryLanguages)) {
      language.createEl("option", { value, text });
    }
    const tag = controls.createEl("select", { attr: { "aria-label": "Dictation tag" } });
    tag.createEl("option", { value: "", text: "All tags" });
    for (const value of data.tags) tag.createEl("option", { value, text: `#${value}` });
    const feedback = this.contentEl.createEl("p", { attr: { role: "status" } });
    controls.createEl("button", { text: "Start in note" }).addEventListener("click", () => {
      const editor = this.getEditor();
      if (!editor) {
        feedback.textContent = "The original editor is unavailable.";
        return;
      }
      const words = shuffled(data.words.filter((word) => word.referenceId && word.referenceKind !== WEB_DICTIONARY
        && (!language.value || word.language === language.value) && (!tag.value || word.tags.includes(tag.value))));
      const first = words[0];
      if (!first?.referenceId) {
        feedback.textContent = "No linked local vocabulary matches these filters.";
        return;
      }
      const exercise = newExercise(first, first.referenceId, mode.value === "example" ? "example" : "word");
      this.rounds.set(exercise.id, { words, nextIndex: 1 });
      this.close();
      insertExercise(editor, editor.getCursor("to"), exercise);
    });
  }
}

function newExercise(word: VocabularyWord, reference: string, mode: Mode): Exercise {
  return { id: crypto.randomUUID(), reference, mode, pronunciation: word.pronunciation };
}

function insertExercise(editor: Editor, at: { line: number; ch: number }, exercise: Exercise): void {
  const block = `\n\n\`\`\`${DICTATION_BLOCK}\n${JSON.stringify(exercise)}\n\`\`\`\n\n${ANSWER_PREFIX}\n`;
  editor.replaceRange(block, at);
  editor.setCursor({ line: at.line + 6, ch: ANSWER_PREFIX.length });
  editor.focus();
}

function answerLine(editor: Editor, id: string): number | undefined {
  for (let line = 0; line + 4 < editor.lineCount(); line++) {
    if (editor.getLine(line).trim() !== `\`\`\`${DICTATION_BLOCK}`) continue;
    const exercise = parseExercise(editor.getLine(line + 1));
    if (exercise?.id === id && editor.getLine(line + 2).trim() === "```"
      && !editor.getLine(line + 3).trim() && /^Answer:/.test(editor.getLine(line + 4))) return line + 4;
  }
  return undefined;
}

function parseExercise(source: string): Exercise | undefined {
  try {
    const data = JSON.parse(source) as Partial<Exercise> | null;
    if (data && typeof data.id === "string" && /^[\da-f-]{36}$/i.test(data.id)
      && typeof data.reference === "string" && /^[\da-f-]{36}$/i.test(data.reference)
      && (data.mode === "example" || data.mode === "word")) {
      return { id: data.id, reference: data.reference, mode: data.mode, pronunciation:
        typeof data.pronunciation === "string" ? data.pronunciation : undefined };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function renderDictationBlock(
  plugin: OblishPlugin, source: string, element: HTMLElement, path: string, rounds: DictationRounds,
  addChild: (child: MarkdownRenderChild) => void,
): void {
  const exercise = parseExercise(source);
  if (!exercise) {
    element.createEl("p", { text: "Invalid dictation block." });
    return;
  }
  const card = element.createDiv({ cls: "youglish-editor-dictation" });
  const child = new MarkdownRenderChild(card);
  const audio = card.ownerDocument.createElement("audio");
  let disposed = false;
  child.register(() => {
    disposed = true;
    audio.pause();
    audio.removeAttribute("src");
  });
  addChild(child);

  const controls = card.createDiv({ cls: "youglish-editor-dictation-controls" });
  controls.createEl("strong", { text: exercise.mode === "example" ? "Example dictation" : "Word dictation" });
  const play = controls.createEl("button", { text: "Play", attr: { type: "button" } });
  const check = controls.createEl("button", { text: "Check", attr: { type: "button" } });
  const feedback = card.createDiv({ attr: { role: "status" } });
  const getEditor = () => {
    for (const { view } of plugin.app.workspace.getLeavesOfType("markdown")) {
      if (view instanceof MarkdownView && view.file?.path === path && view.getMode() === "source") return view.editor;
    }
    return undefined;
  };
  let material: Promise<{ answer: string; url: string }> | undefined;
  const question = () => {
    material ??= loadQuestion(plugin, exercise).catch((error: unknown) => {
      material = undefined;
      throw error;
    });
    return material;
  };
  play.addEventListener("click", asyncUi(async () => {
    play.disabled = true;
    try {
      const { url } = await question();
      if (disposed) return;
      if (audio.getAttribute("src") !== url) audio.src = url;
      try {
        await audio.play();
      } catch (error) {
        if (!Platform.isMobile || !(error instanceof DOMException) || error.name !== "NotAllowedError") throw error;
        audio.controls = true;
        feedback.before(audio);
        feedback.setText("Tap the audio control to play the recording.");
      }
    } catch (error) {
      feedback.setText(message(error));
    } finally {
      play.disabled = false;
    }
  }));
  check.addEventListener("click", asyncUi(async () => {
    check.disabled = true;
    try {
      const editor = getEditor();
      const line = editor && answerLine(editor, exercise.id);
      if (line === undefined || !editor) throw new Error("Open this note in Live Preview and keep the Answer line below the exercise.");
      const attempt = editor.getLine(line).slice("Answer:".length).trim();
      if (!attempt) throw new Error("Type your answer in the note first.");
      if (attempt.length > 2000) throw new Error("The answer is too long to check.");
      const { answer } = await question();
      if (disposed) return;
      if (answer.length > 2000) throw new Error("The dictionary sentence is too long to check.");
      showComparison(feedback, attempt, answer);
    } catch (error) {
      feedback.setText(message(error));
    } finally {
      check.disabled = false;
    }
  }));
  if (rounds.has(exercise.id)) {
    const next = controls.createEl("button", { text: "Next", attr: { type: "button" } });
    next.addEventListener("click", () => {
      const round = rounds.get(exercise.id);
      if (!round) return;
      const word = round.words[round.nextIndex];
      if (!word?.referenceId) {
        feedback.setText("Round complete.");
        rounds.delete(exercise.id);
        next.disabled = true;
        return;
      }
      const editor = getEditor();
      const line = editor && answerLine(editor, exercise.id);
      if (!editor || line === undefined) {
        feedback.setText("The answer line is unavailable.");
        return;
      }
      const following = newExercise(word, word.referenceId, exercise.mode);
      rounds.delete(exercise.id);
      rounds.set(following.id, { words: round.words, nextIndex: round.nextIndex + 1 });
      audio.pause();
      next.disabled = true;
      insertExercise(editor, { line, ch: editor.getLine(line).length }, following);
    });
  }
}

async function loadQuestion(plugin: OblishPlugin, exercise: Exercise): Promise<{ answer: string; url: string }> {
  const entry = await resolveVocabularyEntry(plugin.app.vault, exercise.reference,
    plugin.settings.dictionaries, plugin.deviceProfile);
  const tracks = entry.pronunciations ?? [];
  const preferred = tracks.find(({ resource }) => resource === exercise.pronunciation);
  let audioError: Error | undefined;
  const loadAudio = async (resource: string) => {
    try { return await entry.loadAudio(resource); }
    catch (error) {
      audioError ??= error instanceof Error ? error : new Error(String(error));
      return undefined;
    }
  };
  if (exercise.mode === "example") {
    for (const item of exampleTracks(tracks, exercise.id, preferred?.accent)) {
      const url = await loadAudio(item.resource);
      if (url && item.transcript) return { url, answer: item.transcript };
    }
    throw audioError ?? new Error("This entry has no example with both audio and a transcript. Try the next entry.");
  }
  const candidates = [
    preferred?.kind !== "example" ? preferred : undefined,
    ...tracks.filter((item) => item.kind === "word" && item !== preferred),
  ];
  for (const item of candidates) {
    if (!item) continue;
    const url = await loadAudio(item.resource);
    if (url && entry.headword) return { url, answer: entry.headword };
  }
  throw audioError ?? new Error("This entry has no word pronunciation. Try the next entry.");
}

function showComparison(element: HTMLElement, attempt: string, answer: string): void {
  element.empty();
  const letters = compareDictation(attempt, answer);
  const errors = letters.filter(({ kind }) => kind !== "correct").length;
  element.createEl("strong", { text: errors ? `${errors} character edits` : "Correct" });
  const diff = element.createDiv({ cls: "youglish-dictation-diff", attr: { "aria-label": "Character comparison" } });
  for (const { kind, actual, expected } of letters) {
    const label = kind === "correct" ? "Correct" : kind === "missing" ? "Missing" : kind === "extra" ? "Extra" : "Incorrect";
    diff.createSpan({ cls: `youglish-letter-${kind}`, text: actual ?? expected,
      attr: { title: expected === undefined ? label : `${label} · expected ${expected}` } });
  }
  element.createEl("div", { cls: "youglish-dictation-answer", text: `Correct text: ${answer}` });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
