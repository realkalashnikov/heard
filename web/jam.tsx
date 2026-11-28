import {
	Copy,
	Crown,
	Microphone,
	Plus,
	SignOut,
	Trophy,
	UsersThree,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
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

	// Auto-join via #jam=CODE URL hash
	useEffect(() => {
		const m = location.hash.match(/^#jam=([A-Za-z0-9]{4,12})$/i);
		if (m?.[1] && !room) {
			void joinRoom(m[1]);
			history.replaceState(null, "", location.pathname + location.search);
		}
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
		<div className="jam-page">
			<div className="page-head">
				<div>
					<span className="kicker">
						<UsersThree size={14} weight="bold" /> SESSÃO AO VIVO
					</span>
					<h1>Jam & Karaokê</h1>
					<p className="queue-recs-sub">
						Ouçam sincronizados, montem a fila juntos e disputem no ranking de
						Karaokê. Microfone 100% local — ninguém na sala ouve sua voz, só a
						pontuação.
					</p>
				</div>
				{jam.room && (
					<div className="connection-actions">
						<button type="button" className="pill accent" onClick={copyInvite}>
							<Copy size={15} /> {jam.room.code}
						</button>
						<button
							type="button"
							className="pill quiet"
							onClick={() => void jam.leaveRoom()}
						>
							<SignOut size={15} /> Sair
						</button>
					</div>
				)}
			</div>

			{!jam.room ? (
				<div className="jam-setup">
					<section className="settings-card">
						<h3>Seu apelido</h3>
						<input
							type="text"
							className="text-field"
							placeholder="Como você aparece na sala"
							value={jam.nickname}
							onChange={(e) => jam.setNickname(e.target.value)}
							maxLength={32}
						/>
						<div className="connection-actions">
							<button
								type="button"
								className="pill accent"
								disabled={jam.busy}
								onClick={() => void jam.createRoom()}
							>
								<Plus size={16} weight="bold" /> Criar sala Jam
							</button>
						</div>
					</section>

					<section className="settings-card">
						<h3>Entrar com código</h3>
						<form
							className="connection-actions"
							onSubmit={(e) => {
								e.preventDefault();
								void jam.joinRoom(codeInput);
							}}
						>
							<input
								type="text"
								className="text-field"
								placeholder="Ex.: HRD4K9"
								value={codeInput}
								onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
								maxLength={10}
							/>
							<button
								type="submit"
								className="pill"
								disabled={jam.busy || codeInput.trim().length < 4}
							>
								Entrar
							</button>
						</form>
						{jam.error && <p className="settings-note">{jam.error}</p>}
					</section>
				</div>
			) : (
				<div className="jam-active">
					<section className="settings-card">
						<div className="account-head">
							<span className="kicker">
								SALA {jam.room.code} · {jam.room.members.length}{" "}
								{jam.room.members.length === 1 ? "pessoa" : "pessoas"}
							</span>
							<span className="status-pill online">
								<span className="status-dot" />{" "}
								{jam.isHost ? "Você é o host" : "Sincronizado"}
							</span>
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
						{jam.room.track && (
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
								>
									<Microphone size={15} weight="fill" /> Cantar juntos
								</button>
							</div>
						)}
					</section>

					{jam.room.scores.length > 0 && (
						<section className="settings-card">
							<h3>
								<Trophy size={16} weight="fill" /> Ranking da sala
							</h3>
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

			<section className="settings-card">
				<div className="account-head">
					<h3>
						<Trophy size={16} weight="fill" /> Seus recordes de Karaokê
					</h3>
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
					<p className="settings-note">
						Ative o microfone de pontuação no modo Karaokê para registrar seus
						recordes.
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
