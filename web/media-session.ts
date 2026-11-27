import { useEffect, useRef } from 'react';
import type { useQueue } from './playback';

export function useMediaSession(player:ReturnType<typeof useQueue>) {
	const latest = useRef(player); latest.current=player;
	const track = player.current?.track;
	useEffect(()=>{
		if (!('mediaSession' in navigator) || !track) return;
		const session = navigator.mediaSession;
		session.metadata = new MediaMetadata({title:track.title,artist:track.artist,album:track.album,artwork:track.cover ? [{src:track.cover}] : []});
		const handlers:Partial<Record<MediaSessionAction,MediaSessionActionHandler>> = {
			play:()=>latest.current.controls.current?.resume(), pause:()=>latest.current.controls.current?.pause(),
			previoustrack:()=>latest.current.step(-1), nexttrack:()=>latest.current.step(1),
			seekto:({seekTime})=>{if (seekTime !== undefined) latest.current.controls.current?.seek(seekTime);},
			seekbackward:({seekOffset=10})=>latest.current.controls.current?.seek(Math.max(0,latest.current.state.position-seekOffset)),
			seekforward:({seekOffset=10})=>latest.current.controls.current?.seek(Math.min(latest.current.state.duration,latest.current.state.position+seekOffset)),
		};
		const supported: MediaSessionAction[] = [];
		for (const action of Object.keys(handlers) as MediaSessionAction[]) {
			try { session.setActionHandler(action,handlers[action] ?? null); supported.push(action); } catch { /* OS does not expose this control. */ }
		}
		return ()=>{for (const action of supported) {try {session.setActionHandler(action,null);} catch { /* OS control was revoked. */ }} session.metadata=null;session.playbackState='none';try {session.setPositionState?.();} catch { /* Browser has no position state. */ }};
	},[track]);
	useEffect(()=>{
		if (!track || !('mediaSession' in navigator)) return;
		const {status,position,duration}=player.state;
		navigator.mediaSession.playbackState=status==='playing' ? 'playing' : status==='ended' || status==='error' ? 'none' : 'paused';
		if (Number.isFinite(duration) && duration>0) {try {navigator.mediaSession.setPositionState?.({position:Math.min(duration,Math.max(0,position)),duration,playbackRate:1});} catch { /* Ignore invalid durations from media providers. */ }}
	},[track,player.state]);
}
