import type { DictionarySource } from './dictionarySettings';

export const DEFAULT_FOLDER = 'Dictionaries';
export const FOLDER_KEY = 'vocablab:dictionary-folder';
export type DictionaryDevice = { profile: string; folder: string };
export type DictionaryPlatform = 'windows' | 'posix' | 'mobile';

export function relativePath(value: string): string {
	const path = value.trim().replace(/\\/g, '/');
	if (!path || path.startsWith('/') || path.includes(':') || path.includes('\0')) return '';
	const parts = path.split('/').filter((part) => part && part !== '.');
	if (parts.some((part) => part.trim() === '..')) return '';
	return parts.join('/') || '.';
}

export function folderPath(value: string, platform: DictionaryPlatform): string {
	const path = value.trim().replace(/\\/g, '/');
	const relative = relativePath(path);
	if (relative) return relative;
	if (platform === 'mobile' || path.includes('\0') || path.split('/').includes('..')) return '';
	if (platform === 'windows' ? !/^(?:[a-z]:\/|\/\/[^/]+\/[^/]+)/i.test(path) : !/^\/(?!\/)/.test(path))
		return '';
	return path.replace(/\/+$/, '') + (/^(?:[a-z]:)?\/+$/i.test(path) ? '/' : '');
}

export function deviceFolder(
	local: unknown,
	desktopDefault: string | undefined,
	platform: DictionaryPlatform,
): string {
	return (
		(typeof local === 'string' && folderPath(local, platform)) ||
		(platform !== 'mobile' && desktopDefault && folderPath(desktopDefault, platform)) ||
		DEFAULT_FOLDER
	);
}

export function sourceLocation(source: DictionarySource, device: DictionaryDevice): string {
	const key = device.profile.toLowerCase();
	const override = Object.entries(source.devicePaths ?? {})
		.find(([name]) => name.toLowerCase() === key)?.[1]
		?.trim();
	if (override) return override;
	if (source.device && source.device.toLowerCase() !== key) return '';
	if (source.kind !== 'local' || !source.useFolder) return source.location.trim();
	const child = relativePath(source.location);
	if (!child || device.folder === '.') return child;
	return child === '.' ? device.folder : `${device.folder.replace(/\/$/, '')}/${child}`;
}

export function sourceMatches(source: DictionarySource, language: string, device: DictionaryDevice): boolean {
	return (
		source.inUse &&
		(!source.language || source.language === language) &&
		Boolean(sourceLocation(source, device))
	);
}
