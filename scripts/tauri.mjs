import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const root = process.env.DISCORD_SOCIAL_SDK_ROOT?.trim();
const needsIosConfig = args[0] === "ios" && ["init", "dev", "build"].includes(args[1]) && !args.includes("--help");
const env = { ...process.env };
let bundle;
let temp;
let plist;

try {
	if (root && needsIosConfig) {
		if (process.platform !== "darwin" || process.arch !== "arm64") {
			throw new Error("O XCFramework do Discord exige um Mac Apple Silicon para este build iOS.");
		}
		const id = process.env.VITE_DISCORD_APPLICATION_ID?.trim() || "1576246594586804347";
		if (!/^\d{17,20}$/.test(id)) throw new Error("VITE_DISCORD_APPLICATION_ID inválido.");
		// Tauri forwards TAURI_* variables to its Xcode build script.
		env.TAURI_DISCORD_SOCIAL_SDK_ROOT = resolve(root);
		temp = await mkdtemp(join(tmpdir(), "heard-ios-"));
		const path = join(temp, "Discord.plist");
		await writeFile(path, `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
	<key>CFBundleURLTypes</key><array><dict>
		<key>CFBundleURLSchemes</key><array><string>discord-${id}</string></array>
	</dict></array>
	<key>LSApplicationQueriesSchemes</key><array><string>discord</string></array>
</dict></plist>`);
		plist = path;
		bundle = {
			iOS: {
				minimumSystemVersion: "15.1",
				frameworks: [resolve(root, "lib/release/discord_partner_sdk.xcframework")],
				infoPlist: plist,
			},
		};
	} else if (root && args[0] === "build" && !args.includes("--no-bundle")) {
		// Cargo stages the library selected for the target before Tauri bundles it.
		if (process.platform === "win32") bundle = { resources: { "resources/discord_partner_sdk.dll": "discord_partner_sdk.dll" } };
		if (process.platform === "linux") bundle = { resources: { "resources/libdiscord_partner_sdk.so": "libdiscord_partner_sdk.so" } };
		if (process.platform === "darwin") bundle = { macOS: { minimumSystemVersion: "12.0", frameworks: ["resources/libdiscord_partner_sdk.dylib"] } };
	}
	if (bundle) args.push("--config", JSON.stringify({ bundle }));
	const child = Bun.spawn(["bunx", "tauri", ...args], { env, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
	process.exitCode = await child.exited;
} finally {
	if (plist) await unlink(plist);
	if (temp) await rmdir(temp);
}
