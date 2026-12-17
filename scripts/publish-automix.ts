import { put } from '@vercel/blob';
import { readFile } from 'node:fs/promises';
import { MIX_BACKBONE, ORIGINAL_HEAD } from '../packages/core/src/mix-learning';
import { activePointer, pointer, readRelease, sha256 } from '../server/automix/store';
import { checkMixParity, DEFAULT_MODEL } from '../web/automix';
import { verifyRelease } from '../web/mix-community';

// Operator-only: a trainer can read samples, but cannot change the live model.
const [command, target, expected] = process.argv.slice(2);
const previous = await activePointer();
let release: string;
let content: string | null;
if (command === 'original') {
	const { weights, meta } = DEFAULT_MODEL;
	content = JSON.stringify({ backbone: MIX_BACKBONE, head_w: weights.head_w, head_b: weights.head_b,
		parity: meta?.parity_sigmoid, dataset: meta?.dataset, train: meta?.train_candidates,
		validation: meta?.val_candidates, loss: meta?.val_loss });
	release = ORIGINAL_HEAD;
} else if (command === 'publish' && target && expected) {
	content = await readFile(target, 'utf8');
	release = expected;
} else if (command === 'rollback' && target) {
	({ release, content } = await readRelease(target));
} else {
	throw new Error('Use original | publish <candidato.json> <sha256 aprovado> | rollback <sha256 ou bundled>');
}
await verifyRelease({ release, content }, checkMixParity);
const options = { access: 'private', contentType: 'application/json', addRandomSuffix: false } as const;
if (command !== 'rollback' && content) {
	if (release !== sha256(content)) throw new Error('SHA-256 não confere');
	try {
		await put(`automix/v1/${release}.json`, content, options);
	} catch (error) {
		// An identical, previously staged artifact can be reused after a failed promotion.
		if ((await readRelease(release)).content !== content) throw error;
	}
}
await verifyRelease(await readRelease(release), checkMixParity);
if (release !== previous?.release) {
	await put(pointer, JSON.stringify({ release, previous: previous?.release ?? 'bundled' }), {
		...options, cacheControlMaxAge: 60, ifMatch: previous?.etag,
	});
}
if ((await activePointer())?.release !== release) throw new Error('A versão ativa mudou');
console.log({ release, previous: previous?.release ?? 'bundled' });
