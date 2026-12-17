import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import {
	type Activity,
	buildActivity,
	DEFAULT_DISCORD_SCOPES,
	DISCORD_SCOPE_META,
	type DiscordScopes,
} from "../packages/discord/src/presence";
import { PageHeading } from "./browse";
import { useWebDiscord } from "./discord-web";
import { Conversation } from "./icons";
import { legacyPlayer } from './music';
import { readPreference, remember } from "./library";
import type { TransportEvent } from "./playback";
import { onProfileSync } from "./sync";

const native = isTauri();
const mobile = native && (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
const bundledId =
	import.meta.env.VITE_DISCORD_APPLICATION_ID ?? "1576246594586804347";
const validId = (id: string) => /^\d{17,20}$/.test(id);

export type DiscordUser = {
	display_name: string;
	username: string;
	avatar?: string | null;
};

type DiscordStatus = {
	available?: boolean;
	connected: boolean;
	message: string;
	error?: string | null;
	user?: DiscordUser | null;
};

export type DiscordActivityHints = {
	page: string;
	karaokeActive?: boolean;
	lastfmUser?: string;
	queueCount?: number;
	detailTitle?: string;
	confirmedSearch?: string;
	jamCount?: number;
	jamHost?: boolean;
	mixingFrom?: string;
};

export function useDiscord(
	key: string | undefined,
	track: Entry | undefined,
	state: TransportEvent,
	hints: DiscordActivityHints,
) {
	const [id, setId] = useState<string>(() =>
		!native || mobile ? bundledId : readPreference("discord-id", bundledId),
	);
	const [enabled, setEnabled] = useState(() =>
		readPreference("discord-enabled", false),
	);
	const [scopes, setScopes] = useState<DiscordScopes>(() => ({
		...DEFAULT_DISCORD_SCOPES,
		...readPreference<Partial<DiscordScopes>>("discord-scopes", {}),
	}));
	const [available, setAvailable] = useState(native);
	const [connected, setConnected] = useState(false);
	const [user, setUser] = useState<DiscordUser | null>(null);
	const [message, setMessage] = useState("");
	const [failed, setFailed] = useState(false);
	const [request, setRequest] = useState({ id: 0, interactive: false, reuseAuthorization: true });
	const sessionStart = useRef(Date.now());
	const previous = useRef({
		requestId: -1,
		identity: "__init__",
		start: 0,
		lastUpdate: 0,
		position: 0,
	});
	const version = useRef(0);
	const commands = useRef(Promise.resolve());
	const web = useWebDiscord(!native, hints.page === "discord");
	const active = native ? enabled : web.enabled;
	const supported = native ? available : web.available;
	const sendWebActivity = web.publish;

	useEffect(() => {
		return onProfileSync(() => {
			setId(!native || mobile ? bundledId : readPreference("discord-id", bundledId));
			setEnabled(readPreference("discord-enabled", false));
			setScopes({
				...DEFAULT_DISCORD_SCOPES,
				...readPreference<Partial<DiscordScopes>>("discord-scopes", {}),
			});
		});
	}, []);

	const { page, karaokeActive, lastfmUser, queueCount, detailTitle, confirmedSearch, jamCount, jamHost, mixingFrom } = hints;

	useEffect(() => {
		if (!supported || (!active && request.id === 0)) {
			previous.current.identity = "off";
			return;
		}
		if (active && !validId(id)) return;
		const playing = Boolean(key && track && state.status === "playing");
		const song: Activity | null =
			active && validId(id)
				? buildActivity(
						{
							page,
							playing,
							track,
							position: state.position,
							duration: state.duration,
							karaokeActive,
							lastfmUser,
							queueCount,
							detailTitle,
							confirmedSearch, jamCount, jamHost, mixingFrom,
							sessionStart: sessionStart.current,
						},
						scopes,
					)
				: null;
		const identity = active
			? song
				? `${id}:${playing ? key : "idle"}:${song.title}:${song.artist}:${song.album}`
				: `${id}:clear`
			: "off";
		const progress = playing && song ? Math.max(0, state.position) : 0;
		const revision = ++version.current;
		commands.current = commands.current
			.catch(() => {})
			.then(async () => {
				if (revision !== version.current) return;
				const last = previous.current;
				const now = Date.now();
				const manual = request.id !== last.requestId;
				if (
					!manual &&
					identity === last.identity &&
					(!song ||
						!playing ||
						(Math.abs(song.start - last.start) < 2 &&
							(now - last.lastUpdate < 45000 ||
								progress - last.position < 2)))
				) {
					return;
				}
				previous.current = {
					requestId: request.id,
					identity,
					start: song?.start ?? 0,
					lastUpdate: now,
					position: progress,
				};
				try {
					if (!native) { sendWebActivity(song); return; }
					const reply = await invoke<string>("discord_presence", {
						applicationId: id,
						enabled: active,
						interactive: manual && request.interactive,
						reuseAuthorization: request.reuseAuthorization,
						song,
					});
					if (revision === version.current) setMessage(reply);
				} catch (error) {
					if (revision === version.current) {
						setFailed(true);
						setConnected(false);
						setUser(null);
						setMessage(String(error));
					}
				}
			});
	}, [
		supported,
		id,
		active,
		sendWebActivity,
		scopes,
		key,
		track,
		state,
		page,
		karaokeActive,
		lastfmUser,
		queueCount,
		detailTitle,
		confirmedSearch, jamCount, jamHost, mixingFrom,
		request,
	]);

	useEffect(() => {
		if (!native) return;
		let active = true;
		const poll = async () => {
			try {
				const status = await invoke<DiscordStatus>("discord_status");
				if (!active) return;
				const isAvailable = status.available !== false;
				setAvailable(isAvailable);
				setConnected(status.connected);
				setFailed(Boolean(status.error));
				setUser(status.user ?? null);
				if (!isAvailable || status.error || (enabled && status.message)) {
					setMessage(status.error || status.message);
				}
			} catch {
				/* Presence command can be unavailable while app closes. */
			}
		};
		void poll();
		if (!enabled) {
			setConnected(false);
			setUser(null);
			return () => {
				active = false;
			};
		}
		const timer = window.setInterval(poll, 1500);
		return () => {
			active = false;
			window.clearInterval(timer);
		};
	}, [enabled]);

	function configure(nextId: string, nextEnabled: boolean) {
		if (!native) { void web.configure(nextEnabled); return; }
		remember("discord-id", nextId);
		remember("discord-enabled", nextEnabled);
		setId(nextId);
		setEnabled(nextEnabled);
		if (!nextEnabled) {
			setConnected(false);
			setUser(null);
		}
		setMessage("");
		setFailed(false);
		setRequest((current) => ({
			id: current.id + 1,
			interactive: nextEnabled,
			reuseAuthorization: true,
		}));
	}

	function toggleScope(scopeKey: keyof DiscordScopes) {
		setScopes((prev) => {
			const next = { ...prev, [scopeKey]: !prev[scopeKey] };
			remember("discord-scopes", next);
			return next;
		});
	}

	return {
		id,
		enabled: active,
		available: supported,
		connected: native ? connected : web.connected,
		user: native ? user : web.user,
		checking: !native && web.health === "checking",
		busy: !native && web.busy,
		scopes,
		message: native ? message : web.message,
		failed: native ? failed : web.failed,
		configure,
		toggleScope,
		retry: () => {
			if (!native) { web.retry(); return; }
			setFailed(false);
			setRequest((current) => ({ id: current.id + 1, interactive: !connected, reuseAuthorization: true }));
		},
		reauthorize: () => {
			setConnected(false);
			setUser(null);
			setFailed(false);
			setMessage("Aguardando autorização no Discord…");
			setRequest((current) => ({ id: current.id + 1, interactive: true, reuseAuthorization: false }));
		},
	};
}

export function DiscordSettings({
	presence,
}: {
	presence: ReturnType<typeof useDiscord>;
}) {
	const [id, setId] = useState(presence.id);
	const [showId, setShowId] = useState(false);
	useEffect(() => setId(presence.id), [presence.id]);
	const activeSdk = presence.available;
	const connecting = presence.busy || (activeSdk && presence.enabled && !presence.connected && !presence.failed);
	const status = presence.connected ? "Conectado" : connecting ? "Conectando…" : activeSdk ? "Desconectado"
		: native ? "SDK ausente" : presence.checking ? "Verificando serviço…" : "Serviço indisponível";

	return (
		<div className="service-page discord-page">
			<PageHeading title="Discord" description="Escolha o que aparece no seu perfil enquanto usa o Heard." />
			<section className="service-surface" aria-labelledby="discord-account">
				<div className="service-intro">
					{presence.user?.avatar ? <img className="fm-avatar" src={presence.user.avatar} alt="" />
						: <span className="service-mark" data-service="discord"><Conversation /></span>}
					<div>
						<h2 id="discord-account">{presence.user?.display_name || "Rich Presence"}</h2>
						<p>{presence.user?.username ? `@${presence.user.username}` : !native
							? "Conecte sua conta pelo navegador para mostrar o que está ouvindo enquanto esta aba estiver aberta. O aplicativo Discord pode ficar fechado."
							: activeSdk ? "Autorize sua conta pelo navegador. O Heard mantém a conexão, mesmo com o aplicativo Discord fechado."
								: "Esta versão do Heard não inclui o Discord Social SDK."}</p>
					</div>
				</div>
				{legacyPlayer && !native ? <div className="service-actions">
					<p className="service-note">Esta aba usa uma porta antiga. Abra o Discord na porta fixa para conectar sem interromper a música.</p>
					<a className="pill" href={`${legacyPlayer}/integracoes/discord`} target="_blank" rel="noopener noreferrer">Abrir Discord na porta 4191</a>
				</div> : <>
				<output className="service-note" data-connected={presence.connected}>
					<strong>{status}</strong>{presence.message && <> · {presence.message}</>}
				</output>
				{!native && !activeSdk && !presence.checking && <button type="button" className="pill" onClick={presence.retry}>Verificar serviço novamente</button>}
				</>}
				{activeSdk && (
					<div className="service-actions">
						{!presence.enabled ? (
							<button
								type="button"
								className="pill accent"
								disabled={presence.busy || !validId(id)}
								onClick={() => presence.configure(id.trim(), true)}
							>
								{presence.busy ? "Aguardando o Discord…" : "Conectar Discord"}
							</button>
						) : (
							<>
								{presence.failed && <button
									type="button"
									className="pill accent"
									onClick={presence.retry}
								>
									{presence.connected ? "Enviar novamente" : "Reconectar"}
								</button>}
								<button
									type="button"
									className="pill quiet"
									onClick={() => presence.configure(presence.id, false)}
								>
									Desconectar
								</button>
							</>
						)}
					</div>
				)}
			</section>

			<section className="service-section" aria-labelledby="discord-activity">
				<h2 id="discord-activity">Mostrar no perfil</h2>
				<p className="service-note">Enquanto você ouve, a música tem prioridade. As abas só aparecem quando a reprodução está pausada ou parada.</p>
				<div className="service-list">
					{DISCORD_SCOPE_META.map((item) => (
						<label className="setting" key={item.key}>
							<span>{item.label}<small>{item.hint}</small></span>
							<input type="checkbox" className="switch" role="switch" aria-checked={presence.scopes[item.key]}
								disabled={item.key === 'searchTerm' && !presence.scopes.search}
								checked={presence.scopes[item.key]}
								onChange={() => presence.toggleScope(item.key)} />
						</label>
					))}
				</div>
			</section>

			{native && activeSdk && (
				<section className="service-section">
					<button type="button" className="text-link" aria-expanded={showId} aria-controls="discord-application" onClick={() => setShowId(!showId)}>
						{showId ? "Ocultar opções avançadas" : "Opções avançadas"}
					</button>
					<div id="discord-application" hidden={!showId}>
						{presence.enabled && <button type="button" className="pill" disabled={connecting} onClick={presence.reauthorize}>Autorizar novamente</button>}
						{!mobile && <form
						className="service-fields"
						onSubmit={(event) => {
							event.preventDefault();
							if (!connecting && validId(id)) presence.configure(id.trim(), true);
						}}
					>
						<label htmlFor="discord-id">Discord Application ID</label>
						<div className="service-input-row">
						<input
							id="discord-id"
							className="field"
							inputMode="numeric"
							pattern="[0-9]{17,20}"
							required
							maxLength={20}
							value={id}
							onChange={(event) => setId(event.target.value)}
						/>
						<button
							type="submit"
							className="pill"
							disabled={!validId(id) || connecting}
						>
							Aplicar e autorizar
						</button>
						</div>
					</form>}
					{mobile && (
						<p className="service-note">
							O retorno OAuth2 usa o endereço <code>discord-{bundledId}:/authorize/callback</code> registrado neste aplicativo.
						</p>
					)}
					</div>
				</section>
			)}
		</div>
	);
}
