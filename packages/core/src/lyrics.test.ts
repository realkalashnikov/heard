import { expect, test } from "bun:test";
import { bestLyrics, parseLrc, parseWriters } from "./lyrics";

test("refrões repetidos preservam os tempos; sincronização ganha de texto simples", () => {
	const lines = parseLrc("[01:00][00:01.50]refrão");
	expect(lines.map((l) => l.time)).toEqual([1.5, 60]);
	const synced = { provider: "LRCLIB", lines };
	const word = {
		provider: "Deezer",
		lines: [{ ...lines[0], words: [{ text: "refrão", start: 1.5, end: 2 }] }],
		writers: ["Marina Sena", "Iuri Rio Branco"],
	};
	expect(
		bestLyrics([
			null,
			{ provider: "Musixmatch", lines: [], plain: "refrão" },
			synced,
		]),
	).toEqual(synced);
	expect(bestLyrics([synced, word])).toEqual(word);
	expect(
		bestLyrics([
			synced,
			{ provider: "Deezer", lines: [], plain: "refrão", writers: ["Marina Sena"], copyright: "Lyrics © Sony" },
		]),
	).toEqual({
		...synced,
		writers: ["Marina Sena"],
		copyright: "Lyrics © Sony",
	});
});

test("parseWriters normaliza e remove duplicatas", () => {
	expect(parseWriters("Writer(s): Marina Sena, Iuri Rio Branco / Marina Sena & Gabriel")).toEqual([
		"Marina Sena",
		"Iuri Rio Branco",
		"Gabriel",
	]);
});
