import { afterEach, beforeEach, expect, test } from "bun:test";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { checkForUpdates, installUpdate, type UpdateStatus } from "./updater";

const offer = { state: "available", format: "apk", version: "1.0.0-beta.10" } as const;

beforeEach(() => {
	Object.assign(globalThis, { window: { crypto }, isTauri: true });
});
afterEach(() => {
	clearMocks();
	Reflect.deleteProperty(globalThis, "isTauri");
	Reflect.deleteProperty(globalThis, "window");
});

test("a consulta não instala a atualização nem oculta falhas", async () => {
	const calls: string[] = [];
	mockIPC((cmd) => { calls.push(cmd); return offer; });
	expect(await checkForUpdates()).toEqual(offer);
	expect(calls).toEqual(["updater_check"]);
	mockIPC(() => Promise.reject("Sem conexão"));
	expect(await checkForUpdates()).toEqual({ state: "error", message: "Sem conexão" });
});

test("permissão, instalador aberto e instalação concluída são estados distintos", async () => {
	for (const [outcome, state] of [["permission-required", "available"], ["installer-opened", "installer-opened"], ["applied", "ready"]] as const) {
		const history: UpdateStatus[] = [];
		mockIPC((cmd, args) => {
			expect(cmd).toBe("updater_install");
			expect(args).toMatchObject({ version: offer.version });
			return outcome;
		});
		await installUpdate(offer, (next) => history.push(next));
		expect(history.map((s) => s.state)).toEqual(["downloading", state]);
		if (state === "available") expect(history[1]).toMatchObject({ permissionRequired: true });
	}
});

test("falha de integridade mantém a oferta para nova tentativa", async () => {
	mockIPC(() => Promise.reject("Assinatura inválida"));
	const history: UpdateStatus[] = [];
	await installUpdate(offer, (next) => history.push(next));
	expect(history.at(-1)).toMatchObject({ ...offer, message: "Assinatura inválida" });
});
