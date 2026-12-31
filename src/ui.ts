import { setIcon } from 'obsidian';

// Keep the text label available if a theme hides icons.
export function withIcon<T extends HTMLElement>(element: T, name: string): T {
	const icon = element.createSpan({ cls: 'vl-icon', attr: { 'aria-hidden': 'true' } });
	setIcon(icon, name);
	element.prepend(icon);
	return element;
}
