import {
	Books,
	Conversation,
	DotsThree,
	Faders,
	GearSix,
	House,
	MagnifyingGlass,
	Playlist,
	Queue,
	Quotes,
	SidebarSimple,
	UsersThree,
	Waveform,
	X,
} from "./icons";
import { useEffect, useRef } from "react";

const listen = [
	{ id: "home", name: "Início", icon: House },
	{ id: "search", name: "Buscar", icon: MagnifyingGlass },
	{ id: "library", name: "Biblioteca", icon: Books },
] as const;
const playback = [
	{ id: "queue", name: "Fila", icon: Queue },
	{ id: "lyrics", name: "Letras", icon: Quotes },
] as const;
const transitions = { id: "mix", name: "Transition Studio", icon: Faders } as const;
const settings = { id: "settings", name: "Ajustes", icon: GearSix } as const;
const integrations = [
	{ id: "jam", name: "Jam", icon: UsersThree },
	{ id: "lastfm", name: "Last.fm", icon: Waveform },
	{ id: "discord", name: "Discord", icon: Conversation },
	{ id: "spotify", name: "Spotify", icon: Playlist },
] as const;
type IntegrationPage = (typeof integrations)[number]["id"];
type Destination =
	| (typeof listen | typeof playback | typeof integrations)[number]
	| typeof transitions
	| typeof settings;
export type Page = Destination["id"] | "detail" | "playlist" | "playing";

export function integrationFromHash(hash: string): IntegrationPage | undefined {
	if (hash.startsWith("#lastfm=")) return "lastfm";
	if (/^#jam=[A-Za-z0-9]{4,12}$/i.test(hash)) return "jam";
}

export function Navigation({
	page,
	go,
	collapsed,
	onCollapse,
}: {
	page: Page;
	go: (page: Page) => void;
	collapsed: boolean;
	onCollapse: () => void;
}) {
	const more = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const wide = matchMedia("(min-width: 701px)");
		const dismiss = () => {
			if (wide.matches) more.current?.close();
		};
		wide.addEventListener("change", dismiss);
		return () => wide.removeEventListener("change", dismiss);
	}, []);

	function link({ id, name, icon: Icon }: Destination) {
		const active = id === page || (id === "library" && page === "playlist");
		return (
			<button
				type="button"
				key={id}
				aria-current={active ? "page" : undefined}
				aria-label={name}
				title={name}
				onClick={() => {
					more.current?.close();
					go(id);
				}}
			>
				<Icon weight={active ? "fill" : "regular"} />
				<span>{name}</span>
			</button>
		);
	}

	return (
		<>
			<aside className="rail" aria-label="Barra lateral">
				<div className="rail-head">
					<div className="wordmark">
						<img
							src={new URL("../src-tauri/icons/32x32.png", import.meta.url).href}
							width="26"
							height="26"
							alt="Heard"
						/>
						<span className="wordmark-label">heard</span>
					</div>
					<button
						type="button"
						className="icon rail-toggle"
						aria-label={
							collapsed ? "Expandir barra lateral" : "Recolher barra lateral"
						}
						aria-pressed={collapsed}
						onClick={onCollapse}
					>
						<SidebarSimple />
					</button>
				</div>

				<nav aria-label="Navegação principal">
					{listen.map(link)}
					<span className="rail-label">Reprodução</span>
					{playback.map(link)}
					{link(transitions)}
				</nav>
				<nav className="rail-integrations" aria-label="Integrações">
					<span className="rail-label">Integrações</span>
					{integrations.map(link)}
				</nav>
				<nav className="rail-foot" aria-label="Preferências">
					{link(settings)}
				</nav>
			</aside>

			<nav className="mobile-nav" aria-label="Navegação móvel">
				{listen.map(link)}
				<button
					type="button"
					aria-haspopup="dialog"
					className={page !== "playlist" && !listen.some((item) => item.id === page) ? "selected" : ""}
					onClick={() => more.current?.showModal()}
				>
					<DotsThree weight="bold" />
					<span>Mais</span>
				</button>
			</nav>

			<dialog
				className="more-sheet"
				ref={more}
				aria-labelledby="more-title"
				onCancel={() => more.current?.close()}
				onMouseDown={(e) => {
					if (e.target === more.current) more.current.close();
				}}
			>
				<div className="more-content">
					<header>
						<h2 id="more-title">Mais</h2>
						<button
							type="button"
							className="icon"
							aria-label="Fechar menu"
							onClick={() => more.current?.close()}
						>
							<X />
						</button>
					</header>
					<nav aria-label="Reprodução e ajustes">
						{[...playback, transitions, settings].map(link)}
					</nav>
					<nav aria-labelledby="more-integrations">
						<h3 id="more-integrations">Integrações</h3>
						{integrations.map(link)}
					</nav>
				</div>
			</dialog>
		</>
	);
}
