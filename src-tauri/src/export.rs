use crate::ffmpeg::{
    build_encoder_test_args, build_export_plan, will_reencode, EncoderKind, ExportMeta,
    ExportProgress, ExportRequest, ExportResult,
};
use crate::media::probe_media;
use crate::AppState;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

const CANCELED: &str = "__canceled__";

fn emit_progress(app: &AppHandle, percent: f64, stage: &'static str) {
    let _ = app.emit(
        "export-progress",
        ExportProgress {
            percent: percent.clamp(0.0, 100.0),
            stage,
        },
    );
}

fn comparable_path(path: &Path) -> Result<PathBuf, String> {
    if path.exists() {
        return fs::canonicalize(path).map_err(|e| format!("path_invalid: {e}"));
    }
    let name = path.file_name().ok_or_else(|| "missing_output".to_string())?;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let parent = fs::canonicalize(parent).map_err(|e| format!("output_parent_invalid: {e}"))?;
    Ok(parent.join(name))
}

fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    } else {
        a == b
    }
}

/// Refuse to write over the source file; the save dialog normally prevents this,
/// but the backend enforces it independently.
fn validate_paths(input: &Path, output: &Path) -> Result<(), String> {
    if !input.is_file() {
        return Err("missing_input".into());
    }
    if output.is_dir() {
        return Err("output_is_directory".into());
    }
    let input_canon = comparable_path(input)?;
    let output_canon = comparable_path(output)?;
    if same_path(&input_canon, &output_canon) {
        return Err("same_as_source".into());
    }
    Ok(())
}

fn canceled_result(output_path: &str) -> ExportResult {
    ExportResult {
        canceled: true,
        output_path: output_path.to_string(),
    }
}

fn clear_active_child(state: &AppState) {
    if let Ok(mut guard) = state.active_child.lock() {
        let _ = guard.take();
    }
}

pub fn cancel_inner(state: &AppState) {
    state.canceled.store(true, Ordering::SeqCst);
    let child = state
        .active_child
        .lock()
        .ok()
        .and_then(|mut guard| guard.take());
    if let Some(child) = child {
        let _ = child.kill();
    }
}

#[tauri::command]
pub fn cancel_export(state: State<'_, AppState>) {
    cancel_inner(&state);
}

/// Release temp preview files. Called by the frontend after it detaches the
/// video element (so Windows can unlock the proxy) and again on app exit.
#[tauri::command]
pub fn cleanup_temp(state: State<'_, AppState>) {
    cancel_inner(&state);
    state.cleanup();
}

async fn test_encoder(app: &AppHandle, state: &AppState, encoder: EncoderKind) -> bool {
    let Ok(command) = app.shell().sidecar("ffmpeg") else {
        return false;
    };
    let Ok((mut rx, child)) = command.args(build_encoder_test_args(encoder)).spawn() else {
        return false;
    };
    match state.active_child.lock() {
        Ok(mut guard) => *guard = Some(child),
        Err(_) => return false,
    }

    if state.canceled.load(Ordering::SeqCst) {
        cancel_inner(state);
        return false;
    }

    let mut ok = false;
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Terminated(payload) => {
                ok = payload.code == Some(0);
                break;
            }
            CommandEvent::Error(_) => break,
            _ => {}
        }
    }

    if !state.canceled.load(Ordering::SeqCst) {
        clear_active_child(state);
    }
    ok
}

/// Hardware encoders are only selected when a real test encode exits with 0.
async fn get_encoder(app: &AppHandle, state: &AppState) -> Result<EncoderKind, String> {
    if let Ok(guard) = state.encoder.lock() {
        if let Some(kind) = *guard {
            return Ok(kind);
        }
    }

    for candidate in EncoderKind::HARDWARE_CANDIDATES {
        if state.canceled.load(Ordering::SeqCst) {
            return Err(CANCELED.into());
        }
        let works = test_encoder(app, state, candidate).await;
        if state.canceled.load(Ordering::SeqCst) {
            return Err(CANCELED.into());
        }
        if works {
            if let Ok(mut guard) = state.encoder.lock() {
                *guard = Some(candidate);
            }
            return Ok(candidate);
        }
    }

    if let Ok(mut guard) = state.encoder.lock() {
        *guard = Some(EncoderKind::X264);
    }
    Ok(EncoderKind::X264)
}

fn append_tail(buffer: &mut Vec<u8>, bytes: &[u8]) {
    const MAX_STDERR: usize = 32_768;
    buffer.extend_from_slice(bytes);
    if buffer.len() > MAX_STDERR {
        let excess = buffer.len() - MAX_STDERR;
        buffer.drain(..excess);
    }
}

fn tail_text(bytes: &[u8], max_chars: usize) -> String {
    let text = String::from_utf8_lossy(bytes);
    let trimmed = text.trim();
    let count = trimmed.chars().count();
    if count <= max_chars {
        trimmed.to_string()
    } else {
        trimmed.chars().skip(count - max_chars).collect()
    }
}

fn parse_progress_line(line: &str) -> Option<f64> {
    let value = line
        .trim()
        .strip_prefix("out_time_us=")
        .or_else(|| line.trim().strip_prefix("out_time_ms="))?;
    value.trim().parse::<i64>().ok().map(|micros| micros.max(0) as f64 / 1_000_000.0)
}

#[tauri::command]
pub async fn export_video(app: AppHandle, request: ExportRequest) -> Result<ExportResult, String> {
    let state = app.state::<AppState>();
    state.canceled.store(false, Ordering::SeqCst);
    clear_active_child(&state);

    let input = PathBuf::from(&request.input_path);
    let output = PathBuf::from(&request.output_path);
    validate_paths(&input, &output)?;

    emit_progress(&app, 0.0, "probing");
    let media = probe_media(&app, &request.input_path).await?;
    if state.canceled.load(Ordering::SeqCst) {
        return Ok(canceled_result(&request.output_path));
    }

    let encoder = if will_reencode(&request, media.duration) {
        let cached = state
            .encoder
            .lock()
            .ok()
            .and_then(|guard| *guard)
            .is_some();
        if !cached {
            emit_progress(&app, 0.0, "encoder");
        }
        match get_encoder(&app, &state).await {
            Ok(kind) => kind,
            Err(e) if e == CANCELED => {
                return Ok(canceled_result(&request.output_path));
            }
            Err(e) => return Err(e),
        }
    } else {
        EncoderKind::X264
    };

    if state.canceled.load(Ordering::SeqCst) {
        return Ok(canceled_result(&request.output_path));
    }

    let meta = ExportMeta {
        has_audio: media.has_audio,
        duration: media.duration,
        display_width: media.display_width,
        display_height: media.display_height,
    };
    let plan = build_export_plan(&request, &meta, encoder)?;

    let sidecar = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("sidecar_unavailable: {e}"))?;
    let (mut rx, child) = sidecar
        .args(plan.args.clone())
        .spawn()
        .map_err(|e| format!("spawn_failed: {e}"))?;

    {
        let mut guard = state
            .active_child
            .lock()
            .map_err(|_| "state_poisoned".to_string())?;
        *guard = Some(child);
    }

    if state.canceled.load(Ordering::SeqCst) {
        cancel_inner(&state);
        let _ = fs::remove_file(&output);
        return Ok(canceled_result(&request.output_path));
    }

    emit_progress(&app, 0.0, plan.stage);

    let mut stdout_buffer = String::new();
    let mut stderr: Vec<u8> = Vec::new();
    let mut exit_code: Option<i32> = None;
    let mut last_emitted = 0.0_f64;

    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => {
                stdout_buffer.push_str(&String::from_utf8_lossy(&bytes));
                while let Some(pos) = stdout_buffer.find('\n') {
                    let line: String = stdout_buffer.drain(..=pos).collect();
                    if let Some(seconds) = parse_progress_line(&line) {
                        let percent =
                            (seconds / plan.duration.max(0.001) * 100.0).clamp(0.0, 99.5);
                        if percent >= last_emitted + 0.4 || percent >= 99.0 {
                            last_emitted = percent;
                            emit_progress(&app, percent, plan.stage);
                        }
                    }
                }
            }
            CommandEvent::Stderr(bytes) => append_tail(&mut stderr, &bytes),
            CommandEvent::Error(message) => append_tail(&mut stderr, message.as_bytes()),
            CommandEvent::Terminated(payload) => {
                exit_code = payload.code;
                break;
            }
            _ => {}
        }
    }

    let was_canceled = state.canceled.load(Ordering::SeqCst);
    clear_active_child(&state);

    if was_canceled {
        let _ = fs::remove_file(&output);
        return Ok(canceled_result(&request.output_path));
    }

    if exit_code != Some(0) {
        let _ = fs::remove_file(&output);
        let detail = tail_text(&stderr, 600);
        return Err(if detail.is_empty() {
            format!("ffmpeg_exit_{}", exit_code.map(|c| c.to_string()).unwrap_or_else(|| "unknown".into()))
        } else {
            format!("ffmpeg_failed: {detail}")
        });
    }

    let written = fs::metadata(&output).map(|m| m.len()).unwrap_or(0);
    if written == 0 {
        let _ = fs::remove_file(&output);
        return Err("empty_output".into());
    }

    emit_progress(&app, 100.0, plan.stage);
    Ok(ExportResult {
        canceled: false,
        output_path: request.output_path,
    })
}
