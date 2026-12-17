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
	searchTerm: boolean;
	jam: boolean;
	mixing: boolean;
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
	searchTerm: false,
	jam: false,
	mixing: true,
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
		hint: "Mostra a aba Buscar, inclusive enquanto você ouve música.",
	},
	{ key: 'searchTerm', label: 'Termo pesquisado', hint: 'Com a busca ativa, mostra o texto confirmado com Enter ou ao abrir um resultado. Não mostra a digitação.' },
	{ key: 'jam', label: 'Jam', hint: 'Mostra a sala, seu papel e o número de pessoas, sem nomes ou código de convite.' },
	{ key: 'mixing', label: 'Mixando agora', hint: 'Indica uma transição em andamento e, com música ativada, as duas faixas.' },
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
	confirmedSearch?: string;
	jamCount?: number;
	jamHost?: boolean;
	mixingFrom?: string;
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

	const term = scopes.searchTerm && ctx.confirmedSearch?.trim().replace(/\s+/g, ' ').slice(0, 80);
	const jam = ctx.jamCount ? `${ctx.jamHost ? 'Organizando' : 'Em'} uma Jam · ${ctx.jamCount} ${ctx.jamCount === 1 ? 'pessoa' : 'pessoas'}` : 'Explorando Jam';
	const context = ctx.mixingFrom && scopes.mixing ? 'Mixando agora'
		: ctx.page === 'search' && scopes.search ? term ? `Buscando “${term}”` : 'Na aba Buscar'
		: scopes.jam && (ctx.jamCount || ctx.page === 'jam') ? jam : '';
	if (context) {
		if (ctx.playing && ctx.track && scopes.music) {
			const base = listening(ctx.track, ctx.position, ctx.duration, now);
			return { ...base, artist: `${context} · ${base.artist}`,
				title: ctx.mixingFrom && scopes.mixing ? `${ctx.mixingFrom.slice(0, 40)} → ${base.title}` : base.title };
		}
		return { title: context, artist: ctx.page === 'search' && scopes.search && !ctx.mixingFrom ? 'Explorando o catálogo' : 'Heard', album: '', start: since, end: 0 };
	}
	if (!scopes.music) ctx = { ...ctx, track: undefined };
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
