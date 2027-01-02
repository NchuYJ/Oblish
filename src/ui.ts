import { Notice, setIcon } from 'obsidian';

export function asyncUi<Args extends unknown[]>(action: (...args: Args) => Promise<void>): (...args: Args) => void {
	return (...args) => {
		void action(...args).catch((error: unknown) => {
			new Notice(error instanceof Error ? error.message : String(error));
		});
	};
}

export function field(el: HTMLElement, title: string, initial = '', area = false) {
	const label = el.createEl('label', { cls: 'vl-field' });
	label.createSpan({ text: title });
	const input = area ? label.createEl('textarea') : label.createEl('input', { type: 'text' });
	input.value = initial;
	return input;
}

// Keep the text label available if a theme hides icons.
export function withIcon<T extends HTMLElement>(element: T, name: string): T {
	const icon = element.createSpan({ cls: 'vl-icon', attr: { 'aria-hidden': 'true' } });
	setIcon(icon, name);
	element.prepend(icon);
	return element;
}
