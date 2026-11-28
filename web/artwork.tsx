import { useEffect, useRef, useState } from "react";
import { backend } from "./music";

export type Rgb = [number, number, number];
const GRID = 4;
const FALLBACK: Rgb[] = Array.from({ length: GRID * GRID }, () => [38, 34, 42]);
const DRIFT = [
	[0.24, 0.2],
	[0.72, 0.18],
	[0.48, 0.52],
	[0.86, 0.46],
	[0.16, 0.56],
	[0.62, 0.34],
	[0.34, 0.8],
	[0.8, 0.82],
	[0.14, 0.86],
	[0.54, 0.16],
	[0.42, 0.66],
	[0.7, 0.68],
	[0.28, 0.4],
	[0.9, 0.24],
	[0.58, 0.88],
	[0.12, 0.3],
];

const paletteCache = new Map<string, Rgb[]>();
const glowCache = new Map<string, string | null>();

function shape([r, g, b]: Rgb): Rgb {
	const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
	const avg = (r + g + b) / 3;
	const boost = 1.38;
	let nr = avg + (r - avg) * boost;
	let ng = avg + (g - avg) * boost;
	let nb = avg + (b - avg) * boost;
	if (luma > 0.62) {
		const scale = 0.62 / luma;
		nr *= scale;
		ng *= scale;
		nb *= scale;
	}
	return [
		Math.max(14, Math.min(232, Math.round(nr))),
		Math.max(14, Math.min(232, Math.round(ng))),
		Math.max(14, Math.min(232, Math.round(nb))),
	];
}

function loadPixels(url: string, size: number): Promise<Uint8ClampedArray> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		if (/^https?:/i.test(url)) {
			img.crossOrigin = "anonymous";
			// Cover CDNs omit CORS headers; read pixels through our same-origin proxy.
			url = `${backend}/api/music?img=${encodeURIComponent(url)}`;
		}
		img.decoding = "async";
		img.onload = () => {
			try {
				const canvas = document.createElement("canvas");
				canvas.width = size;
				canvas.height = size;
				const ctx = canvas.getContext("2d", { willReadFrequently: true });
				if (!ctx) return reject(new Error("no-ctx"));
				ctx.drawImage(img, 0, 0, size, size);
				resolve(ctx.getImageData(0, 0, size, size).data);
			} catch (error) {
				reject(error);
			}
		};
		img.onerror = () => reject(new Error("img-error"));
		img.src = url;
	});
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
	const nr = r / 255;
	const ng = g / 255;
	const nb = b / 255;
	const max = Math.max(nr, ng, nb);
	const min = Math.min(nr, ng, nb);
	const l = (max + min) / 2;
	if (max === min) return [0, 0, l];
	const d = max - min;
	const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
	let h = 0;
	if (max === nr) h = (ng - nb) / d + (ng < nb ? 6 : 0);
	else if (max === ng) h = (nb - nr) / d + 2;
	else h = (nr - ng) / d + 4;
	return [h * 60, s, l];
}

export async function meshPalette(url: string): Promise<Rgb[]> {
	const hit = paletteCache.get(url);
	if (hit) return hit;
	try {
		const pixels = await loadPixels(url, GRID);
		const cells: Rgb[] = [];
		for (let i = 0; i < GRID * GRID; i++) {
			const off = i * 4;
			cells.push(shape([pixels[off], pixels[off + 1], pixels[off + 2]]));
		}
		paletteCache.set(url, cells);
		return cells;
	} catch {
		return FALLBACK;
	}
}

export async function vibrantGlow(url: string): Promise<string | null> {
	if (glowCache.has(url)) return glowCache.get(url) ?? null;
	try {
		const pixels = await loadPixels(url, 24);
		const buckets = new Float64Array(24);
		for (let i = 0; i < pixels.length; i += 4) {
			const [h, s, l] = rgbToHsl(pixels[i], pixels[i + 1], pixels[i + 2]);
			if (s < 0.16 || l < 0.1 || l > 0.9) continue;
			const bucket = Math.floor(h / 15) % 24;
			const weight = s * (1 - Math.abs(l - 0.5) * 1.4);
			buckets[bucket] += Math.max(0.05, weight);
		}
		let best = 0;
		for (let i = 1; i < 24; i++) {
			if (buckets[i] > buckets[best]) best = i;
		}
		const color =
			buckets[best] > 0.4
				? `hsl(${Math.round(best * 15 + 7.5)} 74% 60%)`
				: null;
		glowCache.set(url, color);
		return color;
	} catch {
		glowCache.set(url, null);
		return null;
	}
}

export function useArtworkGlow(url?: string): string | undefined {
	const [glow, setGlow] = useState<string | undefined>(() =>
		url ? (glowCache.get(url) ?? undefined) : undefined,
	);
	useEffect(() => {
		if (!url) {
			setGlow(undefined);
			return;
		}
		let active = true;
		void vibrantGlow(url).then((next) => {
			if (active) setGlow(next ?? undefined);
		});
		return () => {
			active = false;
		};
	}, [url]);
	return glow;
}

export function MeshBackdrop({
	cover,
	active,
}: {
	cover?: string;
	active: boolean;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const current = useRef<Rgb[]>(FALLBACK);
	const target = useRef<Rgb[]>(FALLBACK);
	const fadeStart = useRef(0);

	useEffect(() => {
		if (!active || !cover) {
			target.current = FALLBACK;
			fadeStart.current = performance.now();
			return;
		}
		let mounted = true;
		void meshPalette(cover).then((cells) => {
			if (!mounted) return;
			current.current = current.current.map((rgb, i) => rgb ?? cells[i]);
			target.current = cells;
			fadeStart.current = performance.now();
		});
		return () => {
			mounted = false;
		};
	}, [cover, active]);

	useEffect(() => {
		if (!active) return;
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		const reduced =
			typeof matchMedia === "function" &&
			matchMedia("(prefers-reduced-motion: reduce)").matches;
		let raf = 0;
		let lastDraw = 0;

		function draw(now: number) {
			if (!canvas || !ctx) return;
			if (now - lastDraw < (reduced ? 250 : 42)) {
				raf = requestAnimationFrame(draw);
				return;
			}
			lastDraw = now;
			const w = 160;
			const h = 160;
			if (canvas.width !== w) canvas.width = w;
			if (canvas.height !== h) canvas.height = h;

			const mix = Math.min(1, (now - fadeStart.current) / 900);
			const t = reduced ? 0 : now * 0.00022;

			ctx.clearRect(0, 0, w, h);

			for (let i = 0; i < DRIFT.length; i++) {
				const from = current.current[i] ?? FALLBACK[i];
				const to = target.current[i] ?? FALLBACK[i];
				const r = Math.round(from[0] + (to[0] - from[0]) * mix);
				const g = Math.round(from[1] + (to[1] - from[1]) * mix);
				const b = Math.round(from[2] + (to[2] - from[2]) * mix);
				if (mix >= 1) current.current[i] = to;

				const [bx, by] = DRIFT[i];
				const cx = (bx + Math.sin(t + i * 1.1) * 0.14) * w;
				const cy = (by + Math.cos(t * 0.85 + i * 0.9) * 0.14) * h;
				const rad = w * 0.58;
				const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
				grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.72)`);
				grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
				ctx.fillStyle = grad;
				ctx.fillRect(0, 0, w, h);
			}

				raf = requestAnimationFrame(draw);
		}

		raf = requestAnimationFrame(draw);
		return () => cancelAnimationFrame(raf);
	}, [active]);

	if (!active) return null;
	return (
		<div className="mesh-backdrop" aria-hidden="true">
			{cover ? <img src={cover} alt="" className="mesh-cover" /> : null}
			<canvas ref={canvasRef} />
		</div>
	);
}
