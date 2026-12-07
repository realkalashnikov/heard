// Production has a private Linux SDK archive. Static and SDK-free builds don't need it.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const url = process.env.DISCORD_SDK_ARCHIVE;
if (!url) process.exit(0);
if (process.platform !== "linux" || process.arch !== "x64") throw new Error("O SDK web requer um worker Linux x86_64.");
if (!/^[a-f0-9]{64}$/.test(process.env.DISCORD_SDK_SHA256 || "")) throw new Error("Configure o SHA-256 do arquivo privado do SDK.");
if (!/^https:\/\/[a-z0-9]+\.private\.blob\.vercel-storage\.com\//.test(url)) throw new Error("O SDK deve vir do Blob privado do build.");
const response = await fetch(url, { headers: { Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}` }, redirect: "error" });
if (!response.ok) throw new Error(`Leitura do SDK privado: HTTP ${response.status}`);
const archive = Buffer.from(await response.arrayBuffer());
if (createHash("sha256").update(archive).digest("hex") !== process.env.DISCORD_SDK_SHA256) throw new Error("Integridade do SDK inválida.");
const source = mkdtempSync(join(tmpdir(), "heard-sdk-"));
const output = resolve("server/discord/runtime");
try {
	mkdirSync(output, { recursive: true });
	writeFileSync(join(source, "sdk.tgz"), archive);
	execFileSync("tar", ["-xzf", join(source, "sdk.tgz"), "-C", source, "include/discordpp.h", "include/cdiscord.h", "lib/release/libdiscord_partner_sdk.so", "License-Notices.txt"]);
	execFileSync("dnf", ["install", "-y", "gcc-c++", "libatomic", "alsa-lib", "pulseaudio-libs", "libX11"], { stdio: "inherit" });
	copyFileSync(join(source, "License-Notices.txt"), join(output, "License-Notices.txt"));
	copyFileSync(join(source, "lib/release/libdiscord_partner_sdk.so"), join(output, "libdiscord_partner_sdk.so"));
	const worker = join(output, "heard-presence");
	execFileSync("g++", ["-std=c++20", "-O2", "-s", "-pthread", `-I${join(source, "include")}`, "server/discord/worker.cpp", `-L${output}`,
		"-Wl,-rpath,$ORIGIN", "-ldiscord_partner_sdk", "-o", worker], { stdio: "inherit" });
	// The Lambda image is smaller than the build image. Preserve each ELF soname, including PulseAudio's internal library.
	const libs = execFileSync("ldd", [worker], { encoding: "utf8" });
	if (libs.includes("not found")) throw new Error(`Dependência ausente no worker:\n${libs}`);
	for (const match of libs.matchAll(/^\s*(\S+) => (\/\S+) \(/gm)) {
		const [, name, path] = match;
		if (path.startsWith(`${output}/`) || /^(?:libc|libm|librt|libpthread|libdl|libresolv|libutil)\.so\./.test(name)) continue;
		copyFileSync(realpathSync(path), join(output, basename(name)));
	}
	execFileSync(worker, ["--check"], { stdio: "inherit", env: { PATH: process.env.PATH, HOME: source, LD_LIBRARY_PATH: output } });
} finally {
	rmSync(source, { recursive: true, force: true });
}
