use reqwest::header::{HeaderMap, HeaderValue, RANGE, USER_AGENT};
use serde_json::Value;
use std::{
	collections::HashMap,
	sync::{Mutex, OnceLock},
	time::{Duration, Instant},
};
use tauri::http::{Method, Request, Response, StatusCode};

const MAX_CHUNK: u64 = 1_572_864;
const VISIONOS_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const ANDROID_VR_UA: &str = "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";
const IOS_UA: &str = "com.google.ios.youtube/20.11.6 (iPhone10,4; U; CPU iOS 16_7_7 like Mac OS X)";

#[derive(Clone)]
struct ResolvedStream {
	url: String,
	mime: String,
	content_length: Option<u64>,
	user_agent: &'static str,
	expires_at: Instant,
}

struct StreamCache {
	visitor_data: Option<(String, Instant)>,
	streams: HashMap<String, ResolvedStream>,
}

fn cache() -> &'static Mutex<StreamCache> {
	static CACHE: OnceLock<Mutex<StreamCache>> = OnceLock::new();
	CACHE.get_or_init(|| {
		Mutex::new(StreamCache {
			visitor_data: None,
			streams: HashMap::new(),
		})
	})
}

fn client() -> &'static reqwest::Client {
	static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
	CLIENT.get_or_init(|| {
		reqwest::Client::builder()
			.timeout(Duration::from_secs(18))
			.connect_timeout(Duration::from_secs(8))
			.build()
			.expect("reqwest client")
	})
}

fn is_valid_video_id(id: &str) -> bool {
	id.len() == 11
		&& id
			.bytes()
			.all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn parse_query_codec(query: Option<&str>) -> &'static str {
	let Some(q) = query else {
		return "opus";
	};
	for pair in q.split('&') {
		if let Some(("codec", val)) = pair.split_once('=') {
			if val.eq_ignore_ascii_case("aac") {
				return "aac";
			}
		}
	}
	"opus"
}

fn parse_range(header: Option<&str>, total: Option<u64>) -> Option<(u64, u64)> {
	let raw = header?.trim();
	let spec = raw
		.strip_prefix("bytes=")
		.or_else(|| raw.strip_prefix("BYTES="))?;
	let (raw_start, raw_end) = spec.split_once('-')?;
	let start: u64 = if raw_start.is_empty() {
		let total = total?;
		let suffix: u64 = raw_end.parse().ok()?;
		if suffix == 0 {
			return None;
		}
		total.saturating_sub(suffix)
	} else {
		raw_start.parse().ok()?
	};
	let requested_end: Option<u64> = if raw_end.is_empty() {
		None
	} else {
		Some(raw_end.parse().ok()?)
	};
	if let Some(total) = total {
		if total > 0 && start >= total {
			return None;
		}
	}
	let ceiling = start.saturating_add(MAX_CHUNK - 1);
	let end = match (requested_end, total) {
		(Some(req_end), Some(total)) if total > 0 => req_end.min(ceiling).min(total - 1),
		(None, Some(total)) if total > 0 => ceiling.min(total - 1),
		(Some(req_end), _) => req_end.min(ceiling),
		(None, _) => ceiling,
	};
	if end < start {
		return None;
	}
	Some((start, end))
}

fn extract_visitor_data(body: &str) -> Option<String> {
	let idx = body.find("\"Cg")?;
	let rest = &body[idx + 1..];
	let end = rest.find('"')?;
	let raw = &rest[..end];
	if raw.len() < 20 || raw.len() > 600 {
		return None;
	}
	// Percent-decode %3D etc. if present in sw.js_data
	let decoded = raw
		.replace("%3D", "=")
		.replace("%3d", "=")
		.replace("%2B", "+")
		.replace("%2F", "/");
	Some(decoded)
}

async fn get_visitor_data() -> Option<String> {
	if let Ok(guard) = cache().lock() {
		if let Some((ref vd, expires)) = guard.visitor_data {
			if expires > Instant::now() {
				return Some(vd.clone());
			}
		}
	}
	let body = client()
		.get("https://www.youtube.com/sw.js_data")
		.header(
			USER_AGENT,
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
		)
		.send()
		.await
		.ok()?
		.text()
		.await
		.ok()?;
	let vd = extract_visitor_data(&body)?;
	if let Ok(mut guard) = cache().lock() {
		guard.visitor_data = Some((vd.clone(), Instant::now() + Duration::from_secs(1800)));
	}
	Some(vd)
}

struct AudioFormat {
	itag: u64,
	url: String,
	mime: String,
	bitrate: u64,
	content_length: Option<u64>,
	is_original: bool,
}

fn pick_audio_format(formats: &[Value], codec: &str) -> Option<AudioFormat> {
	let mut pool: Vec<AudioFormat> = formats
		.iter()
		.filter_map(|item| {
			let mime_full = item.get("mimeType")?.as_str()?;
			if !mime_full.starts_with("audio/") {
				return None;
			}
			let url = item.get("url")?.as_str()?.to_string();
			let itag = item.get("itag").and_then(Value::as_u64).unwrap_or(0);
			let bitrate = item.get("bitrate").and_then(Value::as_u64).unwrap_or(0);
			let content_length = item
				.get("contentLength")
				.and_then(Value::as_str)
				.and_then(|s| s.parse::<u64>().ok())
				.or_else(|| item.get("contentLength").and_then(Value::as_u64));
			let is_default_track = item
				.get("audioTrack")
				.and_then(|t| t.get("audioIsDefault"))
				.and_then(Value::as_bool)
				.unwrap_or(true);
			let mime = mime_full
				.split(';')
				.next()
				.unwrap_or("audio/webm")
				.trim()
				.to_string();
			Some(AudioFormat {
				itag,
				url,
				mime,
				bitrate,
				content_length,
				is_original: is_default_track,
			})
		})
		.collect();

	if pool.is_empty() {
		return None;
	}
	if pool.iter().any(|f| f.is_original) {
		pool.retain(|f| f.is_original);
	}
	pool.sort_by_key(|a| std::cmp::Reverse(a.bitrate));

	if codec == "aac" {
		if let Some(pos) = pool.iter().position(|f| f.itag == 140) {
			return Some(pool.swap_remove(pos));
		}
		if let Some(pos) = pool.iter().position(|f| f.mime.contains("audio/mp4")) {
			return Some(pool.swap_remove(pos));
		}
		return Some(pool.remove(0));
	}

	if let Some(pos) = pool.iter().position(|f| f.itag == 251) {
		return Some(pool.swap_remove(pos));
	}
	if let Some(pos) = pool.iter().position(|f| f.mime.contains("webm")) {
		return Some(pool.swap_remove(pos));
	}
	if let Some(pos) = pool.iter().position(|f| f.itag == 140) {
		return Some(pool.swap_remove(pos));
	}
	Some(pool.remove(0))
}

async fn resolve_stream(
	video_id: &str,
	codec: &str,
	force_refresh: bool,
) -> Result<ResolvedStream, String> {
	let cache_key = format!("{video_id}:{codec}");
	if !force_refresh {
		if let Ok(guard) = cache().lock() {
			if let Some(hit) = guard.streams.get(&cache_key) {
				if hit.expires_at > Instant::now() {
					return Ok(hit.clone());
				}
			}
		}
	}

	let visitor_data = get_visitor_data().await.unwrap_or_default();

	let clients: [(&str, serde_json::Value); 3] = [
		(
			VISIONOS_UA,
			serde_json::json!({
				"clientName": "VISIONOS",
				"clientVersion": "1.02",
				"deviceMake": "Apple",
				"deviceModel": "RealityDevice17,1",
				"osName": "visionOS",
				"osVersion": "26.5.23O471",
				"hl": "pt",
				"gl": "BR",
				"visitorData": visitor_data,
			}),
		),
		(
			ANDROID_VR_UA,
			serde_json::json!({
				"clientName": "ANDROID_VR",
				"clientVersion": "1.65.10",
				"deviceMake": "Oculus",
				"deviceModel": "Quest 3",
				"androidSdkVersion": 32,
				"osName": "Android",
				"osVersion": "12L",
				"hl": "pt",
				"gl": "BR",
				"visitorData": visitor_data,
			}),
		),
		(
			IOS_UA,
			serde_json::json!({
				"clientName": "IOS",
				"clientVersion": "20.11.6",
				"deviceModel": "iPhone10,4",
				"osName": "iOS",
				"osVersion": "16.7.7.20H330",
				"hl": "pt",
				"gl": "BR",
				"visitorData": visitor_data,
			}),
		),
	];

	for (ua, client_ctx) in clients {
		let mut headers = HeaderMap::new();
		if let Ok(val) = HeaderValue::from_str(ua) {
			headers.insert(USER_AGENT, val);
		}
		if !visitor_data.is_empty() {
			if let Ok(val) = HeaderValue::from_str(&visitor_data) {
				headers.insert("x-goog-visitor-id", val);
			}
		}

		let body = serde_json::json!({
			"videoId": video_id,
			"context": { "client": client_ctx },
			"contentCheckOk": true,
			"racyCheckOk": true,
		});

		let Ok(resp) = client()
			.post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
			.headers(headers)
			.json(&body)
			.send()
			.await
		else {
			continue;
		};
		let Ok(json) = resp.json::<Value>().await else {
			continue;
		};
		let Some(formats) = json
			.get("streamingData")
			.and_then(|s| s.get("adaptiveFormats"))
			.and_then(Value::as_array)
		else {
			continue;
		};
		let Some(picked) = pick_audio_format(formats, codec) else {
			continue;
		};

		let resolved = ResolvedStream {
			url: picked.url,
			mime: picked.mime,
			content_length: picked.content_length,
			user_agent: ua,
			expires_at: Instant::now() + Duration::from_secs(900),
		};

		if let Ok(mut guard) = cache().lock() {
			if guard.streams.len() >= 150 {
				guard.streams.clear();
			}
			guard.streams.insert(cache_key, resolved.clone());
		}
		return Ok(resolved);
	}

	Err("Stream de áudio indisponível para esta faixa.".into())
}

fn cors_response(status: StatusCode, body: Vec<u8>) -> Response<Vec<u8>> {
	Response::builder()
		.status(status)
		.header("Access-Control-Allow-Origin", "*")
		.header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
		.header("Access-Control-Allow-Headers", "Range")
		.header(
			"Access-Control-Expose-Headers",
			"Content-Range, Content-Length, Accept-Ranges",
		)
		.header("Accept-Ranges", "bytes")
		.header("Cache-Control", "no-store")
		.body(body)
		.unwrap_or_else(|_| Response::new(Vec::new()))
}

pub(crate) async fn handle_stream_request(request: Request<Vec<u8>>) -> Response<Vec<u8>> {
	if request.method() == Method::OPTIONS {
		return cors_response(StatusCode::NO_CONTENT, Vec::new());
	}
	if request.method() != Method::GET && request.method() != Method::HEAD {
		return cors_response(StatusCode::METHOD_NOT_ALLOWED, Vec::new());
	}

	let uri = request.uri();
	let video_id = uri.path().trim_matches('/');
	if !is_valid_video_id(video_id) {
		return cors_response(StatusCode::BAD_REQUEST, b"Invalid video id".to_vec());
	}
	let codec = parse_query_codec(uri.query());
	let range_header = request
		.headers()
		.get("range")
		.and_then(|v| v.to_str().ok())
		.map(str::to_owned);

	let mut resolved = match resolve_stream(video_id, codec, false).await {
		Ok(item) => item,
		Err(err) => return cors_response(StatusCode::SERVICE_UNAVAILABLE, err.into_bytes()),
	};

	if request.method() == Method::HEAD {
		let mut builder = Response::builder()
			.status(StatusCode::OK)
			.header("Access-Control-Allow-Origin", "*")
			.header("Accept-Ranges", "bytes")
			.header("Cache-Control", "no-store")
			.header("Content-Type", &resolved.mime);
		if let Some(len) = resolved.content_length {
			builder = builder.header("Content-Length", len.to_string());
		}
		return builder
			.body(Vec::new())
			.unwrap_or_else(|_| cors_response(StatusCode::OK, Vec::new()));
	}

	let computed_range = if let Some(ref rh) = range_header {
		parse_range(Some(rh), resolved.content_length)
	} else {
		None
	};

	let upstream_range = computed_range.map(|(s, e)| format!("bytes={s}-{e}"));

	let mut upstream = None;
	for attempt in 0..2 {
		let mut req = client()
			.get(&resolved.url)
			.header(USER_AGENT, resolved.user_agent);
		if let Some(ref range_val) = upstream_range {
			req = req.header(RANGE, range_val);
		}
		match req.send().await {
			Ok(resp) if resp.status() == reqwest::StatusCode::FORBIDDEN && attempt == 0 => {
				if let Ok(fresh) = resolve_stream(video_id, codec, true).await {
					resolved = fresh;
					continue;
				}
				return cors_response(StatusCode::BAD_GATEWAY, b"Upstream 403".to_vec());
			}
			Ok(resp) => {
				upstream = Some(resp);
				break;
			}
			Err(_) => {
				return cors_response(StatusCode::BAD_GATEWAY, b"Upstream fetch error".to_vec());
			}
		}
	}

	let Some(resp) = upstream else {
		return cors_response(StatusCode::BAD_GATEWAY, b"No upstream response".to_vec());
	};

	let status = resp.status();
	if !status.is_success() && status != reqwest::StatusCode::PARTIAL_CONTENT {
		return cors_response(
			StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY),
			Vec::new(),
		);
	}

	let content_type = resp
		.headers()
		.get("content-type")
		.and_then(|v| v.to_str().ok())
		.unwrap_or(&resolved.mime)
		.to_string();
	let content_range = resp
		.headers()
		.get("content-range")
		.and_then(|v| v.to_str().ok())
		.map(str::to_owned);

	let Ok(bytes) = resp.bytes().await else {
		return cors_response(StatusCode::BAD_GATEWAY, b"Stream read failed".to_vec());
	};

	let out_status = if status == reqwest::StatusCode::PARTIAL_CONTENT || content_range.is_some() {
		StatusCode::PARTIAL_CONTENT
	} else {
		StatusCode::OK
	};

	let mut builder = Response::builder()
		.status(out_status)
		.header("Access-Control-Allow-Origin", "*")
		.header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
		.header("Access-Control-Allow-Headers", "Range")
		.header(
			"Access-Control-Expose-Headers",
			"Content-Range, Content-Length, Accept-Ranges",
		)
		.header("Accept-Ranges", "bytes")
		.header("Cache-Control", "no-store")
		.header("Content-Type", content_type)
		.header("Content-Length", bytes.len().to_string());

	if let Some(cr) = content_range {
		builder = builder.header("Content-Range", cr);
	} else if let (Some((start, end)), Some(total)) = (computed_range, resolved.content_length) {
		if total > 0 {
			builder = builder.header("Content-Range", format!("bytes {start}-{end}/{total}"));
		}
	}

	builder
		.body(bytes.to_vec())
		.unwrap_or_else(|_| cors_response(StatusCode::INTERNAL_SERVER_ERROR, Vec::new()))
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn range_caps_to_max_chunk() {
		assert_eq!(parse_range(Some("bytes=0-"), Some(5_000_000)), Some((0, MAX_CHUNK - 1)));
		assert_eq!(parse_range(Some("bytes=100-500"), Some(5_000_000)), Some((100, 500)));
		assert_eq!(parse_range(Some("bytes=4999999-"), Some(5_000_000)), Some((4_999_999, 4_999_999)));
		assert_eq!(parse_range(Some("bytes=5000000-"), Some(5_000_000)), None);
	}

	#[test]
	fn validates_youtube_video_id() {
		assert!(is_valid_video_id("XuXZls5IPns"));
		assert!(!is_valid_video_id("short"));
		assert!(!is_valid_video_id("../etc/pass"));
	}

	#[test]
	#[ignore = "requer acesso ao catálogo e ao CDN de áudio"]
	fn que_tal_native_ranges() {
		tauri::async_runtime::block_on(async {
			for codec in ["opus", "aac"] {
				let uri = format!("heardstream://localhost/c-sSVY8axz8?codec={codec}");
				for start in [0, 1_600_000] {
					let end = start + 511;
					let request = Request::get(&uri).header("Range", format!("bytes={start}-{end}")).body(Vec::new()).unwrap();
					let result = handle_stream_request(request).await;
					let range = result.headers().get("Content-Range").and_then(|value| value.to_str().ok()).unwrap_or("");
					println!("Que Tal {codec}: {} {range} ({} bytes)", result.status(), result.body().len());
					assert_eq!(result.status(), StatusCode::PARTIAL_CONTENT);
					assert!(range.starts_with(&format!("bytes {start}-{end}/")));
					assert_eq!(result.body().len(), 512);
				}
			}
		});
	}
}
