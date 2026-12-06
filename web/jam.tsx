import {
	Copy,
	Crown,
	Microphone,
	Plus,
	SignOut,
	Trophy,
	UsersThree,
} from "./icons";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import { PageHeading } from "./browse";
import {
	type KaraokeScoreEntry,
	readKaraokeRanking,
} from "./karaoke";
import { readPreference, remember } from "./library";
import { Art, backend } from "./music";

export type JamMember = {
	id: string;
	name: string;
	avatar?: string;
	lastSeen: number;
};

export type JamScore = {
	memberId: string;
	name: string;
	avatar?: string;
	trackId: string;
	trackTitle: string;
	score: number;
	grade: string;
	combo: number;
	updatedAt: number;
};

export type JamRoomState = {
	code: string;
	hostId: string;
	track: Entry | null;
	position: number;
	playing: boolean;
	updatedAt: number;
	members: JamMember[];
	queue: Entry[];
	scores: JamScore[];
};

function getMemberId(): string {
	let id = readPreference<string>("jam-member-id", "");
	if (!id) {
		id = crypto.randomUUID();
		remember("jam-member-id", id);
	}
	return id;
}

async function jamApi(payload: Record<string, unknown>) {
	const res = await fetch(`${backend}/api/jam`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		throw new Error(
			typeof data.error === "string" ? data.error : "Sala Jam indisponível.",
		);
	}
	return data as { room?: JamRoomState; serverTime?: number; ok?: boolean };
}

export function useJam(opts: {
	defaultName: string;
	avatar?: string;
	track?: Entry;
	position: number;
	playing: boolean;
	queueEntries: Entry[];
	onRemoteSync: (track: Entry, position: number, playing: boolean) => void;
	onRemoteQueueAdd: (entry: Entry) => void;
}) {
	const [memberId] = useState(getMemberId);
	const [nickname, setNickname] = useState(
		() => readPreference("jam-name", "") || opts.defaultName || "Ouvinte",
	);
	const [room, setRoom] = useState<JamRoomState | null>(null);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);

	const latest = useRef(opts);
	latest.current = opts;
	const seenQueueIds = useRef(new Set<string>());

	const displayName = nickname.trim() || opts.defaultName || "Ouvinte";
	const isHost = Boolean(room && room.hostId === memberId);

	function updateNickname(next: string) {
		setNickname(next);
		remember("jam-name", next);
	}

	const createRoom = useCallback(async () => {
		setBusy(true);
		setError("");
		try {
			const res = await jamApi({
				action: "create",
				memberId,
				name: displayName,
				avatar: latest.current.avatar,
				track: latest.current.track ?? null,
				position: latest.current.position,
				playing: latest.current.playing,
			});
			if (res.room) {
				seenQueueIds.current = new Set(res.room.queue.map((q) => q.id));
				setRoom(res.room);
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "Erro ao criar sala.");
		} finally {
			setBusy(false);
		}
	}, [memberId, displayName]);

	const joinRoom = useCallback(
		async (rawCode: string) => {
			const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
			if (!code) return;
			setBusy(true);
			setError("");
			try {
				const res = await jamApi({
					action: "join",
					code,
					memberId,
					name: displayName,
					avatar: latest.current.avatar,
				});
				if (res.room) {
					seenQueueIds.current = new Set(res.room.queue.map((q) => q.id));
					setRoom(res.room);
					if (res.room.track) {
						const elapsed = res.room.playing
							? Math.max(0, ((res.serverTime ?? Date.now()) - res.room.updatedAt) / 1000)
							: 0;
						latest.current.onRemoteSync(
							res.room.track,
							res.room.position + elapsed,
							res.room.playing,
						);
					}
				}
			} catch (err) {
				setError(err instanceof Error ? err.message : "Sala não encontrada.");
			} finally {
				setBusy(false);
			}
		},
		[memberId, displayName],
	);

	const leaveRoom = useCallback(async () => {
		if (!room) return;
		const code = room.code;
		setRoom(null);
		await jamApi({ action: "leave", code, memberId }).catch(() => {});
	}, [room, memberId]);

	const enqueueTrack = useCallback(
		async (entry: Entry) => {
			if (!room) return;
			try {
				const res = await jamApi({
					action: "enqueue",
					code: room.code,
					memberId,
					name: displayName,
					avatar: latest.current.avatar,
					track: entry,
				});
				if (res.room) setRoom(res.room);
			} catch {
				/* Keep local queue intact on transient network failure. */
			}
		},
		[room, memberId, displayName],
	);

	const submitScore = useCallback(
		async (payload: {
			trackId: string;
			trackTitle: string;
			score: number;
			grade: string;
			combo: number;
		}) => {
			if (!room || payload.score < 100) return;
			try {
				const res = await jamApi({
					action: "score",
					code: room.code,
					memberId,
					name: displayName,
					avatar: latest.current.avatar,
					...payload,
				});
				if (res.room) setRoom(res.room);
			} catch {
				/* Non-fatal leaderboard update. */
			}
		},
		[room, memberId, displayName],
	);

	useEffect(() => {
		function acceptInvite() {
			const code = location.hash.match(/^#jam=([A-Za-z0-9]{4,12})$/i)?.[1];
			if (!code) return;
			history.replaceState(history.state, "", location.pathname + location.search);
			if (!room) void joinRoom(code);
			else if (room.code !== code.toUpperCase()) setError(`Saia desta sala antes de entrar na sala ${code.toUpperCase()}.`);
		}
		acceptInvite();
		window.addEventListener("hashchange", acceptInvite);
		return () => window.removeEventListener("hashchange", acceptInvite);
	}, [joinRoom, room]);

	const roomCode = room?.code;
	const roomHostId = room?.hostId;

	// Host pushes playback state; guests poll and sync drift > 1.8s
	useEffect(() => {
		if (!roomCode) return;
		const code = roomCode;
		let alive = true;

		const tick = async () => {
			if (!alive) return;
			try {
				if (roomHostId === memberId) {
					const res = await jamApi({
						action: "sync",
						code,
						memberId,
						name: displayName,
						avatar: latest.current.avatar,
						track: latest.current.track ?? null,
						position: latest.current.position,
						playing: latest.current.playing,
						queue: latest.current.queueEntries.slice(0, 12),
					});
					if (alive && res.room) {
						// Pull collaborative tracks added by guests into host queue
						for (const item of res.room.queue) {
							if (!seenQueueIds.current.has(item.id)) {
								seenQueueIds.current.add(item.id);
								latest.current.onRemoteQueueAdd(item);
							}
						}
						setRoom(res.room);
					}
				} else {
					const q = new URLSearchParams({
						code,
						memberId,
						name: displayName,
					});
					if (latest.current.avatar) q.set("avatar", latest.current.avatar);
					const res = await fetch(`${backend}/api/jam?${q}`);
					if (!res.ok) {
						if (res.status === 404 && alive) {
							setRoom(null);
							setError("A sala foi encerrada.");
						}
						return;
					}
					const data = (await res.json()) as {
						room?: JamRoomState;
						serverTime?: number;
					};
					if (alive && data.room) {
						setRoom(data.room);
						if (data.room.track) {
							const elapsed = data.room.playing
								? Math.max(
										0,
										((data.serverTime ?? Date.now()) - data.room.updatedAt) /
											1000,
									)
								: 0;
							latest.current.onRemoteSync(
								data.room.track,
								data.room.position + elapsed,
								data.room.playing,
							);
						}
					}
				}
			} catch {
				/* Retry on next poll tick. */
			}
		};

		const timer = window.setInterval(() => {
			void tick();
		}, 1500);
		return () => {
			alive = false;
			window.clearInterval(timer);
		};
	}, [roomCode, roomHostId, memberId, displayName]);

	return {
		room,
		memberId,
		isHost,
		nickname,
		setNickname: updateNickname,
		error,
		busy,
		createRoom,
		joinRoom,
		leaveRoom,
		enqueueTrack,
		submitScore,
	};
}

export function JamPanel({
	jam,
	currentTrack,
	onOpenKaraoke,
	onNotice,
}: {
	jam: ReturnType<typeof useJam>;
	currentTrack?: Entry;
	onOpenKaraoke: () => void;
	onNotice: (msg: string) => void;
}) {
	const [codeInput, setCodeInput] = useState("");
	const [personalScores] = useState<KaraokeScoreEntry[]>(() =>
		readKaraokeRanking(),
	);

	function copyInvite() {
		if (!jam.room) return;
		const url = `${location.origin}${location.pathname}#jam=${jam.room.code}`;
		void navigator.clipboard
			.writeText(url)
			.then(() => onNotice(`Convite copiado (${jam.room?.code})!`))
			.catch(() => onNotice(`Código da sala: ${jam.room?.code}`));
	}

	return (
		<div className="service-page jam-page">
			<PageHeading title="Jam" description="Ouçam juntos, compartilhem a fila e disputem no Karaokê." />

			{!jam.room ? (
				<section className="service-surface jam-setup" aria-labelledby="jam-together" aria-busy={jam.busy}>
					<div className="service-intro">
						<span className="service-mark" data-service="jam"><UsersThree weight="fill" /></span>
						<div><h2 id="jam-together">Música em companhia</h2><p>Comece uma sessão ou entre com o código de um amigo.</p></div>
					</div>
					<div className="service-fields">
						<label htmlFor="jam-name">Seu apelido</label>
						<div className="service-input-row">
							<input id="jam-name" type="text" className="field" value={jam.nickname}
								onChange={(event) => jam.setNickname(event.target.value)} maxLength={32} disabled={jam.busy} />
							<button
								type="button"
								className="pill accent"
								disabled={jam.busy}
								onClick={() => void jam.createRoom()}
							>
								<Plus size={16} weight="bold" /> Criar sala
							</button>
						</div>
					</div>
					<div className="service-fields">
						<label htmlFor="jam-code">Código do convite</label>
						<form
							className="service-input-row"
							onSubmit={(e) => {
								e.preventDefault();
								void jam.joinRoom(codeInput);
							}}
						>
							<input
								id="jam-code"
								type="text"
								className="field invite-code"
								placeholder="Ex.: HRD4K9"
								spellCheck={false}
								autoComplete="off"
								value={codeInput}
								onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
								maxLength={12}
								disabled={jam.busy}
							/>
							<button
								type="submit"
								className="pill"
								disabled={jam.busy || !/^[A-Z0-9]{4,12}$/.test(codeInput.trim())}
							>
								Entrar
							</button>
						</form>
					</div>
					{jam.busy && <output className="service-note">Conectando à sala…</output>}
				</section>
			) : (
				<div className="jam-active">
					<section className="service-surface">
						<div className="service-intro">
							<span className="service-mark" data-service="jam"><UsersThree weight="fill" /></span>
							<div>
								<h2>Sala <span className="invite-code">{jam.room.code}</span></h2>
								<p>{jam.isHost ? "Você é o anfitrião" : "Você está na sala"} · {jam.room.members.length}{" "}
									{jam.room.members.length === 1 ? "pessoa" : "pessoas"}</p>
							</div>
						</div>
						<div className="service-actions">
							<button type="button" className="pill accent" onClick={copyInvite}><Copy /> Copiar convite</button>
							<button type="button" className="pill quiet" onClick={() => void jam.leaveRoom()}><SignOut /> Sair da sala</button>
						</div>
						<div className="jam-members">
							{jam.room.members.map((m) => (
								<span className="jam-member-chip" key={m.id}>
									{m.avatar ? (
										<img src={m.avatar} alt="" className="jam-avatar" />
									) : (
										<span className="jam-avatar fallback">
											{m.name[0]?.toUpperCase() || "H"}
										</span>
									)}
									<span>{m.name}</span>
									{m.id === jam.room?.hostId && (
										<Crown size={13} weight="fill" />
									)}
								</span>
							))}
						</div>
						{jam.room.track ? (
							<div className="jam-now">
								<Art entry={jam.room.track} />
								<div className="names">
									<b>{jam.room.track.title}</b>
									<small>{jam.room.track.artist}</small>
								</div>
								<button
									type="button"
									className="pill accent"
									onClick={onOpenKaraoke}
									disabled={!currentTrack}
								>
									<Microphone size={15} weight="fill" /> Cantar juntos
								</button>
							</div>
						) : <p className="service-note">A faixa da sessão aparece aqui quando o anfitrião começar a tocar.</p>}
					</section>

					{jam.room.scores.length > 0 && (
						<section className="service-surface">
							<h2>
								<Trophy size={16} weight="fill" /> Ranking da sala
							</h2>
							<ol className="karaoke-board">
								{jam.room.scores.slice(0, 10).map((s, idx) => (
									<li key={`${s.memberId}:${s.trackId}`}>
										<span className="kb-rank">#{idx + 1}</span>
										<span className="kb-name">
											<b>{s.name}</b>
											<small>{s.trackTitle}</small>
										</span>
										<span className="kb-grade">{s.grade}</span>
										<span className="kb-score">
											{s.score.toLocaleString("pt-BR")} pts
										</span>
									</li>
								))}
							</ol>
						</section>
					)}
				</div>
			)}

			{jam.error && <p className="service-note" role="alert">{jam.error}</p>}

			<section className="service-surface">
				<div className="section-heading">
					<h2>Seus recordes de Karaokê</h2>
					{currentTrack && (
						<button
							type="button"
							className="pill quiet"
							onClick={onOpenKaraoke}
						>
							<Microphone size={15} /> Abrir Karaokê
						</button>
					)}
				</div>
				{personalScores.length === 0 ? (
					<p className="service-note">
						Ative a pontuação no Karaokê para registrar seu primeiro recorde. Sua voz fica no dispositivo.
					</p>
				) : (
					<ol className="karaoke-board">
						{personalScores.slice(0, 10).map((item, idx) => (
							<li key={item.id}>
								<span className="kb-rank">#{idx + 1}</span>
								<span className="kb-name">
									<b>{item.title}</b>
									<small>
										{item.artist} · {item.accuracy}% · Combo {item.maxCombo}×
									</small>
								</span>
								<span className="kb-grade">{item.grade}</span>
								<span className="kb-score">
									{item.score.toLocaleString("pt-BR")} pts
								</span>
							</li>
						))}
					</ol>
				)}
			</section>
		</div>
	);
}
