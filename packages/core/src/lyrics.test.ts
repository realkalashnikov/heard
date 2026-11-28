import { expect, test } from "bun:test";
import { bestLyrics, parseLrc } from "./lyrics";

test("refrões repetidos preservam os tempos; sincronização ganha de texto simples", () => {
	const lines = parseLrc("[01:00][00:01.50]refrão");
	expect(lines.map((l) => l.time)).toEqual([1.5, 60]);
	const synced = { provider: "LRCLIB", lines };
	const word = {
		provider: "Deezer",
		lines: [{ ...lines[0], words: [{ text: "refrão", start: 1.5, end: 2 }] }],
	};
	expect(
		bestLyrics([
			null,
			{ provider: "Musixmatch", lines: [], plain: "refrão" },
			synced,
		]),
	).toBe(synced);
	expect(bestLyrics([synced, word])).toBe(word);
});
