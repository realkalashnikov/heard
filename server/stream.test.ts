import { expect, test } from "bun:test";
import { parseByteRange, pickAudioFormat } from "./stream";

test("parseByteRange clamps open and large ranges to max chunk", () => {
	expect(parseByteRange(undefined, 3_000_000)).toEqual({ kind: "full" });
	expect(parseByteRange("bytes=0-", 5_000_000, 1_048_576)).toEqual({
		kind: "partial",
		start: 0,
		end: 1_048_575,
	});
	expect(parseByteRange("bytes=2000000-4500000", 5_000_000, 1_048_576)).toEqual({
		kind: "partial",
		start: 2_000_000,
		end: 3_048_575,
	});
	expect(parseByteRange("bytes=0-1", 5_000_000, 1_048_576)).toEqual({
		kind: "partial",
		start: 0,
		end: 1,
	});
	expect(parseByteRange("bytes=-500", 5_000_000, 1_048_576)).toEqual({
		kind: "partial",
		start: 4_999_500,
		end: 4_999_999,
	});
	expect(parseByteRange("bytes=6000000-", 5_000_000)).toEqual({
		kind: "invalid",
		total: 5_000_000,
	});
	expect(parseByteRange("items=0-10", 5_000_000)).toEqual({
		kind: "invalid",
		total: 5_000_000,
	});
});

test("pickAudioFormat chooses opus or aac and skips dubbed/video formats", () => {
	const formats = [
		{
			itag: 18,
			url: "https://example.invalid/video",
			mime_type: "video/mp4",
			bitrate: 500_000,
			has_audio: true,
			has_video: true,
		},
		{
			itag: 140,
			url: "https://example.invalid/aac",
			mime_type: 'audio/mp4; codecs="mp4a.40.2"',
			bitrate: 131_000,
			has_audio: true,
			has_video: false,
		},
		{
			itag: 251,
			url: "https://example.invalid/dubbed",
			mime_type: 'audio/webm; codecs="opus"',
			bitrate: 165_000,
			has_audio: true,
			has_video: false,
			is_dubbed: true,
		},
		{
			itag: 251,
			url: "https://example.invalid/opus",
			mime_type: 'audio/webm; codecs="opus"',
			bitrate: 160_000,
			has_audio: true,
			has_video: false,
		},
	];
	expect(pickAudioFormat(formats, "opus")?.url).toBe("https://example.invalid/opus");
	expect(pickAudioFormat(formats, "aac")?.url).toBe("https://example.invalid/aac");
	expect(pickAudioFormat([{ ...formats[0] }], "opus")).toBeUndefined();
});
