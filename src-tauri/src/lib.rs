mod export;
mod ffmpeg;
mod media;

use ffmpeg::{EncoderKind, VideoCodec};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_shell::process::CommandChild;

pub struct AppState {
    pub temp_dir: PathBuf,
    pub active_child: Mutex<Option<CommandChild>>,
    pub encoders: Mutex<HashMap<VideoCodec, EncoderKind>>,
    pub canceled: AtomicBool,
}

impl AppState {
    fn new() -> Self {
        let temp_dir = std::env::temp_dir().join(format!("feathercut-{}", std::process::id()));
        let _ = fs::create_dir_all(&temp_dir);
        Self {
            temp_dir,
            active_child: Mutex::new(None),
            encoders: Mutex::new(HashMap::new()),
            canceled: AtomicBool::new(false),
        }
    }

    /// Kill anything still running and remove preview proxies.
    pub fn cleanup(&self) {
        if let Ok(mut guard) = self.active_child.lock() {
            if let Some(child) = guard.take() {
                let _ = child.kill();
            }
        }
        let _ = fs::remove_dir_all(&self.temp_dir);
    }
}

impl Drop for AppState {
    fn drop(&mut self) {
        self.cleanup();
    }
}

#[tauri::command]
async fn probe_video(app: tauri::AppHandle, path: String) -> Result<media::MediaInfo, String> {
    media::probe_media(&app, &path).await
}

#[tauri::command]
async fn prepare_preview(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    path: String,
) -> Result<String, String> {
    media::make_proxy(&app, &state, &path).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = AppState::new();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            probe_video,
            prepare_preview,
            export::export_video,
            export::cancel_export,
            export::cleanup_temp
        ])
        .build(tauri::generate_context!())
        .expect("Failed to start FeatherCut");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.cleanup();
            }
        }
    });
}
