import { useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import { PageHeading } from "./browse";
import { Playlist, UploadSimple } from "./icons";
import { JamPanel, type useJam } from "./jam";
import { LastfmSettings, LastfmTrack, type useLastfm } from "./lastfm";
import { type ImportedPlaylist, localLibrary } from "./library";
import { DiscordSettings, type useDiscord } from "./presence";
import { parseSpotifyPlaylists, resolveSpotifyPlaylist, type SpotifyPlaylist } from "./spotify-import";

export function IntegrationsView({ page, jam, lastfm, discord, track, onKaraoke, onExplore, onNotice, onSavePlaylist, onOpenPlaylist, onPlayPlaylist }: {
	page: "jam" | "lastfm" | "discord" | "spotify";
	jam: ReturnType<typeof useJam>;
	lastfm: ReturnType<typeof useLastfm>;
	discord: ReturnType<typeof useDiscord>;
	track?: Entry;
	onKaraoke: () => void;
	onExplore: (term: string) => void;
	onNotice: (message: string) => void;
	onSavePlaylist: (playlist: ImportedPlaylist) => Promise<void>;
	onOpenPlaylist: (playlist: ImportedPlaylist) => void;
	onPlayPlaylist: (entries: Entry[]) => void;
}) {
	const [showTrack, setShowTrack] = useState(false);
	if (page === "jam") return <JamPanel jam={jam} currentTrack={track} onOpenKaraoke={onKaraoke} onNotice={onNotice} />;
	if (page === "discord") return <DiscordSettings presence={discord} />;
	if (page === "spotify") return <SpotifyImport onSave={onSavePlaylist} onOpen={onOpenPlaylist} onPlay={onPlayPlaylist} />;
	return (
		<div className="service-page fm-page">
			<LastfmSettings integration={lastfm} onExplore={onExplore} />
			{lastfm.account && track?.artist && (
				<section className="service-section">
					<h2>Faixa atual</h2>
					<div className="service-surface">
						<div className="section-heading">
							<h3>{track.title}</h3>
							<button type="button" className="text-link" aria-expanded={showTrack} aria-controls="lastfm-track" onClick={() => setShowTrack(!showTrack)}>
								{showTrack ? "Ocultar detalhes" : "Ver detalhes"}
							</button>
						</div>
						<div id="lastfm-track" hidden={!showTrack}>
							{showTrack && <LastfmTrack key={track.id} account={lastfm.account} track={track} search={onExplore} />}
						</div>
					</div>
				</section>
			)}
		</div>
	);
}

function SpotifyImport({ onSave, onOpen, onPlay }: {
	onSave: (playlist: ImportedPlaylist) => Promise<void>;
	onOpen: (playlist: ImportedPlaylist) => void;
	onPlay: (entries: Entry[]) => void;
}) {
	const [sources, setSources] = useState<SpotifyPlaylist[]>([]);
	const [picked, setPicked] = useState(0);
	const [reading, setReading] = useState(false);
	const [progress, setProgress] = useState<number | null>(null);
	const [saving, setSaving] = useState(false);
	const [result, setResult] = useState<Awaited<ReturnType<typeof resolveSpotifyPlaylist>>>();
	const [saved, setSaved] = useState<ImportedPlaylist>();
	const [error, setError] = useState("");
	const active = useRef<AbortController | null>(null);
	const source = sources[picked];
	const busy = reading || progress !== null || saving;
	const localCount = result?.playlist.entries.filter(entry => entry.source === 'local').length ?? 0;
	useEffect(() => () => active.current?.abort(), []);

	async function readFile(file: File) {
		setReading(true);
		setError("");
		setResult(undefined);
		setSaved(undefined);
		setSources([]);
		setPicked(0);
		try {
			if (file.size > 10 * 1024 * 1024) throw new Error("Escolha um arquivo de até 10 MB.");
			const json: unknown = JSON.parse(await file.text());
			const playlists = parseSpotifyPlaylists(json);
			if (!playlists.length) throw new Error("Esse arquivo não contém playlists.");
			setSources(playlists);
		} catch (error) {
			setError(error instanceof SyntaxError ? "Não foi possível ler o JSON. Extraia o arquivo Playlist do pacote antes de abrir." :
				error instanceof Error ? error.message : "Não foi possível abrir o arquivo.");
		} finally {
			setReading(false);
		}
	}

	async function searchMatches() {
		if (!source?.tracks.length || active.current) return;
		const request = new AbortController();
		active.current = request;
		setError("");
		setResult(undefined);
		setSaved(undefined);
		setProgress(0);
		try {
			const localFiles = await localLibrary().catch(() => []);
			setResult(await resolveSpotifyPlaylist(source, request.signal, setProgress, localFiles));
		} catch (error) {
			if (!request.signal.aborted) setError(error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError")
				? "O catálogo não respondeu. Tente buscar as faixas novamente."
				: error instanceof Error ? error.message : "Não foi possível buscar as faixas.");
		} finally {
			request.abort();
			active.current = null;
			setProgress(null);
		}
	}

	return (
		<div className="service-page spotify-page">
			<PageHeading title="Spotify" description="Traga suas playlists para a Biblioteca do Heard." />
			<section className="service-surface" aria-labelledby="spotify-import">
				<div className="service-intro">
					<span className="service-mark" data-service="spotify"><Playlist /></span>
					<div>
						<h2 id="spotify-import">Importar playlists</h2>
						<p>Abra o JSON de playlists dos Dados da conta do Spotify. O Heard procura as músicas na sua Biblioteca e no catálogo, na ordem da playlist.</p>
					</div>
				</div>
				<div className="service-actions">
					<label className="pill accent file-picker" aria-disabled={busy}>
						<UploadSimple /> {reading ? "Lendo arquivo…" : "Escolher arquivo JSON"}
						<input type="file" accept=".json,application/json" disabled={busy} onChange={(event) => {
							const file = event.currentTarget.files?.[0];
							event.currentTarget.value = "";
							if (file) void readFile(file);
						}} />
					</label>
					<a className="text-link" href="https://www.spotify.com/account/privacy/" target="_blank" rel="noreferrer">Baixar meus dados no Spotify</a>
				</div>
			</section>
			{source && (
				<section className="service-section" aria-labelledby="spotify-playlists">
					<h2 id="spotify-playlists">Playlists do arquivo</h2>
					<form className="service-surface" onSubmit={(event) => { event.preventDefault(); if (!busy) void searchMatches(); }}>
						<label className="service-fields">
							<span>Playlist</span>
							<select className="select-field" value={picked} disabled={busy} onChange={(event) => {
								setPicked(Number(event.target.value));
								setResult(undefined);
								setSaved(undefined);
								setError("");
							}}>
								{sources.map(({ title }, index) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: The export has no playlist IDs; the file order is fixed.
									<option key={index} value={index}>{title}</option>
								))}
							</select>
						</label>
						<p className="service-note">{source.tracks.length ? `${source.tracks.length.toLocaleString("pt-BR")} músicas para buscar.` : "Esta playlist não tem músicas compatíveis."}</p>
						{progress === null ? <button type="submit" className="pill" disabled={busy || !source.tracks.length}>{result?.unavailable.length ? "Buscar novamente" : "Buscar faixas"}</button> : (
							<div className="service-fields">
								<label htmlFor="spotify-progress">Buscando faixas · {progress}/{source.tracks.length}</label>
								<progress id="spotify-progress" value={progress} max={source.tracks.length} />
								<button type="button" className="pill quiet" onClick={() => active.current?.abort()}>Cancelar busca</button>
							</div>
						)}
					</form>
				</section>
			)}
			{error && <p className="service-note" role="alert">{error}</p>}
			{result && (
				<section className="service-surface" aria-labelledby="spotify-results">
					<h2 id="spotify-results">{saved ? "Playlist na Biblioteca" : "Resultado da busca"}</h2>
					<output className="service-note">
						{result.playlist.entries.length} {result.playlist.entries.length === 1 ? "faixa encontrada" : "faixas encontradas"}
						{result.missing.length > 0 && ` · ${result.missing.length} sem correspondência`}
						{result.unavailable.length > 0 && ` · ${result.unavailable.length} com falha na consulta`}
						{result.skipped > 0 && ` · ${result.skipped} ${result.skipped === 1 ? "item ignorado" : "itens ignorados"} (episódios, arquivos locais ou sem metadados)`}.
					</output>
					{localCount > 0 && <p className="service-note">{localCount === 1 ? "1 ocorrência usa um arquivo" : `${localCount} ocorrências usam arquivos`} deste dispositivo.</p>}
					{result.missing.length > 0 && <ul className="spotify-missing" aria-label="Faixas sem correspondência">
						{result.missing.map(({ title, artist }, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: This fixed result lists occurrences, including duplicates.
							<li key={index}>{title} · {artist}</li>
						))}
					</ul>}
					{result.unavailable.length > 0 && <details><summary>Faixas com falha na consulta</summary><ul className="spotify-missing">
						{result.unavailable.map(({ title, artist }, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: A playlist can contain repeated occurrences.
							<li key={index}>{title} · {artist}</li>
						))}</ul></details>}
					<div className="service-actions">
						{result.playlist.entries.length > 0 && <button type="button" className="pill accent" onClick={() => onPlay(result.playlist.entries)}>Tocar faixas encontradas</button>}
						{saved ? <button type="button" className="pill" onClick={() => onOpen(saved)}>Abrir playlist</button> : (
							<button type="button" className="pill" disabled={busy || !result.playlist.entries.length} onClick={async () => {
								setSaving(true);
								setError("");
								try {
									await onSave(result.playlist);
									setSaved(result.playlist);
								} catch (error) {
									setError(error instanceof Error ? error.message : "Não foi possível salvar na Biblioteca.");
								} finally {
									setSaving(false);
								}
							}}>{saving ? "Salvando…" : "Salvar na Biblioteca"}</button>
						)}
					</div>
				</section>
			)}
		</div>
	);
}
