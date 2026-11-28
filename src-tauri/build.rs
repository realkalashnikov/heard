fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let sdk = std::env::var("DISCORD_SOCIAL_SDK_ROOT")
            .expect("Set DISCORD_SOCIAL_SDK_ROOT to the Discord Social SDK directory");
        let root = std::path::Path::new(&sdk);
        assert!(
            root.join("include/discordpp.h").is_file(),
            "Discord Social SDK headers not found"
        );

        let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
            Ok("aarch64") => "release/arm64",
            _ => "release",
        };

        let mut build = cc::Build::new();
        build
            .cpp(true)
            .std("c++20")
            .file("src/discord_social.cpp")
            .include(root.join("include"))
            .warnings(false);
        if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
            build.flag("/EHsc").flag("/utf-8");
        }
        build.compile("heard_discord_social");

        let library = root.join("lib").join(arch);
        println!("cargo:rustc-link-search=native={}", library.display());
        println!("cargo:rustc-link-lib=dylib=discord_partner_sdk");

        let dll_src = root.join("bin").join(arch).join("discord_partner_sdk.dll");
        if let Ok(out) = std::env::var("OUT_DIR") {
            let out_dir = std::path::Path::new(&out);
            std::fs::copy(&dll_src, out_dir.join("discord_partner_sdk.dll"))
                .expect("Copy Discord Social SDK DLL to OUT_DIR");
            if let Some(profile_dir) = out_dir.ancestors().nth(3) {
                std::fs::copy(&dll_src, profile_dir.join("discord_partner_sdk.dll"))
                    .expect("Copy Discord Social SDK DLL to target profile dir");
                let deps_dir = profile_dir.join("deps");
                if deps_dir.is_dir() {
                    let _ = std::fs::copy(&dll_src, deps_dir.join("discord_partner_sdk.dll"));
                }
            }
        }
        if let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") {
            let resources_dir = std::path::Path::new(&manifest_dir).join("resources");
            std::fs::create_dir_all(&resources_dir).expect("Create resources dir");
            std::fs::copy(&dll_src, resources_dir.join("discord_partner_sdk.dll"))
                .expect("Copy Discord Social SDK DLL to bundle resources");
        }

        if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
            println!("cargo:rustc-link-arg=/DELAYLOAD:discord_partner_sdk.dll");
            println!("cargo:rustc-link-lib=dylib=delayimp");
        }
        println!("cargo:rerun-if-env-changed=DISCORD_SOCIAL_SDK_ROOT");
        println!("cargo:rerun-if-changed=src/discord_social.cpp");
    }
    tauri_build::build();
}
