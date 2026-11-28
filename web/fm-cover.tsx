import { useEffect, useRef, useState } from "react";
import { backend } from "./music";

export type FmImage = { size: string; "#text": string };

const artCache = new Map<string, string>();

export function bestImage(images?: FmImage[]) {
	for (const size of ["mega", "extralarge", "large", "medium", "small", ""]) {
		const url = images?.find(
			(i) =>
				i.size === size &&
				i["#text"]?.startsWith("https://") &&
				!i["#text"].includes("2a96cbd8b46e442fc41c2b86b821562f"),
		)?.["#text"];
		if (url) return url;
	}
}

export function FmCover({
	image,
	artist,
	name,
	track,
	kind,
	round = false,
	className = "fm-cover",
}: {
	image?: FmImage[];
	artist: string;
	name: string;
	track?: string;
	kind: "artist" | "album" | "track";
	round?: boolean;
	className?: string;
}) {
	const ref = useRef<HTMLSpanElement>(null);
	const cacheKey = `${kind}|${artist}|${name}|${track ?? ""}`;
	const [fallback, setFallback] = useState(() => artCache.get(cacheKey) ?? "");
	const [failed, setFailed] = useState("");
	const direct = bestImage(image);
	const src = direct && direct !== failed ? direct : fallback;

	useEffect(() => {
		setFallback(artCache.get(cacheKey) ?? "");
		setFailed("");
	}, [cacheKey]);

	useEffect(() => {
		if (!artist || !name || !ref.current || (direct && direct !== failed))
			return;
		if (artCache.has(cacheKey)) {
			setFallback(artCache.get(cacheKey) ?? "");
			return;
		}
		let mounted = true;
		const controller = new AbortController();
		const observer = new IntersectionObserver(
			([entry]) => {
				if (!entry?.isIntersecting) return;
				observer.disconnect();
				const params = new URLSearchParams({ art: kind, artist, name });
				if (track && kind === "album") params.set("track", track);
				void fetch(`${backend}/api/music?${params}`, {
					signal: controller.signal,
				})
					.then((r) => (r.ok ? r.json() : { url: "" }))
					.then((d: { url?: string }) => {
						const found = typeof d.url === "string" ? d.url : "";
						if (artCache.size >= 400)
							artCache.delete(artCache.keys().next().value ?? "");
						artCache.set(cacheKey, found);
						if (mounted) setFallback(found);
					})
					.catch(() => {});
			},
			{ rootMargin: "120px" },
		);
		observer.observe(ref.current);
		return () => {
			mounted = false;
			controller.abort();
			observer.disconnect();
		};
	}, [artist, name, track, kind, direct, failed, cacheKey]);

	const label = (name || artist || "♪").trim()[0]?.toUpperCase() || "♪";
	return (
		<span
			className={`${className}${round ? " round" : ""}`}
			ref={ref}
			aria-hidden="true"
		>
			{src && src !== failed ? (
				<img
					alt=""
					loading="lazy"
					decoding="async"
					src={src}
					onError={() => setFailed(src)}
				/>
			) : (
				label
			)}
		</span>
	);
}
