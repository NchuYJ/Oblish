export const MAX_QUERY_LENGTH = 500;

export function normalizeQuery(text: string): string {
  return text.trim().replace(/\s+/gu, " ");
}

export function selectedText(doc: Document): string {
  const active = doc.activeElement;
  if (active?.tagName === "IFRAME") {
    const frameDocument = (active as HTMLIFrameElement).contentDocument;
    return frameDocument ? selectedText(frameDocument) : "";
  }
  if (active?.tagName === "INPUT" || active?.tagName === "TEXTAREA") {
    const field = active as HTMLInputElement | HTMLTextAreaElement;
    if (field.type === "password") return "";
    return field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
  }
  return doc.getSelection()?.toString() ?? "";
}

export async function selectedWebViewText(container: HTMLElement): Promise<string> {
  const webview = container.querySelector("webview") as (HTMLElement & {
    executeJavaScript?: (code: string) => Promise<unknown>;
  }) | null;
  try {
    const text = await webview?.executeJavaScript?.("window.getSelection()?.toString() ?? ''");
    return typeof text === "string" ? text : "";
  } catch {
    return "";
  }
}

export function browserBookmarklet(vault: string): string {
  const base = `obsidian://oblish-lookup?vault=${encodeURIComponent(vault)}&text=`;
  return `javascript:(()=>{const text=window.getSelection()?.toString().trim();if(text)location.href=${JSON.stringify(base)}+encodeURIComponent(text)})()`;
}
