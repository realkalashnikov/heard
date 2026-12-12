//! Compiled only into the opted-in Apple debug packages.
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Stage {
    Select,
    Start,
    Seek,
    Pause,
    Restore,
    Resume,
    Done,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum ResultKind {
    Ok,
    Timeout,
    Decoder,
    Video,
    Identity,
    Position,
    Silent,
    Unmeasured,
    Unexpected,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct Sample {
    stage: Stage,
    result: ResultKind,
    start: Option<f64>,
    end: f64,
    duration: f64,
    rms: Option<f64>,
    decoded: Option<u64>,
    ready: u8,
    error: Option<u8>,
    paused: Option<bool>,
    effects: Option<bool>,
    buffered: Option<f64>,
}

// Tauri redirects iOS stdout/stderr to OSLog. The simulator runner reads only
// these diagnostic records, from a fixed file in the test app's own sandbox.
#[cfg(target_os = "ios")]
pub(crate) fn record(line: &str) {
    use std::{fs::OpenOptions, io::Write, os::unix::fs::OpenOptionsExt, path::PathBuf};
    let Some(home) = std::env::var_os("HOME") else {
        return;
    };
    let path = PathBuf::from(home).join("tmp/heard-playback-check.log");
    if let Ok(mut file) = OpenOptions::new()
        .append(true)
        .create(true)
        .mode(0o600)
        .open(path)
    {
        let _ = file.write_all(format!("{line}\n").as_bytes());
    }
}

#[tauri::command]
pub(crate) fn apple_playback_sample(sample: Sample) {
    // Fixed schema: no media URLs, session contents, raw samples or account identifiers.
    if let Ok(json) = serde_json::to_string(&sample) {
        #[cfg(target_os = "ios")]
        record(&format!("heard-apple-check {json}"));
        eprintln!("heard-apple-check {json}");
    }
}

pub(crate) fn install(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    let Ok(source) = std::env::var("HEARD_CHECK_APPLE_SOURCE") else {
        return builder;
    };
    if !matches!(source.as_str(), "search" | "file") {
        return builder;
    }
    let check = include_str!("../../scripts/check-apple-playback.js");
    let script = format!(
        "if (window === window.top && location.protocol === 'tauri:' && location.hostname === 'localhost') {{\n\
         ({check})('{source}', sample => window.__TAURI_INTERNALS__.invoke('apple_playback_sample', {{sample}}));\n}}"
    );
    builder.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("heard-playback-check")
            .js_init_script(script)
            .build(),
    )
}
