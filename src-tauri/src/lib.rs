mod automix;
#[cfg(windows)]
mod discord;
#[cfg(windows)]
mod window_fx;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = {
        use tauri::Manager;
        builder
            .manage(discord::state())
            .invoke_handler(tauri::generate_handler![
                discord::discord_presence,
                discord::discord_status,
                window_fx::set_window_backdrop,
                window_fx::window_start_drag,
                window_fx::window_minimize,
                window_fx::window_toggle_maximize,
                window_fx::window_close,
                window_fx::open_external_url,
                automix::mix_plan,
                automix::mix_train
            ])
            .on_window_event(|window, event| {
                if matches!(event, tauri::WindowEvent::Destroyed) && window.label() == "main" {
                    discord::close(&window.state::<discord::Connection>());
                }
            })
            .setup(|app| {
                if let Some(win) = app.get_webview_window("main") {
                    window_fx::apply_backdrop(&win, true, "mica");
                }
                let handle = app.handle().clone();
                std::thread::Builder::new()
                    .name("heard-discord-callbacks".into())
                    .spawn(move || loop {
                        std::thread::sleep(std::time::Duration::from_millis(20));
                        if handle.try_state::<discord::Connection>().is_none() {
                            break;
                        }
                        let state = handle.state::<discord::Connection>();
                        discord::poll(&state);
                    })?;
                Ok(())
            })
    };
    #[cfg(not(windows))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        automix::mix_plan,
        automix::mix_train
    ]);
    builder
        .run(tauri::generate_context!())
        .expect("Não foi possível iniciar o Heard");
}
