import { useEffect, useRef, useState } from "react";
import { type Account, fm } from "./scrobbles";

// A fixed upper timestamp keeps pagination stable while new scrobbles arrive.
export type Ledger = {
	from: number;
	to: number;
	nextPage: number;
	pages: number;
	days: Record<string, number>;
	hours?: number[];
	weekdays?: number[];
};

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const fresh = (): Ledger => ({
	from: 0,
	to: Math.floor(Date.now() / 1000) - 1,
	nextPage: 1,
	pages: 1,
	days: {},
	hours: Array(24).fill(0),
	weekdays: Array(7).fill(0),
});

const keyFor = (user: string) => `heard:history-v1:${user.toLowerCase()}`;

export function dateKey(date: Date) {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function read(user: string): Ledger {
	try {
		const raw = JSON.parse(localStorage.getItem(keyFor(user)) ?? "null");
		if (!raw || typeof raw !== "object") return fresh();
		return {
			...fresh(),
			...raw,
			hours:
				Array.isArray(raw.hours) && raw.hours.length === 24
					? raw.hours
					: Array(24).fill(0),
			weekdays:
				Array.isArray(raw.weekdays) && raw.weekdays.length === 7
					? raw.weekdays
					: Array(7).fill(0),
		};
	} catch {
		return fresh();
	}
}

export function computeHistoryStats(
	days: Record<string, number>,
	today = new Date(),
) {
	const entries = Object.entries(days).filter(([, count]) => count > 0);
	const total = entries.reduce((sum, [, count]) => sum + count, 0);
	const activeDays = entries.length;
	const avgActive = activeDays ? Math.round(total / activeDays) : 0;
	const record = entries.sort((a, b) => b[1] - a[1])[0] ?? null;

	// Longest streak across sorted active calendar dates
	const sorted = entries.map(([day]) => day).sort();
	let longest = 0;
	let run = 0;
	let prevTime = Number.NaN;
	for (const day of sorted) {
		const [y, m, d] = day.split("-").map(Number);
		const time = Date.UTC(y, m - 1, d);
		if (Number.isFinite(prevTime) && time - prevTime === 86_400_000) run++;
		else run = 1;
		if (run > longest) longest = run;
		prevTime = time;
	}

	// Current streak ending today or yesterday
	let streak = 0;
	const probe = new Date(
		today.getFullYear(),
		today.getMonth(),
		today.getDate(),
	);
	if (!(days[dateKey(probe)] > 0)) probe.setDate(probe.getDate() - 1);
	while (days[dateKey(probe)] > 0) {
		streak++;
		probe.setDate(probe.getDate() - 1);
	}

	// 28-day series & 14d vs previous 14d comparison
	const series = Array.from({ length: 28 }, (_, i) => {
		const date = new Date(
			today.getFullYear(),
			today.getMonth(),
			today.getDate() - 27 + i,
		);
		const day = dateKey(date);
		return { day, count: days[day] ?? 0 };
	});
	const recent14 = series.slice(14).reduce((n, d) => n + d.count, 0);
	const prev14 = series.slice(0, 14).reduce((n, d) => n + d.count, 0);
	const deltaPct =
		prev14 > 0 ? Math.round(((recent14 - prev14) / prev14) * 100) : null;

	// 16-week (112-day) heatmap aligned to calendar weeks ending today
	const heatmap = Array.from({ length: 112 }, (_, i) => {
		const date = new Date(
			today.getFullYear(),
			today.getMonth(),
			today.getDate() - 111 + i,
		);
		const day = dateKey(date);
		return { day, count: days[day] ?? 0 };
	});

	return {
		total,
		activeDays,
		avgActive,
		record,
		streak,
		longest,
		series,
		recent14,
		prev14,
		deltaPct,
		heatmap,
	};
}

function heatLevel(count: number, max: number) {
	if (count <= 0) return 0;
	const ratio = count / Math.max(1, max);
	if (ratio < 0.25) return 1;
	if (ratio < 0.5) return 2;
	if (ratio < 0.78) return 3;
	return 4;
}

export function ListeningChart({ account }: { account: Account }) {
	const [ledger, setLedger] = useState(() => read(account.user));
	const [running, setRunning] = useState(false);
	const [error, setError] = useState("");
	const active = useRef(false);
	useEffect(
		() => () => {
			active.current = false;
		},
		[],
	);

	async function sync() {
		if (active.current) return;
		active.current = true;
		setRunning(true);
		setError("");
		let cursor = read(account.user);
		if (cursor.nextPage > cursor.pages)
			cursor = {
				...cursor,
				from: cursor.to + 1,
				to: Math.floor(Date.now() / 1000) - 1,
				nextPage: 1,
				pages: 1,
			};
		try {
			while (
				active.current &&
				cursor.from <= cursor.to &&
				cursor.nextPage <= cursor.pages
			) {
				const { data } = await fm<{
					data: {
						recenttracks?: {
							track?:
								| { date?: { uts: string } }
								| { date?: { uts: string } }[];
							"@attr"?: { totalPages?: string };
						};
					};
				}>(
					{
						action: "read",
						method: "user.getRecentTracks",
						limit: 200,
						page: cursor.nextPage,
						to: cursor.to,
						...(cursor.from ? { from: cursor.from } : {}),
					},
					account,
				);
				if (!active.current) return;
				const raw = data.recenttracks?.track;
				const rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
				const days = { ...cursor.days };
				const hours = [...(cursor.hours ?? Array(24).fill(0))];
				const weekdays = [...(cursor.weekdays ?? Array(7).fill(0))];
				for (const row of rows) {
					const time = Number(row.date?.uts);
					if (!Number.isFinite(time) || time < cursor.from || time > cursor.to)
						continue;
					const date = new Date(time * 1000);
					const day = dateKey(date);
					days[day] = (days[day] ?? 0) + 1;
					hours[date.getHours()] = (hours[date.getHours()] ?? 0) + 1;
					weekdays[date.getDay()] = (weekdays[date.getDay()] ?? 0) + 1;
				}
				const pages = Number(data.recenttracks?.["@attr"]?.totalPages ?? 0);
				cursor = {
					...cursor,
					days,
					hours,
					weekdays,
					nextPage: cursor.nextPage + 1,
					pages,
				};
				localStorage.setItem(keyFor(account.user), JSON.stringify(cursor));
				setLedger(cursor);
				if (cursor.nextPage <= cursor.pages)
					await new Promise((resolve) => setTimeout(resolve, 400));
			}
		} catch (e) {
			if (active.current)
				setError(
					e instanceof Error
						? e.message
						: "Não foi possível importar o histórico.",
				);
		} finally {
			active.current = false;
			setRunning(false);
		}
	}

	const stats = computeHistoryStats(ledger.days);
	const maxDay = Math.max(1, ...stats.series.map((d) => d.count));
	const maxHeat = Math.max(1, ...stats.heatmap.map((d) => d.count));
	const hours = ledger.hours ?? Array(24).fill(0);
	const weekdays = ledger.weekdays ?? Array(7).fill(0);
	const hasClock = hours.some((n) => n > 0);
	const maxHour = Math.max(1, ...hours);
	const maxWeekday = Math.max(1, ...weekdays);
	const peakHour = hours.indexOf(Math.max(...hours));
	const peakWeekday = weekdays.indexOf(Math.max(...weekdays));
	const synced = ledger.nextPage > ledger.pages;
	const progress =
		ledger.pages > 0
			? Math.min(100, Math.round(((ledger.nextPage - 1) / ledger.pages) * 100))
			: 100;

	return (
		<section className="fm-chart">
			<div className="fm-section-head">
				<div>
					<h2>Análise do histórico</h2>
					<p>
						{stats.total > 0
							? `${stats.total.toLocaleString("pt-BR")} scrobbles analisados em ${stats.activeDays} dias ativos`
							: "Importe seu histórico paginado para desbloquear mapa de calor, sequências e horários de pico."}
					</p>
				</div>
				<div className="connection-actions">
					<button
						className="pill accent"
						type="button"
						disabled={running}
						onClick={() => void sync()}
					>
						{running
							? `Sincronizando (${ledger.nextPage}/${Math.max(1, ledger.pages)})…`
							: ledger.nextPage === 1 && stats.total === 0
								? "Importar histórico"
								: !synced
									? "Continuar importação"
									: "Atualizar histórico"}
					</button>
					{running && (
						<button
							type="button"
							className="pill quiet"
							onClick={() => {
								active.current = false;
							}}
						>
							Pausar
						</button>
					)}
				</div>
			</div>

			{running && (
				<div className="fm-progress" aria-hidden="true">
					<span style={{ width: `${Math.max(6, progress)}%` }} />
				</div>
			)}

			<output className="fm-sync-status">
				{error ||
					(synced
						? `Histórico sincronizado até ${new Date(ledger.to * 1000).toLocaleString("pt-BR")}.`
						: ledger.nextPage === 1 && stats.total === 0
							? "Os gráficos abaixo refletem apenas o histórico já importado neste dispositivo."
							: `Dados parciais · ${ledger.nextPage - 1} de ${ledger.pages} páginas importadas neste intervalo.`)}
			</output>

			<dl className="fm-highlights">
				<div>
					<dt>Sequência atual</dt>
					<dd>
						{stats.streak} {stats.streak === 1 ? "dia" : "dias"}
					</dd>
					<small>Recorde: {stats.longest} dias</small>
				</div>
				<div>
					<dt>Últimos 14 dias</dt>
					<dd>{stats.recent14.toLocaleString("pt-BR")}</dd>
					<small>
						{stats.deltaPct === null
							? `${stats.prev14} nos 14 anteriores`
							: `${stats.deltaPct >= 0 ? "+" : ""}${stats.deltaPct}% vs 14 dias anteriores`}
					</small>
				</div>
				<div>
					<dt>Recorde em 1 dia</dt>
					<dd>{stats.record ? stats.record[1].toLocaleString("pt-BR") : "—"}</dd>
					<small>
						{stats.record ? stats.record[0] : "Sem dados importados"}
					</small>
				</div>
				<div>
					<dt>Horário de pico</dt>
					<dd>
						{hasClock ? `${String(peakHour).padStart(2, "0")}h` : "—"}
					</dd>
					<small>
						{hasClock
							? `Dia favorito: ${WEEKDAYS[peakWeekday]}`
							: `Média: ${stats.avgActive}/dia ativo`}
					</small>
				</div>
			</dl>

			<div className="fm-panel">
				<div className="fm-panel-head">
					<h3>Mapa de atividade</h3>
					<small>Últimas 16 semanas</small>
				</div>
				<div className="fm-heatmap" role="img" aria-label="Mapa de calor de scrobbles das últimas 16 semanas">
					{stats.heatmap.map((cell) => (
						<span
							key={cell.day}
							data-level={heatLevel(cell.count, maxHeat)}
							title={`${cell.day}: ${cell.count} scrobbles`}
						/>
					))}
				</div>
			</div>

			<div className="fm-analytics-grid">
				<div className="fm-panel">
					<div className="fm-panel-head">
						<h3>Ritmo diário</h3>
						<small>Últimos 28 dias</small>
					</div>
					<section className="fm-bars" aria-label="Scrobbles importados por dia">
						{stats.series.map((d) => (
							<span
								key={d.day}
								role="img"
								aria-label={`${d.day}: ${d.count}`}
								title={`${d.day}: ${d.count} scrobbles`}
								style={{
									height: `${d.count > 0 ? Math.max(8, (d.count / maxDay) * 100) : 3}%`,
								}}
								data-empty={d.count === 0 ? "true" : undefined}
							/>
						))}
					</section>
				</div>

				<div className="fm-panel">
					<div className="fm-panel-head">
						<h3>Por hora do dia</h3>
						<small>0h – 23h</small>
					</div>
					<section
						className="fm-bars fm-bars-clock"
						aria-label="Scrobbles por hora"
					>
						{Array.from({ length: 24 }, (_, hour) => {
							const count = hours[hour] ?? 0;
							const label = `${String(hour).padStart(2, "0")}h`;
							return (
								<span
									key={label}
									role="img"
									aria-label={`${hour}h: ${count}`}
									title={`${label}: ${count} scrobbles`}
									style={{
										height: `${count > 0 ? Math.max(8, (count / maxHour) * 100) : 3}%`,
									}}
									data-empty={count === 0 ? "true" : undefined}
								/>
							);
						})}
					</section>
					<div className="fm-axis" aria-hidden="true">
						<span>0h</span>
						<span>6h</span>
						<span>12h</span>
						<span>18h</span>
						<span>23h</span>
					</div>
				</div>

				<div className="fm-panel">
					<div className="fm-panel-head">
						<h3>Dias da semana</h3>
						<small>Distribuição importada</small>
					</div>
					<div className="fm-weekdays">
						{WEEKDAYS.map((label, day) => {
							const count = weekdays[day] ?? 0;
							return (
								<div key={label} className="fm-weekday-row">
									<span>{label}</span>
									<span className="fm-meter">
										<span
											style={{
												width: `${count > 0 ? Math.max(4, (count / maxWeekday) * 100) : 0}%`,
											}}
										/>
									</span>
									<small>{count.toLocaleString("pt-BR")}</small>
								</div>
							);
						})}
					</div>
				</div>
			</div>
		</section>
	);
}
