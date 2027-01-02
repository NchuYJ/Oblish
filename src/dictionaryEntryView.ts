import { asyncUi } from "./ui";
import { Notice } from "obsidian";
import type { LocalEntry } from "./localDictionary";
import { audioLabel, describeAudio } from "./dictionaryAudio";
import { parseDictionaryHtml } from "./dictionaryHtml";

export function renderDictionaryEntry(container: HTMLElement, entry: LocalEntry, editorTypography = false): void {
  const content = parseDictionaryHtml(entry.html);
  content.querySelectorAll("meta, base, link, iframe, frame, object, embed, script, form, svg, noscript, template")
    .forEach((element) => element.remove());
  for (const element of Array.from(content.querySelectorAll("*"))) {
    for (const attribute of Array.from(element.attributes)) {
      if (/^(on|href$|src$|srcset$|target$|action$|formaction$|ping$)/i.test(attribute.name)) {
        element.removeAttribute(attribute.name);
      }
    }
    if (element.tagName === "A" && element.hasAttribute("data-lookup-audio")) element.setAttribute("href", "#");
  }
  const frame = container.ownerDocument.createElement("iframe");
  frame.className = "youglish-dictionary-entry";
  frame.title = entry.dictionary;
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.addEventListener("load", () => {
    const doc = frame.contentDocument;
    if (!doc?.body || !doc.head) return;

    const range = content.ownerDocument.createRange();
    range.selectNodeContents(content);
    doc.body.append(range.extractContents());

    const stylesheet = doc.createElement("style");
    stylesheet.textContent = entry.css;
    const baseStyle = doc.createElement("style");
    baseStyle.textContent = `
      html { color-scheme: light; }
      body { margin: 0; padding: var(--lookup-note-padding, 0.6em 0.7em); color: #242424; background: #fff;
        font: var(--lookup-text-size, 14px)/var(--lookup-line-height, 1.55) var(--lookup-text-font, system-ui, sans-serif);
        overflow-wrap: anywhere; }
      a[data-lookup-audio] { cursor: pointer; }
      a[data-lookup-audio]:focus-visible { outline: 2px solid currentColor; }
      .lookup-audio-label {
        display: inline-block; padding: 0 0.35em; border: 1px solid currentColor;
        border-radius: 0.3em; font: 600 0.75em/1.45 system-ui, sans-serif;
        margin-inline: 0.25em; vertical-align: middle;
      }
    `;
    doc.head.append(baseStyle, stylesheet);

    const audio = doc.createElement("audio");
    for (const link of Array.from(doc.querySelectorAll<HTMLAnchorElement>("a[data-lookup-audio]"))) {
      const resource = link.dataset.lookupAudio;
      if (!resource) continue;
      const pronunciation = entry.pronunciations?.find((item) => item.resource === resource)
        ?? describeAudio(resource, link, entry.headword);
      const label = audioLabel(pronunciation);
      link.title = label;
      link.setAttribute("aria-label", label);
      const badge = doc.createElement("span");
      badge.className = "lookup-audio-label";
      badge.textContent = pronunciation.kind === "example"
        ? `Example${pronunciation.accent ? ` · ${pronunciation.accent}` : ""}`
        : pronunciation.accent ?? "▶";
      badge.setAttribute("aria-hidden", "true");
      link.appendChild(badge);
      link.addEventListener("click", asyncUi(async (event) => {
        event.preventDefault();
        let url: string | undefined;
        try {
          url = await entry.loadAudio(resource);
        } catch (error) {
          new Notice(error instanceof Error ? error.message : "Pronunciation audio could not be loaded.");
          return;
        }
        if (!url || !frame.isConnected) {
          if (frame.isConnected) new Notice("Pronunciation audio was not found.");
          return;
        }
        try {
          audio.src = url;
          await audio.play();
        } catch {
          // Some mobile browsers require another tap after an asynchronous file read.
          audio.controls = true;
          doc.body.prepend(audio);
        }
      }));
    }

    const fit = () => {
      if (frame.isConnected && doc.body.clientWidth > 0) {
        if (editorTypography) {
          const typography = container.ownerDocument.defaultView?.getComputedStyle(container);
          if (typography) {
            const scale = Number(typography.getPropertyValue("--vocablab-note-font-scale")) || 1;
            const zoom = doc.defaultView?.CSS.supports("zoom", "1") ? scale : 1;
            const fontSize = `${parseFloat(typography.fontSize) / zoom}px`;
            const padding = parseFloat(typography.getPropertyValue("--vocablab-note-padding") || "8");
            doc.body.style.setProperty("zoom", String(zoom));
            doc.documentElement.style.setProperty("font-size", fontSize);
            doc.documentElement.style.setProperty("--lookup-text-size", fontSize);
            doc.documentElement.style.setProperty("--lookup-line-height", `${parseFloat(typography.lineHeight) / zoom}px`);
            doc.documentElement.style.setProperty("--lookup-text-font", typography.fontFamily);
            doc.documentElement.style.setProperty("--lookup-note-padding", `${padding / zoom}px`);
          }
        }
        frame.setCssStyles({ height: `${Math.min(1800, Math.ceil(doc.body.getBoundingClientRect().height) + 2)}px` });
      }
    };
    const observer = new ResizeObserver(fit);
    observer.observe(doc.body);
    const title = editorTypography && container.parentElement?.querySelector("summary");
    if (title) observer.observe(title);
    fit();
  }, { once: true });

  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:; base-uri 'none'; form-action 'none'">
    </head><body></body></html>`;
  container.appendChild(frame);
}
