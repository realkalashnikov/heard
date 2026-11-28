import { expect, test } from "bun:test";
import { matches, parseRichsync } from "./lyrics";

test("richsync uses offsets from the verse and preserves whitespace tokens", () => {
	const [line] = parseRichsync(
		JSON.stringify([
			{
				ts: 12,
				te: 14,
				x: "one two",
				l: [
					{ c: "one", o: 0 },
					{ c: " ", o: 0.7 },
					{ c: "two", o: 0.8 },
				],
			},
		]),
	);
	expect(line.words).toEqual([
		{ text: "one ", start: 12, end: 12.7 },
		{ text: "two", start: 12.8, end: 14 },
	]);
});

test("matches accepts featuring differences with matching duration and rejects remixes or decoys", () => {
	const query = {
		title: "Instant Crush (feat. Julian Casablancas)",
		artist: "Daft Punk, Julian Casablancas",
		album: "Random Access Memories",
		duration: 337,
		id: "a5uQMwRMHcs",
	};
	expect(matches(query, "Instant Crush", "Daft Punk", 337)).toBe(true);
	expect(matches(query, "Instant Crush (Remix)", "Daft Punk", 337)).toBe(false);
	expect(matches(query, "NOKIA", "Drake", 241)).toBe(false);
	expect(matches(query, "Instant Crush", "Daft Punk", 290)).toBe(false);
});
