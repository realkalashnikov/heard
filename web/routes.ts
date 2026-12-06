import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import type { Kind } from "../packages/core/src/catalog";

const paths = {
	home: "",
	search: "buscar",
	library: "biblioteca",
	queue: "fila",
	lyrics: "letras",
	playing: "tocando",
	mix: "studio",
	settings: "ajustes",
	jam: "integracoes/jam",
	lastfm: "integracoes/lastfm",
	discord: "integracoes/discord",
	spotify: "integracoes/spotify",
} as const;

type SimplePage = Exclude<keyof typeof paths, "search" | "library" | "settings">;
export type SettingsTab = "general" | "lyrics" | "updates";
export type Route =
	| { page: SimplePage }
	| { page: "search"; query: string; kind: Kind }
	| { page: "library"; local: boolean }
	| { page: "settings"; tab: SettingsTab }
	| { page: "detail"; kind: "album" | "artist"; id: string }
	| { page: "playlist"; id: string };
export type Page = Route["page"];
export type MainPage = keyof typeof paths;
type RouteOptions = { replace?: boolean; scroll?: boolean };

function callbackPage(hash: string) {
	if (hash.startsWith("#lastfm=")) return "lastfm";
	if (/^#jam=[A-Za-z0-9]{4,12}$/i.test(hash)) return "jam";
}

export function readRoute(url: URL, queryRouting: boolean): Route {
	const integration = callbackPage(url.hash);
	if (integration) return { page: integration };
	const params = url.searchParams;
	const path = (queryRouting ? params.get("tela") ?? "" : url.pathname.slice(1)).replace(/\/+$/, "");
	if (path === paths.search) {
		const kind = params.get("tipo");
		return { page: "search", query: (params.get("q") ?? "").slice(0, 180), kind: kind === "album" || kind === "artist" ? kind : "song" };
	}
	if (path === paths.library) return { page: "library", local: params.get("secao") === "local" };
	if (path === paths.settings) {
		const tab = params.get("aba");
		return { page: "settings", tab: tab === "letras" ? "lyrics" : tab === "atualizacoes" ? "updates" : "general" };
	}
	const match = /^(album|artista|playlist)\/([\w-]{3,100})$/.exec(path);
	if (match) {
		const [, type, id] = match;
		if (type === "playlist") return { page: "playlist", id };
		return { page: "detail", kind: type === "album" ? "album" : "artist", id };
	}
	const page = (Object.keys(paths) as MainPage[]).find((page) => paths[page] === path);
	return page && page !== "search" && page !== "library" && page !== "settings"
		? { page }
		: { page: "home" };
}

export function routePath(route: Route, shellPath?: string): string {
	const params = new URLSearchParams();
	const { page } = route;
	const path = page === "playlist" ? `playlist/${route.id}`
		: page === "detail" ? `${route.kind === "artist" ? "artista" : "album"}/${route.id}`
		: paths[page];
	if (shellPath && path) params.set("tela", path);
	if (page === "search") {
		if (route.query) params.set("q", route.query);
		if (route.kind !== "song") params.set("tipo", route.kind);
	}
	if (page === "library" && route.local) params.set("secao", "local");
	if (page === "settings" && route.tab !== "general") {
		params.set("aba", route.tab === "lyrics" ? "letras" : "atualizacoes");
	}
	return `${shellPath ?? `/${path}`}${params.size ? `?${params}` : ""}`;
}

function shellPath() {
	// Pages and the WebView serve a single entry document and have no SPA rewrite.
	return isTauri() || import.meta.env.BASE_URL !== "/" ? location.pathname : undefined;
}

export function routeHref(route: Route) {
	return routePath(route, shellPath());
}

function currentRoute() {
	return readRoute(new URL(location.href), Boolean(shellPath()));
}

export function useRoute() {
	const [route, setRoute] = useState(currentRoute);
	useEffect(() => {
		function readLocation() {
			const next = currentRoute();
			// Service hooks still need the hash after navigation has selected their page.
			if (callbackPage(location.hash)) {
				history.replaceState(history.state, "", routeHref(next) + location.hash);
				window.scrollTo({ top: 0 });
			}
			setRoute(next);
		}
		readLocation();
		window.addEventListener("popstate", readLocation);
		window.addEventListener("hashchange", readLocation);
		return () => {
			window.removeEventListener("popstate", readLocation);
			window.removeEventListener("hashchange", readLocation);
		};
	}, []);

	const navigate = useCallback((next: Route, { replace, scroll = true }: RouteOptions = {}) => {
		const href = routeHref(next);
		if (href === location.pathname + location.search + location.hash) return;
		if (replace) history.replaceState(history.state, "", href);
		else history.pushState({ heardBack: true }, "", href);
		setRoute(next);
		if (scroll) window.scrollTo({ top: 0 });
	}, []);
	const back = useCallback((fallback: Route) => {
		if (history.state?.heardBack === true) history.back();
		else navigate(fallback, { replace: true });
	}, [navigate]);
	return { route, navigate, back };
}
