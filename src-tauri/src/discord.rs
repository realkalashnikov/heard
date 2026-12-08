use serde::{Deserialize, Serialize};
use std::{
    ffi::{c_char, CStr, CString},
    sync::Mutex,
};
use tauri::Manager;

type Utf8Ptr = *const c_char;

#[cfg(heard_discord_sdk)]
#[link(name = "heard_discord_social", kind = "static")]
unsafe extern "C" {
    fn heard_discord_start(application_id: Utf8Ptr, token: Utf8Ptr, interactive: bool);
    fn heard_discord_stop();
    fn heard_discord_set_activity(
        title: Utf8Ptr,
        artist: Utf8Ptr,
        album: Utf8Ptr,
        cover: Utf8Ptr,
        start: i64,
        end: i64,
    );
    fn heard_discord_refresh_token() -> Utf8Ptr;
    fn heard_discord_token_revoked() -> bool;
    fn heard_discord_error() -> Utf8Ptr;
    fn heard_discord_ready() -> bool;
    fn heard_discord_publication() -> i32;
    fn heard_discord_user() -> Utf8Ptr;
    fn heard_discord_poll();
}

#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_start(_application_id: Utf8Ptr, _token: Utf8Ptr, _interactive: bool) {}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_stop() {}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_set_activity(
    _title: Utf8Ptr,
    _artist: Utf8Ptr,
    _album: Utf8Ptr,
    _cover: Utf8Ptr,
    _start: i64,
    _end: i64,
) {}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_refresh_token() -> Utf8Ptr {
    std::ptr::null()
}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_token_revoked() -> bool {
    false
}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_error() -> Utf8Ptr {
    c"Discord Social SDK não incluído nesta compilação.".as_ptr()
}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_ready() -> bool {
    false
}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_publication() -> i32 {
    0
}
#[cfg(not(heard_discord_sdk))]
unsafe fn heard_discord_user() -> Utf8Ptr {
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
    available: bool,
    connected: bool,
    message: String,
    error: Option<String>,
    user: Option<DiscordUser>,
}

pub(crate) struct SocialState {
    started: bool,
    enabled: bool,
    auth_halted: bool,
    application_id: String,
    saved_token: Option<String>,
}

pub(crate) type Connection = Mutex<SocialState>;

pub(crate) fn state() -> Connection {
    Mutex::new(SocialState {
        started: false,
        enabled: false,
        auth_halted: false,
        application_id: String::new(),
        saved_token: None,
    })
}

#[cfg(windows)]
mod token_store {
    use std::ffi::c_void;
    use windows_sys::Win32::{
        Foundation::FILETIME,
        Security::Credentials::{
            CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW,
            CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
        },
    };

    const TARGET: &str = "Heard.DiscordSocial.RefreshToken";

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

    pub(super) fn read(_app: &tauri::AppHandle, app_id: &str) -> Option<String> {
        let target = credential_target(app_id);
        let mut raw = std::ptr::null_mut();
        if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut raw) } == 0
            || raw.is_null()
        {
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

    pub(super) fn save(_app: &tauri::AppHandle, app_id: &str, token: &str) -> Result<(), String> {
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

    pub(super) fn delete(_app: &tauri::AppHandle, app_id: &str) {
        let target = credential_target(app_id);
        unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) };
        if !app_id.is_empty() {
            let legacy = credential_target("");
            unsafe { CredDeleteW(legacy.as_ptr(), CRED_TYPE_GENERIC, 0) };
        }
    }
}

#[cfg(not(windows))]
mod token_store {
    use std::{fs, io::Write, path::PathBuf};
    use tauri::Manager;

    fn token_path(app: &tauri::AppHandle, app_id: &str) -> Option<PathBuf> {
        let dir = app.path().app_local_data_dir().ok()?;
        let suffix = if app_id.is_empty() || !app_id.bytes().all(|b| b.is_ascii_digit()) {
            "default"
        } else {
            app_id
        };
        Some(dir.join(format!("discord-token-{suffix}.secret")))
    }

    pub(super) fn read(app: &tauri::AppHandle, app_id: &str) -> Option<String> {
        let path = token_path(app, app_id)?;
        let raw = fs::read_to_string(path).ok()?;
        let trimmed = raw.trim();
        if trimmed.is_empty()
            || trimmed.len() > 4096
            || trimmed.bytes().any(|b| b.is_ascii_control())
        {
            return None;
        }
        Some(trimmed.to_string())
    }

    pub(super) fn save(app: &tauri::AppHandle, app_id: &str, token: &str) -> Result<(), String> {
        let path = token_path(app, app_id)
            .ok_or_else(|| "Diretório de credenciais indisponível.".to_string())?;
        let parent = path
            .parent()
            .ok_or_else(|| "Diretório de credenciais inválido.".to_string())?;
        fs::create_dir_all(parent)
            .map_err(|_| "Não foi possível criar diretório de credenciais.".to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
        }

        let tmp = path.with_extension("tmp");
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts
            .open(&tmp)
            .map_err(|_| "Não foi possível salvar autorização Discord.".to_string())?;
        file.write_all(token.as_bytes())
            .and_then(|()| file.sync_all())
            .map_err(|_| "Não foi possível gravar autorização Discord.".to_string())?;
        drop(file);
        fs::rename(&tmp, &path)
            .map_err(|_| "Não foi possível concluir gravação da autorização Discord.".to_string())
    }

    pub(super) fn delete(app: &tauri::AppHandle, app_id: &str) {
        if let Some(path) = token_path(app, app_id) {
            let _ = fs::remove_file(path);
        }
        if !app_id.is_empty() {
            if let Some(legacy) = token_path(app, "") {
                let _ = fs::remove_file(legacy);
            }
        }
    }
}

fn read_token(app: &tauri::AppHandle, app_id: &str) -> Option<String> {
    token_store::read(app, app_id)
}

fn save_token(app: &tauri::AppHandle, app_id: &str, token: &str) -> Result<(), String> {
    if token.is_empty() || token.len() > 4096 || token.bytes().any(|byte| byte.is_ascii_control()) {
        return Err("Refresh token Discord inválido.".into());
    }
    token_store::save(app, app_id, token)
}

fn delete_token(app: &tauri::AppHandle, app_id: &str) {
    token_store::delete(app, app_id);
}

fn cstr(value: &str) -> CString {
    if value.as_bytes().contains(&0) {
        let cleaned: String = value.chars().filter(|&c| c != '\0').collect();
        CString::new(cleaned).expect("nul stripped")
    } else {
        CString::new(value).expect("no nul bytes")
    }
}

unsafe fn read_utf8(value: Utf8Ptr) -> String {
    if value.is_null() {
        return String::new();
    }
    let bytes = CStr::from_ptr(value).to_bytes();
    let capped = &bytes[..bytes.len().min(8192)];
    String::from_utf8_lossy(capped).into_owned()
}

fn close_native() {
    unsafe { heard_discord_stop() };
}

fn sync_token(app: &tauri::AppHandle, state: &mut SocialState) -> Result<(), String> {
    if unsafe { heard_discord_token_revoked() } && state.saved_token.take().is_some() {
        delete_token(app, &state.application_id);
    }
    let token = unsafe { read_utf8(heard_discord_refresh_token()) };
    if !token.is_empty() && state.saved_token.as_deref() != Some(token.as_str()) {
        save_token(app, &state.application_id, &token)?;
        state.saved_token = Some(token);
    }
    Ok(())
}

fn native_user() -> Option<DiscordUser> {
    let raw = unsafe { read_utf8(heard_discord_user()) };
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
    let error = unsafe { read_utf8(heard_discord_error()) };
    (!error.is_empty()).then_some(error)
}

#[derive(Debug, PartialEq)]
enum StartSession {
    Keep,
    Resume,
    Authorize,
}

fn publication_message(status: i32) -> &'static str {
    match status {
        1 => "Enviando atividade…",
        2 => "Atividade aceita pelo Discord.",
        3 => "O Discord não aceitou esta atividade. Tente enviar novamente.",
        _ => "Sem atividade para exibir.",
    }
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
pub(crate) fn discord_presence(
    app: tauri::AppHandle,
    application_id: String,
    enabled: bool,
    interactive: Option<bool>,
    reuse_authorization: Option<bool>,
    song: Option<Song>,
) -> Result<String, String> {
    let state = app.state::<Connection>();
    let mut state = state.lock().map_err(|_| "Discord indisponível.")?;

    if !enabled {
        if state.started {
            sync_token(&app, &mut state)?;
        }
        if state.enabled {
            close_native();
        }
        state.started = false;
        state.enabled = false;
        state.auth_halted = false;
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
            sync_token(&app, &mut state)?;
        }
        state.started = false;
        state.auth_halted = false;
        state.application_id.clone_from(&application_id);
    }
    let action = start_session(state.started, state.auth_halted, manual);
    if action != StartSession::Keep {
        if state.started {
            sync_token(&app, &mut state)?;
        }
        // Stop clears the old callbacks and activity. Install the new song *after* this.
        close_native();
        state.saved_token = read_token(&app, &application_id);
        let token = cstr(state.saved_token.as_deref().unwrap_or_default());
        let app_id = cstr(&application_id);
        // Re-enabling uses the existing grant; only the advanced reauthorization
        // action (or the first explicit connection) needs the browser.
        let authorize = manual && (!reuse_authorization.unwrap_or(false) || state.saved_token.is_none());
        unsafe { heard_discord_start(app_id.as_ptr(), token.as_ptr(), authorize) };
        state.started = true;
        // A cancelled grant must remain visible, even if an older credential still exists.
        state.auth_halted = authorize;
    }
    if let Some(song) = song {
        let title = cstr(&song.title);
        let artist = cstr(&song.artist);
        let album = cstr(&song.album);
        let cover = cstr(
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
    } else if state.started {
        let empty = cstr("");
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

    state.enabled = true;
    if state.started {
        unsafe { heard_discord_poll() };
        sync_token(&app, &mut state)?;
    }
    if let Some(error) = native_error() {
        state.started = false;
        // Transient failures keep retrying with the saved token; only a missing/revoked token waits for the user.
        state.auth_halted |= state.saved_token.is_none();
        return Err(error);
    }
    if unsafe { heard_discord_ready() } {
        state.auth_halted = false;
        return Ok(publication_message(unsafe { heard_discord_publication() }).into());
    }
    if state.started && (state.saved_token.is_none() || state.auth_halted) {
        return Ok("Aguardando autorização Discord…".into());
    }
    Ok("Aguardando conexão Discord…".into())
}

#[cfg(heard_discord_sdk)]
pub(crate) fn poll(app: &tauri::AppHandle, connection: &Connection) {
    if let Ok(mut state) = connection.lock() {
        if !state.enabled || !state.started {
            return;
        }
        unsafe { heard_discord_poll() };
        if sync_token(app, &mut state).is_err() {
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
    let available = cfg!(heard_discord_sdk);
    let state = app.state::<Connection>();
    let state = state.lock().map_err(|_| "Discord indisponível.")?;
    if !available {
        return Ok(DiscordStatus {
            available: false,
            connected: false,
            message: "Discord Social SDK não incluído nesta compilação.".into(),
            error: None,
            user: None,
        });
    }
    if let Some(error) = native_error() {
        return Ok(DiscordStatus {
            available,
            connected: false,
            message: error.clone(),
            error: Some(error),
            user: None,
        });
    }
    if unsafe { heard_discord_ready() } {
        let publication = unsafe { heard_discord_publication() };
        return Ok(DiscordStatus {
            available,
            connected: true,
            message: publication_message(publication).into(),
            error: (publication == 3).then(|| publication_message(publication).into()),
            user: native_user(),
        });
    }
    if state.started {
        return Ok(DiscordStatus {
            available,
            connected: false,
            message: if state.auth_halted {
                "Aguardando autorização no Discord…"
            } else {
                "Restaurando conexão Discord…"
            }
            .into(),
            error: None,
            user: None,
        });
    }
    Ok(DiscordStatus {
        available,
        connected: false,
        message: "Desconectado.".into(),
        error: None,
        user: None,
    })
}

pub(crate) fn close(app: &tauri::AppHandle, connection: &Connection) {
    if let Ok(mut state) = connection.lock() {
        if state.enabled {
            let _ = sync_token(app, &mut state);
            close_native();
        }
        state.started = false;
        state.enabled = false;
        state.auth_halted = false;
        state.saved_token = None;
    }
}

#[cfg(test)]
mod tests {
    use super::{cstr, read_utf8, start_session, StartSession};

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
    fn utf8_round_trip_preserves_unicode_and_strips_interior_nul() {
        let encoded = cstr("Heard Música 🎵");
        assert_eq!(unsafe { read_utf8(encoded.as_ptr()) }, "Heard Música 🎵");
        let sanitized = cstr("faixa\0limpa");
        assert_eq!(unsafe { read_utf8(sanitized.as_ptr()) }, "faixalimpa");
    }
}
