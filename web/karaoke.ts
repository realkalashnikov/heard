import { readPreference, remember } from "./library";

export type KaraokeGrade = "S" | "A" | "B" | "C";

export type KaraokeScoreEntry = {
	id: string;
	trackId: string;
	title: string;
	artist: string;
	score: number;
	grade: KaraokeGrade;
	maxCombo: number;
	accuracy: number;
	at: number;
};

export type KaraokeLiveState = {
	active: boolean;
	error: string;
	score: number;
	combo: number;
	maxCombo: number;
	accuracy: number;
	grade: KaraokeGrade;
	level: number;
	pitchHz: number;
	verdict: "" | "Perfeito!" | "Ótimo" | "Quase";
};

export const INITIAL_KARAOKE_LIVE: KaraokeLiveState = {
	active: false,
	error: "",
	score: 0,
	combo: 0,
	maxCombo: 0,
	accuracy: 0,
	grade: "C",
	level: 0,
	pitchHz: 0,
	verdict: "",
};

export function karaokeGrade(score: number): KaraokeGrade {
	if (score >= 8200) return "S";
	if (score >= 6200) return "A";
	if (score >= 3800) return "B";
	return "C";
}

export function readKaraokeRanking(): KaraokeScoreEntry[] {
	const list = readPreference<KaraokeScoreEntry[]>("karaoke-ranking", []);
	return Array.isArray(list) ? list : [];
}

export function saveKaraokeScore(entry: Omit<KaraokeScoreEntry, "id" | "at">) {
	if (entry.score < 250) return readKaraokeRanking();
	const current = readKaraokeRanking();
	const existing = current.find((x) => x.trackId === entry.trackId);
	if (existing && existing.score >= entry.score) return current;
	const next: KaraokeScoreEntry[] = [
		{
			...entry,
			id: crypto.randomUUID(),
			at: Date.now(),
		},
		...current.filter((x) => x.trackId !== entry.trackId),
	]
		.sort((a, b) => b.score - a.score)
		.slice(0, 30);
	remember("karaoke-ranking", next);
	return next;
}

/** Fast autocorrelation vocal pitch estimator (80 Hz - 950 Hz). Returns 0 if unvoiced/quiet. */
export function estimatePitchHz(buf: Float32Array, sampleRate: number): {
	hz: number;
	rms: number;
	clarity: number;
} {
	let sumSq = 0;
	for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
	const rms = Math.sqrt(sumSq / buf.length);
	if (rms < 0.014) return { hz: 0, rms, clarity: 0 };

	const minLag = Math.max(16, Math.floor(sampleRate / 950));
	const maxLag = Math.min(Math.floor(buf.length / 2), Math.ceil(sampleRate / 80));
	let bestLag = 0;
	let bestCorr = 0;

	for (let lag = minLag; lag <= maxLag; lag += 2) {
		let num = 0;
		let denA = 0;
		let denB = 0;
		const limit = buf.length - lag;
		for (let i = 0; i < limit; i += 2) {
			const a = buf[i];
			const b = buf[i + lag];
			num += a * b;
			denA += a * a;
			denB += b * b;
		}
		const corr = num / (Math.sqrt(denA * denB) + 1e-9);
		if (corr > bestCorr) {
			bestCorr = corr;
			bestLag = lag;
		}
	}

	if (bestCorr < 0.52 || bestLag === 0) return { hz: 0, rms, clarity: bestCorr };
	return { hz: sampleRate / bestLag, rms, clarity: bestCorr };
}

/** Start a real-time microphone Karaoke scoring session. Returns cleanup stop(). */
export async function startKaraokeMic(opts: {
	isSingingLine: () => boolean;
	onUpdate: (state: KaraokeLiveState) => void;
}): Promise<() => void> {
	if (!navigator.mediaDevices?.getUserMedia) {
		throw new Error("Microfone indisponível neste navegador.");
	}
	const stream = await navigator.mediaDevices.getUserMedia({
		audio: {
			echoCancellation: true,
			noiseSuppression: true,
			autoGainControl: false,
		},
	});
	const ctx = new AudioContext();
	const source = ctx.createMediaStreamSource(stream);
	const analyser = ctx.createAnalyser();
	analyser.fftSize = 2048;
	source.connect(analyser);

	const buf = new Float32Array(analyser.fftSize);
	let stopped = false;
	let raf = 0;
	let lastTick = performance.now();
	let score = 0;
	let combo = 0;
	let maxCombo = 0;
	let hitFrames = 0;
	let totalVocalFrames = 0;
	let lastPitch = 0;
	let verdict: KaraokeLiveState["verdict"] = "";

	const tick = () => {
		if (stopped) return;
		const now = performance.now();
		if (now - lastTick >= 120) {
			lastTick = now;
			analyser.getFloatTimeDomainData(buf);
			const { hz, rms, clarity } = estimatePitchHz(buf, ctx.sampleRate);
			const level = Math.min(1, rms * 8);
			const lineActive = opts.isSingingLine();

			if (lineActive) {
				totalVocalFrames += 1;
				if (hz > 0 && clarity >= 0.56) {
					const pitchStable =
						lastPitch > 0 && Math.abs(Math.log2(hz / lastPitch)) < 0.25;
					const gain = pitchStable && clarity >= 0.72 ? 58 : 34;
					hitFrames += 1;
					combo += 1;
					if (combo > maxCombo) maxCombo = combo;
					const mult = Math.min(2.2, 1 + Math.floor(combo / 10) * 0.15);
					score = Math.min(10_000, Math.round(score + gain * mult));
					verdict = gain >= 55 ? "Perfeito!" : "Ótimo";
					lastPitch = hz;
				} else if (rms > 0.022) {
					// Singing rhythmically even if breathy/rap/unvoiced
					hitFrames += 0.6;
					score = Math.min(10_000, Math.round(score + 16));
					verdict = "Quase";
				} else {
					combo = Math.max(0, combo - 1);
					if (combo === 0) verdict = "";
				}
			}

			const accuracy =
				totalVocalFrames > 0
					? Math.min(100, Math.round((hitFrames / totalVocalFrames) * 100))
					: 0;
			opts.onUpdate({
				active: true,
				error: "",
				score,
				combo,
				maxCombo,
				accuracy,
				grade: karaokeGrade(score),
				level,
				pitchHz: Math.round(hz),
				verdict,
			});
		}
		raf = requestAnimationFrame(tick);
	};

	raf = requestAnimationFrame(tick);

	return () => {
		stopped = true;
		cancelAnimationFrame(raf);
		source.disconnect();
		for (const t of stream.getTracks()) t.stop();
		void ctx.close().catch(() => {});
	};
}
