use super::{releases::Asset, report, Outcome};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tauri::{ipc::Channel, plugin::{Builder, PluginHandle, TauriPlugin}, AppHandle, Manager, Wry};

struct Installer(PluginHandle<Wry>);

pub(crate) fn android_plugin() -> TauriPlugin<Wry> {
    Builder::new("heard-installer")
        .setup(|app, api| {
            let handle = api.register_android_plugin("io.github.realkalashnikov.heard", "InstallerPlugin")?;
            app.manage(Installer(handle));
            Ok(())
        })
        .build()
}

pub(super) struct Package {
    name: String,
    url: String,
    version: String,
    size: u64,
    digest: String,
}

impl Package {
    pub fn new(asset: &Asset, name: String, url: String, version: String) -> Result<Self, String> {
        let digest = asset.digest.as_deref().and_then(|v| v.strip_prefix("sha256:"))
            .filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or("O APK publicado não tem SHA-256 válido.")?;
        if !(1..=128 * 1024 * 1024).contains(&asset.size) {
            return Err("Tamanho do APK inválido.".into());
        }
        Ok(Self { name, url, version, size: asset.size, digest: digest.to_ascii_lowercase() })
    }

    pub async fn install(&self, app: &AppHandle, progress: &Channel<u8>) -> Result<Outcome, String> {
        use std::io::Write;
        let installer = app.state::<Installer>();
        let allowed: serde_json::Value = installer.0.run_mobile_plugin_async("permission", serde_json::json!({})).await
            .map_err(|_| "Não foi possível consultar a permissão do Android.")?;
        if allowed["allowed"] != true { return Ok(Outcome::PermissionRequired); }

        let mut response = super::client()?.get(&self.url).timeout(Duration::from_secs(300))
            .send().await.map_err(|_| "Falha ao baixar o APK.")?;
        if response.status() != reqwest::StatusCode::OK || response.url().scheme() != "https"
            || !matches!(response.url().host_str(), Some("github.com" | "release-assets.githubusercontent.com"))
            || response.content_length().is_some_and(|n| n != self.size) {
            return Err("A origem ou o tamanho do APK não corresponde à publicação.".into());
        }
        let dir = app.path().app_cache_dir().map_err(|_| "Cache indisponível.")?.join("updates");
        let io_error = |_| "Não foi possível gravar o APK. Confira o espaço disponível.";
        std::fs::create_dir_all(&dir).map_err(io_error)?;
        let temp = dir.join("download.part");
        let mut file = std::fs::File::create(&temp).map_err(io_error)?;
        let mut hash = Sha256::new();
        let mut previous = None;
        let mut received = 0;
        while let Some(chunk) = response.chunk().await.map_err(|_| "Download interrompido.")? {
            received += chunk.len() as u64;
            if received > self.size { return Err("O APK excedeu o tamanho publicado.".into()); }
            file.write_all(&chunk).map_err(io_error)?;
            hash.update(&chunk);
            report(progress, received, self.size, &mut previous);
        }
        drop(file);
        if received != self.size || format!("{:x}", hash.finalize()) != self.digest {
            let _ = std::fs::remove_file(temp);
            return Err("A verificação do APK falhou. Tente novamente.".into());
        }
        std::fs::rename(temp, dir.join(&self.name)).map_err(io_error)?;
        let _: serde_json::Value = installer.0.run_mobile_plugin_async("install", serde_json::json!({"version": self.version})).await
            .map_err(|_| "O Android recusou o pacote ou não conseguiu abrir o instalador.")?;
        Ok(Outcome::InstallerOpened)
    }
}
