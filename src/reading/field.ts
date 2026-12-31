export function field(el: HTMLElement, title: string, initial = '', area = false) {
	const label = el.createEl('label', { cls: 'vl-field' });
	label.createSpan({ text: title });
	const input = area ? label.createEl('textarea') : label.createEl('input', { type: 'text' });
	input.value = initial;
	return input;
}
