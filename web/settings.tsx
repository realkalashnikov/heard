import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { LyricPrefs } from "../packages/core/src/lyrics";
import type { HeardAccount } from "./account";
import { legacyPlayer } from './music';
import { SPONSOR_CATEGORIES, SPONSOR_CATEGORY_LABELS, type SponsorCategory } from "../packages/core/src/sponsorblock";
import { type automixStats, exportVotesDataset, exportWeights, type HeardMix, importWeights, MIX_STYLE_LABELS, resetWeights } from "./automix";
import { communityStatus, toggleContributions } from "./mix-community";
import { ORIGINAL_HEAD } from "../packages/core/src/mix-learning";
import { PageHeading } from "./browse";
import { Faders } from "./icons";
import { readPreference, remember } from "./library";
import type { SettingsTab } from "./routes";
import type { Transition } from "./transition";
import { exportProfileCode, importProfileCode, pullLocalProfile } from "./sync";
import { APP_VERSION, checkForUpdates, installUpdate, type UpdateStatus } from "./updater";
import { rememberYouTubeFallback, useYouTubeFallback } from "./youtube-fallback";

export type BackdropMaterial = "mica" | "acrylic" | "mica-alt" | "none";

const tabs = [
	{ id: "general", label: "Geral" },
	{ id: "lyrics", label: "Letras" },
	{ id: "updates", label: "Atualizações" },
] as const;

type Appearance = ReturnType<typeof import('./ambient-motion').useAmbientMotion> & {
	theme: string;
	onTheme: (theme: string) => void;
	backdrop: BackdropMaterial;
	onBackdrop: (material: BackdropMaterial) => void;
	mesh: boolean;
	onMesh: (enabled: boolean) => void;
	showBackdrop: boolean;
};
type Playback = {
	transition: Transition;
	onTransition: (transition: Transition) => void;
	skipPromotions: boolean;
	onSkipPromotions: (enabled: boolean) => void;
	sponsorCategories: SponsorCategory[];
	onSponsorCategory: (category: SponsorCategory) => void;
};
type Automix = {
	history: React.ReactNode;
	lastMix: HeardMix | null;
	stats: ReturnType<typeof automixStats>;
	onRate: (rating: 0 | 1) => void;
	onOpen: () => void;
	onChangeModel: () => void;
};

export function useUpdatePreferences(onNotice: (message: string) => void) {
	const [automatic, setAutomatic] = useState(() => readPreference("auto-update", true));
	const [status, setStatus] = useState<UpdateStatus>({ state: "idle" });
	const [version, setVersion] = useState(APP_VERSION);
	const running = useRef(false);
	useEffect(() => {
		if (!isTauri()) return;
		void getVersion().then(setVersion).catch(() => {});
	}, []);

	useEffect(() => {
		if (!automatic) return;
		let active = true;
		async function run() {
			if (running.current) return;
			running.current = true;
			try {
				const result = await checkForUpdates(setStatus);
				if (active && result.state === "available") onNotice(`Atualização disponível: ${result.version}`);
			} finally {
				running.current = false;
			}
		}
		const initial = window.setTimeout(run, 4000);
		const interval = window.setInterval(run, 30 * 60 * 1000);
		return () => {
			active = false;
			window.clearTimeout(initial);
			window.clearInterval(interval);
		};
	}, [automatic, onNotice]);

	return { status, version, automatic, async install() {
		if (running.current || status.state !== "available") return;
		running.current = true;
		try { await installUpdate(status, setStatus); }
		finally { running.current = false; }
	}, setAutomatic(enabled: boolean) {
		setAutomatic(enabled);
		remember("auto-update", enabled);
	}, async check() {
		if (running.current) return;
		running.current = true;
		try { await checkForUpdates(setStatus); }
		finally { running.current = false; }
	} };
}

export function SettingsView({ tab, onTab, account, appearance, playback, automix, lyrics, onLyrics, updates, syncAvailable, onNotice }: {
	tab: SettingsTab;
	onTab: (tab: SettingsTab) => void;
	account: HeardAccount;
	appearance: Appearance;
	playback: Playback;
	automix: Automix;
	lyrics: LyricPrefs;
	onLyrics: (patch: Partial<LyricPrefs>) => void;
	updates: ReturnType<typeof useUpdatePreferences>;
	syncAvailable: boolean | null;
	onNotice: (message: string) => void;
}) {
	return <div className="settings-page">
		<PageHeading title="Ajustes" />
		<fieldset className="segments settings-tabs">
			<legend className="sr-only">Preferências</legend>
			{tabs.map(({ id, label }) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => onTab(id)}>{label}</button>)}
		</fieldset>
		{tab === "general" && <>
			<AccountSettings account={account} />
			<AppearanceSettings {...appearance} />
			<PlaybackSettings {...playback} automix={automix} onNotice={onNotice} />
			<ProfileTransfer available={syncAvailable} onNotice={onNotice} />
		</>}
		{tab === "lyrics" && <LyricsSettings prefs={lyrics} onChange={onLyrics} />}
		{tab === "updates" && <UpdatesSettings {...updates} />}
	</div>;
}

function AccountSettings({ account }: { account: HeardAccount }) {
	const { name, signedIn, favorites, busy } = account;
	return <section className="settings-card heard-account" aria-labelledby="account-heading">
		<h2 id="account-heading">Conta Heard</h2>
		{signedIn ? <>
			{name ? <p>Conectado como <strong>{name}</strong></p> : <p>{account.notice ? "Biblioteca indisponível" : "Carregando sua biblioteca…"}</p>}
			{name && <p className="service-note">{favorites.length === 0 ? "Suas favoritas do catálogo aparecerão na Biblioteca." : `${favorites.length} ${favorites.length === 1 ? "favorita na sua conta" : "favoritas na sua conta"}.`}</p>}
			<div className="service-actions">
				{!name && account.notice && <button type="button" className="pill" onClick={account.reload}>Tentar novamente</button>}
				<button type="button" className="pill quiet" disabled={busy} onClick={account.logout}>{busy ? "Saindo…" : "Sair da conta"}</button>
			</div>
		</> : <>
			<p className="service-note">Ouça sem login. Entre com Discord para guardar as favoritas do catálogo e abri-las em outros dispositivos.</p>
			{legacyPlayer ? <a className="pill" href={`${legacyPlayer}/ajustes`} target="_blank" rel="noopener noreferrer">Abrir Conta Heard na porta 4191</a> : account.awaitingBrowser ? <div className="service-actions">
				<button type="button" className="pill" disabled={busy} onClick={account.reopen}>Abrir Discord no navegador</button>
				<button type="button" className="pill accent" disabled={busy} onClick={account.resume}>Já autorizei</button>
				<button type="button" className="text-link" onClick={account.cancel}>Cancelar</button>
			</div> : <button type="button" className="pill accent" disabled={busy} onClick={account.login}>{busy ? "Conectando…" : "Entrar com Discord"}</button>}
		</>}
		{account.notice && <output className="service-note">{account.notice}</output>}
	</section>;
}

function ProfileTransfer({ available, onNotice }: { available: boolean | null; onNotice: (message: string) => void }) {
	const [open, setOpen] = useState(false);
	const [code, setCode] = useState("");
	const [includeLastfm, setIncludeLastfm] = useState(false);
	return (
		<section className="settings-card">
			<div className="section-heading">
				<h2>Transferir preferências</h2>
				<button type="button" className="text-link" aria-expanded={open} aria-controls="profile-transfer" onClick={() => setOpen(!open)}>
					{open ? "Ocultar" : "Gerenciar"}
				</button>
			</div>
			<div id="profile-transfer" hidden={!open}>
				<p className="service-note">{available ? "Sincronize o perfil neste computador ou use uma chave para transferi-lo." : "Use uma chave HEARD1 para transferir preferências entre seus dispositivos."}</p>
				{available && <button type="button" className="pill" onClick={() => {
					void pullLocalProfile(true).then((result) => onNotice(result.changed ? "Perfil atualizado." : result.available ? "Perfil já sincronizado." : "Sincronização indisponível."));
				}}>Sincronizar agora</button>}
				<Toggle label="Incluir sessão do Last.fm" hint="Use somente em dispositivos seus." checked={includeLastfm} onChange={setIncludeLastfm} />
				<div className="service-fields">
					<label htmlFor="profile-code">Chave do perfil Heard</label>
					<input id="profile-code" className="field" autoComplete="off" placeholder="HEARD1:…" value={code} onChange={(event) => setCode(event.target.value)} />
					<div className="service-actions">
						<button type="button" className="pill" onClick={async () => {
							const exported = exportProfileCode(includeLastfm);
							try {
								await navigator.clipboard.writeText(exported);
								onNotice("Chave copiada.");
							} catch {
								setCode(exported);
								onNotice("A chave está no campo para copiar.");
							}
						}}>Copiar minha chave</button>
						<button type="button" className="pill accent" disabled={!code.trim()} onClick={() => {
							if (importProfileCode(code)) { setCode(""); onNotice("Perfil importado."); }
							else onNotice("Chave inválida.");
						}}>Importar chave</button>
					</div>
				</div>
			</div>
		</section>
	);
}

function AppearanceSettings({ theme, onTheme, backdrop, onBackdrop, mesh, onMesh, showBackdrop, motion, onMotion }: Appearance) {
	return <section className="settings-card">
		<h2>Aparência</h2>
		<label className="setting"><span>Tema</span>
			<select className="select-field" value={theme} onChange={(event) => onTheme(event.target.value)}>
				<option value="auto">Sistema</option><option value="light">Claro</option><option value="dark">Escuro</option>
			</select>
		</label>
		{showBackdrop && <label className="setting"><span>Vidro da janela <small>Windows 11 DWM</small></span>
			<select className="select-field" value={backdrop} onChange={(event) => onBackdrop(event.target.value as BackdropMaterial)}>
				<option value="mica">Mica</option><option value="acrylic">Acrylic</option><option value="mica-alt">Mica Alt</option><option value="none">Sólido</option>
			</select>
		</label>}
		<Toggle label="Fundo da capa" hint="Usa as cores da capa no player." checked={mesh} onChange={onMesh} />
		{mesh && <label className="setting"><span>Movimento do fundo<small>Automático poupa recursos em dispositivos modestos. A redução de movimento do sistema tem prioridade.</small></span>
			<select className="select-field" value={motion} onChange={e => onMotion(e.target.value as typeof motion)}>
				<option value="auto">Automático</option><option value="still">Estático</option><option value="drift">Flutuar</option><option value="music">Pulsar com a música</option>
			</select></label>}
	</section>;
}

function PlaybackSettings({ transition, onTransition, skipPromotions, onSkipPromotions, sponsorCategories, onSponsorCategory, automix, onNotice }: Playback & { automix: Automix; onNotice: (message: string) => void }) {
	const videoFallback = useYouTubeFallback();
	return <section className="settings-card">
		<h2>Reprodução</h2>
		{!isTauri() && <Toggle label="Abrir miniplayer do YouTube se o áudio falhar"
			hint="Tenta o áudio primeiro em cada faixa. Vale por hoje ou até você fechar esta aba, o que durar mais."
			checked={videoFallback} onChange={rememberYouTubeFallback} />}
		<label className="setting"><span>Transição</span>
			<select className="select-field" value={transition} onChange={(event) => onTransition(event.target.value as Transition)}>
				<option value="gapless">Sem intervalo</option><option value="crossfade">Crossfade (4 s)</option><option value="automix">Automix</option>
			</select>
		</label>
		{transition === "automix" && <AutomixSettings {...automix} onNotice={onNotice} />}
		<Toggle label="SponsorBlock" hint="Pula trechos sem música." checked={skipPromotions} onChange={onSkipPromotions} />
		{skipPromotions && <details className="settings-advanced">
			<summary>Categorias ({sponsorCategories.length} ativas)</summary>
			<div className="connection-chips">
				{SPONSOR_CATEGORIES.map((category) => <button type="button" className="chip" key={category} aria-pressed={sponsorCategories.includes(category)} onClick={() => onSponsorCategory(category)}>{SPONSOR_CATEGORY_LABELS[category]}</button>)}
			</div>
		</details>}
	</section>;
}

function AutomixSettings({ history, lastMix, stats, onRate, onOpen, onChangeModel, onNotice }: Automix & { onNotice: (message: string) => void }) {
	const input = useRef<HTMLInputElement>(null);
	const { enabled, connected, waiting, sent } = communityStatus();
	const release = stats.release === "bundled" ? "original" : `${stats.release === ORIGINAL_HEAD ? "original" : "coletivo"} · ${stats.release.slice(0, 8)}`;
	return <div className="automix-box">
		{history}
		<div className="mix-community">
			<strong>Modelo {stats.custom ? "local" : release}</strong>
			<span>{connected ? "Em dia" : "Neste dispositivo"}</span>
		</div>
		<p className="settings-note">{stats.custom ? "Restaure o modelo para voltar à versão distribuída pelo Heard." : "Você recebe as atualizações automaticamente, mesmo sem contribuir."}</p>
		<Toggle label="Contribuir com o Automix" checked={enabled} onChange={toggleContributions}
			hint="Enviar novas avaliações, medidas e ajustes de arquivos que posso usar para treino. Sem áudio, títulos ou dados da conta." />
		{enabled && <output className="settings-note">{sent} {sent === 1 ? "avaliação enviada" : "avaliações enviadas"} · {waiting} na fila. Desativar descarta os envios pendentes.</output>}
		{lastMix && <div className="connection-actions">
			<span>Última: {MIX_STYLE_LABELS[lastMix.style]} · {lastMix.seconds.toFixed(1)} s</span>
			<button type="button" className="chip" onClick={() => onRate(1)}>Boa</button>
			<button type="button" className="chip" onClick={() => onRate(0)}>Ruim</button>
		</div>}
		<div className="connection-actions"><button type="button" className="pill accent" onClick={onOpen}><Faders /> Transition Studio</button></div>
		<details className="settings-advanced">
			<summary>Modelo Automix ({stats.votes} {stats.votes === 1 ? "avaliação" : "avaliações"})</summary>
			<div className="connection-actions">
				<button type="button" className="pill" onClick={() => input.current?.click()}>Importar pesos</button>
				<button type="button" className="pill quiet" onClick={() => { exportWeights(); onNotice("Pesos exportados."); }}>Exportar pesos</button>
				<button type="button" className="pill quiet" disabled={!stats.votes} onClick={() => { if (exportVotesDataset()) onNotice("Dataset exportado."); }}>Dataset Colab</button>
				{stats.custom && <button type="button" className="text-link" onClick={() => { resetWeights(); onChangeModel(); onNotice("Pesos restaurados."); }}>Restaurar</button>}
			</div>
		</details>
		<input ref={input} type="file" hidden accept="application/json,.json" onChange={(event) => {
			const file = event.target.files?.[0];
			event.target.value = "";
			if (!file) return;
			void file.text().then((content) => {
				if (importWeights(content)) { onChangeModel(); onNotice("Pesos importados."); }
				else onNotice("JSON inválido.");
			}).catch(() => onNotice("Não foi possível ler o arquivo."));
		}} />
	</div>;
}

function LyricsSettings({ prefs, onChange }: { prefs: LyricPrefs; onChange: (patch: Partial<LyricPrefs>) => void }) {
	const languages = [["pt", "Português"], ["en", "Inglês"], ["es", "Espanhol"]] as const;
	const options = [
		["romanization", "Romanização", "Pronúncia para letras não latinas."],
		["backingVocals", "Vocais de apoio", "Mostra as linhas de backing vocal."],
		["reducedMotion", "Reduzir movimento", "Destaque por linha inteira."],
		["leadTime", "Adiantar 0,35 s", "Antecipa a próxima linha."],
		["focusMode", "Modo foco", "Isola o verso atual."],
		["repeatCount", "Repetições", "Marca versos seguidos com 2×, 3×."],
	] as const;
	return <section className="settings-card">
		<h2>Sincronização e leitura</h2>
		<Toggle label="Letras em tempo real" checked={prefs.enabled} onChange={(enabled) => onChange({ enabled })} />
		<Toggle label="Tradução" checked={prefs.translation} onChange={(translation) => onChange({ translation })} />
		{prefs.translation && <>
			<label className="setting"><span>Idioma principal</span><select className="select-field" value={prefs.translationLang} onChange={(event) => onChange({ translationLang: event.target.value })}>
				{languages.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
			</select></label>
			<label className="setting"><span>Idioma secundário</span><select className="select-field" value={prefs.secondaryTranslation} onChange={(event) => onChange({ secondaryTranslation: event.target.value })}>
				<option value="">Desligado</option>{languages.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
			</select></label>
		</>}
		{options.map(([key, label, hint]) => <Toggle key={key} label={label} hint={hint} checked={prefs[key]} onChange={(enabled) => onChange({ [key]: enabled })} />)}
	</section>;
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void }) {
	return <label className="setting"><span>{label}{hint && <small>{hint}</small>}</span><input type="checkbox" className="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} /></label>;
}

function UpdatesSettings({ status, version, automatic, setAutomatic, check, install }: ReturnType<typeof useUpdatePreferences>) {
	const busy = status.state === "checking" || status.state === "downloading";
	return <section className="settings-card">
		<div className="account-head">
			<div>
				<div className="account-title-row"><h2>Heard v{version}</h2><span className="status-pill">{isTauri() ? "App" : "Web"}</span></div>
				<output className="account-sub">{status.state === "up-to-date" ? "Tudo atualizado."
					: status.state === "available" ? `Versão ${status.version} disponível.`
					: status.state === "ready" ? `Versão ${status.version} instalada. Reinicie o Heard.`
					: status.state === "installer-opened" ? `Instalador aberto. Confirme a atualização para ${status.version} no Android.`
					: status.state === "downloading" ? "Recebendo e verificando o pacote…"
					: status.state === "error" ? status.message : "Consulte novas versões do Heard."}</output>
			</div>
			<button type="button" className="pill" disabled={busy} onClick={() => void check()}>{status.state === "checking" ? "Verificando…" : "Verificar"}</button>
		</div>
		<Toggle label="Verificar automaticamente" checked={automatic} onChange={setAutomatic} />
		{status.state === "available" && <>
			{status.message && <p role="alert" className="settings-note">{status.message}</p>}
			{status.format && <p className="settings-note">{status.permissionRequired ? "Autorize o Heard a instalar apps nas configurações do Android. Volte aqui e toque em Continuar."
				: status.format === "apk" ? "O Android pedirá sua confirmação para atualizar o Heard."
				: status.format === "nsis" ? "O instalador do Windows fechará o Heard e interromperá a reprodução. Se estiver usando o portátil, isso instalará o aplicativo."
				: "O pacote será verificado e instalado. Reinicie o Heard para usar a nova versão."}</p>}
			<div className="connection-actions"><button type="button" className="pill accent" onClick={() => void install()}>{status.permissionRequired ? "Continuar" : status.format ? "Baixar e instalar" : "Atualizar agora"}</button></div>
		</>}
		{status.state === "downloading" && <p className="settings-note">Baixando atualização {status.progress === undefined ? "…" : `(${status.progress}%)`}</p>}
	</section>;
}
