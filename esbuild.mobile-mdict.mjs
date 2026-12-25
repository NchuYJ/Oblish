import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const mdictEsm = /[\\/]js-mdict[\\/]dist[\\/]esm[\\/]/;

export const mobileMdict = {
	name: 'mobile-mdict',
	setup(build) {
		build.onResolve({ filter: /^buffer\/$/ }, () => ({
			path: resolve(root, 'node_modules/buffer/index.js'),
		}));
		build.onLoad({ filter: /[\\/]js-mdict[\\/]dist[\\/]esm[\\/].*\.js$/ }, async ({ path }) => {
			if (!mdictEsm.test(path)) return;
			let contents = await readFile(path, 'utf8');
			// Only the ESM build uses the mobile adapters. Desktop lookups still use the CJS build.
			contents = contents
				.replace("from './scanner.js'", "from '../../../../src/mobileMdictScanner.ts'")
				.replace("import zlib from 'zlib';", "import { unzlibSync } from 'fflate';\nconst zlib = { inflateSync: unzlibSync };")
				.replace("import assert from 'assert';", "const assert = (condition, message) => { if (!condition) throw new Error(message || 'Invalid dictionary data'); };");
			if (/\bBuffer\./.test(contents)) contents = "import { Buffer } from 'buffer/';\n" + contents;
			return { contents, loader: 'js', resolveDir: dirname(path) };
		});
	},
};
