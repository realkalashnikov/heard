import { useEffect, useState, type CSSProperties } from "react";
import { backend } from "./music";

type ArtworkTheme = {
	light: boolean;
	glow: string;
	tint: string;
	thumb: string;
};
const cache = new Map<string, Promise<ArtworkTheme>>();

async function sampleCover(url: string): Promise<ArtworkTheme> {
	const image = new Image();
	image.crossOrigin = "anonymous";
	image.src =
		/^https?:/i.test(url) && new URL(url).origin !== location.origin
			? `${backend}/api/music?img=${encodeURIComponent(url)}`
			: url;
	await image.decode();
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = 32;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Canvas indisponível");
	ctx.drawImage(image, 0, 0, 32, 32);
	const { data } = ctx.getImageData(0, 0, 32, 32);
	const average = [0, 0, 0];
	let accent = [0, 0, 0];
	let best = -1;
	for (let i = 0; i < data.length; i += 4) {
		const rgb = [data[i], data[i + 1], data[i + 2]];
		for (let c = 0; c < 3; c++) average[c] += rgb[c] / (data.length / 4);
		const chroma = Math.max(...rgb) - Math.min(...rgb);
		if (chroma > best) {
			best = chroma;
			accent = rgb;
		}
	}
	return {
		light:
			(average[0] * 0.2126 + average[1] * 0.7152 + average[2] * 0.0722) / 255 >
			0.62,
		tint: `rgb(${average.map(Math.round).join(" ")})`,
		glow: `rgb(${(best > 30 ? accent : average).map(Math.round).join(" ")})`,
		thumb: canvas.toDataURL("image/jpeg", 0.8),
	};
}

export function useArtworkTheme(url?: string) {
	const [theme, setTheme] = useState<ArtworkTheme>();
	useEffect(() => {
		if (!url) {
			setTheme(undefined);
			return;
		}
		let current = true;
		let request = cache.get(url);
		if (!request) {
			if (cache.size >= 80) cache.delete(cache.keys().next().value as string);
			request = sampleCover(url);
			cache.set(url, request);
		}
		request.then(
			(next) => {
				if (current) setTheme(next);
			},
			() => {
				if (cache.get(url) === request) cache.delete(url);
				if (current)
					setTheme({
						thumb: url,
						light: false,
						tint: "#32363a",
						glow: "#48515b",
					});
			},
		);
		return () => {
			current = false;
		};
	}, [url]);
	return theme;
}

export function StageBackdrop({
	active,
	theme,
}: {
	active: boolean;
	theme?: ArtworkTheme;
}) {
	const [layers, setLayers] = useState<string[]>([]);
	useEffect(() => {
		const thumb = theme?.thumb;
		setLayers((previous) =>
			!thumb
				? []
				: previous.at(-1) === thumb
					? previous
					: [...previous.slice(-1), thumb],
		);
	}, [theme?.thumb]);
	if (!active) return null;
	return (
		<div
			className="stage-bg"
			aria-hidden="true"
			style={
				{
					"--stage-tint": theme?.tint,
					"--stage-accent": theme?.glow,
				} as CSSProperties
			}
		>
			{layers.map((src, index) => (
				<img
					className="stage-bg-photo"
					key={src}
					alt=""
					src={src}
					data-current={index === layers.length - 1}
				/>
			))}
			<div className="stage-bg-mesh" />
			<div className="stage-bg-scrim" />
			<div className="stage-bg-grain" />
		</div>
	);
}
