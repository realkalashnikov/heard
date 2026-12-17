import { type ReactNode, useEffect, useRef } from "react";

export function StageChrome({ onBack, windowControls }: {
	onBack: () => void;
	windowControls: ReactNode;
}) {
	const backButton = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		backButton.current?.focus({ preventScroll: true });
		function onKeyDown(event: KeyboardEvent) {
			if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('dialog[open]')) return;
			if (event.target instanceof HTMLElement && event.target.closest("input:not([type=range]), textarea, select")) return;
			event.preventDefault();
			onBack();
		}
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [onBack]);

	return (
		<header className="now-chrome">
			<button ref={backButton} type="button" className="now-ghost-btn" aria-label="Voltar" title="Voltar (Esc)" onClick={onBack}>
				<span className="sheet-handle" aria-hidden="true" />
			</button>
			{windowControls && <div className="topbar-actions">{windowControls}</div>}
		</header>
	);
}
