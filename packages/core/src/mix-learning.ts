export const MIX_DATASET = 'heard-preference-v1';
export const MIX_BACKBONE = 'automix-v3-gtzan-1';
// Content address of the original, unmodified Colab head, not a human evaluation.
export const ORIGINAL_HEAD = 'da23196068d64840ff77beb77fb73367bb769ba4105abf47602c3d6a1b9ca684';
export const MIX_STYLES = ['clean', 'bass_swap', 'lowpass_sweep', 'highpass_exit', 'echo_out', 'reverb_wash', 'vinyl_brake'] as const;
export type MixStyle = typeof MIX_STYLES[number];

export type Recipe = {
	cueOut: number;
	cueIn: number;
	seconds: number;
	rate: number;
	gainB: number;
	tweaks: {
		bassSwap?: boolean;
		filterHz?: number;
		resonance?: number;
		echo?: number;
		echoBeats?: number;
		reverb?: number;
	};
};

export type Contribution = {
	schema: typeof MIX_DATASET;
	id: string;
	pair: string;
	style: MixStyle;
	seq: number[][];
	glob: number[];
	rating: 0 | 1;
	bpm_match: boolean;
	source: 'auto' | 'studio';
	recipe: Recipe;
};

// Only the final layer changes. Audio, DSP gates and the feature extractor never arrive over the network.
export type MixHead = {
	backbone: typeof MIX_BACKBONE;
	head_w: number[][];
	head_b: number[];
	parity: number[];
	dataset: string;
	train: number;
	validation: number;
	baselineLoss?: number;
	loss: number;
};

export const digestPattern = /^[a-f0-9]{64}$/;
function between(value: unknown, min: number, max: number): value is number {
	return typeof value === 'number' && value >= min && value <= max;
}
function vector(value: unknown, length: number, min = 0, max = 1): value is number[] {
	return Array.isArray(value) && value.length === length && value.every(x => between(x, min, max));
}
function fields(value: unknown, names: string): value is Record<string, unknown> {
	const allowed = names.split(' ');
	return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).every(k => allowed.includes(k));
}

export function validContribution(v: unknown): v is Contribution {
	if (!fields(v, 'schema id pair style seq glob rating bpm_match source recipe') || v.schema !== MIX_DATASET ||
		typeof v.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v.id) ||
		typeof v.pair !== 'string' || !digestPattern.test(v.pair) || !MIX_STYLES.includes(v.style as MixStyle) ||
		!Array.isArray(v.seq) || v.seq.length !== 10 || !v.seq.every(row => vector(row, 16)) ||
		!vector(v.glob, 12, 0, 1.5) || v.glob.slice(2).some(n => n > 1) || (v.rating !== 0 && v.rating !== 1) ||
		typeof v.bpm_match !== 'boolean' || (v.source !== 'auto' && v.source !== 'studio')) return false;
	const r = v.recipe;
	if (!fields(r, 'cueOut cueIn seconds rate gainB tweaks') || !between(r.cueOut, 0, 14) || !between(r.cueIn, 0, 14) ||
		!between(r.seconds, 0.16, 12) || Math.abs(r.seconds / 12 - v.glob[11]) > 0.0001 ||
		!between(r.rate, 0.92, 1.08) || !between(r.gainB, 0, 1.25)) return false;
	const fx = r.tweaks;
	return fields(fx, 'bassSwap filterHz resonance echo echoBeats reverb') &&
		(fx.bassSwap === undefined || typeof fx.bassSwap === 'boolean') &&
		(fx.filterHz === undefined || between(fx.filterHz, 250, 18000)) &&
		(fx.resonance === undefined || between(fx.resonance, 0.2, 4)) &&
		(fx.echo === undefined || between(fx.echo, 0, 0.4)) &&
		(fx.echoBeats === undefined || [0.25, 0.5, 0.75, 1].includes(fx.echoBeats as number)) &&
		(fx.reverb === undefined || between(fx.reverb, 0, 0.45));
}

export function validHead(h: unknown, release: string): h is MixHead {
	return fields(h, 'backbone head_w head_b parity dataset train validation baselineLoss loss') && h.backbone === MIX_BACKBONE &&
		Array.isArray(h.head_w) && h.head_w.length === 9 &&
		h.head_w.every(row => vector(row, 64, -2, 2)) && vector(h.head_b, 9, -2, 2) && vector(h.parity, 9) &&
		Number.isInteger(h.train) && between(h.train, 96, 1000000) && Number.isInteger(h.validation) && between(h.validation, 24, 1000000) &&
		(h.dataset === 'gtzan' ? release === ORIGINAL_HEAD :
			typeof h.dataset === 'string' && digestPattern.test(h.dataset) && between(h.baselineLoss, 0.001, 20) && between(h.loss, 0, h.baselineLoss * 0.99));
}
