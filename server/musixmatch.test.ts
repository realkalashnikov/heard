import { expect, test } from "bun:test";
import { parseRichsync } from "./lyrics";

test("richsync uses offsets from the verse and preserves the final word duration", () => {
	const [line] = parseRichsync(
		JSON.stringify([
			{
				ts: 12,
				te: 14,
				x: "one two",
				l: [
					{ c: "one", o: 0 },
					{ c: " two", o: 0.8 },
				],
			},
		]),
	);
	expect(line.words).toEqual([
		{ text: "one", start: 12, end: 12.8 },
		{ text: " two", start: 12.8, end: 14 },
	]);
});
