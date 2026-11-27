import { localFiles } from "../packages/core/src/source";

export type Track = {
 stream?: { url: string; page: string; license: string; terms: string };
 id: string;
	title: string;
	artist: string;
	file?: File;
	tone: number;
};
export const studies: Track[] = [
	"Luz de âmbar",
	"Maré baixa",
	"Depois da chuva",
].map((title, tone) => ({ id: title, title, tone, artist: "Heard Studio" }));

export async function decode(context: AudioContext, track: Track) {
	if (track.file)
		return context.decodeAudioData(await localFiles.read(track.file));
	const rate = 22050;
	const buffer = context.createBuffer(1, rate * 24, rate);
	const samples = buffer.getChannelData(0);
	const notes = [0, 7, 3, 10, 12, 7, 5, 3];
	for (let i = 0; i < samples.length; i++) {
		const time = i / rate;
		const beat = time % 0.75;
		const pitch =
			164.81 *
			2 **
				((notes[Math.floor(time / 0.75) % notes.length] + track.tone * 3) / 12);
		const phase = 2 * Math.PI * pitch * beat;
		samples[i] =
			(Math.sin(phase) + 0.25 * Math.sin(phase * 2)) *
			0.22 *
			Math.min(1, beat * 35, (0.75 - beat) * 35) *
			Math.exp(-beat * 4);
	}
	return buffer;
}
