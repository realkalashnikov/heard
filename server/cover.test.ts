import { expect, test } from "bun:test";
import { pickCover } from "./cover";

test("pickCover matches normalized edition titles and prefers big artwork", () => {
	const url = pickCover(
		[
			{
				title: "Random Access Memories",
				artist: { name: "Daft Punk" },
				cover_medium: "https://cdn.example/med.jpg",
				cover_big: "https://cdn.example/big.jpg",
			},
		],
		"album",
		"Daft Punk",
		"Random Access Memories (10th Anniversary Edition)",
	);
	expect(url).toBe("https://cdn.example/big.jpg");
	expect(
		pickCover(
			[
				{
					name: "Beyoncé",
					picture_big: "https://cdn.example/b.jpg",
				},
			],
			"artist",
			"Beyonce",
			"Beyonce",
		),
	).toBe("https://cdn.example/b.jpg");
});
