import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import { type Activity, listening } from "../packages/discord/src/presence";
import { readPreference, remember } from "./library";
import type { TransportEvent } from "./playback";

const windows = isTauri() && /Windows/i.test(navigator.userAgent);
const bundledId =
	import.meta.env.VITE_DISCORD_APPLICATION_ID ?? "1460353750005973118";
const validId = (id: string) => /^\d{17,20}$/.test(id);

type DiscordStatus = {
	connected: boolean;
	message: string;
	error?: string | null;
};

export function useDiscord(
	key: string | undefined,
	track: Entry | undefined,
	state: TransportEvent,
) {
	const [id, setId] = useState<string>(() =>
		readPreference("discord-id", bundledId),
	);
	const [enabled, setEnabled] = useState(() =>
		readPreference("discord-enabled", false),
	);
	const [message, setMessage] = useState("");
	const [request, setRequest] = useState({ id: 0, interactive: false });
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
		if (!windows) return;
		if (!enabled && request.id === 0) return;
		if (enabled && !validId(id)) return;
		const share =
			enabled && validId(id) && key && track && state.status === "playing";
		const song: Activity | null = share
			? listening(track, state.position, state.duration)
			: null;
		const identity = enabled ? (share ? `${id}:${key}` : `${id}:idle`) : "off";
		const progress = song ? Math.max(0, state.position) : 0;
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
					if (revision === version.current) setMessage(String(error));
				}
			});
	}, [id, enabled, key, track, state, request]);
	useEffect(() => {
		if (!windows || !enabled) return;
		let active = true;
		const poll = async () => {
			try {
				const status = await invoke<DiscordStatus>("discord_status");
				if (active && (status.error || status.message))
					setMessage(status.error || status.message);
			} catch {
				/* Presence command can be unavailable while the app closes. */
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
		setMessage("");
		setRequest((current) => ({
			id: current.id + 1,
			interactive: nextEnabled,
		}));
	}
	return {
		id,
		enabled,
		message,
		configure,
		refresh: () => {
			setMessage("");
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
	return (
		<section className="settings-card">
			<div className="settings-card-head">
				<div>
					<h3>Discord</h3>
					<p>
						{windows
							? "Mostre a faixa que está ouvindo no seu perfil do Discord com autorização OAuth2."
							: isTauri()
								? "Presença Discord Social disponível na edição Windows."
								: "O navegador não oferece presença do Discord. A integração Social SDK requer Heard para Windows."}
					</p>
				</div>
			</div>
			{windows && (
				<>
					<form
						onSubmit={(event) => {
							event.preventDefault();
							presence.configure(id.trim(), true);
						}}
						className="connection-actions"
					>
						<label>
							Application ID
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
						</label>
						<button
							type="submit"
							className="pill accent"
							disabled={!validId(id)}
						>
							{presence.enabled ? "Salvar e conectar" : "Conectar Discord"}
						</button>
						{presence.enabled && (
							<button
								type="button"
								className="pill quiet"
								onClick={() => presence.configure(presence.id, false)}
							>
								Desconectar e remover autorização
							</button>
						)}
						{presence.enabled && (
							<button type="button" className="pill" onClick={presence.refresh}>
								Reconectar
							</button>
						)}
					</form>
					<p className="settings-note" aria-live="polite">
						{presence.message ||
							(presence.enabled
								? "Ativa. Aguardando reprodução."
								: "Desativada.")}
					</p>
				</>
			)}
		</section>
	);
}
