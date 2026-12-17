import { expect, test } from 'bun:test';
import { isTaste, tasteBias } from './mix-taste';

test('escuta sem nota é neutra; uma preferência salva prioriza o par ordenado', () => {
	const sample = { id: crypto.randomUUID(), group: 6, seconds: 3, bass: false, saved: false, updated: Date.now() };
	expect(isTaste(sample)).toBe(true);
	expect(isTaste({ ...sample, title: 'private' })).toBe(false);
	expect(tasteBias([sample], 6, 3, false)).toBe(0);
	const saved = { ...sample, saved: true };
	expect(tasteBias([saved], 6, 3, false)).toBeGreaterThan(tasteBias([saved], 7, 3, false));
	expect(tasteBias([{ ...sample, rating: 0 }], 6, 3, false)).toBeLessThan(0);
});
