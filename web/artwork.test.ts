import { expect, test } from "bun:test";
import { extractPalette } from "./artwork";

test("extractPalette captura 4 cores distintas por quadrante e preserva vibração", () => {
	const size = 4;
	const data = new Uint8ClampedArray(size * size * 4);
	const setPx = (x: number, y: number, r: number, g: number, b: number) => {
		const i = (y * size + x) * 4;
		data[i] = r;
		data[i + 1] = g;
		data[i + 2] = b;
		data[i + 3] = 255;
	};
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			if (y < 2 && x < 2) setPx(x, y, 210, 40, 90);
			else if (y < 2 && x >= 2) setPx(x, y, 40, 120, 220);
			else if (y >= 2 && x < 2) setPx(x, y, 30, 190, 110);
			else setPx(x, y, 230, 170, 35);
		}
	}
	const theme = extractPalette(data, size);
	expect(theme.palette).toHaveLength(4);
	expect(new Set(theme.palette).size).toBe(4);
	expect(theme.light).toBe(false);
	expect(theme.glow).toMatch(/^rgb\(\d+ \d+ \d+\)$/);
	expect(theme.tint).toMatch(/^rgb\(\d+ \d+ \d+\)$/);
});
