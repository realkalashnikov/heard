import { useEffect, useState } from 'react';
import type { Entry } from '../packages/core/src/catalog';
import { cachedMood } from './automix';
import { readPreference, remember } from './library';
import type { PreparedDeck } from './transition';

type Motion = 'auto' | 'still' | 'drift' | 'music';

export function useAmbientMotion(track: Entry | undefined, playing: boolean, stage: boolean, mesh: boolean) {
	const [motion, setMotion] = useState(() => readPreference<Motion>('ambient-motion', 'auto'));
	useEffect(() => {
		const layer = document.querySelector<HTMLElement>(stage ? '.stage-bg-orbs' : '.app-ambient-orbs');
		if (!layer) return;
		const reduce = matchMedia('(prefers-reduced-motion: reduce)');
		const device = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
		const modest = navigator.hardwareConcurrency <= 4 || (device.deviceMemory ?? 8) <= 4 || device.connection?.saveData;
		const mode = motion === 'auto' ? modest ? 'still' : 'music' : motion;
		let timer: number | undefined;
		let energy = 0;
		let mood: ReturnType<typeof cachedMood>;
		let nextCheck = 0;
		function sample() {
			if (!track || !layer) return;
			const deck = (window as Window & { __heardLiveDeck?: { deck: PreparedDeck } }).__heardLiveDeck?.deck;
			if (!deck || deck.audio.paused || !deck.effectsRunning) return;
			if (!mood && performance.now() >= nextCheck) {
				mood = cachedMood(track);
				nextCheck = performance.now() + 4000;
			}
			const rms = deck.readOutputRms() ?? 0;
			energy += (Math.min(1, rms * 5) - energy) * .34;
			const phase = deck.audio.currentTime * Math.PI * (mood?.bpm || 90) / 240;
			const angle = phase + (mood?.pos ?? 0) * Math.PI / 6;
			const x = Math.sin(angle) * energy * 5;
			const y = Math.cos(phase) * energy * (mood?.minor ? -4 : 4);
			layer.style.transform = `translate(${x}%,${y}%) scale(${1.04 + energy * .16})`;
		}
		function sync() {
			if (!layer) return;
			clearInterval(timer);
			const active = mesh && playing && !document.hidden && !reduce.matches && mode !== 'still';
			layer.dataset.motion = active ? mode : 'still';
			layer.style.removeProperty('transform');
			if (active && mode === 'music') timer = window.setInterval(sample, 125);
		}
		sync();
		reduce.addEventListener('change', sync);
		document.addEventListener('visibilitychange', sync);
		return () => {
			clearInterval(timer);
			reduce.removeEventListener('change', sync);
			document.removeEventListener('visibilitychange', sync);
		};
	}, [track, playing, stage, mesh, motion]);
	return { motion, onMotion: (value: Motion) => { setMotion(value); remember('ambient-motion', value); } };
}
