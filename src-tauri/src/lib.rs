mod automix;
#[cfg(heard_apple_playback_check)]
mod apple_playback_check;
mod discord;
mod stream;
mod updates;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod window_fx;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .manage(discord::state())
        .manage(updates::Updates::default())
        .register_asynchronous_uri_scheme_protocol("heardstream", |_ctx, request, responder| {
            tauri::async_runtime::spawn(async move {
                let response = stream::handle_stream_request(request).await;
                responder.respond(response);
            });
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) && window.label() == "main" {
                use tauri::Manager;
                discord::close(
                    window.app_handle(),
                    &window.state::<discord::Connection>(),
                );
            }
        });

    #[cfg(heard_apple_playback_check)]
    let builder = apple_playback_check::install(builder);

    #[cfg(any(windows, target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(updates::android_plugin());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder
        .invoke_handler(tauri::generate_handler![
            #[cfg(heard_apple_playback_check)]
            apple_playback_check::apple_playback_sample,
            discord::discord_presence,
            discord::discord_status,
            window_fx::set_window_backdrop,
            window_fx::window_start_drag,
            window_fx::window_minimize,
            window_fx::window_toggle_maximize,
            window_fx::window_close,
            window_fx::open_external_url,
            updates::updater_check,
            updates::updater_install,
            automix::mix_plan,
            automix::mix_train
        ])
        .setup(|app| {
            use tauri::Manager;
            if let Some(win) = app.get_webview_window("main") {
                window_fx::apply_backdrop(&win, true, "mica");
            }
            spawn_discord_callbacks(app.handle().clone());
            Ok(())
        });

    #[cfg(any(target_os = "android", target_os = "ios"))]
    let builder = builder
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .invoke_handler(tauri::generate_handler![
            #[cfg(heard_apple_playback_check)]
            apple_playback_check::apple_playback_sample,
            discord::discord_presence,
            discord::discord_status,
            open_external_url,
            updates::updater_check,
            updates::updater_install,
            automix::mix_plan,
            automix::mix_train
        ])
        .setup(|app| {
            spawn_discord_callbacks(app.handle().clone());
            Ok(())
        });

    builder
        .run(tauri::generate_context!())
        .expect("Não foi possível iniciar o Heard");
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn open_external_url(app: tauri::AppHandle, url: tauri::Url) -> Result<(), &'static str> {
    use tauri_plugin_opener::OpenerExt;
    if !matches!(url.scheme(), "https" | "http")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("URL inválida.");
    }
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "Não foi possível abrir o navegador.")
}

fn spawn_discord_callbacks(handle: tauri::AppHandle) {
    #[cfg(heard_discord_sdk)]
    {
        let _ = std::thread::Builder::new()
            .name("heard-discord-callbacks".into())
            .spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_millis(20));
                let (done, next) = std::sync::mpsc::sync_channel(1);
                let app = handle.clone();
                if handle.run_on_main_thread(move || {
                    poll_discord(&app);
                    let _ = done.send(());
                }).is_err() || next.recv().is_err() {
                    break;
                }
            });
    }
    #[cfg(not(heard_discord_sdk))]
    let _ = handle;
}

#[cfg(heard_discord_sdk)]
fn poll_discord(handle: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(state) = handle.try_state::<discord::Connection>() {
        discord::poll(handle, &state);
    }
}
