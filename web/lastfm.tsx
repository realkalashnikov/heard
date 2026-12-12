import { useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import {
	heardSince,
	qualifies,
	type Sample,
} from "../packages/lastfm/src/listen";
import { readPreference, remember } from "./library";
import type { TransportEvent } from "./playback";
import { type Account, enqueue, flush, fm, songFields } from "./scrobbles";
import { bestImage, FmCover, type FmImage } from "./fm-cover";
import { ListeningChart } from "./fm-history";
import { pauseHistorySync, startHistorySync } from "./fm-sync";
import { openExternalUrl } from "./external";
import { PageHeading } from "./browse";
import { Waveform } from "./icons";
import { onProfileSync } from "./sync";

function errorText(error: unknown) {
	return error instanceof Error ? error.message : "Last.fm indisponível.";
}

export function useLastfm(
	key: string | undefined,
	track: Entry | undefined,
	state: TransportEvent,
) {
	const [account, setAccount] = useState<Account | null>(() =>
		readPreference("lastfm-account", null),
	);
	const [message, setMessage] = useState("");
	const counter = useRef<
		| {
				id: string;
				started: number;
				total: number;
				submitted: boolean;
				previous?: Sample;
		  }
		| undefined
	>(undefined);
	const active = useRef(account);
	active.current = account;
	function authorize(value: Account | null) {
		remember("lastfm-account", value);
		setAccount(value);
		setMessage("");
	}
	useEffect(() => {
		return onProfileSync(() => {
			setAccount(readPreference("lastfm-account", null));
		});
	}, []);
	useEffect(() => {
		function completeAuthorization() {
			if (!location.hash.startsWith("#lastfm=")) return;
			const ticket = location.hash.slice(8);
			history.replaceState(history.state, "", location.pathname + location.search);
			const nonce = sessionStorage.getItem("heard:lastfm-grant");
			sessionStorage.removeItem("heard:lastfm-grant");
			if (!nonce || ticket === "cancel") {
				setMessage("A autorização do Last.fm não foi concluída.");
				return;
			}
			void fm<Account>({ action: "web-confirm", ticket, nonce })
				.then((next) => {
					remember("lastfm-account", next);
					setAccount(next);
					setMessage("");
				})
				.catch((error) => setMessage(errorText(error)));
		}
		completeAuthorization();
		window.addEventListener("hashchange", completeAuthorization);
		return () => window.removeEventListener("hashchange", completeAuthorization);
	}, []);
	useEffect(() => {
		if (!account) return;
		const sync = async () => {
			try {
				const ignored = await flush(account);
				if (ignored && active.current === account)
					setMessage(`${ignored} scrobble(s) ignorado(s) pelo Last.fm.`);
			} catch (error) {
				if (active.current === account) setMessage(errorText(error));
			}
		};
		void sync();
		void startHistorySync(account);
		const timer = window.setInterval(sync, 60000);
		window.addEventListener("online", sync);
		return () => {
			clearInterval(timer);
			window.removeEventListener("online", sync);
			pauseHistorySync(account.user);
		};
	}, [account]);
	useEffect(() => {
		if (!account || !track?.artist || !track.title || !key) {
			counter.current = undefined;
			return;
		}
		const identity = `${account.user}:${key}`;
		if (counter.current?.id !== identity)
			counter.current = {
				id: identity,
				started: 0,
				total: 0,
				submitted: false,
			};
		const play = counter.current;
		const now = performance.now();
		const sample = {
			time: now,
			position: state.position,
			playing: state.status === "playing",
		};
		play.total += heardSince(play.previous, sample);
		play.previous = sample;
		if (!play.started && sample.playing) {
			play.started = Math.floor(Date.now() / 1000);
			void fm(
				{ action: "now", ...songFields(track, state.duration) },
				account,
			).catch((error) => {
				if (active.current === account) setMessage(errorText(error));
			});
		}
		if (
			play.started &&
			!play.submitted &&
			qualifies(state.duration, play.total)
		) {
			play.submitted = true;
			void enqueue({
				id: `${identity}:${play.started}`,
				user: account.user,
				...songFields(track, state.duration),
				timestamp: play.started,
			})
				.then(
					() => {
						if (active.current === account) return flush(account);
					},
					(error) => {
						play.submitted = false;
						throw error;
					},
				)
				.then((ignored) => {
					if (active.current === account)
						setMessage(
							ignored === undefined
								? "Scrobble na fila de envio."
								: ignored
									? "O Last.fm ignorou um registro."
									: "Scrobble registrado.",
						);
				})
				.catch((error) => {
					if (active.current === account) setMessage(errorText(error));
				});
		}
	}, [account, track, key, state]);
	return { account, authorize, message, setMessage };
}

type LastfmState = ReturnType<typeof useLastfm>;
type Row = {
	album?: { "#text"?: string; name?: string };
	image?: FmImage[];
	date?: { uts: string };
	"@attr"?: { nowplaying?: string; rank?: string };
	name?: string;
	artist?: { "#text"?: string; name?: string };
	playcount?: string;
};
type ListOrOne<T> = T | T[];
type ProfileResult = {
	user?: {
		realname?: string;
		image?: FmImage[];
		country?: string;
		registered?: { unixtime?: string; "#text"?: number };
		name: string;
		playcount: string;
		artist_count: string;
		album_count: string;
		track_count: string;
	};
	recenttracks?: { track?: ListOrOne<Row> };
	toptracks?: { track?: ListOrOne<Row> };
	lovedtracks?: { track?: ListOrOne<Row> };
	topartists?: { artist?: ListOrOne<Row> };
	topalbums?: { album?: ListOrOne<Row> };
	weeklytrackchart?: { track?: ListOrOne<Row> };
	weeklyartistchart?: { artist?: ListOrOne<Row> };
	weeklyalbumchart?: { album?: ListOrOne<Row> };
};

function toList<T>(value?: ListOrOne<T>): T[] {
	if (!value) return [];
	return Array.isArray(value) ? value : [value];
}

const primaryViews = [
	["user.getRecentTracks", "Histórico"],
	["user.getInfo", "Perfil"],
	["user.getLovedTracks", "Curtidas"],
] as const;

const rankingViews = [
	["user.getTopTracks", "Faixas"],
	["user.getTopArtists", "Artistas"],
	["user.getTopAlbums", "Álbuns"],
	["user.getWeeklyTrackChart", "Faixas (semana)"],
	["user.getWeeklyArtistChart", "Artistas (semana)"],
	["user.getWeeklyAlbumChart", "Álbuns (semana)"],
] as const;

const periodOptions = [
	["7day", "7d"],
	["1month", "1m"],
	["3month", "3m"],
	["6month", "6m"],
	["12month", "1a"],
	["overall", "Geral"],
] as const;

function artistOf(r: Row) {
	return r.artist?.["#text"] || r.artist?.name || "";
}

function albumOf(r: Row) {
	return r.album?.["#text"] || r.album?.name || "";
}

function coverKind(view: string, row: Row): "artist" | "album" | "track" {
	if (/artist/i.test(view)) return "artist";
	if (/album/i.test(view) || albumOf(row)) return "album";
	return "track";
}

export function LastfmSettings({
	integration,
	onExplore,
}: {
	integration: LastfmState;
	onExplore?: (query: string) => void;
}) {
	const { account, authorize } = integration;
	const [available, setAvailable] = useState<boolean | null>(null);
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);
	const [grant, setGrant] = useState<{ ticket: string; url: string } | null>(
		null,
	);
	const [view, setView] = useState<string>(primaryViews[0][0]);
	const [profile, setProfile] = useState<ProfileResult["user"]>();
	const [avatarFailed, setAvatarFailed] = useState("");
	const [period, setPeriod] = useState("1month");
	const [rows, setRows] = useState<Row[]>([]);
	const [version, refresh] = useState(0);
	const [statusCheck, retryStatus] = useState(0);
	const isRanking = rankingViews.some(([id]) => id === view);

	useEffect(() => {
		let active = true;
		setProfile(undefined);
		setAvatarFailed("");
		if (account)
			void fm<{ data: ProfileResult }>(
				{ action: "read", method: "user.getInfo" },
				account,
			)
				.then(({ data }) => {
					if (active) setProfile(data.user);
				})
				.catch((error) => {
					if (active) setMessage(errorText(error));
				});
		return () => {
			active = false;
		};
	}, [account]);

	useEffect(() => {
		let active = true;
		if (statusCheck > 0) {
			setAvailable(null);
			setMessage("");
		}
		void fm<{ configured: boolean }>({ action: "status" })
			.then((data) => {
				if (active) setAvailable(data.configured);
			})
			.catch((error) => {
				if (active) setMessage(errorText(error));
			});
		return () => {
			active = false;
		};
	}, [statusCheck]);

	useEffect(() => {
		if (!account) return;
		let current = true;
		setRows([]);
		if (view === "user.getInfo" && version === 0) {
			setMessage("");
			return;
		}
		setMessage(version ? "Atualizando dados…" : "Carregando do Last.fm…");
		void fm<{ data: ProfileResult }>(
			{ action: "read", method: view, period },
			account,
		)
			.then(({ data }) => {
				if (!current) return;
				if (data.user) {
					setProfile(data.user);
					setMessage("");
					return;
				}
				const result = toList(
					data.recenttracks?.track ??
						data.lovedtracks?.track ??
						data.toptracks?.track ??
						data.topartists?.artist ??
						data.topalbums?.album ??
						data.weeklytrackchart?.track ??
						data.weeklyartistchart?.artist ??
						data.weeklyalbumchart?.album,
				);
				setRows(result);
				setMessage(result.length ? "" : "Sem registros neste período.");
			})
			.catch((error) => {
				if (current) setMessage(errorText(error));
			});
		return () => {
			current = false;
		};
	}, [account, view, period, version]);

	async function openLastfm(url: string) {
		const opened = await openExternalUrl(url);
		setMessage(opened ? "Navegador aberto. Autorize o Heard no Last.fm e clique em “Já autorizei”."
			: "Não foi possível abrir o navegador. Verifique o navegador padrão e tente novamente.");
	}

	async function connect() {
		setBusy(true);
		setMessage("");
		try {
			if ("__TAURI_INTERNALS__" in window) {
				const nextGrant = await fm<{ ticket: string; url: string }>({
					action: "connect",
				});
				setGrant(nextGrant);
				await openLastfm(nextGrant.url);
			} else {
				const nonce = crypto.randomUUID();
				sessionStorage.setItem("heard:lastfm-grant", nonce);
				const { url } = await fm<{ url: string }>({
					action: "web-connect",
					nonce,
				});
				location.assign(url);
			}
		} catch (error) {
			setMessage(errorText(error));
		} finally {
			setBusy(false);
		}
	}

	async function confirm() {
		if (!grant) return;
		setBusy(true);
		try {
			const next = await fm<Account>({
				action: "confirm",
				ticket: grant.ticket,
			});
			authorize(next);
			setGrant(null);
		} catch (error) {
			setMessage(errorText(error));
		} finally {
			setBusy(false);
		}
	}

	const avatarUrl = bestImage(profile?.image);
	const registeredSec = Number(
		profile?.registered?.unixtime ?? profile?.registered?.["#text"] ?? 0,
	);
	const memberSince =
		registeredSec > 0 ? new Date(registeredSec * 1000).getFullYear() : null;
	const memberDays =
		registeredSec > 0
			? Math.max(1, Math.floor((Date.now() / 1000 - registeredSec) / 86400))
			: 0;
	const totalPlays = Number(profile?.playcount ?? 0);
	const totalArtists = Number(profile?.artist_count ?? 0);
	const totalTracks = Number(profile?.track_count ?? 0);
	const avgPerDay = memberDays > 0 ? (totalPlays / memberDays).toFixed(1) : null;
	const tracksPerArtist =
		totalArtists > 0 ? (totalTracks / totalArtists).toFixed(1) : null;
	const maxPlays = Math.max(1, ...rows.map((r) => Number(r.playcount ?? 0)));
	const isArtistView = /artist/i.test(view);

	function openRow(row: Row) {
		if (!onExplore) return;
		const query = isArtistView
			? row.name || ""
			: [row.name, artistOf(row)].filter(Boolean).join(" ");
		if (query.trim()) onExplore(query.trim());
	}

	return (
		<section>
			<PageHeading title="Last.fm" description="Registre o que você ouve e redescubra suas músicas mais tocadas." />
			<div className="service-surface fm-head">
				<div className="service-intro">
					{account ? <span className="fm-avatar">
						{avatarUrl && avatarUrl !== avatarFailed ? (
							<img
								alt={`Avatar de ${account.user}`}
								src={avatarUrl}
								onError={() => setAvatarFailed(avatarUrl)}
							/>
						) : (
							account.user[0]?.toUpperCase() || "L"
						)}
					</span> : <span className="service-mark" data-service="lastfm"><Waveform /></span>}
					<div className="fm-identity">
					<h2>
						{profile?.realname || account?.user || "Seu histórico de escuta"}
					</h2>
					{!account ? (
						<p>Conecte sua conta para registrar as faixas tocadas no Heard e consultar seu perfil.</p>
					) : (
						<p className="fm-submeta">
							<a
								href={`https://www.last.fm/user/${encodeURIComponent(account.user)}`}
								target="_blank"
								rel="noreferrer"
							>
								@{account.user}
							</a>
							{profile?.country && profile.country !== "None" && (
								<> · {profile.country}</>
							)}
							{memberSince && <> · Desde {memberSince}</>}
							{totalPlays > 0 && (
								<> · {totalPlays.toLocaleString("pt-BR")} scrobbles</>
							)}
						</p>
					)}
					</div>
				</div>
				{!account ? (
					!available || grant ? null : (
						<button
							type="button"
							className="pill accent"
							disabled={busy || !available}
							onClick={connect}
						>
							{busy ? "Conectando…" : "Conectar Last.fm"}
						</button>
					)
				) : (
					<div className="connection-actions">
						<button
							type="button"
							className="pill"
							onClick={() => refresh((n) => n + 1)}
						>
							Atualizar
						</button>
						<button
							type="button"
							className="pill quiet"
							onClick={() => {
								authorize(null);
								setRows([]);
								setMessage("Conta desconectada.");
							}}
						>
							Desconectar
						</button>
					</div>
				)}
				{!account && <div className="fm-connect-state">
					{available === null && !message && <output className="service-note">Verificando conexão…</output>}
					{available === false && (
						<p className="service-note">
							A conexão com Last.fm não está configurada neste servidor.
						</p>
					)}
					{(available === false || (available === null && message)) && (
						<button
							type="button"
							className="pill"
							onClick={() => retryStatus((n) => n + 1)}
						>
							Verificar conexão novamente
						</button>
					)}
					{grant && <>
						<p className="service-note">Autorize no navegador e volte para finalizar.</p>
						<div className="service-actions">
							<button
								type="button"
								className="pill accent"
								onClick={() => void openLastfm(grant.url)}
							>
								Abrir Last.fm no navegador
							</button>
							<button
								type="button"
								className="pill"
								disabled={busy}
								onClick={confirm}
							>
								{busy ? "Verificando…" : "Já autorizei"}
							</button>
							<button
								type="button"
								className="pill quiet"
								disabled={busy}
								onClick={() => setGrant(null)}
							>
								Cancelar
							</button>
						</div>
					</>}
				</div>}
			</div>
			{account && (
				<>
					<nav className="fm-views" aria-label="Seções do Last.fm">
						{primaryViews.map(([id, name]) => (
							<button
								key={id}
								type="button"
								aria-current={id === view ? "page" : undefined}
								onClick={() => setView(id)}
							>
								{name}
							</button>
						))}
						<button
							type="button"
							aria-current={isRanking ? "page" : undefined}
							onClick={() => setView("user.getTopTracks")}
						>
							Rankings
						</button>
					</nav>

					{isRanking && (
						<div className="fm-ranking-bar">
							<fieldset
								className="connection-chips"
								aria-label="Tipo de ranking"
							>
								{rankingViews.map(([id, name]) => (
									<button
										key={id}
										type="button"
										className="chip"
										aria-pressed={view === id}
										onClick={() => setView(id)}
									>
										{name}
									</button>
								))}
							</fieldset>
							{view.startsWith("user.getTop") && (
								<fieldset
									className="connection-chips"
									aria-label="Período do ranking"
								>
									{periodOptions.map(([id, label]) => (
										<button
											key={id}
											type="button"
											className="chip"
											aria-pressed={period === id}
											onClick={() => setPeriod(id)}
										>
											{label}
										</button>
									))}
								</fieldset>
							)}
						</div>
					)}

					{profile && view === "user.getInfo" && (
						<dl className="fm-stats">
							{[
								[totalPlays.toLocaleString("pt-BR"), "Scrobbles"],
								[totalArtists.toLocaleString("pt-BR"), "Artistas"],
								[Number(profile.album_count).toLocaleString("pt-BR"), "Álbuns"],
								[totalTracks.toLocaleString("pt-BR"), "Faixas"],
								...(avgPerDay ? [[avgPerDay, "Média / dia"]] : []),
								...(tracksPerArtist
									? [[tracksPerArtist, "Faixas / artista"]]
									: []),
							].map(([count, label]) => (
								<div key={label}>
									<dt>{label}</dt>
									<dd>{count}</dd>
								</div>
							))}
						</dl>
					)}

					{view === "user.getInfo" && (
						<ListeningChart key={account.user} account={account} />
					)}

					{isRanking && rows.length > 0 && (
						<section className="fm-collage" aria-label="Destaques do ranking">
							{rows.slice(0, 8).map((r, i) => {
								const artist = artistOf(r) || r.name || "";
								const album = albumOf(r);
								const kind = coverKind(view, r);
								return (
									<button
										key={`${view}-${period}-top-${r.name}-${i}`}
										type="button"
										className="fm-card"
										onClick={() => openRow(r)}
									>
										<div className="fm-card-art">
											<FmCover
												image={r.image}
												artist={artist}
												name={kind === "album" ? album || r.name || "" : r.name || ""}
												track={r.name}
												kind={kind}
												round={isArtistView}
												className="fm-cover fm-cover-lg"
											/>
											<span className="fm-rank-badge">#{i + 1}</span>
										</div>
										<span className="names">
											<b>{r.name}</b>
											<small>
												{!isArtistView && artistOf(r)
													? `${artistOf(r)} · `
													: ""}
												{r.playcount
													? `${Number(r.playcount).toLocaleString("pt-BR")} plays`
													: ""}
											</small>
										</span>
									</button>
								);
							})}
						</section>
					)}

					{rows.length > 0 && (
						<ol className="fm-records">
							{rows.map((r, i) => {
								const artist = artistOf(r) || r.name || "";
								const album = albumOf(r);
								const kind = coverKind(view, r);
								const plays = Number(r.playcount ?? 0);
								const live = r["@attr"]?.nowplaying === "true";
								return (
									<li key={`${view}-${period}-${r.name}-${i}`}>
										<button
											type="button"
											className="fm-row-btn"
											onClick={() => openRow(r)}
										>
											{isRanking && (
												<span className="fm-rank-num">{i + 1}</span>
											)}
											<FmCover
												image={r.image}
												artist={artist}
												name={
													kind === "album" ? album || r.name || "" : r.name || ""
												}
												track={r.name}
												kind={kind}
												round={isArtistView}
											/>
											<span className="names">
												<b>{r.name}</b>
												<small>
													{!isArtistView && artistOf(r)}
													{album && !/album/i.test(view) ? ` · ${album}` : ""}
												</small>
												{isRanking && plays > 0 && (
													<span className="fm-playbar" aria-hidden="true">
														<span
															style={{
																width: `${Math.max(3, (plays / maxPlays) * 100)}%`,
															}}
														/>
													</span>
												)}
											</span>
											<small className={live ? "fm-live" : undefined}>
												{live
													? "Tocando agora"
													: r.date
														? new Date(
																Number(r.date.uts) * 1000,
															).toLocaleString("pt-BR", {
																day: "numeric",
																month: "short",
																hour: "2-digit",
																minute: "2-digit",
															})
														: plays > 0
															? `${plays.toLocaleString("pt-BR")} plays`
															: ""}
											</small>
										</button>
									</li>
								);
							})}
						</ol>
					)}
					{view !== "user.getInfo" && !message && rows.length === 0 && (
						<p className="service-note">Ainda não há faixas nesta seção.</p>
					)}
				</>
			)}
			{(message || integration.message) && (
				<output className="service-note">
					{message || integration.message}
				</output>
			)}
		</section>
	);
}

export function LastfmTrack({
	account,
	track,
	search,
}: {
	account: Account;
	track: Entry;
	search: (query: string) => void;
}) {
	const [method, setMethod] = useState("track.getInfo");
	const [tag, setTag] = useState("");
	const [info, setInfo] = useState("");
	const [rows, setRows] = useState<Row[]>([]);
	const [feedback, setFeedback] = useState("");
	const [sending, setSending] = useState(false);
	useEffect(() => {
		let current = true;
		setRows([]);
		setInfo("Consultando o Last.fm…");
		type Data = {
			track?: { listeners?: string; userplaycount?: string };
			similartracks?: { track: Row[] };
			similarartists?: { artist: Row[] };
		};
		void fm<{ data: Data }>(
			{
				action: "read",
				method,
				track: track.title,
				artist: track.artist,
			},
			account,
		)
			.then(({ data }) => {
				if (!current) return;
				if (method === "track.getInfo") {
					setInfo(
						`${data.track?.listeners ?? "0"} ouvintes · ${data.track?.userplaycount ?? "0"} scrobbles seus`,
					);
					return;
				}
				const items =
					data.similartracks?.track ?? data.similarartists?.artist ?? [];
				setRows(items);
				setInfo(items.length ? "" : "Sem recomendações para esta faixa.");
			})
			.catch((error) => {
				if (current) setInfo(errorText(error));
			});
		return () => {
			current = false;
		};
	}, [account, track, method]);
	async function sendTag(remove: boolean) {
		setSending(true);
		try {
			await fm(
				{
					action: remove ? "untag" : "tag",
					tag: tag.trim(),
					artist: track.artist,
					track: track.title,
				},
				account,
			);
			setFeedback(remove ? "Tag removida." : "Tag adicionada.");
			setTag("");
		} catch (error) {
			setFeedback(errorText(error));
		} finally {
			setSending(false);
		}
	}
	return (
		<section className="fm-panel fm-track-panel">
			<div className="settings-card-head">
				<h3>Sobre a faixa no Last.fm</h3>
				<select
					className="select-field"
					aria-label="Modo de consulta Last.fm"
					value={method}
					onChange={(e) => setMethod(e.target.value)}
				>
					<option value="track.getInfo">Estatísticas</option>
					<option value="track.getSimilar">Faixas semelhantes</option>
					<option value="artist.getSimilar">Artistas semelhantes</option>
				</select>
			</div>
			{info && (
				<p className="settings-note" aria-live="polite">
					{info}
				</p>
			)}
			{rows.length > 0 && (
				<div className="connection-chips">
					{rows.map((r) => {
						const query = [r.name, r.artist?.name].filter(Boolean).join(" · ");
						return (
							<button
								type="button"
								key={query}
								className="chip"
								onClick={() =>
									search([r.name, r.artist?.name].filter(Boolean).join(" "))
								}
							>
								{query}
							</button>
						);
					})}
				</div>
			)}
			<form
				className="connection-actions"
				onSubmit={(e) => {
					e.preventDefault();
					void sendTag(false);
				}}
			>
				<input
					className="field"
					aria-label="Tag no Last.fm"
					placeholder="Adicionar ou remover tag…"
					maxLength={255}
					value={tag}
					onChange={(e) => setTag(e.target.value)}
				/>
				<button
					className="pill"
					disabled={sending || !tag.trim()}
					type="submit"
				>
					Adicionar tag
				</button>
				<button
					className="pill quiet"
					disabled={sending || !tag.trim()}
					type="button"
					onClick={() => void sendTag(true)}
				>
					Remover tag
				</button>
			</form>
			{feedback && (
				<p className="settings-note" aria-live="polite">
					{feedback}
				</p>
			)}
		</section>
	);
}
