import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mobileMdict } from '../esbuild.mobile-mdict.mjs';

const bundle = await build({
	stdin: {
		contents: `export * from './src/dictionaryPaths';export * from './src/localDictionaryFiles';`,
		resolveDir: process.cwd(),
	},
	platform: 'node',
	format: 'esm',
	bundle: true,
	write: false,
	plugins: [
		mobileMdict,
		{
			name: 'mobile-host',
			setup(b) {
				b.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'mock' }));
				b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
					contents: `export const Platform={isDesktopApp:false};export class FileSystemAdapter{};export class TFile{};export const normalizePath=path=>path;`,
				}));
			},
		},
	],
});
// eslint-disable-next-line no-unsanitized/method -- Only bundled local modules and the fixed host stub run here.
const m = await import(
	'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);
const local = {
	kind: 'local',
	device: '',
	useFolder: true,
	inUse: true,
	language: 'english',
	location: 'English\\Oxford.mdx',
};
const phone = { profile: 'Phone', folder: 'Dictionaries' };

test('One shared dictionary follows the current device and keeps the old Windows default', () => {
	const original = 'F:\\Books\\Dictionaries';
	for (const [platform, path, expected] of [
		['windows', null, 'F:/Books/Dictionaries'],
		['windows', 'D:\\Books\\', 'D:/Books'],
		['windows', 'D:/', 'D:/'],
		['windows', '\\\\NAS\\share', '//NAS/share'],
		['posix', null, 'Dictionaries'],
		['posix', '/Users/me/Books', '/Users/me/Books'],
		['posix', '/', '/'],
		['mobile', null, 'Dictionaries'],
		['mobile', 'Assets/字典', 'Assets/字典'],
		['mobile', 'F:/bad', 'Dictionaries'],
		['mobile', '.', '.'],
	]) {
		const folder = m.deviceFolder(path, original, platform);
		assert.equal(folder, expected);
		assert.equal(
			m.sourceLocation(local, { ...phone, folder }),
			(folder === '.' ? '' : folder.replace(/\/$/, '') + '/') + 'English/Oxford.mdx',
		);
		assert.equal(m.sourceLocation({ ...local, location: '.' }, { ...phone, folder }), folder);
	}
});
test('Device overrides, language filters, legacy direct paths and web URLs stay intact', () => {
	const restricted = { ...local, device: 'Laptop' };
	assert.equal(m.sourceLocation(restricted, phone), '');
	assert.equal(
		m.sourceLocation({ ...restricted, devicePaths: { PHONE: 'Other/Oxford' } }, phone),
		'Other/Oxford',
	);
	assert.equal(m.sourceLocation({ ...local, useFolder: undefined }, phone), local.location);
	assert.equal(
		m.sourceLocation({ ...local, kind: 'web', location: 'https://example.org/?w={query}' }, phone),
		'https://example.org/?w={query}',
	);
	assert.equal(m.sourceMatches(local, 'english', phone), true);
	assert.equal(m.sourceMatches(local, 'german', phone), false);
	assert.equal(m.sourceMatches({ ...local, inUse: false }, 'english', phone), false);
});
test('Mobile rejects external, URI and traversal input before touching the vault', async () => {
	for (const path of [
		'F:\\Books',
		'/sdcard/Books',
		'\\\\NAS\\share',
		'file:///Books',
		'content://books',
		'https://example.org',
		'../Books',
		'a\\..\\b',
		'C:Books',
		'a/../b',
		'a/.. /b',
	]) {
		assert.equal(m.folderPath(path, 'mobile'), '');
		assert.equal(m.sourceLocation({ ...local, location: path }, phone), '');
		await assert.rejects(m.dictionaryFiles({}, path), /inside this vault/);
	}
});
test('Unindexed mobile files, loose audio, split MDDs and size checks use the vault adapter', async () => {
	const bytes = new Uint8Array([1, 2, 3]).buffer;
	const paths = [
		'Books/ABC.MDX',
		'Books/ABC.1.mdd',
		'Books/ABC.mdd',
		'Books/ABC.other.mdd',
		'Books/test.mp3',
	];
	let reads = 0;
	const vault = {
		getAbstractFileByPath: () => null,
		adapter: {
			stat: async (p) =>
				p === 'Books'
					? { type: 'folder' }
					: paths.includes(p)
						? { type: 'file', mtime: 1, size: p.endsWith('.mp3') ? 3 : m.MOBILE_FILE_LIMIT + 1 }
						: null,
			list: async () => ({ files: [...paths] }),
			readBinary: async () => {
				reads++;
				return bytes;
			},
		},
	};
	const access = await m.dictionaryFiles(vault, 'Books');
	assert.deepEqual(access.files, [paths[0]]);
	assert.deepEqual(
		(await access.companions(paths[0])).filter((f) => m.isCompanion(paths[0], f)),
		[paths[1], paths[2]],
	);
	await assert.rejects(access.openMdx(paths[0]), /128 MiB/);
	await assert.rejects(access.openMdd(paths[1]), /128 MiB/);
	assert.equal(reads, 0);
	assert.deepEqual(await access.readAsset(paths[0], 'test.mp3', 3), new Uint8Array(bytes));
	assert.equal(reads, 1);
	await assert.rejects(m.dictionaryFiles(vault, 'Missing'), /Not found/);
	assert.deepEqual((await m.dictionaryFiles(vault, paths[0])).files, access.files);
});
