const inertPage = "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; base-uri 'none'; form-action 'none'\"><body>";

export function parseDictionaryHtml(html: string): HTMLElement {
  return new DOMParser().parseFromString(inertPage + html, "text/html").body;
}
