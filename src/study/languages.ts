export const locales: Record<string, string> = {
	arabic: 'ar',
	chinese: 'zh',
	czech: 'cs',
	dutch: 'nl',
	english: 'en',
	french: 'fr',
	german: 'de',
	greek: 'el',
	hebrew: 'he',
	hindi: 'hi',
	hungarian: 'hu',
	indonesian: 'id',
	italian: 'it',
	japanese: 'ja',
	korean: 'ko',
	persian: 'fa',
	polish: 'pl',
	portuguese: 'pt',
	romanian: 'ro',
	russian: 'ru',
	spanish: 'es',
	swedish: 'sv',
	thai: 'th',
	turkish: 'tr',
	ukrainian: 'uk',
	vietnamese: 'vi',
};

const names = new Map<string, string>([
	['deutsch', 'german'],
	['wort', 'german'],
	['德语', 'german'],
	['德文', 'german'],
	['英语', 'english'],
	['英文', 'english'],
	['中文', 'chinese'],
	['法语', 'french'],
	['日语', 'japanese'],
	['西班牙语', 'spanish'],
]);
for (const [name, code] of Object.entries(locales)) {
	names.set(name, name);
	names.set(code, name);
}
export function languageCode(value = '') {
	const key = value
		.trim()
		.toLowerCase()
		.replace(/^([a-z]{2})[-_][a-z]{2}$/, '$1');
	return names.get(key);
}
export function languageTitle(value: string) {
	return value.charAt(0).toUpperCase() + value.slice(1);
}
