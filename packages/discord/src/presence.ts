import type { Entry } from "../../core/src/catalog";

export type Activity = {
	title: string;
	artist: string;
	album: string;
	cover?: string;
	start: number;
	end: number;
};

export type DiscordScopes = {
	music: boolean;
	karaoke: boolean;
	studio: boolean;
	lastfm: boolean;
	lyrics: boolean;
	queue: boolean;
	search: boolean;
	browsing: boolean;
};

export const DEFAULT_DISCORD_SCOPES: DiscordScopes = {
	music: true,
	karaoke: true,
	studio: true,
	lastfm: true,
	lyrics: true,
	queue: true,
	search: true,
	browsing: true,
};

export const DISCORD_SCOPE_META: ReadonlyArray<{
	key: keyof DiscordScopes;
	label: string;
	hint: string;
}> = [
	{
		key: "music",
		label: "Ouvindo música",
		hint: "Mostra faixa atual, artista, capa e barra de tempo.",
	},
	{
		key: "karaoke",
		label: "Modo Karaokê",
		hint: "Indica quando você está cantando com redução vocal ativa.",
	},
	{
		key: "studio",
		label: "Transition Studio",
		hint: "Exibe quando você está testando ou ajustando transições.",
	},
	{
		key: "lastfm",
		label: "Explorando o Last.fm",
		hint: "Mostra quando você está vendo estatísticas e rankings.",
	},
	{
		key: "lyrics",
		label: "Acompanhando letras",
		hint: "Mostra quando você está lendo letras sincronizadas.",
	},
	{
		key: "queue",
		label: "Organizando a fila",
		hint: "Mostra quantas faixas estão na sua fila ao montá-la.",
	},
	{
		key: "search",
		label: "Buscando músicas",
		hint: "Exibe que você está explorando o catálogo (sem expor sua busca).",
	},
	{
		key: "browsing",
		label: "Navegação geral",
		hint: "Exibe atividade ao navegar no Início, Biblioteca ou álbuns.",
	},
];

export type AppPresenceContext = {
	page: string;
	playing: boolean;
	track?: Entry;
	position: number;
	duration: number;
	karaokeActive?: boolean;
	lastfmUser?: string;
	queueCount?: number;
	detailTitle?: string;
	sessionStart?: number;
};

function httpsCover(cover?: string): string | undefined {
	return cover?.startsWith("https://") ? cover : undefined;
}

export function listening(
	track: Entry,
	position: number,
	duration: number,
	now = Date.now(),
): Activity {
	const start = Math.floor(now / 1000 - Math.max(0, position));
	return {
		title: track.title,
		artist: track.artist,
		album: track.album ?? "",
		cover: httpsCover(track.cover),
		start,
		end: duration > 0 ? start + Math.round(duration) : 0,
	};
}

export function buildActivity(
	ctx: AppPresenceContext,
	scopes: DiscordScopes,
	now = Date.now(),
): Activity | null {
	const since = ctx.sessionStart
		? Math.floor(ctx.sessionStart / 1000)
		: Math.floor(now / 1000);

	// 1. Active playback always takes priority (enriched by Studio / Karaoke / Lyrics if enabled)
	if (ctx.playing && ctx.track && scopes.music) {
		const base = listening(ctx.track, ctx.position, ctx.duration, now);
		if (ctx.page === "mix" && scopes.studio) {
			return {
				...base,
				title: `Mixando · ${base.title}`,
				album: base.album
					? `Transition Studio · ${base.album}`
					: "Transition Studio",
			};
		}
		if (ctx.karaokeActive && scopes.karaoke) {
			return {
				...base,
				title: `🎤 ${base.title}`,
				album: base.album ? `Karaokê · ${base.album}` : "Karaokê no Heard",
			};
		}
		if (ctx.page === "lyrics" && scopes.lyrics) {
			return {
				...base,
				album: base.album ? `Letras · ${base.album}` : "Acompanhando letras",
			};
		}
		return base;
	}

	// 2. Idle / paused rich activity across the rest of the app
	if (ctx.page === "mix" && scopes.studio) {
		return {
			title: "Estúdio de Transições",
			artist: ctx.track
				? `Preparando mix · ${ctx.track.title}`
				: "Ajustando mixagens no Heard",
			album: "Transition Studio",
			cover: httpsCover(ctx.track?.cover),
			start: since,
			end: 0,
		};
	}

	if (ctx.page === "lastfm" && scopes.lastfm) {
		return {
			title: "Explorando o Last.fm",
			artist: ctx.lastfmUser
				? `Perfil @${ctx.lastfmUser}`
				: "Estatísticas e rankings musicais",
			album: "Heard · Last.fm",
			start: since,
			end: 0,
		};
	}

	if (ctx.page === "lyrics" && scopes.lyrics) {
		return {
			title: ctx.track ? `Letras · ${ctx.track.title}` : "Acompanhando letras",
			artist: ctx.track?.artist || "Letras sincronizadas no Heard",
			album: ctx.track?.album || "Heard · Letras",
			cover: httpsCover(ctx.track?.cover),
			start: since,
			end: 0,
		};
	}

	if (ctx.page === "queue" && scopes.queue) {
		const count = ctx.queueCount ?? 0;
		return {
			title: "Organizando a fila",
			artist:
				count > 0
					? `${count} faixa${count === 1 ? "" : "s"} na fila`
					: "Montando próxima sequência",
			album: "Heard",
			cover: httpsCover(ctx.track?.cover),
			start: since,
			end: 0,
		};
	}

	if (ctx.page === "search" && scopes.search) {
		return {
			title: "Pesquisando músicas",
			artist: "Explorando o catálogo",
			album: "Heard",
			start: since,
			end: 0,
		};
	}

	if (ctx.page === "detail" && scopes.browsing) {
		return {
			title: ctx.detailTitle
				? `Explorando ${ctx.detailTitle}`
				: "Explorando álbum",
			artist: "Catálogo musical",
			album: "Heard",
			start: since,
			end: 0,
		};
	}

	if ((ctx.page === "home" || ctx.page === "library") && scopes.browsing) {
		return {
			title:
				ctx.page === "library"
					? "Explorando a Biblioteca"
					: "No Início do Heard",
			artist: "Escolhendo o que ouvir",
			album: "Heard",
			start: since,
			end: 0,
		};
	}

	return null;
}
