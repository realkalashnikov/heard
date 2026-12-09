// An ec-3 sample entry alone means Dolby Digital Plus. Only the type-A extension
// in its EC3SpecificBox identifies Joint Object Coding (ETSI TS 103 420).
type Box = { type: string; start: number; end: number };

function boxAt(bytes: DataView, offset: number, limit: number): Box | undefined {
	if (offset + 8 > Math.min(bytes.byteLength, limit)) return;
	let size = bytes.getUint32(offset);
	const type = String.fromCharCode(...new Uint8Array(bytes.buffer, bytes.byteOffset + offset + 4, 4));
	let header = 8;
	if (size === 1) {
		if (offset + 16 > Math.min(bytes.byteLength, limit)) return;
		size = Number(bytes.getBigUint64(offset + 8));
		header = 16;
	} else if (size === 0) size = limit - offset;
	if (!Number.isSafeInteger(size) || size < header || size > limit - offset) return;
	return { type, start: offset + header, end: offset + size };
}

function* children(data: DataView, parent: Box, skip = 0) {
	for (let pos = parent.start + skip; pos < parent.end;) {
		const box = boxAt(data, pos, parent.end);
		if (!box) return;
		yield box;
		pos = box.end;
	}
}

function hasJoc(data: DataView, box: Box) {
	if (box.end - box.start < 7) return false;
	const streams = (data.getUint8(box.start + 1) & 7) + 1;
	let pos = box.start + 2;
	for (let i = 0; i < streams; i++) {
		if (pos + 3 > box.end) return false;
		const bsid = (data.getUint8(pos) >> 1) & 31;
		if (bsid < 11 || bsid > 16) return false;
		const dependent = (data.getUint8(pos + 2) >> 1) & 15;
		pos += dependent ? 4 : 3;
	}
	return pos + 2 <= box.end && (data.getUint8(pos) & 1) === 1 && data.getUint8(pos + 1) > 0;
}

function movieHasAtmos(data: DataView) {
	const child = (box: Box, type: string) => {
		for (const item of children(data, box)) if (item.type === type) return item;
	};
	let atmos = false;
	for (const track of children(data, { type: 'moov', start: 0, end: data.byteLength })) {
		if (track.type !== 'trak') continue;
		const media = child(track, 'mdia');
		const handler = media && child(media, 'hdlr');
		if (!handler || handler.end - handler.start < 12 || data.getUint32(handler.start + 8) !== 0x736f756e) continue; // soun
		// With multiple audio tracks we cannot tell which the system will select.
		if (atmos) return false;
		const info = media && child(media, 'minf');
		const table = info && child(info, 'stbl');
		const descriptions = table && child(table, 'stsd');
		if (!descriptions || descriptions.end - descriptions.start < 8 || data.getUint32(descriptions.start + 4) !== 1) return false;
		const entry = children(data, descriptions, 8).next().value;
		if (!entry || entry.type !== 'ec-3' || entry.end - entry.start < 28) return false;
		const version = data.getUint16(entry.start + 8);
		if (version > 1) return false;
		for (const box of children(data, entry, version === 1 ? 44 : 28)) {
			if (box.type === 'dec3') atmos = hasJoc(data, box);
		}
		if (!atmos) return false;
	}
	return atmos;
}

/** Inspect MP4 metadata, including a moov after mdat, without reading the media payload. */
export async function isAtmosContainer(size: number, read: (start: number, end: number) => Promise<ArrayBuffer>): Promise<boolean> {
	let offset = 0;
	for (let i = 0; i < 128 && offset + 8 <= size; i++) {
		const header = new DataView(await read(offset, Math.min(size, offset + 16)));
		const box = boxAt(header, 0, size - offset);
		if (!box) return false;
		if (box.type === 'moov') {
			if (box.end - box.start > 8 * 1024 * 1024) return false;
			return movieHasAtmos(new DataView(await read(offset + box.start, offset + box.end)));
		}
		offset += box.end;
	}
	return false;
}
