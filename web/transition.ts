import type { Entry } from "../packages/core/src/catalog";
import { localFile } from "./library";
import { backend } from "./music";

export type Transition = "gapless" | "crossfade" | "automix";

/** A prepared deck owns its local object URL until discarded or promoted. */
export function prepare(track: Entry) {
	const audio = new Audio();
	audio.crossOrigin = "anonymous";
	audio.preload = "auto";
	let url = "";
	let disposed = false;
	if (track.source === "youtube") {
		const aac =
			audio.canPlayType('audio/webm; codecs="opus"') !== "probably" &&
			audio.canPlayType('audio/mp4; codecs="mp4a.40.2"');
		audio.src = `${backend}/api/stream?id=${encodeURIComponent(track.id)}${aac ? "&codec=aac" : ""}`;
	} else {
		void localFile(track.id)
			.then((file) => {
				if (disposed) return;
				url = URL.createObjectURL(file);
				audio.src = url;
			})
			.catch(() => {
				if (!disposed) audio.dispatchEvent(new Event("error"));
			});
	}
	return {
		audio,
		close() {
			if (disposed) return;
			disposed = true;
			audio.pause();
			audio.removeAttribute("src");
			audio.load();
			if (url) URL.revokeObjectURL(url);
		},
	};
}

/** Listen to a copy of the outgoing signal; the audible media element stays untouched. */
export function tailMeter(audio: HTMLAudioElement) {
	const source = audio as HTMLAudioElement & {
		captureStream?: () => MediaStream;
	};
	if (!source.captureStream || typeof AudioContext === "undefined") return null;
	const stream = source.captureStream();
	if (!stream.getAudioTracks().length) return null;
	const context = new AudioContext();
	const input = context.createMediaStreamSource(stream);
	const analyser = context.createAnalyser();
	input.connect(analyser);
	const samples = new Float32Array(analyser.fftSize);
	return {
		quiet() {
			if (context.state !== "running") return false;
			analyser.getFloatTimeDomainData(samples);
			return (
				samples.reduce((sum, value) => sum + value * value, 0) /
					samples.length <
				0.001
			);
		},
		close() {
			input.disconnect();
			void context.close().catch(() => {});
		},
	};
}
