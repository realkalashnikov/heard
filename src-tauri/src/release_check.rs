#[path = "updates/releases.rs"]
mod releases;

#[derive(serde::Serialize)]
pub(crate) struct Available {
    version: String,
    url: String,
}

// Only hand off to the browser. The OS installer must confirm the update.
#[tauri::command]
pub(crate) async fn check_release(app: tauri::AppHandle) -> Result<Option<Available>, String> {
    let installed = &app.package_info().version;
    let (version, release) = releases::latest(&releases::client()?, installed).await?;
    if !version.cmp_precedence(installed).is_gt() {
        return Ok(None);
    }
    let suffix = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("android", "aarch64") => "android-arm64.apk",
        ("windows", "x86_64") => "x64-setup.exe",
        ("linux", "x86_64") => match tauri::utils::platform::bundle_type() {
            Some(tauri::utils::config::BundleType::Deb) => "amd64.deb",
            Some(tauri::utils::config::BundleType::AppImage) => "amd64.AppImage",
            _ => return Err("Não há pacote compatível com esta instalação Linux.".into()),
        },
        _ => return Err("Não há instalador automático para esta plataforma.".into()),
    };
    let filename = format!("Heard_{version}_{suffix}");
    release.asset(&filename)?;
    Ok(Some(Available { version: version.to_string(), url: release.url(&filename) }))
}
