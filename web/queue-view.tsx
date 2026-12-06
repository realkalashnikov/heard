import { clock } from "../packages/core/src/catalog";
import { PageHeading, PlaybackEmpty } from "./browse";
import { Trash } from "./icons";
import { Art } from "./music";
import type { QueueItem } from "./playback";

export function QueueView({ queue, index, onClear, onSelect, onRemove, onSearch }: {
	queue: QueueItem[];
	index: number;
	onClear: () => void;
	onSelect: (key: string) => void;
	onRemove: (key: string) => void;
	onSearch: () => void;
}) {
	const current = queue[index];
	const upcoming = queue.slice(index + 1);
	function row(item: QueueItem) {
		const active = item.key === current?.key;
		return <li key={item.key} data-current={active}>
			<button type="button" className="song-link" aria-current={active || undefined} onClick={() => onSelect(item.key)}>
				<Art entry={item.track} />
				<span className="names"><b>{item.track.title}</b><small>{item.track.artist || "Arquivo local"}</small></span>
			</button>
			{item.auto && !active && <span className="queue-auto-tag">Auto</span>}
			<span className="time">{item.track.seconds ? clock(item.track.seconds) : "—"}</span>
			<button type="button" className="icon" aria-label={`Remover ${item.track.title}`} onClick={() => onRemove(item.key)}><Trash /></button>
		</li>;
	}
	return <div className="queue-page">
		<PageHeading title="Fila de reprodução">
			{queue.length > 0 && <button type="button" className="pill quiet" onClick={onClear}>Limpar fila</button>}
		</PageHeading>
		{!queue.length && <PlaybackEmpty onSearch={onSearch} />}
		{current && <section aria-labelledby="queue-current"><h2 id="queue-current" className="list-title">Tocando agora</h2><ul className="songs">{row(current)}</ul></section>}
		{upcoming.length > 0 && <section aria-labelledby="queue-upcoming">
			<div className="section-heading"><h2 id="queue-upcoming">A seguir</h2><span className="queue-count">{upcoming.length} {upcoming.length === 1 ? "faixa" : "faixas"}</span></div>
			<ul className="songs">{upcoming.map(row)}</ul>
		</section>}
	</div>;
}
