use crate::AppState;
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

static PROXY_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: String,
    pub duration: f64,
    pub display_width: u32,
    pub display_height: u32,
    pub rotation: i32,
    pub has_audio: bool,
    pub video_codec: String,
    pub audio_codec: Option<String>,
    pub pix_fmt: Option<String>,
}

struct Collected {
    code: Option<i32>,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
}

async fn run_collect(
    app: &AppHandle,
    sidecar: &str,
    args: Vec<String>,
    tracked_state: Option<&AppState>,
) -> Result<Collected, String> {
    let (mut rx, child) = app
        .shell()
        .sidecar(sidecar)
        .map_err(|e| format!("sidecar_unavailable: {e}"))?
        .args(args)
        .spawn()
        .map_err(|e| format!("spawn_failed: {e}"))?;

    if let Some(state) = tracked_state {
        let mut guard = state
            .active_child
            .lock()
            .map_err(|_| "state_poisoned".to_string())?;
        *guard = Some(child);
        drop(guard);
        if state.canceled.load(Ordering::SeqCst) {
            crate::export::cancel_inner(state);
        }
    }

    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut code = None;

    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => stdout.extend_from_slice(&bytes),
            CommandEvent::Stderr(bytes) => stderr.extend_from_slice(&bytes),
            CommandEvent::Error(message) => stderr.extend_from_slice(message.as_bytes()),
            CommandEvent::Terminated(payload) => {
                code = payload.code;
                break;
            }
            _ => {}
        }
    }

    if let Some(state) = tracked_state {
        if let Ok(mut guard) = state.active_child.lock() {
            let _ = guard.take();
        }
    }

    Ok(Collected {
        code,
        stdout,
        stderr,
    })
}

fn number(value: Option<&Value>) -> Option<f64> {
    match value? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
}

fn normalize_rotation(raw: f64) -> i32 {
    if !raw.is_finite() {
        return 0;
    }
    let snapped = (raw / 90.0).round() as i32 * 90;
    snapped.rem_euclid(360)
}

fn stream_rotation(video: &Value) -> f64 {
    if let Some(list) = video.get("side_data_list").and_then(Value::as_array) {
        for item in list {
            if let Some(rotation) = number(item.get("rotation")) {
                return rotation;
            }
        }
    }
    number(video.pointer("/tags/rotate")).unwrap_or(0.0)
}

/// Probe a local file with the bundled ffprobe sidecar.
pub async fn probe_media(app: &AppHandle, path: &str) -> Result<MediaInfo, String> {
    let args = vec![
        "-v".to_string(),
        "error".to_string(),
        "-print_format".to_string(),
        "json".to_string(),
        "-show_format".to_string(),
        "-show_streams".to_string(),
        path.to_string(),
    ];
    let collected = run_collect(app, "ffprobe", args, None).await?;
    if collected.code != Some(0) {
        let err = String::from_utf8_lossy(&collected.stderr);
        return Err(format!("ffprobe_failed: {}", err.trim()));
    }

    let root: Value =
        serde_json::from_slice(&collected.stdout).map_err(|e| format!("ffprobe_json: {e}"))?;
    let streams = root
        .get("streams")
        .and_then(Value::as_array)
        .ok_or_else(|| "ffprobe_no_streams".to_string())?;
    let format = root.get("format").cloned().unwrap_or(Value::Null);

    let video = streams
        .iter()
        .find(|s| s.get("codec_type").and_then(Value::as_str) == Some("video"))
        .ok_or_else(|| "no_video_stream".to_string())?;
    let audio = streams
        .iter()
        .find(|s| s.get("codec_type").and_then(Value::as_str) == Some("audio"));

    let width = video
        .get("width")
        .and_then(Value::as_u64)
        .unwrap_or(0) as u32;
    let height = video
        .get("height")
        .and_then(Value::as_u64)
        .unwrap_or(0) as u32;
    if width == 0 || height == 0 {
        return Err("invalid_video_dimensions".into());
    }

    let rotation = normalize_rotation(stream_rotation(video));
    let (display_width, display_height) = if rotation == 90 || rotation == 270 {
        (height, width)
    } else {
        (width, height)
    };

    let duration = number(format.get("duration"))
        .or_else(|| number(video.get("duration")))
        .or_else(|| {
            audio.and_then(|a| {
                number(a.get("duration")).or_else(|| number(a.pointer("/tags/DURATION")))
            })
        })
        .unwrap_or(0.0);
    if !duration.is_finite() || duration <= 0.0 {
        return Err("invalid_duration".into());
    }

    let video_codec = video
        .get("codec_name")
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_ascii_lowercase();
    let audio_codec = audio
        .and_then(|a| a.get("codec_name"))
        .and_then(Value::as_str)
        .map(|s| s.to_ascii_lowercase());
    let pix_fmt = video
        .get("pix_fmt")
        .and_then(Value::as_str)
        .map(|s| s.to_ascii_lowercase());

    Ok(MediaInfo {
        path: path.to_string(),
        duration,
        display_width,
        display_height,
        rotation,
        has_audio: audio.is_some(),
        video_codec,
        audio_codec,
        pix_fmt,
    })
}

fn proxy_path(state: &AppState) -> PathBuf {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let counter = PROXY_COUNTER.fetch_add(1, Ordering::Relaxed);
    state
        .temp_dir
        .join(format!("preview-{stamp}-{counter}.mp4"))
}

/// Build a small H.264/AAC preview proxy for codecs WebView2 cannot decode.
/// This is only for playback; exports always read the original file.
pub async fn make_proxy(app: &AppHandle, state: &AppState, input: &str) -> Result<String, String> {
    state.canceled.store(false, Ordering::SeqCst);
    std::fs::create_dir_all(&state.temp_dir).map_err(|e| format!("temp_dir: {e}"))?;
    let output = proxy_path(state);
    let output_string = output.to_string_lossy().into_owned();

    let args = vec![
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-nostdin".to_string(),
        "-y".to_string(),
        "-i".to_string(),
        input.to_string(),
        "-map".to_string(),
        "0:v:0".to_string(),
        "-map".to_string(),
        "0:a:0?".to_string(),
        "-vf".to_string(),
        "scale=960:540:force_original_aspect_ratio=decrease:force_divisible_by=2".to_string(),
        "-c:v".to_string(),
        "libx264".to_string(),
        "-preset".to_string(),
        "ultrafast".to_string(),
        "-crf".to_string(),
        "30".to_string(),
        "-pix_fmt".to_string(),
        "yuv420p".to_string(),
        "-c:a".to_string(),
        "aac".to_string(),
        "-b:a".to_string(),
        "96k".to_string(),
        "-movflags".to_string(),
        "+faststart".to_string(),
        output_string.clone(),
    ];

    let collected = run_collect(app, "ffmpeg", args, Some(state)).await?;
    if state.canceled.load(Ordering::SeqCst) || collected.code != Some(0) || !Path::new(&output).is_file()
    {
        let _ = std::fs::remove_file(&output);
        if state.canceled.load(Ordering::SeqCst) {
            return Err("proxy_canceled".into());
        }
        let err = String::from_utf8_lossy(&collected.stderr);
        return Err(format!("proxy_failed: {}", err.trim()));
    }

    Ok(output_string)
}
