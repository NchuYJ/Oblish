import { asyncUi } from "./asyncUi";
import { MarkdownRenderChild, MarkdownView, Platform } from "obsidian";
import type { Editor } from "obsidian";
import type OblishPlugin from "./main";
import { resolveVocabularyEntry } from "./noteDictionaryEntry";
import { compareDictation } from "./dictationCheck";
import { exampleTracks } from "./dictationOrder";

export const DICTATION_BLOCK = "youglish-dictation";
type Mode = "word" | "example";

interface Exercise {
  id: string;
  reference: string;
  mode: Mode;
  pronunciation?: string;
}

// Already embedded exercises still support playback and answer checking.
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
  plugin: OblishPlugin, source: string, element: HTMLElement, path: string,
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
}

async function loadQuestion(plugin: OblishPlugin, exercise: Exercise): Promise<{ answer: string; url: string }> {
  const entry = await resolveVocabularyEntry(plugin.app.vault, exercise.reference,
    plugin.settings.dictionaries, plugin.dictionaryDevice);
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
  element.createDiv({ cls: "youglish-dictation-answer", text: `Correct text: ${answer}` });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
