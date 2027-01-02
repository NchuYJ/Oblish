/** Use the browser's word selection, without changing editing or link gestures. */
export function readingDoubleClickQuery(element: HTMLElement, event: MouseEvent, enabled: boolean): string | undefined {
  if (!enabled || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (!element.closest('.markdown-reading-view')) return;
  const target = event.target as HTMLElement | null;
  if (!target?.closest || target.closest('a,button,input,textarea,select,pre,code,[contenteditable="true"],.vl-popup')) return;
  const selection = element.ownerDocument.getSelection();
  const form = selection?.toString().normalize('NFC').trim() ?? '';
  if (!form || form.length > 100 || /\s/.test(form) || !element.contains(selection?.anchorNode ?? null) || !element.contains(selection?.focusNode ?? null)) return;
  return form;
}
