import { execFile, spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import type { Activity } from "../../packages/discord/src/presence.js";
import { applicationId, scopes } from "./auth.js";

const run = promisify(execFile);
const binary = () => process.env.DISCORD_PRESENCE_WORKER || resolve("server/discord/runtime/heard-presence");
// The SDK has no use for the database password, build credentials or refresh token.
function workerOptions() {
	const directory = dirname(binary());
	return { windowsHide: true, env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
		LD_LIBRARY_PATH: directory, HOME: process.env.TMPDIR || process.env.TEMP || "/tmp", LANG: "C.UTF-8" }, cwd: directory };
}

let health: Promise<boolean> | undefined;
export function sdkAvailable() {
	health ??= run(binary(), ["--check"], { ...workerOptions(), timeout: 6000 }).then(
		({ stdout }) => stdout.trim() === scopes,
		() => false,
	);
	return health;
}

function cleanField(text: unknown, length: number) {
	return typeof text === "string" ? Array.from(text).filter(c => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127).join("").slice(0, length) : "";
}

export function activityLine(activity: Partial<Activity> | null, id: number) {
	if (!activity) return `clear\t${id}`;
	const title = cleanField(activity.title, 128);
	if (!title) throw new Error("Título inválido.");
	const cover = cleanField(activity.cover, 2048);
	const time = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < 10_000_000_000 ? value : 0;
	return ["activity", id, title, cleanField(activity.artist, 128), cleanField(activity.album, 128),
		cover.startsWith("https://") ? cover : "", time(activity.start), time(activity.end)].join("\t");
}

export function startWorker(onLine: (line: string) => void, onExit: () => void) {
	const child = spawn(binary(), [applicationId()], { ...workerOptions(), stdio: ["pipe", "pipe", "ignore"] });
	createInterface({ input: child.stdout }).on("line", onLine);
	child.stdin.on("error", () => { /* close/error below owns teardown */ });
	child.once("error", onExit);
	child.once("close", onExit);
	return {
		send: (line: string) => { if (child.stdin.writable) child.stdin.write(`${line}\n`); },
		stop() {
			if (!child.stdin.destroyed) child.stdin.end("stop\n");
			const timer = setTimeout(() => { if (child.exitCode === null) child.kill("SIGKILL"); }, 1800);
			timer.unref();
			child.once("close", () => clearTimeout(timer));
		},
	};
}
