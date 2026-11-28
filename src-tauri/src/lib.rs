#[cfg(windows)]
mod discord;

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
                discord::discord_status
            ])
            .on_window_event(|window, event| {
                if matches!(event, tauri::WindowEvent::Destroyed) && window.label() == "main" {
                    discord::close(&window.state::<discord::Connection>());
                }
            })
            .setup(|app| {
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
    builder
        .run(tauri::generate_context!())
        .expect("Não foi possível iniciar o Heard");
}
