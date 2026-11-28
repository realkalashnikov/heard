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
import { readPreference, remember } from "./library";
import type { TransportEvent } from "./playback";
import { onProfileSync } from "./sync";

const windows = isTauri() && /Windows/i.test(navigator.userAgent);
const bundledId =
	import.meta.env.VITE_DISCORD_APPLICATION_ID ?? "1576246594586804347";
const validId = (id: string) => /^\d{17,20}$/.test(id);

export type DiscordUser = {
	display_name: string;
	username: string;
	avatar?: string | null;
};

type DiscordStatus = {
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
};

export function useDiscord(
	key: string | undefined,
	track: Entry | undefined,
	state: TransportEvent,
	hints: DiscordActivityHints,
) {
	const [id, setId] = useState<string>(() =>
		readPreference("discord-id", bundledId),
	);
	const [enabled, setEnabled] = useState(() =>
		readPreference("discord-enabled", false),
	);
	const [scopes, setScopes] = useState<DiscordScopes>(() => ({
		...DEFAULT_DISCORD_SCOPES,
		...readPreference<Partial<DiscordScopes>>("discord-scopes", {}),
	}));
	const [connected, setConnected] = useState(false);
	const [user, setUser] = useState<DiscordUser | null>(null);
	const [message, setMessage] = useState("");
	const [failed, setFailed] = useState(false);
	const [request, setRequest] = useState({ id: 0, interactive: false });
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

	useEffect(() => {
		return onProfileSync(() => {
			setId(readPreference("discord-id", bundledId));
			setEnabled(readPreference("discord-enabled", false));
			setScopes({
				...DEFAULT_DISCORD_SCOPES,
				...readPreference<Partial<DiscordScopes>>("discord-scopes", {}),
			});
		});
	}, []);

	const { page, karaokeActive, lastfmUser, queueCount, detailTitle } = hints;

	useEffect(() => {
		if (!windows) return;
		if (!enabled && request.id === 0) return;
		if (enabled && !validId(id)) return;
		const playing = Boolean(key && track && state.status === "playing");
		const song: Activity | null =
			enabled && validId(id)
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
							sessionStart: sessionStart.current,
						},
						scopes,
					)
				: null;
		const identity = enabled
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
					const reply = await invoke<string>("discord_presence", {
						applicationId: id,
						enabled,
						interactive: manual && request.interactive,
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
		id,
		enabled,
		scopes,
		key,
		track,
		state,
		page,
		karaokeActive,
		lastfmUser,
		queueCount,
		detailTitle,
		request,
	]);

	useEffect(() => {
		if (!windows || !enabled) {
			setConnected(false);
			setUser(null);
			return;
		}
		let active = true;
		const poll = async () => {
			try {
				const status = await invoke<DiscordStatus>("discord_status");
				if (!active) return;
				setConnected(status.connected);
				setFailed(Boolean(status.error));
				setUser(status.user ?? null);
				if (status.error || status.message) {
					setMessage(status.error || status.message);
				}
			} catch {
				/* Presence command can be unavailable while app closes. */
			}
		};
		void poll();
		const timer = window.setInterval(poll, 1500);
		return () => {
			active = false;
			window.clearInterval(timer);
		};
	}, [enabled]);

	function configure(nextId: string, nextEnabled: boolean) {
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
		enabled,
		connected,
		user,
		scopes,
		message,
		failed,
		configure,
		toggleScope,
		reauthorize: () => {
			setConnected(false);
			setUser(null);
			setFailed(false);
			setMessage("Aguardando autorização no Discord…");
			setRequest((current) => ({ id: current.id + 1, interactive: true }));
		},
	};
}

export function DiscordSettings({
	presence,
}: {
	presence: ReturnType<typeof useDiscord>;
}) {
	const [id, setId] = useState(presence.id);
	useEffect(() => setId(presence.id), [presence.id]);
	const activeCount = Object.values(presence.scopes).filter(Boolean).length;

	return (
		<section className="settings-card">
			<div className="account-head">
				<div className="account-identity">
					{presence.user?.avatar && (
						<img
							className="account-avatar"
							src={presence.user.avatar}
							alt=""
						/>
					)}
					<div>
						<div className="account-title-row">
							<h3>Discord</h3>
							<span
								className={`status-pill ${presence.connected ? "is-live" : ""}`}
							>
								<span className="status-dot" aria-hidden="true" />
								{presence.connected
									? presence.user?.username
										? `@${presence.user.username}`
										: "Conectado"
									: windows
										? presence.enabled
											? presence.failed ? "Não conectado" : "Conectando…"
											: "Desconectado"
										: "App Windows"}
							</span>
						</div>
						<p className="account-sub">
							{presence.connected && presence.user?.display_name
								? presence.user.display_name
								: presence.message ||
									(windows
										? "Rich Presence no seu perfil."
										: "Ativo no app Windows; opções sincronizadas.")}
						</p>
					</div>
				</div>
				{windows && (
					<div className="connection-actions">
						{!presence.enabled ? (
							<button
								type="button"
								className="pill accent"
								disabled={!validId(id)}
								onClick={() => presence.configure(id.trim(), true)}
							>
								Conectar
							</button>
						) : (
							<>
								<button
									type="button"
									className="pill"
									onClick={presence.reauthorize}
								>
									Autorizar novamente
								</button>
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
			</div>

			<details className="settings-advanced" open={windows && presence.enabled}>
				<summary>
					Atividades ({activeCount}/{DISCORD_SCOPE_META.length})
				</summary>
				{DISCORD_SCOPE_META.map((item) => (
					<label className="setting" key={item.key}>
						<span>{item.label}</span>
						<input
							type="checkbox"
							className="switch"
							checked={presence.scopes[item.key]}
							onChange={() => presence.toggleScope(item.key)}
						/>
					</label>
				))}
			</details>

			{windows && (
				<details className="settings-advanced">
					<summary>Application ID</summary>
					<form
						className="connection-actions"
						onSubmit={(event) => {
							event.preventDefault();
							presence.configure(id.trim(), true);
						}}
					>
						<input
							className="field"
							aria-label="Discord Application ID"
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
							disabled={!validId(id)}
						>
							Aplicar
						</button>
					</form>
				</details>
			)}
		</section>
	);
}
