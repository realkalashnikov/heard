use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use serde::Deserialize;
use std::sync::Mutex;
use tauri::Manager;

#[derive(Deserialize)]
pub(crate) struct Song {
    title: String,
    artist: String,
    album: String,
    cover: Option<String>,
    start: i64,
    end: i64,
}

pub(crate) type Connection = Mutex<Option<(String, DiscordIpcClient)>>;

fn label(value: &str) -> String {
    value
        .chars()
        .filter(|c| !c.is_control())
        .take(100)
        .collect()
}

#[tauri::command]
pub(crate) async fn discord_presence(
    app: tauri::AppHandle,
    app_id: String,
    song: Option<Song>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let connection = app.state::<Connection>();
        let mut slot = connection.lock().map_err(|_| "Discord indisponível.")?;
        if song.is_none() || slot.as_ref().is_some_and(|(id, _)| id != &app_id) {
            if let Some((_, mut client)) = slot.take() {
                let _ = client.clear_activity();
                let _ = client.close();
            }
        }
        let Some(song) = song else { return Ok(()) };
        if !(17..=20).contains(&app_id.len()) || !app_id.bytes().all(|c| c.is_ascii_digit()) {
            return Err("Application ID inválido.".to_owned());
        }
        if slot.is_none() {
            let mut client = DiscordIpcClient::new(&app_id);
            client
                .connect()
                .map_err(|_| "Abra o Discord para compartilhar a faixa.")?;
            *slot = Some((app_id, client));
        }
        let mut presence = activity::Activity::new()
            .activity_type(activity::ActivityType::Listening)
            .details(label(&song.title));
        let byline = [song.artist.as_str(), song.album.as_str()]
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(" · ");
        if !byline.is_empty() {
            presence = presence.state(label(&byline));
        }
        if song.start > 0 && song.end > song.start {
            presence =
                presence.timestamps(activity::Timestamps::new().start(song.start).end(song.end));
        }
        if let Some(url) = song
            .cover
            .as_deref()
            .filter(|u| u.starts_with("https://") && u.len() < 2048)
        {
            let mut assets = activity::Assets::new().large_image(url);
            if !song.album.is_empty() {
                assets = assets.large_text(label(&song.album));
            }
            presence = presence.assets(assets);
        }
        if let Some((_, client)) = slot.as_mut() {
            if client.set_activity(presence).is_err() {
                *slot = None;
                return Err(
                    "Discord recusou a atividade. Confira o Application ID e a conexão.".to_owned(),
                );
            }
        }
        Ok(())
    })
    .await
    .map_err(|_| "Não foi possível acessar o Discord.".to_owned())?
}

pub(crate) fn close(connection: &Connection) {
    if let Ok(mut slot) = connection.lock() {
        if let Some((_, mut client)) = slot.take() {
            let _ = client.clear_activity();
            let _ = client.close();
        }
    }
}
