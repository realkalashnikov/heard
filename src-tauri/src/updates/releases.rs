use reqwest::{Client, StatusCode};
use semver::Version;
use serde::Deserialize;
use std::time::Duration;

const API: &str = "https://api.github.com/repos/realkalashnikov/heard/releases";
const DOWNLOADS: &str = "https://github.com/realkalashnikov/heard/releases/download";

#[derive(Deserialize)]
pub(super) struct Asset {
    name: String,
    browser_download_url: String,
    state: String,
    pub size: u64,
    #[cfg(any(target_os = "android", target_os = "linux"))]
    pub digest: Option<String>,
}

#[derive(Deserialize)]
pub(super) struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}

impl Release {
    pub fn asset(&self, name: &str) -> Result<&Asset, String> {
        let url = self.url(name);
        self.assets.iter().find(|a| {
            a.name == name && a.state == "uploaded" && a.size > 0 && a.browser_download_url == url
        }).ok_or_else(|| format!("O arquivo {name} ainda não está disponível nesta publicação."))
    }

    pub fn url(&self, name: &str) -> String {
        format!("{DOWNLOADS}/{}/{name}", self.tag_name)
    }
}

pub(super) fn client() -> Result<Client, String> {
    Client::builder().user_agent("Heard-Updater").connect_timeout(Duration::from_secs(8))
        .build().map_err(|_| "Não foi possível iniciar a consulta de atualizações.".into())
}

fn select(releases: Vec<Release>, installed: &Version) -> Option<(Version, Release)> {
    releases.into_iter().filter(|r| !r.draft).filter_map(|release| {
        let v = Version::parse(release.tag_name.strip_prefix('v')?).ok()?;
        // A stable install stays on stable. Beta testers also receive the final release.
        if installed.pre.is_empty() && (release.prerelease || !v.pre.is_empty()) { return None; }
        Some((v, release))
    }).max_by(|a, b| a.0.cmp_precedence(&b.0))
}

pub(super) async fn latest(client: &Client, installed: &Version) -> Result<(Version, Release), String> {
    let mut best: Option<(Version, Release)> = None;
    // Read all pages: GitHub orders by publication, not SemVer.
    for page in 1..=20 {
        let response = client.get(API).query(&[("page", page), ("per_page", 100)])
            .timeout(Duration::from_secs(20)).send().await
            .map_err(|_| "Não foi possível consultar o GitHub. Confira a conexão.")?;
        let status = response.status();
        if matches!(status, StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS) {
            return Err("O GitHub limitou a consulta. Tente novamente mais tarde.".into());
        }
        if !status.is_success() { return Err(format!("Não foi possível consultar as versões (HTTP {}).", status.as_u16())); }
        let releases: Vec<Release> = response.json().await.map_err(|_| "Lista de versões inválida.")?;
        let last = releases.len() < 100;
        if let Some(candidate) = select(releases, installed) {
            if best.as_ref().is_none_or(|b| candidate.0.cmp_precedence(&b.0).is_gt()) { best = Some(candidate); }
        }
        if last { return best.ok_or_else(|| "Ainda não há uma versão publicada para este canal.".into()); }
    }
    Err("Não foi possível concluir a leitura das versões.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn release(tag: &str, draft: bool) -> Release {
        Release { tag_name: tag.into(), prerelease: tag.contains('-'), draft, assets: vec![] }
    }
    #[test]
    fn beta_channel_uses_semver_not_publication_order() {
        let batch = || vec![release("v1.0.0-beta.10", false), release("v1.0.0-beta.9", false), release("v2.0.0", true), release("invalid", false), release("v0.9.0", false)];
        assert_eq!(select(batch(), &"1.0.0-beta.2".parse().unwrap()).unwrap().0.to_string(), "1.0.0-beta.10");
        assert_eq!(select(batch(), &"0.8.0".parse().unwrap()).unwrap().0.to_string(), "0.9.0");
        let mut final_release = batch();
        final_release.push(release("v1.0.0", false));
        assert_eq!(select(final_release, &"1.0.0-beta.10".parse().unwrap()).unwrap().0.to_string(), "1.0.0");
    }

    #[test]
    fn asset_must_belong_to_this_tag_and_be_uploaded() {
        let mut r = release("v1.0.0", false);
        let name = "Heard_1.0.0_amd64.deb";
        r.assets.push(Asset { name: name.into(), browser_download_url: r.url(name), size: 1, state: "uploaded".into(),
            #[cfg(any(target_os = "android", target_os = "linux"))] digest: None });
        assert!(r.asset(name).is_ok());
        r.assets[0].state = "new".into();
        assert!(r.asset(name).is_err());
        r.assets[0].state = "uploaded".into();
        r.assets[0].browser_download_url = "https://example.org/other".into();
        assert!(r.asset(name).is_err());
    }
}
