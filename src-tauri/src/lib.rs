#[cfg(windows)]
mod discord;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = {
        use tauri::Manager;
        builder
            .manage(discord::Connection::default())
            .invoke_handler(tauri::generate_handler![discord::discord_presence])
            .on_window_event(|window, event| {
                if matches!(event, tauri::WindowEvent::Destroyed) && window.label() == "main" {
                    discord::close(&window.state::<discord::Connection>());
                }
            })
    };
    builder
        .run(tauri::generate_context!())
        .expect("Não foi possível iniciar o Heard");
}
