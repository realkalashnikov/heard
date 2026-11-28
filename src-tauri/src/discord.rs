use serde::{Deserialize, Serialize};
use std::{ffi::c_void, sync::Mutex};
use tauri::Manager;
use windows_sys::Win32::{
    Foundation::FILETIME,
    Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
        CRED_TYPE_GENERIC,
    },
};

const TARGET: &str = "Heard.DiscordSocial.RefreshToken";
type Wide = *const u16;

#[cfg(heard_discord_sdk)]
#[link(name = "heard_discord_social", kind = "static")]
unsafe extern "C" {
    fn heard_discord_start(application_id: Wide, token: Wide, interactive: bool);
    fn heard_discord_stop();
    fn heard_discord_set_activity(
        title: Wide,
        artist: Wide,
        album: Wide,
        cover: Wide,
        start: i64,
        end: i64,
    );
    fn heard_discord_refresh_token() -> Wide;
    fn heard_discord_token_revoked() -> bool;
    fn heard_discord_error() -> Wide;
    fn heard_discord_ready() -> bool;
    fn heard_discord_user() -> Wide;
    fn heard_discord_poll();
}

#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_start(_application_id: Wide, _token: Wide, _interactive: bool) {}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_stop() {}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_set_activity(
    _title: Wide,
    _artist: Wide,
    _album: Wide,
    _cover: Wide,
    _start: i64,
    _end: i64,
) {}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_refresh_token() -> Wide {
    std::ptr::null()
}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_token_revoked() -> bool {
    false
}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_error() -> Wide {
    static MSG: &[u16] = &[
        b'D' as u16, b'i' as u16, b's' as u16, b'c' as u16, b'o' as u16, b'r' as u16,
        b'd' as u16, b' ' as u16, b'S' as u16, b'D' as u16, b'K' as u16, b' ' as u16,
        b'i' as u16, b'n' as u16, b'd' as u16, b'i' as u16, b's' as u16, b'p' as u16,
        b'o' as u16, b'n' as u16, b'i' as u16, b'v' as u16, b'e' as u16, b'l' as u16,
        0,
    ];
    MSG.as_ptr()
}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_ready() -> bool {
    false
}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_user() -> Wide {
    std::ptr::null()
}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_poll() {}

#[derive(Deserialize)]
pub(crate) struct Song {
    title: String,
    artist: String,
    album: String,
    cover: Option<String>,
    start: i64,
    end: i64,
}

#[derive(Serialize)]
pub(crate) struct DiscordUser {
    display_name: String,
    username: String,
    avatar: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct DiscordStatus {
    connected: bool,
    message: String,
    error: Option<String>,
    user: Option<DiscordUser>,
}

pub(crate) struct SocialState {
    started: bool,
    enabled: bool,
    auth_halted: bool,
    has_song: bool,
    application_id: String,
    saved_token: Option<String>,
}

pub(crate) type Connection = Mutex<SocialState>;

pub(crate) fn state() -> Connection {
    Mutex::new(SocialState {
        started: false,
        enabled: false,
        auth_halted: false,
        has_song: false,
        application_id: String::new(),
        saved_token: None,
    })
}

fn credential_target(app_id: &str) -> Vec<u16> {
    if app_id.is_empty() {
        TARGET.encode_utf16().chain(Some(0)).collect()
    } else {
        format!("{TARGET}.{app_id}")
            .encode_utf16()
            .chain(Some(0))
            .collect()
    }
}

fn read_token(app_id: &str) -> Option<String> {
    let target = credential_target(app_id);
    let mut raw = std::ptr::null_mut();
    if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut raw) } == 0 || raw.is_null() {
        return None;
    }
    let token = unsafe {
        let item = &*raw;
        if item.CredentialBlob.is_null()
            || item.CredentialBlobSize == 0
            || item.CredentialBlobSize > 8192
        {
            None
        } else {
            let bytes = std::slice::from_raw_parts(
                item.CredentialBlob,
                item.CredentialBlobSize as usize,
            );
            String::from_utf8(bytes.to_vec())
                .ok()
                .filter(|value| !value.is_empty())
        }
    };
    unsafe { CredFree(raw as *mut c_void) };
    token
}

fn save_token(app_id: &str, token: &str) -> Result<(), String> {
    if token.is_empty() || token.len() > 4096 || token.bytes().any(|byte| byte.is_ascii_control()) {
        return Err("Refresh token Discord inválido.".into());
    }
    let target = credential_target(app_id);
    let mut blob = token.as_bytes().to_vec();
    let credential = CREDENTIALW {
        Flags: 0,
        Type: CRED_TYPE_GENERIC,
        TargetName: target.as_ptr() as *mut _,
        Comment: std::ptr::null_mut(),
        LastWritten: FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        },
        CredentialBlobSize: blob.len() as u32,
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        AttributeCount: 0,
        Attributes: std::ptr::null_mut(),
        TargetAlias: std::ptr::null_mut(),
        UserName: std::ptr::null_mut(),
    };
    (unsafe { CredWriteW(&credential, 0) } != 0)
        .then_some(())
        .ok_or_else(|| "Não foi possível salvar autorização no Cofre do Windows.".into())
}

fn delete_token(app_id: &str) {
    let target = credential_target(app_id);
    unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) };
    if !app_id.is_empty() {
        let legacy = credential_target("");
        unsafe { CredDeleteW(legacy.as_ptr(), CRED_TYPE_GENERIC, 0) };
    }
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(Some(0)).collect()
}

unsafe fn read_wide(value: Wide) -> String {
    if value.is_null() {
        return String::new();
    }
    let mut len = 0;
    while len < 8192 && *value.add(len) != 0 {
        len += 1;
    }
    String::from_utf16_lossy(std::slice::from_raw_parts(value, len))
}

fn close_native() {
    unsafe { heard_discord_stop() };
}

fn sync_token(state: &mut SocialState) -> Result<(), String> {
    if unsafe { heard_discord_token_revoked() } && state.saved_token.take().is_some() {
        delete_token(&state.application_id);
    }
    let token = unsafe { read_wide(heard_discord_refresh_token()) };
    if !token.is_empty() && state.saved_token.as_deref() != Some(token.as_str()) {
        save_token(&state.application_id, &token)?;
        state.saved_token = Some(token);
    }
    Ok(())
}

fn native_user() -> Option<DiscordUser> {
    let raw = unsafe { read_wide(heard_discord_user()) };
    if raw.is_empty() {
        return None;
    }
    let mut lines = raw.split('\n');
    let display_name = lines.next().unwrap_or("").trim().to_string();
    let username = lines.next().unwrap_or("").trim().to_string();
    let avatar = lines
        .next()
        .map(str::trim)
        .filter(|url| url.starts_with("https://"))
        .map(String::from);
    if display_name.is_empty() && username.is_empty() {
        return None;
    }
    Some(DiscordUser {
        display_name: if display_name.is_empty() {
            username.clone()
        } else {
            display_name
        },
        username,
        avatar,
    })
}

fn native_error() -> Option<String> {
    let error = unsafe { read_wide(heard_discord_error()) };
    (!error.is_empty()).then_some(error)
}

#[derive(Debug, PartialEq)]
enum StartSession {
    Keep,
    Resume,
    Authorize,
}

// Presence updates and app startup must never reopen consent. Only the account button
// can request a fresh grant, including when the current SDK client is already ready.
fn start_session(started: bool, halted: bool, interactive: bool) -> StartSession {
    if interactive {
        StartSession::Authorize
    } else if started || halted {
        StartSession::Keep
    } else {
        StartSession::Resume
    }
}

#[tauri::command]
pub(crate) async fn discord_presence(
    app: tauri::AppHandle,
    application_id: String,
    enabled: bool,
    interactive: Option<bool>,
    song: Option<Song>,
) -> Result<String, String> {
    let state = app.state::<Connection>();
    let mut state = state.lock().map_err(|_| "Discord indisponível.")?;

    if !enabled {
        if state.started {
            sync_token(&mut state)?;
        }
        if state.enabled {
            close_native();
        }
        state.started = false;
        state.enabled = false;
        state.auth_halted = false;
        state.has_song = false;
        // Disabling presence does not revoke the saved grant.
        return Ok("Presença Discord desativada.".into());
    }

    if !(17..=20).contains(&application_id.len())
        || !application_id.bytes().all(|byte| byte.is_ascii_digit())
    {
        return Err("Application ID inválido.".into());
    }

    let manual = interactive.unwrap_or(false);
    if state.application_id != application_id {
        if state.started {
            sync_token(&mut state)?;
        }
        state.started = false;
        state.auth_halted = false;
        state.application_id.clone_from(&application_id);
    }
    let action = start_session(state.started, state.auth_halted, manual);
    if action != StartSession::Keep {
        if state.started {
            sync_token(&mut state)?;
        }
        // Stop clears the old callbacks and activity. Install the new song *after* this.
        close_native();
        state.saved_token = read_token(&application_id);
        let token = wide(state.saved_token.as_deref().unwrap_or_default());
        let app_id = wide(&application_id);
        unsafe { heard_discord_start(app_id.as_ptr(), token.as_ptr(), manual) };
        state.started = true;
        // A cancelled grant must remain visible, even if an older credential still exists.
        state.auth_halted = manual;
    }
    let mut changed = false;
    if let Some(song) = song {
        let title = wide(&song.title);
        let artist = wide(&song.artist);
        let album = wide(&song.album);
        let cover = wide(
            song.cover
                .as_deref()
                .filter(|url| url.starts_with("https://") && url.len() < 2048)
                .unwrap_or(""),
        );
        unsafe {
            heard_discord_set_activity(
                title.as_ptr(),
                artist.as_ptr(),
                album.as_ptr(),
                cover.as_ptr(),
                song.start,
                song.end,
            );
        }
        state.has_song = true;
        changed = true;
    } else {
        state.has_song = false;
        if state.started {
            let empty = wide("");
            unsafe {
                heard_discord_set_activity(
                    empty.as_ptr(),
                    empty.as_ptr(),
                    empty.as_ptr(),
                    empty.as_ptr(),
                    0,
                    0,
                );
            }
        }
    }

    state.enabled = true;
    if state.started {
        unsafe { heard_discord_poll() };
        sync_token(&mut state)?;
    }
    if let Some(error) = native_error() {
        state.started = false;
        // Transient failures keep retrying with the saved token; only a missing/revoked token waits for the user.
        state.auth_halted |= state.saved_token.is_none();
        return Err(error);
    }
    if unsafe { heard_discord_ready() } {
        state.auth_halted = false;
        return Ok(if changed {
            "Presença enviada pelo Discord Social SDK."
        } else {
            "Discord conectado. Aguardando reprodução."
        }
        .into());
    }
    if state.started && (state.saved_token.is_none() || action == StartSession::Authorize) {
        return Ok("Aguardando autorização Discord…".into());
    }
    Ok("Aguardando conexão Discord…".into())
}

pub(crate) fn poll(connection: &Connection) {
    if let Ok(mut state) = connection.lock() {
        if !state.enabled || !state.started {
            return;
        }
        unsafe { heard_discord_poll() };
        if sync_token(&mut state).is_err() {
            state.started = false;
            state.enabled = false;
        } else if native_error().is_some() {
            state.started = false;
            state.auth_halted |= state.saved_token.is_none();
        } else if unsafe { heard_discord_ready() } {
            state.auth_halted = false;
        }
    }
}

#[tauri::command]
pub(crate) fn discord_status(app: tauri::AppHandle) -> Result<DiscordStatus, String> {
    let state = app.state::<Connection>();
    let state = state.lock().map_err(|_| "Discord indisponível.")?;
    if let Some(error) = native_error() {
        return Ok(DiscordStatus {
            connected: false,
            message: error.clone(),
            error: Some(error),
            user: None,
        });
    }
    if unsafe { heard_discord_ready() } {
        return Ok(DiscordStatus {
            connected: true,
            message: if state.has_song {
                "Presença ativa no Discord."
            } else {
                "Discord conectado."
            }
            .into(),
            error: None,
            user: native_user(),
        });
    }
    if state.started {
        return Ok(DiscordStatus {
            connected: false,
            message: if state.auth_halted {
                "Aguardando autorização no Discord…"
            } else {
                "Restaurando conexão Discord…"
            }.into(),
            error: None,
            user: None,
        });
    }
    Ok(DiscordStatus {
        connected: false,
        message: "Desconectado.".into(),
        error: None,
        user: None,
    })
}

pub(crate) fn close(connection: &Connection) {
    if let Ok(mut state) = connection.lock() {
        if state.enabled {
            let _ = sync_token(&mut state);
            close_native();
        }
        state.started = false;
        state.enabled = false;
        state.auth_halted = false;
        state.has_song = false;
        state.saved_token = None;
    }
}

#[cfg(test)]
mod tests {
    use super::{read_wide, start_session, wide, StartSession};

    #[test]
    fn explicit_reauthorization_starts_a_new_grant_even_if_ready() {
        use StartSession::*;
        assert_eq!(start_session(true, false, true), Authorize);
        assert_eq!(start_session(false, true, true), Authorize);
        assert_eq!(start_session(true, false, false), Keep);
        assert_eq!(start_session(false, true, false), Keep);
        assert_eq!(start_session(false, false, false), Resume);
    }

    #[test]
    fn wide_round_trip_preserves_utf16_and_terminates() {
        let encoded = wide("Heard Música 🎵");
        assert_eq!(encoded.last().copied(), Some(0));
        assert_eq!(unsafe { read_wide(encoded.as_ptr()) }, "Heard Música 🎵");
    }
}
