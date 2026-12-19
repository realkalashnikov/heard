mod releases;
#[cfg(target_os = "android")]
mod packages;
#[cfg(target_os = "android")]
pub(crate) use packages::android_plugin;

use releases::{client, latest};
use semver::Version;
use serde::Serialize;
use tauri::{async_runtime::Mutex, ipc::Channel, AppHandle, State};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Format { Nsis, AppImage, Deb, Apk }

impl Format {
    fn detect(os: &str, arch: &str, bundle: Option<tauri::utils::config::BundleType>) -> Option<Self> {
        use tauri::utils::config::BundleType;
        match (os, arch, bundle) {
            ("windows", "x86_64", Some(BundleType::Nsis) | None) => Some(Self::Nsis),
            ("linux", "x86_64", Some(BundleType::AppImage)) => Some(Self::AppImage),
            ("linux", "x86_64", Some(BundleType::Deb)) => Some(Self::Deb),
            ("android", "aarch64", _) => Some(Self::Apk),
            _ => None,
        }
    }

    fn filename(self, version: &Version) -> String {
        let suffix = match self {
            Self::Nsis => "x64-setup.exe", Self::AppImage => "amd64.AppImage",
            Self::Deb => "amd64.deb", Self::Apk => "android-arm64.apk",
        };
        format!("Heard_{version}_{suffix}")
    }
}

enum Delivery {
    #[cfg(any(windows, target_os = "linux"))]
    Signed(Box<tauri_plugin_updater::Update>),
    #[cfg(target_os = "android")]
    Package(packages::Package),
    #[cfg(not(any(windows, target_os = "android", target_os = "linux")))]
    Unsupported,
}

struct Offer { version: String, delivery: Delivery }
#[derive(Default)]
pub(crate) struct Updates(Mutex<Option<Offer>>);

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "kebab-case")]
pub(crate) enum Check {
    Current,
    Available { version: String, format: Format },
    Unsupported { message: &'static str },
}

#[tauri::command]
pub(crate) async fn updater_check(app: AppHandle, state: State<'_, Updates>) -> Result<Check, String> {
    let mut pending = state.0.try_lock().map_err(|_| "Já há uma atualização em andamento.")?;
    *pending = None;
    let Some(format) = Format::detect(std::env::consts::OS, std::env::consts::ARCH, tauri::utils::platform::bundle_type()) else {
        return Ok(Check::Unsupported { message: "Consulte as publicações do Heard para esta instalação." });
    };
    let installed = &app.package_info().version;
    let (version, release) = latest(&client()?, installed).await?;
    if !version.cmp_precedence(installed).is_gt() { return Ok(Check::Current); }
    let filename = format.filename(&version);
    let _asset = release.asset(&filename)?;
    let url = release.url(&filename);
    let delivery = match format {
        #[cfg(any(windows, target_os = "linux"))]
        Format::Nsis | Format::AppImage | Format::Deb => {
            use std::time::Duration;
            use tauri_plugin_updater::UpdaterExt;
            release.asset("latest.json")?;
            let endpoint = release.url("latest.json").parse().map_err(|_| "Endereço de atualização inválido.")?;
            let update = app.updater_builder().endpoints(vec![endpoint])
                .and_then(|b| b.timeout(Duration::from_secs(20)).build()).map_err(|e| e.to_string())?
                .check().await.map_err(|_| "Não foi possível verificar o manifesto de atualização desta versão.")?
                .filter(|u| u.version == version.to_string() && u.download_url.as_str() == url && !u.signature.trim().is_empty())
                .ok_or("O manifesto não corresponde à versão e ao instalador publicados.")?;
            Delivery::Signed(Box::new(update))
        }
        #[cfg(target_os = "android")]
        Format::Apk => Delivery::Package(packages::Package::new(_asset, filename, url, version.to_string())?),
        #[allow(unreachable_patterns)]
        _ => return Err("Formato de atualização incompatível.".into()),
    };
    let version = version.to_string();
    *pending = Some(Offer { version: version.clone(), delivery });
    Ok(Check::Available { version, format })
}

#[derive(Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Outcome {
    #[cfg(any(windows, target_os = "linux"))]
    Applied,
    #[cfg(target_os = "android")]
    InstallerOpened,
    #[cfg(target_os = "android")]
    PermissionRequired,
}

pub(super) fn report(channel: &Channel<u8>, received: u64, total: u64, previous: &mut Option<u8>) {
    if total == 0 { return; }
    let percent = (received.saturating_mul(100) / total).min(100) as u8;
    if *previous != Some(percent) {
        *previous = Some(percent);
        let _ = channel.send(percent);
    }
}

#[tauri::command]
pub(crate) async fn updater_install(app: AppHandle, state: State<'_, Updates>, version: String, progress: Channel<u8>) -> Result<Outcome, String> {
    #[cfg(not(target_os = "android"))]
    let _ = app;
    let mut pending = state.0.try_lock().map_err(|_| "Já há uma atualização em andamento.")?;
    let offer = pending.as_mut().filter(|o| o.version == version).ok_or("Verifique a versão disponível novamente.")?;
    let outcome: Outcome = match &mut offer.delivery {
        #[cfg(any(windows, target_os = "linux"))]
        Delivery::Signed(update) => {
            let mut received = 0;
            let mut previous = None;
            update.timeout = Some(std::time::Duration::from_secs(300));
            update.download_and_install(|bytes, total| {
                received += bytes as u64;
                if let Some(total) = total { report(&progress, received, total, &mut previous); }
            }, || {}).await.map_err(|_| "Falha ao baixar, verificar a assinatura ou instalar. Confira a conexão e tente de novo.")?;
            Outcome::Applied
        }
        #[cfg(target_os = "android")]
        Delivery::Package(package) => package.install(&app, &progress).await?,
        #[cfg(not(any(windows, target_os = "android", target_os = "linux")))]
        Delivery::Unsupported => return Err("Plataforma sem instalador.".into()),
    };
    #[cfg(target_os = "android")]
    if matches!(outcome, Outcome::PermissionRequired) { return Ok(outcome); }
    *pending = None;
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::utils::config::BundleType;
    #[test]
    fn chooses_only_a_compatible_installer() {
        assert_eq!(Format::detect("windows", "x86_64", Some(BundleType::Nsis)), Some(Format::Nsis));
        assert_eq!(Format::detect("linux", "x86_64", Some(BundleType::AppImage)), Some(Format::AppImage));
        assert_eq!(Format::detect("linux", "x86_64", Some(BundleType::Deb)), Some(Format::Deb));
        assert_eq!(Format::detect("android", "aarch64", None), Some(Format::Apk));
        assert_eq!(Format::detect("android", "x86_64", None), None);
        assert_eq!(Format::detect("linux", "x86_64", None), None);
        assert_eq!(Format::detect("windows", "x86_64", Some(BundleType::Msi)), None);
    }
}
