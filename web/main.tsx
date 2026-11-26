import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { decode, studies, type Track } from "./audio";
import "./style.css";

function Room() {
	const [tracks, setTracks] = useState(studies);
	const [index, select] = useState(0);
	const [status, setStatus] = useState("ready");
	const [error, setError] = useState("");
	const [elapsed, setElapsed] = useState(0);
	const audio = useRef<AudioContext | null>(null);
	const source = useRef<AudioBufferSourceNode | null>(null);
	const start = useRef(0);
	const ticket = useRef(0);
	const library = useRef(tracks);
	library.current = tracks;
	const picker = useRef<HTMLInputElement>(null);
	const track = tracks[index];

	async function play(i: number) {
		const request = ++ticket.current;
		if (source.current) {
			source.current.onended = null;
			source.current.stop();
			source.current.disconnect();
			source.current = null;
		}
		select(i);
		setElapsed(0);
		setStatus("loading");
		setError("");
		try {
			audio.current ??= new AudioContext();
			const ctx = audio.current;
			await ctx.resume();
			const buffer = await decode(ctx, library.current[i]);
			if (request !== ticket.current) return;
			const node = ctx.createBufferSource();
			node.buffer = buffer;
			node.connect(ctx.destination);
			source.current = node;
			node.onended = () => {
				if (request !== ticket.current) return;
				node.disconnect();
				source.current = null;
				if (i + 1 < library.current.length) void play(i + 1);
				else {
					setElapsed(0);
					setStatus("ready");
				}
			};
			start.current = ctx.currentTime;
			node.start();
			setStatus("playing");
		} catch {
			if (request === ticket.current) {
				setStatus("ready");
				setError(
					"Não foi possível tocar esta faixa. Experimente outro arquivo de áudio.",
				);
			}
		}
	}
	async function toggle() {
		const ctx = audio.current;
		if (!ctx || !source.current) return play(index);
		const request = ticket.current;
		if (ctx.state === "running") {
			await ctx.suspend();
			if (request === ticket.current) setStatus("paused");
		} else {
			await ctx.resume();
			if (request === ticket.current) setStatus("playing");
		}
	}
	useEffect(() => {
		if (status !== "playing") return;
		const timer = window.setInterval(
			() => setElapsed((audio.current?.currentTime ?? 0) - start.current),
			250,
		);
		return () => clearInterval(timer);
	}, [status]);
	function add(files: FileList | null) {
		if (!files?.length) return;
		const additions: Track[] = Array.from(files, (file) => ({
			title: file.name.replace(/\.[^.]+$/, ""),
			artist: "Arquivo local",
            id: crypto.randomUUID(),
			file,
			tone: 0,
		}));
		setTracks((previous) => [...previous, ...additions]);
	}
	const action = status === "playing" ? "Pausar" : "Tocar";
	return (
		<>
			<header>
				<strong className="brand">◖ heard</strong>
				<span>Sala de escuta</span>
				<small>PLAYER LOCAL</small>
			</header>
			<main>
				<div className="heading">
					<div>
                        <span className="eyebrow">COLEÇÃO PESSOAL</span>
						<h1>Sala de escuta</h1>
					</div>
                    <button type="button" onClick={() => picker.current?.click()}>
						＋ Importar áudio
					</button>
					<input
						hidden
						type="file"
						accept="audio/*"
						multiple
						ref={picker}
						onChange={(e) => {
							add(e.target.files);
							e.target.value = "";
						}}
					/>
				</div>
				<section className="hero">
					<div className="record" aria-hidden="true" />
					<div className="sleeve">
                        <span className="eyebrow">HEARD STUDIO　/　VOL. 01</span>
						<h2>
							Estudos
							<br />
							<em>de luz.</em>
						</h2>
						<p>Três miniaturas eletrônicas originais.</p>
                        <button type="button" onClick={() => void play(0)}>▶　Ouvir coleção</button>
					</div>
				</section>
				<div className="sectionTitle">
					<h2>Fila de reprodução</h2>
					<small>{tracks.length} faixas</small>
				</div>
				<ol>
					{tracks.map((t, i) => (
						<li key={t.id}>
							<button type="button"
								className="row"
								aria-current={index === i ? "true" : undefined}
								onClick={() => void play(i)}
							>
								<span className={`art tone${i % 3}`} aria-hidden="true" />
								<span className="song">
									<b>{t.title}</b>
									<small>{t.artist}</small>
								</span>
								<span className="num">{String(i + 1).padStart(2, "0")}</span>
							</button>
						</li>
					))}
				</ol>
				{error && <p role="alert">{error}</p>}
			</main>
			<footer>
				<div className="transport">
					<div className={`art tone${index % 3}`} />
					<div className="song">
						<b>{track.title}</b>
						<small>
							{status === "loading" ? "Preparando áudio…" : track.artist}
						</small>
					</div>
					<output>
						{Math.floor(elapsed / 60)}:
						{String(Math.floor(elapsed) % 60).padStart(2, "0")}
					</output>
					<button type="button"
						disabled={!index}
						aria-label="Faixa anterior"
						onClick={() => void play(index - 1)}
					>
						◂◂
					</button>
					<button type="button"
						className="play"
						disabled={status === "loading"}
						aria-label={action}
						onClick={() => void toggle()}
					>
						{status === "playing" ? "Ⅱ" : "▶"}
					</button>
					<button type="button"
						disabled={index + 1 === tracks.length}
						aria-label="Próxima faixa"
						onClick={() => void play(index + 1)}
					>
						▸▸
					</button>
				</div>
			</footer>
		</>
	);
}
createRoot(document.getElementById("root")!).render(<Room />);
