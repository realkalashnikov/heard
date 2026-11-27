import { useRef, useState } from "react";
import type { Track } from "./audio";
import "./catalog.css";

export const featured: Track = {
	id: "923463",
	title: "Old Movie Ragtime Piano",
	artist: "Akashic Records",
	tone: 0,
	stream: {
		url: "https://prod-1.storage.jamendo.com/?trackid=923463&format=mp32",
		page: "https://www.jamendo.com/track/923463",
		license: "CC BY-NC-ND 3.0",
		terms: "https://creativecommons.org/licenses/by-nc-nd/3.0/",
	},
};

function https(value: unknown): value is string {
	return (
		typeof value === "string" &&
		URL.canParse(value) &&
		new URL(value).protocol === "https:"
	);
}

export function Catalog({
	add,
}: {
	add: (track: Track, play: boolean) => void;
}) {
	const [query, setQuery] = useState("");
	const [results, setResults] = useState<Track[]>([featured]);
	const [message, setMessage] = useState("");
	const request = useRef<AbortController | null>(null);
	async function search() {
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		setMessage("Buscando no catálogo…");
		setResults([]);
		try {
			const params = new URLSearchParams({
				q: query.trim(),
				source: "jamendo",
				page_size: "12",
				format: "json",
			});
			const response = await fetch(
				`https://api.openverse.org/v1/audio/?${params}`,
				{ signal: controller.signal },
			);
			if (!response.ok) throw new Error();
			const data = await response.json();
			const found: Track[] = [];
			for (const item of data.results) {
				if (
					!https(item.url) ||
					!https(item.foreign_landing_url) ||
					!https(item.license_url) ||
					typeof item.title !== "string" ||
					typeof item.creator !== "string"
				)
					continue;
				found.push({
					id: item.id,
					title: item.title,
					artist: item.creator,
					tone: 0,
					stream: {
						url: item.url,
						page: item.foreign_landing_url,
						terms: item.license_url,
						license: `CC ${String(item.license).toUpperCase()} ${item.license_version}`,
					},
				});
			}
			if (!controller.signal.aborted) {
				setResults(found);
				setMessage(
					found.length
						? `${found.length} resultados`
						: "Nenhuma faixa encontrada. Tente outro artista ou gênero.",
				);
			}
		} catch {
			if (!controller.signal.aborted)
				setMessage("Busca indisponível. Tente novamente em instantes.");
		}
	}
	return (
		<section aria-label="Catálogo de streaming" className="catalog">
			<span className="eyebrow">CATÁLOGO INDEPENDENTE　/　JAMENDO</span>
			<h2>O que vamos ouvir?</h2>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void search();
				}}
			>
				<input
					type="search"
					aria-label="Música, artista ou gênero"
					placeholder="Música, artista ou gênero"
					required
					value={query}
					onChange={(e) => setQuery(e.target.value)}
				/>
				<button type="submit" disabled={!query.trim()}>
					Buscar
				</button>
			</form>
			<p aria-live="polite">{message || "Seleção para começar"}</p>
			{results.map((t) => (
				<div className="result" key={t.id}>
					<div className="song">
						<b>{t.title}</b>
						<small>
							{t.artist} · <a href={t.stream?.page}>Fonte</a> ·{" "}
							<a href={t.stream?.terms}>{t.stream?.license}</a>
						</small>
					</div>
					<button
						type="button"
						onClick={() => add(t, true)}
						aria-label={`Tocar ${t.title}`}
					>
						Ouvir
					</button>
					<button
						type="button"
						aria-label={`Adicionar ${t.title} à fila`}
						onClick={() => add(t, false)}
					>
						＋ Fila
					</button>
				</div>
			))}
		</section>
	);
}
