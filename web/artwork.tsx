import { type CSSProperties, useEffect, useState } from "react";
import { backend } from "./music";

export type ArtworkTheme = {
	light: boolean;
	glow: string;
	tint: string;
	palette: [string, string, string, string];
	thumb: string;
	blurThumb: string;
};

const cache = new Map<string, Promise<ArtworkTheme>>();

function boostChroma(r: number, g: number, b: number): [number, number, number] {
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const mid = (max + min) / 2;
	const factor = max - min < 28 ? 1.15 : 1.38;
	const clamp = (v: number) => Math.max(12, Math.min(245, Math.round(mid + (v - mid) * factor)));
	return [clamp(r), clamp(g), clamp(b)];
}

export function extractPalette(
	data: Uint8ClampedArray,
	size: number,
): Omit<ArtworkTheme, "thumb" | "blurThumb"> {
	const half = Math.floor(size / 2);
	const totalPixels = size * size || 1;
	const avg = [0, 0, 0];
	const quads = [
		{ sum: [0, 0, 0], w: 0 },
		{ sum: [0, 0, 0], w: 0 },
		{ sum: [0, 0, 0], w: 0 },
		{ sum: [0, 0, 0], w: 0 },
	];
	let peak = [171, 33, 76];
	let peakScore = -1;

	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const i = (y * size + x) * 4;
			const r = data[i];
			const g = data[i + 1];
			const b = data[i + 2];
			avg[0] += r / totalPixels;
			avg[1] += g / totalPixels;
			avg[2] += b / totalPixels;

			const max = Math.max(r, g, b);
			const min = Math.min(r, g, b);
			const chroma = max - min;
			const luma = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255;
			// Prefer rich mid-tone chromatic pixels over pure black/white noise.
			const midBias = 1 - Math.abs(luma - 0.48) * 1.1;
			const weight = 0.2 + (chroma / 255) * 3.2 * Math.max(0.25, midBias);
			const q = (y >= half ? 2 : 0) + (x >= half ? 1 : 0);
			quads[q].sum[0] += r * weight;
			quads[q].sum[1] += g * weight;
			quads[q].sum[2] += b * weight;
			quads[q].w += weight;

			const score = chroma * Math.max(0.3, midBias);
			if (score > peakScore) {
				peakScore = score;
				peak = [r, g, b];
			}
		}
	}

	const palette = quads.map((q) => {
		const w = q.w || 1;
		const [r, g, b] = boostChroma(q.sum[0] / w, q.sum[1] / w, q.sum[2] / w);
		return `rgb(${r} ${g} ${b})`;
	}) as [string, string, string, string];

	const [ar, ag, ab] = boostChroma(avg[0], avg[1], avg[2]);
	const [pr, pg, pb] =
		peakScore > 22 ? boostChroma(peak[0], peak[1], peak[2]) : [ar, ag, ab];
	const luma = (avg[0] * 0.2126 + avg[1] * 0.7152 + avg[2] * 0.0722) / 255;

	return {
		light: luma > 0.62,
		tint: `rgb(${ar} ${ag} ${ab})`,
		glow: `rgb(${pr} ${pg} ${pb})`,
		palette,
	};
}

function proxiedImageUrl(url: string) {
	return /^https?:/i.test(url) && new URL(url).origin !== location.origin
		? `${backend}/api/music?img=${encodeURIComponent(url)}`
		: url;
}

async function sampleCover(url: string): Promise<ArtworkTheme> {
	const src = proxiedImageUrl(url);
	const image = new Image();
	image.crossOrigin = "anonymous";
	image.src = src;
	await image.decode();
	const size = 64;
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Canvas indisponível");
	ctx.drawImage(image, 0, 0, size, size);
	const { data } = ctx.getImageData(0, 0, size, size);
	// Pre-bake a tiny 16x16 blurred bitmap once offscreen so CSS never runs expensive full-screen blur(84px) filters.
	const blurCanvas = document.createElement("canvas");
	blurCanvas.width = blurCanvas.height = 16;
	const bctx = blurCanvas.getContext("2d");
	let blurThumb = src;
	if (bctx) {
		bctx.imageSmoothingEnabled = true;
		bctx.imageSmoothingQuality = "high";
		bctx.filter = "blur(2px)";
		bctx.drawImage(canvas, -2, -2, 20, 20);
		blurThumb = blurCanvas.toDataURL("image/jpeg", 0.78);
	}
	return {
		...extractPalette(data, size),
		thumb: src,
		blurThumb,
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
						thumb: proxiedImageUrl(url),
						blurThumb: proxiedImageUrl(url),
						light: false,
						tint: "rgb(66 36 62)",
						glow: "rgb(171 33 76)",
						palette: [
							"rgb(171 33 76)",
							"rgb(92 42 112)",
							"rgb(42 54 96)",
							"rgb(122 36 74)",
						],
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
		const thumb = theme?.blurThumb ?? theme?.thumb;
		setLayers((previous) =>
			!thumb
				? []
				: previous.at(-1) === thumb
					? previous
					: [...previous.slice(-1), thumb],
		);
	}, [theme?.blurThumb, theme?.thumb]);
	if (!active) return null;
	const [c1, c2, c3, c4] = theme?.palette ?? [
		"rgb(171 33 76)",
		"rgb(104 44 128)",
		"rgb(44 58 106)",
		"rgb(138 38 82)",
	];
	return (
		<div
			className="stage-bg"
			aria-hidden="true"
			style={
				{
					"--stage-tint": theme?.tint ?? c2,
					"--stage-accent": theme?.glow ?? c1,
					"--c1": c1,
					"--c2": c2,
					"--c3": c3,
					"--c4": c4,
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
			<div className="stage-bg-orbs">
				<span className="stage-orb orb-a" />
				<span className="stage-orb orb-b" />
				<span className="stage-orb orb-c" />
				<span className="stage-orb orb-d" />
			</div>
			<div className="stage-bg-scrim" />
		</div>
	);
}
