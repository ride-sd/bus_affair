#!/usr/bin/env node
// Finds tempo and beat/downbeat positions of an audio file (no dependencies besides ffmpeg).
// Usage: node scripts/wrapped/beats.mjs <audio> [--from 0] [--len 90]   (prints JSON)
import { execFileSync } from 'node:child_process';

export function analyze(file, from = 0, len = 90, lowpass = 0, fixedBpm = 0) { // lowpass (Hz) > 0 listens to the bass/kick only
	const SR = 8000, HOP = 64; // 8ms resolution
	const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(from), '-t', String(len), '-i', file, ...(lowpass ? ['-af', `lowpass=f=${lowpass}`] : []), '-ac', '1', '-ar', String(SR), '-f', 's16le', '-'], { maxBuffer: 1 << 30 });
	const n = Math.floor(pcm.length / 2), s = new Int16Array(pcm.buffer, pcm.byteOffset, n);
	// energy per hop (window = 4 hops), log-compressed, positive differences = onset strength
	const frames = Math.floor(n / HOP) - 4, e = new Float64Array(frames);
	for (let f = 0; f < frames; f++) {
		let sum = 0;
		for (let i = f * HOP; i < f * HOP + HOP * 4; i++) sum += s[i] * s[i];
		e[f] = Math.log1p(sum / (HOP * 4) / 1e3);
	}
	const env = new Float64Array(frames);
	for (let f = 1; f < frames; f++) env[f] = Math.max(0, e[f] - e[f - 1]);
	const dt = HOP / SR;
	// comb score: sum of onset strength (max-pooled +-1 frame) at phase + k*beat
	const at = (t) => { const i = Math.round(t / dt); return i < 1 || i >= frames - 1 ? 0 : Math.max(env[i - 1], env[i], env[i + 1]); };
	let best = { score: -1 };
	const scores = [];
	for (let bpm = fixedBpm ? fixedBpm : 80; bpm <= (fixedBpm ? fixedBpm + 0.001 : 180); bpm += 0.1) {
		const beat = 60 / bpm;
		for (let ph = 0; ph < beat; ph += dt) {
			let sc = 0, k = 0;
			for (let t = ph; t < len - 1; t += beat, k++) sc += at(t);
			sc /= k;
			scores.push(sc);
			if (sc > best.score) best = { score: sc, bpm, phase: ph, beat };
		}
	}
	const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
	// which beat of the bar is the downbeat (4/4): the beat index (mod 4) with most onset energy
	const barSum = [0, 0, 0, 0];
	let k = 0;
	for (let t = best.phase; t < len - 1; t += best.beat, k++) barSum[k % 4] += at(t);
	const down = barSum.indexOf(Math.max(...barSum));
	const firstDown = best.phase + down * best.beat;
	// loudness over time (1s buckets) to find where the music really starts
	const loud = [];
	for (let sec = 0; sec < len; sec++) {
		let sum = 0, c = 0;
		for (let i = sec * SR; i < Math.min(n, (sec + 1) * SR); i++, c++) sum += s[i] * s[i];
		loud.push(Math.sqrt(sum / Math.max(1, c)));
	}
	const med = [...loud].sort((a, b) => a - b)[Math.floor(loud.length / 2)];
	const startSec = loud.findIndex((v) => v > 0.6 * med);
	return {
		file, bpm: +best.bpm.toFixed(2), beat: +best.beat.toFixed(4), firstBeat: +(from + best.phase).toFixed(3),
		firstDownbeat: +(from + firstDown).toFixed(3), downbeatSpread: barSum.map((v) => +(v / Math.max(...barSum)).toFixed(2)),
		confidence: +(best.score / mean).toFixed(2), loudStartsAt: from + startSec
	};
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const args = process.argv.slice(2);
	const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args[i + 1]) : d; };
	const file = args.find((a) => !a.startsWith('--') && !/^\d/.test(a));
	if (!file) { console.error('Usage: beats.mjs <audio> [--from s] [--len s]'); process.exit(1); }
	console.log(JSON.stringify(analyze(file, opt('from', 0), opt('len', 90), opt('lowpass', 0), opt('bpm', 0)), null, 1));
}
