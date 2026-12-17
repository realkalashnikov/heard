import { useEffect, useMemo, useState } from 'react';
import type { Taste } from '../packages/core/src/mix-taste';
import { readPreference, remember } from './library';
import type { MixReceipt } from './mix-feedback';
import { Heart, ThumbsDown, ThumbsUp } from './icons';

type Passage = MixReceipt & { saved: boolean; rating?: 0 | 1; updated: number; reason?: string };
const reasons = ['Entrou cedo','Entrou tarde','Batidas fora do tempo','Vocais sobrepostos','Volume desigual','Efeito exagerado','Preferia sem mistura'];

export function preference(row: Passage): Taste {
	return { id: row.id, group: row.mix.group, seconds: row.mix.seconds, bass: row.mix.style === 'bass_swap', saved: row.saved, rating: row.rating, updated: row.updated };
}

export function useMixMemory(owner?: string) {
	const key = `passages-v1:${owner}`;
	const [memory, setMemory] = useState<{key:string;rows:Passage[]}>({key:'',rows:[]});
	useEffect(() => {
		const load = () => {
			const list = readPreference<Passage[]>(key, []);
			setMemory({ key, rows: Array.isArray(list) ? list.filter(r => r?.owner === owner && r.mix) : [] });
		};
		load();
		const changed = (e: StorageEvent) => { if (e.key === `heard:${key}`) load(); };
		window.addEventListener('storage', changed);
		return () => window.removeEventListener('storage', changed);
	}, [key, owner]);
	const rows = memory.key === key ? memory.rows : [];
	const initial = useMemo(() => readPreference(`mix-options:${owner}`, { learn:true, prompt:true }), [owner]);
	const [edited, setEdited] = useState<{key:string; options:typeof initial}>();
	const options = edited?.key === key ? edited.options : initial;
	function update(next: typeof options) { remember(`mix-options:${owner}`, next); setEdited({ key, options:next }); }
	const taste = useMemo(() => options.learn ? rows.filter(r => r.saved || r.rating !== undefined).map(preference) : [], [rows, options.learn]);
	function write(next: Passage[]) {
		if (!owner) return;
		const saved = next.filter(r => r.saved).slice(0,64);
		const rows = [...saved,...next.filter(r => !r.saved).slice(0,48)].sort((a,b) => b.time-a.time);
		remember(key, rows);
		setMemory({ key, rows });
	}
	function change(id: string, patch: Partial<Pick<Passage,'saved'|'rating'|'reason'>>) {
		write(rows.map(r => r.id === id ? { ...r,...patch,updated:Date.now() } : r));
	}
	return { rows, options, update, change, add: (r: MixReceipt) => write([{...r, saved:false, updated:r.time},...rows]),
		taste };
}

export function MixHistory({ memory, vote }: { memory: ReturnType<typeof useMixMemory>; vote: (row: MixReceipt, rating:0|1) => void }) {
	const { rows, options, update, change } = memory;
	const [onlySaved, setOnlySaved] = useState(false);
	const list = rows.filter(r => !onlySaved || r.saved);
	return <details className="settings-advanced mix-history">
		<summary>Minhas transições · {rows.length}</summary>
		{([['learn','Personalizar o Automix'],['prompt','Sugerir avaliações após a mistura']] as const).map(([key,label]) => <label key={key} className="setting"><span>{label}</span><input className="switch" type="checkbox" checked={options[key]} onChange={e => update({...options,[key]:e.target.checked})}/></label>)}
		<button type="button" className="chip" aria-pressed={onlySaved} onClick={() => setOnlySaved(!onlySaved)}>{onlySaved ? 'Ver todas' : 'Só favoritas'}</button>
		{!list.length && <p className="settings-note">{onlySaved ? 'Use o coração de uma passagem para guardá-la.' : 'As misturas concluídas pelo Automix aparecerão aqui.'}</p>}
		{list.map(row => <div className="passage" key={row.id}>
			<strong>{row.from} ⇢ {row.to}</strong>
			<div className="connection-actions"><small>{row.mix.seconds.toFixed(1)} s · {row.mix.style === 'bass_swap' ? 'Troca de graves' : 'Suave'}</small>
				<button className="icon" type="button" aria-label="Salvar transição" aria-pressed={row.saved} onClick={() => change(row.id,{saved:!row.saved})}><Heart weight={row.saved?'fill':'regular'}/></button>
				{([1,0] as const).map(r => <button className="icon" type="button" key={r} aria-label={r?'Boa transição':'Transição ruim'} aria-pressed={row.rating===r} onClick={() => vote(row,r)}>{r?<ThumbsUp/>:<ThumbsDown/>}</button>)}
			</div>
			{row.rating === 0 && <select className="select-field" aria-label="Motivo da avaliação" value={row.reason ?? ''} onChange={e => change(row.id,{reason:e.target.value})}><option value="">O que melhorar?</option>{reasons.map(r => <option key={r}>{r}</option>)}</select>}
		</div>)}
	</details>;
}
