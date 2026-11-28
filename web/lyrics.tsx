import { useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";

export function lrc(text: string) {
	return text
		.split(/\r?\n/)
		.flatMap((line) => {
			const words = line.replace(/\[\d+:\d+(?:\.\d+)?\]/g, "").trim();
			return [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)].map((m) => ({
				time: Number(m[1]) * 60 + Number(m[2]),
				words,
			}));
		})
		.filter((line) => line.words)
		.sort((a, b) => a.time - b.time);
}

export function Lyrics({
	track,
	position,
	onSeek,
	compact = false,
}: {
	track?: Entry;
	position: number;
	onSeek?: (seconds: number) => void;
	compact?: boolean;
}) {
	const [lines, setLines] = useState<ReturnType<typeof lrc>>([]);
	const [plain, setPlain] = useState("");
	const activeLineRef = useRef<HTMLElement | null>(null);

	useEffect(() => {
		const controller = new AbortController();
		setLines([]);
		setPlain(
			track ? "Buscando letra…" : "Escolha uma faixa para ver a letra.",
		);
		if (track) {
			const params = new URLSearchParams({
				artist_name: track.artist,
				track_name: track.title,
			});
			if (track.album) params.set("album_name", track.album);
			if (track.seconds) params.set("duration", String(track.seconds));
			fetch(`https://lrclib.net/api/get?${params}`, {
				signal: controller.signal,
			})
				.then(async (r) => {
					if (!r.ok) throw new Error();
					const data = await r.json();
					if (controller.signal.aborted) return;
					setLines(lrc(data.syncedLyrics ?? ""));
					setPlain(
						data.plainLyrics ||
							(data.instrumental
								? "Faixa instrumental."
								: "Letra indisponível."),
					);
				})
				.catch(() => {
					if (!controller.signal.aborted)
						setPlain("Letra indisponível para esta gravação.");
				});
		}
		return () => controller.abort();
	}, [track]);

	const current = lines.reduce(
		(active, line, i) => (line.time <= position ? i : active),
		-1,
	);

	useEffect(() => {
		if (current < 0 || !activeLineRef.current) return;
		const reduced =
			typeof matchMedia === "function" &&
			matchMedia("(prefers-reduced-motion: reduce)").matches;
		activeLineRef.current.scrollIntoView({
			block: "center",
			behavior: reduced ? "auto" : "smooth",
		});
	}, [current]);

	return (
		<section className={`lyrics ${compact ? "compact" : ""}`}>
			{!compact && (
				<>
					<small>LETRAS · LRCLIB</small>
					<h1>{track?.title ?? "Letras"}</h1>
				</>
			)}
			{lines.length ? (
				<div className="lyrics-lines">
					{lines.map((line, i) => {
						const state =
							i === current ? "sung" : i < current ? "passed" : "upcoming";
						return onSeek ? (
							<button
								key={`${line.time}-${i}`}
								type="button"
								ref={
									i === current
										? (el) => {
												activeLineRef.current = el;
											}
										: undefined
								}
								className={`lyric-line ${state}`}
								onClick={() => onSeek(line.time)}
							>
								{line.words}
							</button>
						) : (
							<p
								key={`${line.time}-${i}`}
								ref={
									i === current
										? (el) => {
												activeLineRef.current = el;
											}
										: undefined
								}
								className={`lyric-line ${state}`}
							>
								{line.words}
							</p>
						);
					})}
				</div>
			) : (
				<p className="plain">{plain}</p>
			)}
		</section>
	);
}
