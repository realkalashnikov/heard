import { useEffect, useState } from "react";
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
}: {
	track?: Entry;
	position: number;
}) {
	const [lines, setLines] = useState<ReturnType<typeof lrc>>([]);
	const [plain, setPlain] = useState("");
	useEffect(() => {
		const controller = new AbortController();
		setLines([]);
		setPlain(track ? "Buscando letra…" : "Escolha uma faixa para ver a letra.");
		if (track) {
			const params = new URLSearchParams({
				artist_name: track.artist,
				track_name: track.title,
			});
			if (track.album) params.set("album_name", track.album);
			if (track.seconds) params.set("duration", String(track.seconds));
			void fetch(`https://lrclib.net/api/get?${params}`, {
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
	return (
		<section className="lyrics">
			<small>LETRAS · LRCLIB</small>
			<h1>{track?.title ?? "Letras"}</h1>
			{lines.length ? (
				lines.map((line, i) => (
					<p
						key={`${line.time}-${line.words}`}
						className={i === current ? "sung" : ""}
					>
						{line.words}
					</p>
				))
			) : (
				<p className="plain">{plain}</p>
			)}
		</section>
	);
}
