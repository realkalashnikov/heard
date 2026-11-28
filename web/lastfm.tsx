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
		if (!location.hash.startsWith("#lastfm=")) return;
		const ticket = location.hash.slice(8);
		history.replaceState(null, "", location.pathname + location.search);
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
			})
			.catch((error) => setMessage(errorText(error)));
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
		const timer = window.setInterval(sync, 60000);
		window.addEventListener("online", sync);
		return () => {
			clearInterval(timer);
			window.removeEventListener("online", sync);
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
	image?: { size: string; "#text": string }[];
	date?: { uts: string };
	"@attr"?: { nowplaying?: string };
	name?: string;
	artist?: { "#text"?: string; name?: string };
	playcount?: string;
};
type ProfileResult = {
	user?: {
		name: string;
		playcount: string;
		artist_count: string;
		album_count: string;
		track_count: string;
	};
	recenttracks?: { track: Row[] };
	toptracks?: { track: Row[] };
	lovedtracks?: { track: Row[] };
	topartists?: { artist: Row[] };
	topalbums?: { album: Row[] };
	weeklytrackchart?: { track: Row[] };
	weeklyartistchart?: { artist: Row[] };
	weeklyalbumchart?: { album: Row[] };
};
const views = [
	["user.getRecentTracks", "Histórico"],
	["user.getInfo", "Perfil"],
	["user.getLovedTracks", "Curtidas"],
	["user.getTopTracks", "Top faixas"],
	["user.getTopArtists", "Top artistas"],
	["user.getTopAlbums", "Top álbuns"],
	["user.getWeeklyTrackChart", "Faixas da semana"],
	["user.getWeeklyArtistChart", "Artistas da semana"],
	["user.getWeeklyAlbumChart", "Álbuns da semana"],
] as const;

export function LastfmSettings({ integration }: { integration: LastfmState }) {
	const { account, authorize } = integration;
	const [available, setAvailable] = useState<boolean | null>(null);
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);
	const [grant, setGrant] = useState<{ ticket: string; url: string } | null>(
		null,
	);
	const [view, setView] = useState<string>(views[0][0]);
	const [profile, setProfile] = useState<ProfileResult["user"]>();
	const [period, setPeriod] = useState("1month");
	const [rows, setRows] = useState<Row[]>([]);
	const [version, refresh] = useState(0);
	const [statusCheck, retryStatus] = useState(0);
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
		setProfile(undefined);
		setMessage(version ? "Atualizando o perfil…" : "Consultando o perfil…");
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
				const result =
					data.recenttracks?.track ??
					data.lovedtracks?.track ??
					data.toptracks?.track ??
					data.topartists?.artist ??
					data.topalbums?.album ??
					data.weeklytrackchart?.track ??
					data.weeklyartistchart?.artist ??
					data.weeklyalbumchart?.album ??
					[];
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
	async function connect() {
		setBusy(true);
		setMessage("");
		try {
			if ("__TAURI_INTERNALS__" in window)
				setGrant(await fm({ action: "connect" }));
			else {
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
	return (
		<section aria-label="Last.fm">
			<div className="fm-head">
				<div>
					<span className="kicker">LAST.FM</span>
					<h1>Sua escuta</h1>
					{!account ? (
						<p>
							Envie scrobbles e consulte seu histórico ao autorizar sua conta.
						</p>
					) : (
						<p>
							Conectado como{" "}
							<a
								href={`https://www.last.fm/user/${encodeURIComponent(account.user)}`}
								target="_blank"
								rel="noreferrer"
							>
								{account.user}
							</a>
							.
						</p>
					)}
				</div>
				{!account ? (
					available === false || grant ? null : (
						<button
							type="button"
							className="pill accent"
							disabled={busy || !available}
							onClick={connect}
						>
							Conectar Last.fm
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
			</div>
			{!account ? (
				<>
					{available === false && (
						<p className="settings-note">
							A API deste ambiente ainda não recebeu as credenciais do Last.fm.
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
					{grant && (
						<div className="connection-actions">
							<a
								className="pill accent"
								href={grant.url}
								target="_blank"
								rel="noreferrer"
							>
								Autorizar no Last.fm
							</a>
							<button
								type="button"
								className="pill"
								disabled={busy}
								onClick={confirm}
							>
								Já autorizei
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
					)}
				</>
			) : (
				<>
					<nav className="fm-views" aria-label="Seções do Last.fm">
						{views.slice(0, 3).map(([id, name]) => (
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
							aria-current={
								views.slice(3).some(([id]) => id === view) ? "page" : undefined
							}
							onClick={() => setView("user.getTopTracks")}
						>
							Rankings
						</button>
					</nav>
					{views.slice(3).some(([id]) => id === view) && (
						<div className="connection-filters">
							<label>
								Exibir
								<select
									className="select-field"
									value={view}
									onChange={(e) => setView(e.target.value)}
								>
									{views.slice(3).map(([id, name]) => (
										<option key={id} value={id}>
											{name}
										</option>
									))}
								</select>
							</label>
							{view.startsWith("user.getTop") && (
								<label>
									Período
									<select
										className="select-field"
										value={period}
										onChange={(e) => setPeriod(e.target.value)}
									>
										<option value="7day">7 dias</option>
										<option value="1month">1 mês</option>
										<option value="3month">3 meses</option>
										<option value="12month">1 ano</option>
										<option value="overall">Todo o histórico</option>
									</select>
								</label>
							)}
						</div>
					)}
					{profile && (
						<dl className="fm-stats">
							{[
								[profile.playcount, "Scrobbles"],
								[profile.artist_count, "Artistas"],
								[profile.album_count, "Álbuns"],
								[profile.track_count, "Faixas"],
							].map(([count, label]) => (
								<div key={label}>
									<dt>{label}</dt>
									<dd>{Number(count).toLocaleString("pt-BR")}</dd>
								</div>
							))}
						</dl>
					)}
					{rows.length > 0 && (
						<ol className="fm-records">
							{rows.map((r, i) => (
								<li key={`${r.name}-${i}`}>
									<span className="fm-cover" aria-hidden="true">
										{r.image?.find(
											(img) =>
												img.size === "medium" &&
												img["#text"]?.startsWith("https://"),
										) ? (
											<img
												alt=""
												loading="lazy"
												src={
													r.image.find((img) => img.size === "medium")?.[
														"#text"
													]
												}
											/>
										) : (
											i + 1
										)}
									</span>
									<span className="names">
										<b>{r.name}</b>
										<small>{r.artist?.["#text"] || r.artist?.name}</small>
									</span>
									<small>
										{r["@attr"]?.nowplaying === "true"
											? "Tocando agora"
											: r.date
												? new Date(Number(r.date.uts) * 1000).toLocaleString(
														"pt-BR",
														{
															day: "numeric",
															month: "short",
															hour: "2-digit",
															minute: "2-digit",
														},
													)
												: r.playcount && `${r.playcount} reproduções`}
									</small>
								</li>
							))}
						</ol>
					)}
				</>
			)}
			{(message || integration.message) && (
				<p className="settings-note" aria-live="polite">
					{message || integration.message}
				</p>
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
		<section className="settings-card on-dark">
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
