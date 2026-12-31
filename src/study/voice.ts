import { locales } from './languages';
import type Plugin from '../main';
import { sourceLocation, sourceMatches } from '../dictionarySettings';
import { lookupLocal } from '../localDictionary';
import type { Options, Question, Source } from './core';
import { clean } from './core';
import { Notice } from 'obsidian';
import { migrateLegacy, moveStudyStorage, progressFolder } from './storage';

export interface Clip {
	id: string;
	key: string;
	time: number;
	audio: string;
}
const keyOf = (s: string, language = 'german') => (language === 'german' ? 'de' : language) + '/' + clean(s);
function valid(c: Clip) {
	return (
		c &&
		typeof c.id === 'string' &&
		/^[a-f0-9-]{36}$/.test(c.id) &&
		Number.isSafeInteger(c.time) &&
		typeof c.key === 'string' &&
		/^[a-z]{2,16}\//.test(c.key) &&
		c.key.length < 1100 &&
		typeof c.audio === 'string' &&
		c.audio.length < 4000000 &&
		/^data:audio\/wav;base64,UklGR[A-Za-z0-9+/]+=*$/.test(c.audio)
	);
}
export class VoiceDB {
	private records = new Map<string, Clip>();
	private byText = new Map<string, Clip[]>();
	private index(c: Clip) {
		if (this.records.has(c.id)) return;
		this.records.set(c.id, c);
		const list = this.byText.get(c.key) ?? [];
		list.push(c);
		this.byText.set(c.key, list);
	}
	private queue = Promise.resolve();
	private loaded = false;
	private choice: Record<string, string> = {};
	get root() {
		return this.plugin.settings.attachmentsFolder;
	}
	get dir() {
		return this.root + '/' + progressFolder;
	}
	get path() {
		return this.root + '/voice.db';
	}
	get app() {
		return this.plugin.app;
	}
	get fs() {
		return this.app.vault.adapter;
	}
	get syncDir() {
		return this.plugin.settings.attachmentsFolder + '/voice-sync';
	}
	constructor(readonly plugin: Plugin) {
		this.choice = (this.app.loadLocalStorage('vl-choices') as Record<string, string>) ?? {};
	}
	get enabled() {
		return this.app.loadLocalStorage('vl-private-sync') === true;
	}
	private lock(task: () => Promise<void>) {
		const p = this.queue.then(task);
		this.queue = p.catch(() => undefined);
		return p;
	}
	private async init() {
		if (this.loaded) return;
		await migrateLegacy(this.fs, this.root);
		const db = this.path;
		if (await this.fs.exists(db)) {
			for (const line of (await this.fs.read(db)).split('\n')) {
				if (!line) continue;
				try {
					const c = JSON.parse(line) as Clip;
					if (valid(c)) this.index(c);
					else throw Error();
				} catch {
					new Notice('Skipped a damaged recording.');
				}
			}
		}
		this.loaded = true;
	}
	open() {
		return this.lock(() => this.init());
	}
	relocate(destination: string, commit: () => Promise<void>) {
		return this.lock(async () => {
			await this.init();
			await moveStudyStorage(this.fs, this.root, destination, commit);
		});
	}
	withStorage(task: () => Promise<void>) {
		return this.lock(async () => {
			await this.init();
			await task();
		});
	}
	list(text: string, language?: string) {
		const key = keyOf(text, language);
		return [...(this.byText.get(key) ?? [])].sort((a, b) => b.time - a.time || a.id.localeCompare(b.id));
	}
	selected(text: string, language?: string) {
		const clips = this.list(text, language);
		return clips.find((c) => c.id === this.choice[c.key]) ?? clips[0];
	}
	choose(c: Clip) {
		this.choice[c.key] = c.id;
		this.app.saveLocalStorage('vl-choices', this.choice);
	}
	private async insert(clips: Clip[]) {
		const fresh = clips.filter((c) => valid(c) && !this.records.has(c.id));
		if (!fresh.length) return;
		const data = fresh.map((c) => JSON.stringify(c)).join('\n') + '\n';
		if (await this.fs.exists(this.path)) await this.fs.append(this.path, '\n' + data);
		else await this.fs.write(this.path, data);
		for (const c of fresh) this.index(c);
	}
	save(text: string, audio: string, language?: string) {
		return this.lock(async () => {
			await this.init();
			const clip = { id: crypto.randomUUID(), key: keyOf(text, language), time: Date.now(), audio };
			if (!valid(clip)) throw Error('Unsupported or oversized recording.');
			await this.insert([clip]);
			this.choose(clip);
		});
	}
	sync() {
		return this.lock(async () => {
			if (!this.enabled) return;
			await this.init();
			const dir = this.syncDir;
			if (!(await this.fs.exists(dir))) await this.fs.mkdir(dir);
			const done = new Set((this.app.loadLocalStorage('vl-packs/' + dir) as string[]) ?? []);
			const sent = new Set((this.app.loadLocalStorage('vl-sent/' + dir) as string[]) ?? []);
			for (const file of (await this.fs.list(dir)).files) {
				if (!/\/[a-f0-9-]{36}\.pack$/.test(file) || done.has(file)) continue;
				if ((await this.fs.stat(file))!.size > 9000000) continue;
				let batch: Clip[];
				try {
					batch = JSON.parse(await this.fs.read(file)) as Clip[];
					if (!Array.isArray(batch) || !batch.every(valid)) throw Error();
				} catch {
					new Notice('Skipped invalid recording pack ' + file);
					continue;
				}
				await this.insert(batch);
				batch.forEach((c) => sent.add(c.id));
				done.add(file);
			}
			const pending = [...this.records.values()].filter(
				(c) => !sent.has(c.id) && !c.key.startsWith('memo/'),
			);
			while (pending.length && this.enabled) {
				const batch: Clip[] = [];
				let size = 0;
				while (pending.length && size + pending[0]!.audio.length < 7900000 && batch.length < 100) {
					const c = pending.shift()!;
					batch.push(c);
					size += c.audio.length;
				}
				const file = dir + '/' + crypto.randomUUID() + '.pack';
				const temp = this.dir + '/outgoing.tmp';
				await this.fs.write(temp, JSON.stringify(batch));
				if (!this.enabled) return;
				await this.fs.rename(temp, file);
				batch.forEach((c) => sent.add(c.id));
				done.add(file);
			}
			this.app.saveLocalStorage('vl-sent/' + dir, [...sent]);
			this.app.saveLocalStorage('vl-packs/' + dir, [...done]);
		});
	}
}

// Convert the device's recorder format to mono PCM for cross-device playback.
async function wav(blob: Blob) {
	const ctx = new AudioContext();
	try {
		const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
		if (audio.duration < 0.18 || audio.duration > 62) throw Error('Record between 0.2 and 60 seconds.');
		const offline = new OfflineAudioContext(1, Math.ceil(audio.duration * 22050), 22050);
		const src = offline.createBufferSource();
		src.buffer = audio;
		src.connect(offline.destination);
		src.start();
		const pcm = (await offline.startRendering()).getChannelData(0);
		const bytes = new Uint8Array(44 + pcm.length * 2);
		const d = new DataView(bytes.buffer);
		const put = (n: number, s: string) => bytes.set(new TextEncoder().encode(s), n);
		put(0, 'RIFF');
		put(8, 'WAVEfmt ');
		put(36, 'data');
		for (const [offset, value] of [
			[4, bytes.length - 8],
			[16, 16],
			[24, 22050],
			[28, 44100],
			[40, bytes.length - 44],
		] as const)
			d.setUint32(offset, value, true);
		d.setUint16(20, 1, true);
		d.setUint16(22, 1, true);
		d.setUint16(32, 2, true);
		d.setUint16(34, 16, true);
		pcm.forEach((v, i) => d.setInt16(44 + 2 * i, Math.min(1, Math.max(-1, v)) * 32767, true));
		let raw = '';
		for (let i = 0; i < bytes.length; i += 8192)
			raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
		return 'data:audio/wav;base64,' + btoa(raw);
	} finally {
		await ctx.close();
	}
}
export async function capture(done: (s: string) => void, failed: (s: string) => void) {
	if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
		throw Error('Microphone recording is unavailable on this device.');
	const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
	const release = () => stream.getTracks().forEach((t) => t.stop());
	try {
		const rec = new MediaRecorder(stream);
		const chunks: Blob[] = [];
		rec.ondataavailable = (e) => chunks.push(e.data);
		rec.onerror = () => {
			release();
			failed('Recording failed.');
		};
		rec.onstop = () => {
			window.clearTimeout(timer);
			release();
			void wav(new Blob(chunks, { type: rec.mimeType }))
				.then(done)
				.catch((e: unknown) => failed(String(e)));
		};
		rec.start();
		const stop = () => {
			if (rec.state !== 'inactive') rec.stop();
			release();
		};
		const timer = window.setTimeout(stop, 60000);
		return stop;
	} catch (e) {
		release();
		throw e;
	}
}
export interface OnlineVoice {
	synthesize(text: string, language: string): Promise<string>;
}
export class Player {
	private token = 0;
	private cancel?: () => void;
	private cache = new Map<string, string>();
	constructor(readonly db: VoiceDB) {}
	voices(language = 'german') {
		return (
			window.speechSynthesis
				?.getVoices()
				.filter(
					(v) => v.localService && v.lang.split(/[-_]/)[0]?.toLowerCase() === locales[language],
				) ?? []
		);
	}
	stop() {
		this.token++;
		this.cancel?.();
		this.cancel = undefined;
	}
	private async dictionary(q: Question) {
		const language = q.item.language ?? 'german';
		const key = JSON.stringify([this.db.plugin.dictionaryDevice, language, q.kind, q.text]);
		if (this.cache.has(key)) return this.cache.get(key);
		const p = this.db.plugin;
		for (const d of p.settings.dictionaries) {
			if (d.kind !== 'local' || !sourceMatches(d, language, p.dictionaryDevice)) continue;
			try {
				const { entries } = await lookupLocal(
					p.app.vault,
					sourceLocation(d, p.dictionaryDevice),
					q.kind === 'Example' ? q.item.word : q.text,
				);
				for (const entry of entries) {
					const track = entry.pronunciations?.find((t) =>
						q.kind === 'Example'
							? t.kind === 'example' && clean(t.transcript ?? '') === clean(q.text)
							: t.kind === 'word' && clean(entry.headword ?? '') === clean(q.text),
					);
					if (track) {
						const url = await entry.loadAudio(track.resource);
						if (url) {
							if (this.cache.size >= 120) this.cache.delete(this.cache.keys().next().value!);
							this.cache.set(key, url);
							return url;
						}
					}
				}
			} catch {
				continue;
			}
		}
		return undefined;
	}
	private async url(source: Source, q: Question, o: Options) {
		if (source === 'My recordings') return this.db.selected(q.text, q.item.language)?.audio;
		if (source === 'Local dictionary') return this.dictionary(q);
		const voices = this.voices(q.item.language);
		return voices.find((v) => v.name === o.voice) ?? voices[0];
	}
	async run(q: Question, o: Options, check = false) {
		if (!check) this.stop();
		const token = this.token;
		q.failures = [];
		for (const source of o.priority) {
			try {
				const data = await this.url(source, q, o);
				if (token !== this.token) return false;
				if (data) {
					if (!check) await this.output(data, o.speed, q.text);
					if (token !== this.token) return false;
					q.source = source;
					q.missing = false;
					return true;
				}
			} catch (e) {
				if (token !== this.token) return false;
				if (e instanceof DOMException && e.name === 'NotAllowedError')
					throw Error('Press Play to enable audio.');
			}
			q.failures.push(source);
		}
		q.missing = true;
		return false;
	}
	output(data: string | SpeechSynthesisVoice, speed = 1, text = '') {
		return new Promise<void>((resolve, reject) => {
			const audio = typeof data === 'string' ? new Audio(data) : undefined;
			const timer = window.setTimeout(() => {
				end(Error('Playback timed out.'));
			}, 90000);
			let finished = false;
			const end = (error?: unknown) => {
				if (finished) return;
				finished = true;
				window.clearTimeout(timer);
				this.cancel = undefined;
				audio?.pause();
				if (!audio && error) speechSynthesis.cancel();
				if (error) reject(error instanceof Error ? error : Error('Playback failed.'));
				else resolve();
			};
			this.cancel = () => end(Error('Stopped'));
			if (audio) {
				audio.playbackRate = speed;
				audio.onended = () => end();
				audio.onerror = () => end(Error('Audio unavailable'));
				void audio.play().catch(end);
			} else if (typeof data !== 'string') {
				const u = new SpeechSynthesisUtterance(text);
				u.lang = data.lang;
				u.voice = data;
				u.rate = speed;
				u.onend = () => end();
				u.onerror = () => end(Error('Speech synthesis failed.'));
				speechSynthesis.speak(u);
			}
		});
	}
}
