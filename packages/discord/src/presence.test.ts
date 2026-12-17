import { describe, expect, test } from "bun:test";
import type { Entry } from "../../core/src/catalog";
import {
	buildActivity,
	DEFAULT_DISCORD_SCOPES,
	listening,
} from "./presence";

const track: Entry = {
	kind: "song",
	source: "youtube",
	id: "abc123",
	title: "Midnight City",
	artist: "M83",
	album: "Hurry Up, We're Dreaming",
	seconds: 240,
	cover: "https://example.com/cover.jpg",
};

describe("Discord rich presence builder", () => {
	test('controle de contexto não publica digitação, ajustes ou música desativada', () => {
		const ctx = { page: 'search', playing: true, track, position: 2, duration: 240, confirmedSearch: 'geme baixo' };
		const opt = { ...DEFAULT_DISCORD_SCOPES, searchTerm: true, jam: true };
		for (const page of ['search','jam','lyrics','mix','settings','queue']) {
			expect(buildActivity({ ...ctx, page, jamCount: 3 }, opt, 10000)).toEqual(listening(track, 2, 240, 10000));
		}
		expect(buildActivity({ ...ctx, playing:false }, opt)?.title).toContain('geme baixo');
		expect(buildActivity(ctx, { ...opt, search: false })?.artist).toBe('M83');
		expect(buildActivity({ ...ctx, page: 'settings', playing: false }, opt)).toBeNull();
		expect(buildActivity({ ...ctx, playing:false, page: 'jam', jamCount: 3, jamHost: true }, opt)?.title).toContain('Organizando uma Jam · 3 pessoas');
		expect(buildActivity({ ...ctx, mixingFrom: 'Intro' }, opt)?.title).toBe('Intro ⇢ Midnight City');
		expect(JSON.stringify(buildActivity({ ...ctx, mixingFrom: 'Intro' }, { ...opt, music: false }))).not.toContain('Intro');
	});
	test("builds listening activity with timestamps", () => {
		const act = listening(track, 30, 240, 1_700_000_000_000);
		expect(act.title).toBe("Midnight City");
		expect(act.artist).toBe("M83");
		expect(act.end - act.start).toBe(240);
		expect(act.cover).toBe("https://example.com/cover.jpg");
	});

	test("enriches playing track with Karaoke when vocal attenuation active", () => {
		const act = buildActivity(
			{
				page: "playing",
				playing: true,
				track,
				position: 40,
				duration: 240,
				karaokeActive: true,
			},
			DEFAULT_DISCORD_SCOPES,
			1_700_000_000_000,
		);
		expect(act?.title).toBe("🎤 Midnight City");
		expect(act?.album).toContain("Karaokê");
	});

	test("respects disabled Karaoke scope while playing", () => {
		const act = buildActivity(
			{
				page: "playing",
				playing: true,
				track,
				position: 40,
				duration: 240,
				karaokeActive: true,
			},
			{ ...DEFAULT_DISCORD_SCOPES, karaoke: false },
			1_700_000_000_000,
		);
		expect(act?.title).toBe("Midnight City");
		expect(act?.album).toBe("Hurry Up, We're Dreaming");
	});

	test("shows Transition Studio activity when idle on mix page", () => {
		const act = buildActivity(
			{
				page: "mix",
				playing: false,
				track,
				position: 0,
				duration: 0,
				sessionStart: 1_700_000_000_000,
			},
			DEFAULT_DISCORD_SCOPES,
			1_700_000_010_000,
		);
		expect(act?.title).toBe("Estúdio de Transições");
		expect(act?.end).toBe(0);
	});

	test("returns null when category scope is disabled", () => {
		const act = buildActivity(
			{
				page: "lastfm",
				playing: false,
				position: 0,
				duration: 0,
				lastfmUser: "rafael",
			},
			{ ...DEFAULT_DISCORD_SCOPES, lastfm: false },
		);
		expect(act).toBeNull();
	});
});
