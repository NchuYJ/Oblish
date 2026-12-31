import type { DataAdapter } from 'obsidian';

// Audio is local. Only the optional, separately enabled voice-sync packs travel through Git.
const rules = ['/voice.db', '/.dictation-local/'];
export const progressFolder = '.dictation-local';
export async function protectStorage(fs: DataAdapter, dir: string) {
	const parts = dir.split('/');
	for (let i = 1; i <= parts.length; i++) {
		const path = parts.slice(0, i).join('/');
		if (!(await fs.exists(path))) await fs.mkdir(path);
	}
	const path = dir + '/.gitignore';
	const exists = await fs.exists(path);
	const previous = exists ? await fs.read(path) : '';
	if (!previous.replace(/\r/g, '').trimEnd().endsWith(rules.join('\n'))) {
		const block = (previous && !previous.endsWith('\n') ? '\n' : '') + rules.join('\n') + '\n';
		if (exists) await fs.append(path, block);
		else await fs.write(path, block);
	}
	if (!(await fs.read(path)).replace(/\r/g, '').trimEnd().endsWith(rules.join('\n')))
		throw Error('Could not protect local recordings from Git.');
}

export async function migrateLegacy(fs: DataAdapter, root: string) {
	await protectStorage(fs, root);
	const dir = root + '/' + progressFolder;
	if (!(await fs.exists(dir))) await fs.mkdir(dir);
	const old = '.vocablab-local';
	if (!(await fs.exists(old))) return;
	const moves: Array<[string, string]> = [];
	for (const file of (await fs.list(old)).files) {
		const name = file.slice(old.length + 1);
		if (name === 'voice.db') moves.push([file, root + '/voice.db']);
		else if (/^[a-f0-9-]{36}\.json(?:\.old|\.new)?$/.test(name)) moves.push([file, dir + '/' + name]);
	}
	for (const [, dest] of moves)
		if (await fs.exists(dest))
			throw Error(
				'Both storage locations contain ' + dest + '. Resolve this conflict before continuing.',
			);
	for (const [from, to] of moves) await fs.rename(from, to);
}

// Use the adapter for hidden paths and unknown extensions on both platforms.
export async function moveStudyStorage(
	fs: DataAdapter,
	from: string,
	to: string,
	commit: () => Promise<void>,
) {
	if (from === to) {
		await commit();
		return;
	}
	if (to.startsWith(from + '/' + progressFolder + '/') || to === from + '/' + progressFolder)
		throw Error('Choose a folder outside the session cache.');
	const moves: Array<[string, string]> = [];
	for (const name of ['voice.db', progressFolder]) {
		const src = from + '/' + name,
			dest = to + '/' + name;
		if (await fs.exists(dest)) throw Error('The destination already contains ' + name + '.');
		if (await fs.exists(src)) moves.push([src, dest]);
	}
	await protectStorage(fs, to);
	const moved: Array<[string, string]> = [];
	try {
		for (const [src, dest] of moves) {
			await fs.rename(src, dest);
			moved.push([src, dest]);
		}
		await commit();
	} catch (error) {
		for (const [src, dest] of moved.reverse()) await fs.rename(dest, src);
		throw error;
	}
}
