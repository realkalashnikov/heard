#[cfg(windows)]
mod dwm {
    use std::ffi::c_void;
    use windows_sys::Win32::Graphics::Dwm::{
        DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMSBT_MAINWINDOW, DWMSBT_NONE,
        DWMSBT_TABBEDWINDOW, DWMSBT_TRANSIENTWINDOW, DWMWA_SYSTEMBACKDROP_TYPE,
        DWMWA_USE_IMMERSIVE_DARK_MODE,
    };
    use windows_sys::Win32::UI::Controls::MARGINS;

    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
    const DWMWCP_ROUND: i32 = 2;

    pub fn apply(window: &tauri::WebviewWindow, dark: bool, material: &str) -> bool {
        let Ok(raw_hwnd) = window.hwnd() else {
            return false;
        };
        let hwnd = raw_hwnd.0;

        let dark_val: i32 = if dark { 1 } else { 0 };
        let backdrop: i32 = match material {
            "acrylic" => DWMSBT_TRANSIENTWINDOW,
            "mica-alt" => DWMSBT_TABBEDWINDOW,
            "none" => DWMSBT_NONE,
            _ => DWMSBT_MAINWINDOW,
        };

        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &DWMWCP_ROUND as *const i32 as *const c_void,
                std::mem::size_of::<i32>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
                &dark_val as *const i32 as *const c_void,
                std::mem::size_of::<i32>() as u32,
            );

            let hr = DwmSetWindowAttribute(
                hwnd,
                DWMWA_SYSTEMBACKDROP_TYPE as u32,
                &backdrop as *const i32 as *const c_void,
                std::mem::size_of::<i32>() as u32,
            );

            if hr == 0 && backdrop != DWMSBT_NONE {
                let margins = MARGINS {
                    cxLeftWidth: -1,
                    cxRightWidth: -1,
                    cyTopHeight: -1,
                    cyBottomHeight: -1,
                };
                let _ = DwmExtendFrameIntoClientArea(hwnd, &margins);
                true
            } else {
                let margins = MARGINS {
                    cxLeftWidth: 0,
                    cxRightWidth: 0,
                    cyTopHeight: 0,
                    cyBottomHeight: 0,
                };
                let _ = DwmExtendFrameIntoClientArea(hwnd, &margins);
                false
            }
        }
    }
}

/// Apply native desktop translucency when supported (Windows 11 DWM Mica/Acrylic).
pub fn apply_backdrop(window: &tauri::WebviewWindow, dark: bool, material: &str) -> bool {
    #[cfg(windows)]
    {
        dwm::apply(window, dark, material)
    }
    #[cfg(not(windows))]
    {
        let _ = (window, dark, material);
        false
    }
}

#[tauri::command]
pub fn set_window_backdrop(window: tauri::WebviewWindow, dark: bool, material: String) -> bool {
    apply_backdrop(&window, dark, &material)
}

#[tauri::command]
pub fn window_start_drag(window: tauri::WebviewWindow) {
    let _ = window.start_dragging();
}

#[tauri::command]
pub fn window_minimize(window: tauri::WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
pub fn window_toggle_maximize(window: tauri::WebviewWindow) {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}

#[tauri::command]
pub fn window_close(window: tauri::WebviewWindow) {
    let _ = window.close();
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("URL inválida.".into());
    }
    #[cfg(windows)]
    {
        let wide: Vec<u16> = trimmed.encode_utf16().chain(Some(0)).collect();
        let op: Vec<u16> = "open".encode_utf16().chain(Some(0)).collect();
        let res = unsafe {
            windows_sys::Win32::UI::Shell::ShellExecuteW(
                std::ptr::null_mut(),
                op.as_ptr(),
                wide.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if (res as isize) <= 32 {
            return Err("Não foi possível abrir o navegador.".into());
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|_| "Não foi possível abrir o navegador.".to_string())?;
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|_| "Não foi possível abrir o navegador.".to_string())?;
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    {
        Err("Abertura externa indisponível nesta plataforma.".into())
    }
}
