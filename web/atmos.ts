import { isAtmosContainer } from '../packages/core/src/atmos';

export function isAtmosFile(file: Blob) {
	return isAtmosContainer(file.size, (start, end) => file.slice(start, end).arrayBuffer());
}

export type SpatialOutput = 'supported' | 'unsupported' | 'unknown';

/** Older WebViews ignore spatialRendering and return support for plain Dolby Digital Plus. */
export async function spatialOutput(capabilities: Pick<MediaCapabilities, 'decodingInfo'> | undefined): Promise<SpatialOutput> {
	if (!capabilities) return 'unknown';
	let recognized = false;
	try {
		const audio = {
			contentType: 'audio/mp4; codecs="ec-3"',
			channels: '6', samplerate: 48000, bitrate: 768000,
			get spatialRendering() { recognized = true; return true; },
		};
		const info = await capabilities.decodingInfo({ type: 'file', audio });
		if (recognized) return info.supported ? 'supported' : 'unsupported';
	} catch { /* Not implemented on every WebView. */ }
	return 'unknown';
}
