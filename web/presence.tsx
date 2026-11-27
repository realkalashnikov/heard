import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import type { Entry } from '../packages/core/src/catalog';
import { listening, type Activity } from '../packages/discord/src/presence';
import { readPreference, remember } from './library';
import type { TransportEvent } from './playback';

const windows = isTauri() && /Windows/i.test(navigator.userAgent);
const bundledId = import.meta.env.VITE_DISCORD_APPLICATION_ID ?? '';
const validId = (id:string)=>/^\d{17,20}$/.test(id);

export function useDiscord(key:string|undefined, track:Entry|undefined, state:TransportEvent) {
	const [id,setId] = useState<string>(()=>readPreference('discord-id',bundledId));
	const [enabled,setEnabled] = useState(()=>readPreference('discord-enabled',false));
	const [message,setMessage] = useState('');
	const previous = useRef({identity:'',start:0,lastUpdate:0,position:0});
	const version = useRef(0);
	const commands = useRef(Promise.resolve());
	useEffect(()=>{
		if (!windows) return;
		const share = enabled && validId(id) && key && track && state.status === 'playing';
		const song: Activity|null = share ? listening(track,state.position,state.duration) : null;
		const identity = share ? `${id}:${key}` : '';
		const last = previous.current;
		const now = Date.now();
		const progress = song ? Math.max(0, state.position) : 0;
		if (identity === last.identity && (!song || (Math.abs(song.start-last.start) < 2 && (now-last.lastUpdate < 45000 || (state.position-last.position < 2))))) return;
		previous.current = {identity,start:song?.start ?? 0,lastUpdate:now,position:progress};
		const revision = ++version.current;
		commands.current = commands.current.catch(()=>{}).then(async()=>{
			if (revision !== version.current) return;
			try {
				await invoke('discord_presence',{appId:id,song});
				if (revision===version.current) setMessage(song ? 'Atividade enviada ao Discord.' : 'Atividade encerrada.');
			} catch (error) {if(revision===version.current)setMessage(String(error));}
		});
	},[id,enabled,key,track,state]);
	function configure(nextId:string,nextEnabled:boolean) {
		remember('discord-id',nextId);remember('discord-enabled',nextEnabled);
		setId(nextId);setEnabled(nextEnabled);setMessage('');
	}
	return {id,enabled,message,configure,refresh:()=>{previous.current={identity:'',start:0,lastUpdate:0,position:0};setMessage('');}};
}

export function DiscordSettings({presence}:{presence:ReturnType<typeof useDiscord>}) {
	const [id,setId] = useState(presence.id);
	return <section className="connection"><h3>Discord</h3>{windows ? <>
		<p>Mostre a faixa que está ouvindo no seu perfil. O Discord para Windows precisa estar aberto.</p>
		<form onSubmit={event=>{event.preventDefault();presence.configure(id.trim(),true);}} className="connection-actions">
			<label>Application ID <input aria-label="Discord Application ID" inputMode="numeric" pattern="[0-9]{17,20}" required maxLength={20} value={id} onChange={event=>setId(event.target.value)}/></label>
			<button type="submit" disabled={!validId(id)}>{presence.enabled ? 'Salvar Application ID' : 'Ativar presença'}</button>
			{presence.enabled && <button type="button" onClick={()=>presence.configure(presence.id,false)}>Desativar</button>}
			{presence.enabled && <button type="button" onClick={presence.refresh}>Reconectar</button>}
		</form><p aria-live="polite">{presence.message || (presence.enabled ? 'Ativa. Aguardando reprodução.' : 'Desativada.')}</p>
	</> : <p>{isTauri() ? 'Presença indisponível nesta edição Android.' : 'O navegador não oferece RPC do Discord. A presença está disponível no Heard para Windows.'}</p>}</section>;
}
