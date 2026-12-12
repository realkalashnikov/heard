// Included by the opted-in debug package. Also runnable against the web player in a test browser.
async function checkApplePlayback(source, report) {
	const file = source === 'file';
	const title = file ? 'Tom de referência' : 'Que Tal';
	const artist = file ? '' : 'Marina Sena, Fleezus';
	const duration = file ? 120 : 190.021;
	const target = 'c-sSVY8axz8';
	const checkpoint = `heard:check-apple:${source}`;
	const session = () => JSON.parse(sessionStorage.getItem('heard:session-playback') || '{}');
	const live = () => window.__heardLiveDeck;
	const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
	const fail = result => { throw new Error(result); };
	let stage = 'select';
	let key;
	let measurement;

	async function wait(read, timeout = 30000) {
		const until = performance.now() + timeout;
		do {
			if (document.querySelector('iframe[src*="/embed/"]')) fail('video');
			const value = read();
			if (value) return value;
			await delay(100);
		} while (performance.now() < until);
		fail('timeout');
	}
	const visible = selector => wait(() => Array.from(document.querySelectorAll(selector)).find(el => el.getClientRects().length && !el.disabled));
	function setInput(input, value) {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
		input.dispatchEvent(new Event('input', { bubbles: true }));
	}
	async function log(result, start = null, rms = null) {
		const deck = live()?.deck;
		const audio = deck?.audio;
		await report({ stage, result, start, rms, end: audio?.currentTime || 0,
			duration: Number.isFinite(audio?.duration) ? audio.duration : 0, ready: audio?.readyState ?? 0,
			paused: audio?.paused ?? null, effects: deck?.effectsRunning ?? null,
			buffered: audio?.buffered.length ? audio.buffered.end(audio.buffered.length - 1) : null,
			decoded: audio?.webkitAudioDecodedByteCount ?? null, error: audio?.error?.code ?? null });
	}

	function referenceFile() {
		// 330 Hz signed PCM. This file enters through the same import input as a user file.
		const rate = 16000;
		const data = new ArrayBuffer(44 + duration * rate * 2);
		const header = new DataView(data);
		const text = (at, str) => new Uint8Array(data, at, str.length).set(new TextEncoder().encode(str));
		text(0, 'RIFF'); header.setUint32(4, data.byteLength - 8, true); text(8, 'WAVEfmt ');
		header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true);
		header.setUint32(24, rate, true); header.setUint32(28, rate * 2, true);
		header.setUint16(32, 2, true); header.setUint16(34, 16, true);
		text(36, 'data'); header.setUint32(40, data.byteLength - 44, true);
		const pcm = new Int16Array(data, 44);
		for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(6000 * Math.sin(2 * Math.PI * 330 * i / rate));
		return new File([data], `${title}.wav`, { type: 'audio/wav' });
	}

	async function select() {
		(await visible(`a[aria-label="${file ? 'Biblioteca' : 'Buscar'}"]`)).click();
		if (file) {
			const input = await wait(() => document.querySelector('input[type="file"][multiple]'));
			const transfer = new DataTransfer();
			transfer.items.add(referenceFile());
			input.files = transfer.files;
			input.dispatchEvent(new Event('change', { bubbles: true }));
		} else {
			setInput(await visible('input[type="search"]'), 'que tal');
		}
		const previous = session().key;
		(await visible(`button[aria-label="Tocar ${title}, ${artist}"]`)).click();
		return wait(() => {
			const row = session();
			if (!row.key || row.key === previous || live()?.key !== row.key) return;
			const track = row.queue?.find(item => item.key === row.key)?.track;
			if (track?.title !== title || track.artist !== artist || (!file && track.id !== target)) fail('identity');
			return row.key;
		});
	}

	function ready(lo, hi) {
		const slot = live();
		if (!slot || slot.key !== key) fail('identity');
		const { audio, source: actual } = slot.deck;
		if (audio.error) fail('decoder');
		if (!audio.currentSrc || !Number.isFinite(audio.duration)) return;
		const url = new URL(audio.currentSrc);
		const isStream = actual === 'stream' && url.pathname === `/${target}` && url.protocol === 'heardstream:';
		const isCatalog = ['stream', 'licensed'].includes(actual) && url.pathname === '/api/stream' && url.searchParams.get('id') === target;
		if (!(file ? actual === 'file' && url.protocol === 'blob:' : isCatalog || isStream)) fail('identity');
		if (Math.abs(audio.duration - duration) > .6) fail('identity');
		if (!audio.paused && !audio.seeking && audio.readyState >= 2 && audio.currentTime > lo && audio.currentTime < hi) return slot.deck;
	}
	async function sound(lo, hi) {
		measurement = undefined;
		const deck = await wait(() => ready(lo, hi), 45000);
		const start = deck.audio.currentTime;
		let squares = 0, count = 0;
		for (let i = 0; i < 12; i++) {
			await delay(90);
			if (ready(lo, hi) !== deck) fail('position');
			const level = deck.readOutputRms();
			if (level !== null) { squares += level * level; count++; }
		}
		if (deck.audio.currentTime <= start + .4) fail('position');
		if (!count) fail('unmeasured');
		const rms = Math.sqrt(squares / count);
		measurement = { start, rms };
		if (!(rms > .001)) fail('silent');
		await log('ok', start, rms);
		measurement = undefined;
	}

	try {
		const saved = JSON.parse(sessionStorage.getItem(checkpoint) || 'null');
		if (saved) {
			stage = 'restore';
			key = saved.key;
			const resume = await visible('.now button[aria-label="Reproduzir"]');
			await wait(() => live()?.key === key && live().deck.audio.paused);
			const row = session();
			const slider = await visible('.now input[aria-label="Posição da faixa"]');
			if (row.key !== key || row.playing || Math.abs(row.position - saved.position) >= 1 || Math.abs(slider.valueAsNumber - saved.position) >= 1) fail('position');
			await log('ok');
			stage = 'resume';
			resume.click();
			await sound(saved.position - .4, saved.position + 12);
			sessionStorage.removeItem(checkpoint);
			stage = 'done';
			await log('ok');
			return;
		}
		key = await select();
		await log('ok');
		stage = 'start';
		await sound(.25, 30);
		(await visible('.bar button[aria-label^="Abrir Tocando agora"]')).click();
		stage = 'seek';
		const slider = await visible('.now input[aria-label="Posição da faixa"]');
		const destination = duration * .49;
		setInput(slider, String(destination));
		await sound(destination - 1, destination + 12);
		stage = 'pause';
		(await visible('.now button[aria-label="Pausar"]')).click();
		await wait(() => live()?.deck.audio.paused && !session().playing);
		const row = session();
		if (row.key !== key || Math.abs(row.position - live().deck.audio.currentTime) >= 1 || Math.abs(row.position - destination) >= 12) fail('position');
		sessionStorage.setItem(checkpoint, JSON.stringify({ key, position: row.position }));
		await log('ok');
		location.reload();
	} catch (error) {
		sessionStorage.removeItem(checkpoint);
		const known = ['timeout', 'decoder', 'video', 'identity', 'position', 'unmeasured', 'silent'];
		await log(known.includes(error.message) ? error.message : 'unexpected', measurement?.start, measurement?.rms);
	}
}
