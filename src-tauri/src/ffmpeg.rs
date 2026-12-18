use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CropRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResizeSpec {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    pub input_path: String,
    pub output_path: String,
    pub start: f64,
    pub end: f64,
    pub crop: Option<CropRect>,
    pub resize: Option<ResizeSpec>,
    pub codec: Option<VideoCodec>,
    pub audio: bool,
    pub precise_cut: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub canceled: bool,
    pub output_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgress {
    pub percent: f64,
    pub stage: &'static str,
}

/// Facts about the probed source that influence the command line.
#[derive(Debug, Clone, Copy)]
pub struct ExportMeta<'a> {
    pub video_codec: &'a str,
    pub has_audio: bool,
    pub duration: f64,
    pub display_width: u32,
    pub display_height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VideoCodec {
    H264,
    Hevc,
    Av1,
}

impl VideoCodec {
    fn name(self) -> &'static str {
        match self {
            Self::H264 => "h264",
            Self::Hevc => "hevc",
            Self::Av1 => "av1",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EncoderKind {
    Nvenc,
    Qsv,
    Amf,
    Software,
}

impl EncoderKind {
    pub const HARDWARE_CANDIDATES: [EncoderKind; 3] = [
        EncoderKind::Nvenc,
        EncoderKind::Qsv,
        EncoderKind::Amf,
    ];
}

#[derive(Debug, Clone)]
pub struct ExportPlan {
    pub args: Vec<String>,
    pub duration: f64,
    pub stage: &'static str,
}

const MAX_DIMENSION: u32 = 16_384;

fn even_floor(value: u32) -> u32 {
    value - (value & 1)
}

fn even_dimension(value: u32) -> u32 {
    even_floor(value.clamp(2, MAX_DIMENSION)).max(2)
}

fn format_seconds(value: f64) -> String {
    let text = format!("{:.6}", value.max(0.0));
    let trimmed = text.trim_end_matches('0').trim_end_matches('.');
    if trimmed.is_empty() {
        "0".to_string()
    } else {
        trimmed.to_string()
    }
}

fn has_faststart_extension(output_path: &str) -> bool {
    matches!(
        Path::new(output_path)
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("mp4") | Some("m4v") | Some("mov")
    )
}

fn sanitize_crop(crop: &CropRect, frame_w: u32, frame_h: u32) -> CropRect {
    let x = even_floor(crop.x.min(frame_w.saturating_sub(2)));
    let y = even_floor(crop.y.min(frame_h.saturating_sub(2)));
    let width = even_dimension(crop.width.min(even_floor(frame_w.saturating_sub(x)).max(2)));
    let height = even_dimension(crop.height.min(even_floor(frame_h.saturating_sub(y)).max(2)));
    CropRect {
        x,
        y,
        width: width.min(even_floor(frame_w - x).max(2)),
        height: height.min(even_floor(frame_h - y).max(2)),
    }
}

/// True when the export needs a full re-encode.
pub fn will_reencode(request: &ExportRequest, meta: &ExportMeta) -> bool {
    if request
        .codec
        .is_some_and(|codec| codec.name() != meta.video_codec)
    {
        return true;
    }
    let media_duration = meta.duration;
    if request.crop.is_some() || request.resize.is_some() {
        return true;
    }
    if !request.precise_cut {
        return false;
    }
    let start = request.start.max(0.0).min(media_duration.max(0.0));
    let end = request.end.max(0.0).min(media_duration.max(0.0));
    start > 0.0005 || end < media_duration - 0.001
}

fn push_encoder_args(args: &mut Vec<String>, codec: VideoCodec, encoder: EncoderKind) {
    args.push("-c:v".into());
    let name = codec.name();
    args.push(match encoder {
        EncoderKind::Nvenc => format!("{name}_nvenc"),
        EncoderKind::Qsv => format!("{name}_qsv"),
        EncoderKind::Amf => format!("{name}_amf"),
        EncoderKind::Software => match codec {
            VideoCodec::H264 => "libx264".into(),
            VideoCodec::Hevc => "libx265".into(),
            VideoCodec::Av1 => "libaom-av1".into(),
        },
    });
    match encoder {
        EncoderKind::Software if codec == VideoCodec::Av1 => {
            args.extend(["-cpu-used", "8", "-crf", "30", "-b:v", "0"].map(String::from));
        }
        EncoderKind::Software => {
            args.extend(["-preset", "veryfast", "-crf", "20"].map(String::from));
        }
        EncoderKind::Nvenc => {
            args.extend(
                ["-preset", "p4", "-rc", "vbr", "-cq", "20", "-b:v", "0"].map(String::from),
            );
        }
        EncoderKind::Qsv => {
            args.extend(["-preset", "veryfast", "-global_quality", "20"].map(String::from));
        }
        EncoderKind::Amf => {
            args.extend(
                [
                    "-quality", "balanced", "-rc", "cqp", "-qp_i", "20", "-qp_p", "20", "-qp_b",
                    "20",
                ]
                .map(String::from),
            );
        }
    }
}

fn common_prefix(args: &mut Vec<String>) {
    args.extend(
        [
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostats",
            "-nostdin",
            "-progress",
            "pipe:1",
            "-y",
        ]
        .map(String::from),
    );
}

/// Builds the complete FFmpeg argument list (without the executable).
///
/// Auto keeps the source on stream copy and uses H.264 when encoding.
pub fn build_export_plan(
    request: &ExportRequest,
    meta: &ExportMeta,
    encoder: EncoderKind,
) -> Result<ExportPlan, String> {
    if request.input_path.trim().is_empty() {
        return Err("missing_input".into());
    }
    if request.output_path.trim().is_empty() {
        return Err("missing_output".into());
    }
    if !request.start.is_finite() || !request.end.is_finite() || request.start < 0.0 {
        return Err("invalid_trim".into());
    }
    if !meta.duration.is_finite() || meta.duration <= 0.0 {
        return Err("invalid_duration".into());
    }

    let start = request.start.min(meta.duration);
    let end = request.end.min(meta.duration);
    if end - start < 0.02 {
        return Err("invalid_trim".into());
    }
    let clip_duration = end - start;
    let reencode = will_reencode(request, meta);
    let codec = request.codec.unwrap_or(VideoCodec::H264);
    let output_codec = if reencode {
        codec.name()
    } else {
        meta.video_codec
    };
    if output_codec == "av1" && request.output_path.to_ascii_lowercase().ends_with(".mov") {
        return Err("av1_mov".into());
    }

    let mut args: Vec<String> = Vec::with_capacity(48);
    common_prefix(&mut args);

    if start > 0.0005 {
        args.push("-ss".into());
        args.push(format_seconds(start));
    }
    args.push("-i".into());
    args.push(request.input_path.clone());
    args.push("-t".into());
    args.push(format_seconds(clip_duration));

    let stage = if reencode {
        args.push("-map".into());
        args.push("0:v:0".into());
        if request.audio && meta.has_audio {
            args.push("-map".into());
            args.push("0:a:0?".into());
        } else {
            args.push("-an".into());
        }

        let crop = request
            .crop
            .as_ref()
            .map(|c| sanitize_crop(c, meta.display_width, meta.display_height));
        let mut filters: Vec<String> = Vec::new();

        if let Some(c) = &crop {
            filters.push(format!("crop={}:{}:{}:{}", c.width, c.height, c.x, c.y));
        }
        if let Some(r) = &request.resize {
            let rw = even_dimension(r.width);
            let rh = even_dimension(r.height);
            filters.push(format!("scale={}:{}:flags=lanczos", rw, rh));
        }
        if !filters.is_empty() {
            filters.push("setsar=1".into());
            args.push("-vf".into());
            args.push(filters.join(","));
        }

        push_encoder_args(&mut args, codec, encoder);
        args.extend(["-pix_fmt", "yuv420p"].map(String::from));
        if request.audio && meta.has_audio {
            args.extend(["-c:a", "aac", "-b:a", "192k"].map(String::from));
        }
        if has_faststart_extension(&request.output_path) {
            args.extend(["-movflags", "+faststart"].map(String::from));
        }
        "encoding"
    } else {
        args.push("-map".into());
        args.push("0:v:0".into());
        if request.audio && meta.has_audio {
            args.push("-map".into());
            args.push("0:a:0?".into());
        } else {
            args.push("-an".into());
        }
        args.extend(["-c", "copy", "-avoid_negative_ts", "make_zero"].map(String::from));
        "copying"
    };

    args.push(request.output_path.clone());

    Ok(ExportPlan {
        args,
        duration: clip_duration,
        stage,
    })
}

/// A tiny real encode used to verify that a hardware encoder works.
/// It runs only when a re-encode export is requested.
pub fn build_encoder_test_args(codec: VideoCodec, encoder: EncoderKind) -> Vec<String> {
    let mut args: Vec<String> = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=256x144:r=30:d=0.2",
        "-frames:v",
        "2",
        "-an",
    ]
    .map(String::from)
    .to_vec();
    push_encoder_args(&mut args, codec, encoder);
    args.extend(["-pix_fmt", "yuv420p", "-f", "null", "-"].map(String::from));
    args
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> ExportRequest {
        ExportRequest {
            input_path: "C:\\videos\\input.mp4".into(),
            output_path: "C:\\videos\\output.mp4".into(),
            start: 0.0,
            end: 10.0,
            crop: None,
            resize: None,
            codec: None,
            audio: true,
            precise_cut: false,
        }
    }

    fn meta() -> ExportMeta<'static> {
        ExportMeta {
            video_codec: "h264",
            has_audio: true,
            duration: 10.0,
            display_width: 1920,
            display_height: 1080,
        }
    }

    fn index_of(args: &[String], needle: &str) -> Option<usize> {
        args.iter().position(|a| a == needle)
    }

    fn value_after(args: &[String], key: &str) -> Option<String> {
        index_of(args, key).and_then(|i| args.get(i + 1).cloned())
    }

    #[test]
    fn codec_change_alone_encodes_with_the_selected_software_encoder() {
        for (codec, source, encoder) in [
            (VideoCodec::H264, "hevc", "libx264"),
            (VideoCodec::Hevc, "h264", "libx265"),
            (VideoCodec::Av1, "h264", "libaom-av1"),
        ] {
            let mut req = request();
            req.codec = Some(codec);
            let mut m = meta();
            m.video_codec = source;
            let plan = build_export_plan(&req, &m, EncoderKind::Software).unwrap();
            assert_eq!(plan.stage, "encoding");
            assert_eq!(value_after(&plan.args, "-c:v").as_deref(), Some(encoder));
        }
    }

    #[test]
    fn matching_codec_copies_until_an_edit_requires_encoding() {
        let mut req = request();
        req.codec = Some(VideoCodec::Hevc);
        let mut m = meta();
        m.video_codec = "hevc";
        assert!(!will_reencode(&req, &m));
        req.start = 1.0;
        req.precise_cut = true;
        let plan = build_export_plan(&req, &m, EncoderKind::Qsv).unwrap();
        let probe = build_encoder_test_args(VideoCodec::Hevc, EncoderKind::Qsv);
        assert_eq!(value_after(&plan.args, "-c:v").as_deref(), Some("hevc_qsv"));
        assert_eq!(value_after(&probe, "-c:v"), value_after(&plan.args, "-c:v"));
    }

    #[test]
    fn av1_rejects_mov_before_writing_output() {
        let mut req = request();
        req.codec = Some(VideoCodec::Av1);
        req.output_path = "output.MOV".into();
        let result = build_export_plan(&req, &meta(), EncoderKind::Software);
        assert_eq!(result.unwrap_err(), "av1_mov");
    }

    #[test]
    fn trim_and_audio_removal_uses_stream_copy() {
        let mut req = request();
        req.start = 2.5;
        req.end = 8.0;
        req.audio = false;
        let plan = build_export_plan(&req, &meta(), EncoderKind::Software).unwrap();
        assert_eq!(plan.stage, "copying");
        assert!(plan.args.contains(&"-c".to_string()));
        assert_eq!(value_after(&plan.args, "-c"), Some("copy".to_string()));
        assert_eq!(value_after(&plan.args, "-ss"), Some("2.5".to_string()));
        assert_eq!(value_after(&plan.args, "-t"), Some("5.5".to_string()));
        assert!(!plan.args.contains(&"libx264".to_string()));
        assert!(!plan.args.contains(&"-c:v".to_string()));
        assert!(plan.args.contains(&"-an".to_string()));
        assert!(!plan.args.contains(&"0:a:0?".to_string()));
        // copy is instant: no faststart second pass
        assert!(!plan.args.contains(&"+faststart".to_string()));
        assert_eq!(plan.args.last().unwrap(), &req.output_path);
    }

    #[test]
    fn audio_only_removal_is_copy_without_trim() {
        let mut req = request();
        req.audio = false;
        let plan = build_export_plan(&req, &meta(), EncoderKind::Software).unwrap();
        assert_eq!(plan.stage, "copying");
        assert!(plan.args.contains(&"-an".to_string()));
        assert!(!plan.args.contains(&"-ss".to_string()));
        assert_eq!(value_after(&plan.args, "-t"), Some("10".to_string()));
    }

    #[test]
    fn copy_keeps_audio_when_requested() {
        let req = request();
        let plan = build_export_plan(&req, &meta(), EncoderKind::Software).unwrap();
        assert_eq!(plan.stage, "copying");
        assert!(plan.args.contains(&"0:a:0?".to_string()));
        assert!(!plan.args.contains(&"-an".to_string()));
    }

    #[test]
    fn copy_omits_audio_map_when_source_has_no_audio() {
        let mut m = meta();
        m.has_audio = false;
        let plan = build_export_plan(&request(), &m, EncoderKind::Software).unwrap();
        assert_eq!(plan.stage, "copying");
        assert!(!plan.args.contains(&"0:a:0?".to_string()));
        assert!(plan.args.contains(&"-an".to_string()));
    }

    #[test]
    fn precise_cut_reencodes_with_libx264() {
        let mut req = request();
        req.start = 1.0;
        req.end = 4.0;
        req.precise_cut = true;
        let plan = build_export_plan(&req, &meta(), EncoderKind::Software).unwrap();
        assert_eq!(plan.stage, "encoding");
        assert_eq!(value_after(&plan.args, "-c:v"), Some("libx264".to_string()));
        assert_eq!(value_after(&plan.args, "-preset"), Some("veryfast".to_string()));
        assert_eq!(value_after(&plan.args, "-crf"), Some("20".to_string()));
        assert_eq!(value_after(&plan.args, "-pix_fmt"), Some("yuv420p".to_string()));
        assert_eq!(value_after(&plan.args, "-c:a"), Some("aac".to_string()));
        assert!(!plan.args.contains(&"-vf".to_string()));
        assert!(plan.args.contains(&"+faststart".to_string()));
        assert!(!plan.args.contains(&"copy".to_string()));
    }

    #[test]
    fn precise_cut_without_trim_stays_stream_copy() {
        let mut req = request();
        req.precise_cut = true;
        let plan = build_export_plan(&req, &meta(), EncoderKind::Software).unwrap();
        assert_eq!(plan.stage, "copying");
        assert!(!will_reencode(&req, &meta()));
    }

    #[test]
    fn crop_only_reencodes_with_crop_filter() {
        let mut req = request();
        req.crop = Some(CropRect {
            x: 100,
            y: 50,
            width: 1280,
            height: 720,
        });
        let plan = build_export_plan(&req, &meta(), EncoderKind::Software).unwrap();
        assert_eq!(plan.stage, "encoding");
        assert_eq!(
            value_after(&plan.args, "-vf"),
            Some("crop=1280:720:100:50,setsar=1".to_string())
        );
        assert_eq!(value_after(&plan.args, "-crf"), Some("20".to_string()));
        assert!(!plan.args.contains(&"-an".to_string()));
    }

    #[test]
    fn crop_and_resize_are_chained_in_order_and_forced_even() {
        let mut req = request();
        req.crop = Some(CropRect {
            x: 3,
            y: 5,
            width: 1279,
            height: 719,
        });
        req.resize = Some(ResizeSpec {
            width: 641,
            height: 361,
        });
        let plan = build_export_plan(&req, &meta(), EncoderKind::Software).unwrap();
        assert_eq!(
            value_after(&plan.args, "-vf"),
            Some("crop=1278:718:2:4,scale=640:360:flags=lanczos,setsar=1".to_string())
        );
        assert_eq!(value_after(&plan.args, "-pix_fmt"), Some("yuv420p".to_string()));
    }

    #[test]
    fn crop_is_clamped_to_frame_and_made_even() {
        let mut req = request();
        req.crop = Some(CropRect {
            x: 1900,
            y: 1070,
            width: 100,
            height: 100,
        });
        let plan = build_export_plan(&req, &meta(), EncoderKind::Software).unwrap();
        assert_eq!(
            value_after(&plan.args, "-vf"),
            Some("crop=20:10:1900:1070,setsar=1".to_string())
        );
    }

    #[test]
    fn resize_uses_lanczos_and_audio_can_be_removed() {
        let mut req = request();
        req.resize = Some(ResizeSpec {
            width: 1280,
            height: 720,
        });
        req.audio = false;
        let plan = build_export_plan(&req, &meta(), EncoderKind::Software).unwrap();
        assert_eq!(plan.stage, "encoding");
        assert_eq!(
            value_after(&plan.args, "-vf"),
            Some("scale=1280:720:flags=lanczos,setsar=1".to_string())
        );
        assert!(plan.args.contains(&"-an".to_string()));
        assert!(!plan.args.contains(&"-c:a".to_string()));
        assert!(!plan.args.contains(&"0:a:0?".to_string()));
    }

    #[test]
    fn hardware_encoder_uses_crf20_equivalent_and_yuv420p() {
        let mut req = request();
        req.crop = Some(CropRect {
            x: 0,
            y: 0,
            width: 1280,
            height: 720,
        });
        let nvenc = build_export_plan(&req, &meta(), EncoderKind::Nvenc).unwrap();
        assert_eq!(value_after(&nvenc.args, "-c:v"), Some("h264_nvenc".to_string()));
        assert_eq!(value_after(&nvenc.args, "-cq"), Some("20".to_string()));
        assert_eq!(value_after(&nvenc.args, "-pix_fmt"), Some("yuv420p".to_string()));

        let qsv = build_export_plan(&req, &meta(), EncoderKind::Qsv).unwrap();
        assert_eq!(value_after(&qsv.args, "-c:v"), Some("h264_qsv".to_string()));
        assert_eq!(value_after(&qsv.args, "-global_quality"), Some("20".to_string()));

        let amf = build_export_plan(&req, &meta(), EncoderKind::Amf).unwrap();
        assert_eq!(value_after(&amf.args, "-c:v"), Some("h264_amf".to_string()));
        assert_eq!(value_after(&amf.args, "-qp_i"), Some("20".to_string()));
    }

    #[test]
    fn mkv_output_does_not_get_mp4_faststart() {
        let mut req = request();
        req.output_path = "C:\\videos\\output.mkv".into();
        req.resize = Some(ResizeSpec {
            width: 640,
            height: 360,
        });
        let plan = build_export_plan(&req, &meta(), EncoderKind::Software).unwrap();
        assert!(!plan.args.contains(&"+faststart".to_string()));
    }

    #[test]
    fn trims_are_clamped_to_media_duration() {
        let mut req = request();
        req.start = 8.0;
        req.end = 99.0;
        let plan = build_export_plan(&req, &meta(), EncoderKind::Software).unwrap();
        assert_eq!(value_after(&plan.args, "-t"), Some("2".to_string()));
        assert_eq!(plan.duration, 2.0);
    }

    #[test]
    fn invalid_trim_is_rejected() {
        let mut req = request();
        req.start = 6.0;
        req.end = 5.0;
        assert!(build_export_plan(&req, &meta(), EncoderKind::Software).is_err());
        req.start = -1.0;
        assert!(build_export_plan(&req, &meta(), EncoderKind::Software).is_err());
    }

    #[test]
    fn encoder_test_args_are_a_real_tiny_encode() {
        let args = build_encoder_test_args(VideoCodec::H264, EncoderKind::Nvenc);
        assert!(args.contains(&"lavfi".to_string()));
        assert_eq!(value_after(&args, "-c:v"), Some("h264_nvenc".to_string()));
        assert!(args.windows(2).any(|w| w[0] == "-f" && w[1] == "null"));
        assert_eq!(args.last().unwrap(), &"-");
    }

    #[test]
    fn fractional_seconds_are_formatted_without_trailing_zeros() {
        assert_eq!(format_seconds(1.25), "1.25");
        assert_eq!(format_seconds(2.000001), "2.000001");
        assert_eq!(format_seconds(0.0), "0");
    }
}
