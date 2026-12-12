use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

fn copy_to_outputs(src: &Path, filename: &str) {
    if let Ok(out) = std::env::var("OUT_DIR") {
        let out_dir = Path::new(&out);
        let _ = std::fs::copy(src, out_dir.join(filename));
        if let Some(profile_dir) = out_dir.ancestors().nth(3) {
            let _ = std::fs::copy(src, profile_dir.join(filename));
            let deps_dir = profile_dir.join("deps");
            if deps_dir.is_dir() {
                let _ = std::fs::copy(src, deps_dir.join(filename));
            }
        }
    }
    if let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") {
        let resources_dir = Path::new(&manifest_dir).join("resources");
        std::fs::create_dir_all(&resources_dir).expect("Create resources dir");
        std::fs::copy(src, resources_dir.join(filename))
            .expect("Copy Discord Social SDK shared library to bundle resources");
    }
}

fn compile_discord_wrapper(include_dir: &Path, android: bool) {
    let mut build = cc::Build::new();
    build
        .cpp(true)
        .std("c++20")
        .file("src/discord_social.cpp")
        .include(include_dir)
        .warnings(false);
    if android {
        build.cpp_link_stdlib("c++_static");
    } else if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        build.flag("/EHsc").flag("/utf-8");
    }
    build.compile("heard_discord_social");
    if android {
        // The NDK static runtime is split. Without its ABI archive the APK links
        // but Android aborts at dlopen on std::length_error's typeinfo.
        println!("cargo:rustc-link-lib=c++abi");
        println!("cargo:rustc-link-arg=-Wl,-z,defs");
    }
}

fn le_u16(buf: &[u8]) -> u16 {
    u16::from_le_bytes([buf[0], buf[1]])
}

fn le_u32(buf: &[u8]) -> u32 {
    u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]])
}

fn extract_zip_entry(zip_path: &Path, entry_name: &str, dest_path: &Path) -> Result<(), String> {
    let mut file = File::open(zip_path).map_err(|e| format!("open aar: {e}"))?;
    let len = file.metadata().map_err(|e| format!("stat aar: {e}"))?.len();
    let tail_len = len.min(65_557) as usize;
    file.seek(SeekFrom::End(-(tail_len as i64)))
        .map_err(|e| format!("seek eocd: {e}"))?;
    let mut tail = vec![0u8; tail_len];
    file.read_exact(&mut tail)
        .map_err(|e| format!("read eocd: {e}"))?;

    let eocd_pos = tail
        .windows(4)
        .rposition(|w| w == [0x50, 0x4b, 0x05, 0x06])
        .ok_or_else(|| "ZIP EOCD not found in discord_partner_sdk.aar".to_string())?;
    if eocd_pos + 22 > tail.len() {
        return Err("Truncated ZIP EOCD".into());
    }
    let cd_size = le_u32(&tail[eocd_pos + 12..eocd_pos + 16]) as usize;
    let cd_offset = le_u32(&tail[eocd_pos + 16..eocd_pos + 20]) as u64;

    file.seek(SeekFrom::Start(cd_offset))
        .map_err(|e| format!("seek cd: {e}"))?;
    let mut cd = vec![0u8; cd_size];
    file.read_exact(&mut cd).map_err(|e| format!("read cd: {e}"))?;

    let mut pos = 0usize;
    while pos + 46 <= cd.len() {
        if cd[pos..pos + 4] != [0x50, 0x4b, 0x01, 0x02] {
            break;
        }
        let method = le_u16(&cd[pos + 10..pos + 12]);
        let comp_size = le_u32(&cd[pos + 20..pos + 24]) as usize;
        let uncomp_size = le_u32(&cd[pos + 24..pos + 28]) as usize;
        let name_len = le_u16(&cd[pos + 28..pos + 30]) as usize;
        let extra_len = le_u16(&cd[pos + 30..pos + 32]) as usize;
        let comment_len = le_u16(&cd[pos + 32..pos + 34]) as usize;
        let local_offset = le_u32(&cd[pos + 42..pos + 46]) as u64;
        let name_start = pos + 46;
        let name_end = name_start + name_len;
        if name_end > cd.len() {
            break;
        }
        let name = std::str::from_utf8(&cd[name_start..name_end]).unwrap_or("");
        if name == entry_name {
            file.seek(SeekFrom::Start(local_offset))
                .map_err(|e| format!("seek lfh: {e}"))?;
            let mut lfh = [0u8; 30];
            file.read_exact(&mut lfh)
                .map_err(|e| format!("read lfh: {e}"))?;
            if lfh[0..4] != [0x50, 0x4b, 0x03, 0x04] {
                return Err("Invalid ZIP local file header".into());
            }
            let l_name_len = le_u16(&lfh[26..28]) as i64;
            let l_extra_len = le_u16(&lfh[28..30]) as i64;
            file.seek(SeekFrom::Current(l_name_len + l_extra_len))
                .map_err(|e| format!("skip lfh metadata: {e}"))?;
            let mut compressed = vec![0u8; comp_size];
            file.read_exact(&mut compressed)
                .map_err(|e| format!("read entry payload: {e}"))?;

            let output = match method {
                0 => compressed,
                8 => {
                    let mut dec = flate2::read::DeflateDecoder::new(&compressed[..]);
                    let mut out = Vec::with_capacity(uncomp_size);
                    dec.read_to_end(&mut out)
                        .map_err(|e| format!("inflate entry: {e}"))?;
                    out
                }
                other => return Err(format!("Unsupported ZIP compression method {other}")),
            };
            if let Some(parent) = dest_path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("mkdir: {e}"))?;
            }
            std::fs::write(dest_path, output).map_err(|e| format!("write so: {e}"))?;
            return Ok(());
        }
        pos = name_end + extra_len + comment_len;
    }
    Err(format!("Entry {entry_name} not found in {}", zip_path.display()))
}

fn build_discord_sdk() {
    println!("cargo:rerun-if-env-changed=DISCORD_SOCIAL_SDK_ROOT");
    println!("cargo:rerun-if-env-changed=TAURI_DISCORD_SOCIAL_SDK_ROOT");
    println!("cargo:rerun-if-changed=src/discord_social.cpp");
    println!("cargo:rerun-if-changed=../packages/discord/native/activity.h");

    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let sdk = std::env::var("DISCORD_SOCIAL_SDK_ROOT");
    let sdk = if target_os == "ios" {
        std::env::var("TAURI_DISCORD_SOCIAL_SDK_ROOT").or(sdk)
    } else {
        sdk
    };
    let Ok(sdk) = sdk else {
        return;
    };
    let sdk = sdk.trim();
    if sdk.is_empty() {
        return;
    }

    let root = Path::new(sdk);
    let include_dir = root.join("include");
    assert!(
        include_dir.join("discordpp.h").is_file(),
        "Discord Social SDK headers not found at {}",
        root.display()
    );

    let target_arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_default();
    let target_abi = std::env::var("CARGO_CFG_TARGET_ABI").unwrap_or_default();

    match target_os.as_str() {
        "windows" => {
            let arch = if target_arch == "aarch64" {
                "release/arm64"
            } else {
                "release"
            };
            let lib_dir = root.join("lib").join(arch);
            let dll_src = root.join("bin").join(arch).join("discord_partner_sdk.dll");
            if !lib_dir.join("discord_partner_sdk.lib").is_file() || !dll_src.is_file() {
                return;
            }
            compile_discord_wrapper(&include_dir, false);
            println!("cargo:rustc-link-search=native={}", lib_dir.display());
            println!("cargo:rustc-link-lib=dylib=discord_partner_sdk");
            println!("cargo:rustc-cfg=heard_discord_sdk");
            copy_to_outputs(&dll_src, "discord_partner_sdk.dll");
            if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
                println!("cargo:rustc-link-arg=/DELAYLOAD:discord_partner_sdk.dll");
                println!("cargo:rustc-link-lib=dylib=delayimp");
            }
        }
        "linux" => {
            if target_arch != "x86_64" {
                return;
            }
            let lib_dir = root.join("lib/release");
            let so_src = lib_dir.join("libdiscord_partner_sdk.so");
            if !so_src.is_file() {
                return;
            }
            compile_discord_wrapper(&include_dir, false);
            println!("cargo:rustc-link-search=native={}", lib_dir.display());
            println!("cargo:rustc-link-lib=dylib=discord_partner_sdk");
            println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN:$ORIGIN/../lib/Heard:$ORIGIN/../lib/heard:$ORIGIN/../lib");
            println!("cargo:rustc-cfg=heard_discord_sdk");
            copy_to_outputs(&so_src, "libdiscord_partner_sdk.so");
        }
        "android" => {
            let abi = match target_arch.as_str() {
                "aarch64" => "arm64-v8a",
                "arm" => "armeabi-v7a",
                "x86" => "x86",
                "x86_64" => "x86_64",
                _ => return,
            };
            let aar_src = root.join("lib/release/discord_partner_sdk.aar");
            if !aar_src.is_file() {
                return;
            }
            let out_dir = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
            let abi_dir = out_dir.join("discord_android").join(abi);
            let so_dest = abi_dir.join("libdiscord_partner_sdk.so");
            let entry = format!("jni/{abi}/libdiscord_partner_sdk.so");
            extract_zip_entry(&aar_src, &entry, &so_dest)
                .expect("Extract libdiscord_partner_sdk.so from discord_partner_sdk.aar");

            compile_discord_wrapper(&include_dir, true);
            println!("cargo:rustc-link-search=native={}", abi_dir.display());
            println!("cargo:rustc-link-lib=dylib=discord_partner_sdk");
            println!("cargo:rustc-cfg=heard_discord_sdk");
        }
        "macos" => {
            let lib_dir = root.join("lib/release");
            let dylib_src = lib_dir.join("libdiscord_partner_sdk.dylib");
            if !dylib_src.is_file() {
                return;
            }
            compile_discord_wrapper(&include_dir, false);
            println!("cargo:rustc-link-search=native={}", lib_dir.display());
            println!("cargo:rustc-link-lib=dylib=discord_partner_sdk");
            println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path");
            println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path/../Frameworks");
            println!("cargo:rustc-cfg=heard_discord_sdk");
            copy_to_outputs(&dylib_src, "libdiscord_partner_sdk.dylib");
        }
        "ios" => {
            if target_arch != "aarch64" {
                return;
            }
            let slice = if target_abi == "sim" {
                "ios-arm64-simulator"
            } else {
                "ios-arm64"
            };
            let fw_dir = root
                .join("lib/release/discord_partner_sdk.xcframework")
                .join(slice);
            if !fw_dir.join("discord_partner_sdk.framework").is_dir() {
                return;
            }
            compile_discord_wrapper(&include_dir, false);
            println!("cargo:rustc-link-search=framework={}", fw_dir.display());
            println!("cargo:rustc-link-lib=framework=discord_partner_sdk");
            println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path/Frameworks");
            println!("cargo:rustc-cfg=heard_discord_sdk");
        }
        _ => {}
    }
}

fn main() {
    println!("cargo:rustc-check-cfg=cfg(heard_apple_playback_check)");
    println!("cargo:rerun-if-env-changed=TAURI_HEARD_APPLE_PLAYBACK_CHECK");
    println!("cargo:rerun-if-changed=../scripts/check-apple-playback.js");
    if std::env::var("CARGO_CFG_TARGET_VENDOR").as_deref() == Ok("apple")
        && std::env::var("PROFILE").as_deref() == Ok("debug")
        && std::env::var("TAURI_HEARD_APPLE_PLAYBACK_CHECK").as_deref() == Ok("1")
    {
        println!("cargo:rustc-cfg=heard_apple_playback_check");
    }
    println!("cargo:rustc-check-cfg=cfg(heard_discord_sdk)");
    build_discord_sdk();
    tauri_build::build();
}
