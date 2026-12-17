import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { type Contribution, MIX_BACKBONE, MIX_DATASET, ORIGINAL_HEAD, validContribution } from '../packages/core/src/mix-learning';
import { buildCandidateInputs, checkMixParity, DEFAULT_MODEL, extractTrackFeatures } from './automix';
import { verifyRelease } from './mix-community';

test('a receita do DSP cabe no POST; recusa áudio, metadados e curvas inválidas', () => {
	const wave = Float32Array.from({ length: 22050 * 6 }, (_, i) => Math.sin(i * .11) * Math.sin(i * .001));
	const features = extractTrackFeatures(wave, 22050);
	const vote: Contribution = {
		...buildCandidateInputs(features, features, 0, 0, 4),
		schema: MIX_DATASET, source: 'studio', pair: 'a'.repeat(64), id: crypto.randomUUID(),
		rating: 1, bpm_match: false, style: 'clean',
		recipe: { seconds: 4, cueOut: 0, cueIn: 0, gainB: 1, rate: 1, tweaks: { bassSwap: true, echoBeats: .5 } },
	};
	expect(validContribution(vote)).toBe(true);
	expect(JSON.stringify(vote).length).toBeLessThan(8192);
	for (const patch of [
		{ file: 'track.wav' }, { group: 42 }, { pair: 'artist' }, { audio: [1] }, { seq: vote.seq.slice(1) },
		{ glob: [...vote.glob.slice(0, 11), Infinity] }, { recipe: { ...vote.recipe, seconds: 1 } },
		{ recipe: { ...vote.recipe, tweaks: { title: 'track' } } }, { recipe: { ...vote.recipe, rate: 0 } },
	]) expect(validContribution({ ...vote, ...patch })).toBe(false);
});

const { weights, meta } = DEFAULT_MODEL;
const head = { backbone: MIX_BACKBONE, head_w: weights.head_w, head_b: weights.head_b, parity: meta?.parity_sigmoid,
	dataset: meta?.dataset, train: meta?.train_candidates, validation: meta?.val_candidates, loss: meta?.val_loss };
function releaseOf(data: object) {
	const content = JSON.stringify(data);
	return { release: createHash('sha256').update(content).digest('hex'), content };
}

test('publicação: diferencia original, versão candidata e reversão; valida hash e paridade', async () => {
	const original = releaseOf(head);
	expect(original.release).toBe(ORIGINAL_HEAD);
	expect((await verifyRelease(original, checkMixParity))?.head.dataset).toBe('gtzan');
	const next = { ...head, dataset: 'b'.repeat(64), baselineLoss: .6, loss: .55, train: 96, validation: 24 };
	expect((await verifyRelease(releaseOf(next), checkMixParity))?.head.loss).toBe(.55);
	for (const patch of [{ validation: 23 }, { train: 95 }, { loss: .595 }, { parity: Array(9).fill(.5) },
		{ head_w: [] }, { head_b: Array(9).fill(3) }, { backbone: 'other' }, { dataset: 'gtzan' }]) {
		await expect(verifyRelease(releaseOf({ ...next, ...patch }), checkMixParity)).rejects.toThrow();
	}
	await expect(verifyRelease({ ...original, content: `${original.content} ` }, checkMixParity)).rejects.toThrow();
	expect(await verifyRelease({ release: 'bundled', content: null }, checkMixParity)).toBeUndefined();
});
