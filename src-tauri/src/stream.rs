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
	itag: u64,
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
	let requested_end: Option<u64> = if raw_start.is_empty() || raw_end.is_empty() {
		None
	} else {
		Some(raw_end.parse().ok()?)
	};
	if let Some(total) = total {
		if start >= total {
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
) -> Result<ResolvedStream, &'static str> {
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

	let attempts = clients.len();
	let mut session_challenges = 0;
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
		if !resp.status().is_success() {
			continue;
		}
		let Ok(json) = resp.json::<Value>().await else {
			continue;
		};
		let picked = json
			.pointer("/streamingData/adaptiveFormats")
			.and_then(Value::as_array)
			.and_then(|formats| pick_audio_format(formats, codec));
		let Some(picked) = picked else {
			if json.pointer("/playabilityStatus/status").and_then(Value::as_str) == Some("LOGIN_REQUIRED") {
				session_challenges += 1;
			}
			continue;
		};

		let resolved = ResolvedStream {
			itag: picked.itag,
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

	Err(resolution_failure(attempts, session_challenges))
}

fn resolution_failure(attempts: usize, session_challenges: usize) -> &'static str {
	if attempts > 0 && attempts == session_challenges {
		"upstream-session-required"
	} else {
		"resolution-unavailable"
	}
}

fn cors_response(status: StatusCode, body: Vec<u8>) -> Response<Vec<u8>> {
	Response::builder()
		.status(status)
		.header("Access-Control-Allow-Origin", "*")
		.header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
		.header("Access-Control-Allow-Headers", "Range")
		.header(
			"Access-Control-Expose-Headers",
			"Content-Range, Content-Length, Accept-Ranges, X-Heard-Stream-Error",
		)
		.header("Accept-Ranges", "bytes")
		.header("Cache-Control", "no-store")
		.body(body)
		.unwrap_or_else(|_| Response::new(Vec::new()))
}

#[cfg(debug_assertions)]
fn trace_recording(line: String) {
	#[cfg(all(heard_apple_playback_check, target_os = "ios"))]
	crate::apple_playback_check::record(&line);
	eprintln!("{line}");
}

pub(crate) async fn handle_stream_request(request: Request<Vec<u8>>) -> Response<Vec<u8>> {
	// Only the explicitly selected recording in a debug build. No URLs, headers from
	// the provider or account data. A probe can race the original media request.
	#[cfg(debug_assertions)]
	let trace = {
		let id = request.uri().path().trim_matches('/');
		if is_valid_video_id(id) && std::env::var("HEARD_TRACE_RECORDING").as_deref() == Ok(id) {
			use std::sync::atomic::{AtomicUsize, Ordering};
			static SEQUENCE: AtomicUsize = AtomicUsize::new(1);
			let seq = SEQUENCE.fetch_add(1, Ordering::Relaxed);
			let probe = request.uri().query().unwrap_or("").split('&').any(|part| part == "heard-probe=1");
			let range = request.headers().contains_key("range");
			trace_recording(format!("heardstream-check {seq} start probe={probe} method={} range={range}", request.method()));
			Some(seq)
		} else {
			None
		}
	};
	let response = serve_stream(request).await;
	#[cfg(debug_assertions)]
	if let Some(seq) = trace {
		let reason = response.headers().get("X-Heard-Stream-Error").and_then(|h| h.to_str().ok()).unwrap_or("none");
		trace_recording(format!("heardstream-check {seq} end status={} reason={reason}", response.status().as_u16()));
	}
	response
}

fn stream_failure(status: StatusCode, reason: &'static str) -> Response<Vec<u8>> {
	let mut response = cors_response(status, Vec::new());
	response.headers_mut().insert("X-Heard-Stream-Error", HeaderValue::from_static(reason));
	response
}

// WebView receives the entire response at once. Never expose a partial body
// with the headers of the original range, even if the CDN closed cleanly.
async fn read_interval(
	stream: &ResolvedStream,
	start: u64,
	end: u64,
	total: u64,
) -> Result<Vec<u8>, (StatusCode, &'static str)> {
	let failure = |reason| (StatusCode::BAD_GATEWAY, reason);
	if end < start || end >= total || end - start >= MAX_CHUNK {
		return Err(failure("media-invalid-range"));
	}
	let size = (end - start + 1) as usize;
	let mut data = Vec::with_capacity(size);
	let mut limit = size;
	let mut failures = 0;
	let mut validator = None;
	let deadline = Instant::now() + Duration::from_secs(18);
	while data.len() < size {
		let before = data.len();
		let next = size.min(before + limit);
		let first = start + before as u64;
		let last = start + (next - 1) as u64;
		let remaining = deadline.checked_duration_since(Instant::now()).ok_or(failure("media-network-error"))?;
		let result = client().get(&stream.url).timeout(remaining)
			.header(USER_AGENT, stream.user_agent).header(RANGE, format!("bytes={first}-{last}"))
			.send().await;
		let mut reason = "media-network-error";
		if let Ok(mut response) = result {
			let status = response.status();
			if status.is_client_error() {
				return Err((status, "media-http-error"));
			}
			let expected = format!("bytes {first}-{last}/{total}");
			if status == StatusCode::PARTIAL_CONTENT && response.headers().get("content-range").is_some_and(|v| v == expected.as_str()) {
				let etag = response.headers().get("etag").cloned();
				if before != 0 && validator != etag {
					return Err(failure("media-version-changed"));
				}
				validator = etag;
				reason = "media-read-error";
				loop {
					match response.chunk().await {
						Ok(Some(chunk)) if chunk.len() <= next - data.len() => data.extend_from_slice(&chunk),
						Ok(Some(_)) => return Err(failure("media-invalid-range")),
						Ok(None) if data.len() == next => break,
						_ => {
							if data.len() == next { data.truncate(before); }
							break;
						}
					}
				}
				if data.len() == next { continue; }
			} else if !status.is_server_error() {
				return Err(failure("media-invalid-range"));
			}
		}
		failures += 1;
		if failures > 2 { return Err(failure(reason)); }
		if data.len() == before { limit = limit.div_ceil(2).max(65536); }
	}
	Ok(data)
}

async fn serve_stream(request: Request<Vec<u8>>) -> Response<Vec<u8>> {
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

	let resolved = match resolve_stream(video_id, codec, false).await {
		Ok(item) => item,
		Err(reason) => return stream_failure(StatusCode::SERVICE_UNAVAILABLE, reason),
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

	if range_header.is_some() && computed_range.is_none() {
		let mut response = stream_failure(StatusCode::RANGE_NOT_SATISFIABLE, "media-invalid-range");
		if let Some(total) = resolved.content_length {
			response.headers_mut().insert("Content-Range", format!("bytes */{total}").parse().unwrap());
		}
		return response;
	}
	let response = fetch_media(&resolved, computed_range).await;
	if response.status() != StatusCode::FORBIDDEN { return response; }
	let Ok(fresh) = resolve_stream(video_id, codec, true).await else {
		return stream_failure(StatusCode::BAD_GATEWAY, "media-forbidden");
	};
	if fresh.itag != resolved.itag || fresh.content_length != resolved.content_length || fresh.mime != resolved.mime {
		return stream_failure(StatusCode::BAD_GATEWAY, "media-version-changed");
	}
	fetch_media(&fresh, computed_range).await
}

async fn fetch_media(resolved: &ResolvedStream, computed_range: Option<(u64, u64)>) -> Response<Vec<u8>> {
	if let (Some((start, end)), Some(total)) = (computed_range, resolved.content_length) {
		let bytes = match read_interval(resolved, start, end, total).await {
			Ok(bytes) => bytes,
			Err((status, reason)) => return stream_failure(status, reason),
		};
		let mut response = cors_response(StatusCode::PARTIAL_CONTENT, bytes);
		let Ok(mime) = HeaderValue::from_str(&resolved.mime) else {
			return stream_failure(StatusCode::BAD_GATEWAY, "media-invalid-type");
		};
		let headers = response.headers_mut();
		headers.insert("Content-Type", mime);
		headers.insert("Content-Range", format!("bytes {start}-{end}/{total}").parse().unwrap());
		headers.insert("Content-Length", HeaderValue::from(end - start + 1));
		return response;
	}
	let mut req = client().get(&resolved.url).header(USER_AGENT, resolved.user_agent);
	if let Some((start, end)) = computed_range {
		req = req.header(RANGE, format!("bytes={start}-{end}"));
	}
	let Ok(resp) = req.send().await else {
		return stream_failure(StatusCode::BAD_GATEWAY, "media-network-error");
	};

	let status = resp.status();
	if !status.is_success() && status != reqwest::StatusCode::PARTIAL_CONTENT {
		return stream_failure(
			StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY),
			"media-http-error",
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
		return stream_failure(StatusCode::BAD_GATEWAY, "media-read-error");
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
	}

	builder
		.body(bytes.to_vec())
		.unwrap_or_else(|_| cors_response(StatusCode::INTERNAL_SERVER_ERROR, Vec::new()))
}

#[cfg(test)]
mod tests {
	use super::*;

	fn interval_fixture(parts: Vec<(&'static str, &'static str, &'static str, &'static str)>) -> Response<Vec<u8>> {
		use std::io::{BufRead, BufReader, Write};
		use std::net::TcpListener;
		let listener = TcpListener::bind("127.0.0.1:0").unwrap();
		let stream = ResolvedStream {
			url: format!("http://{}/audio", listener.local_addr().unwrap()),
			itag: 251, mime: "audio/webm".into(), content_length: Some(20),
			user_agent: "Heard-test", expires_at: Instant::now(),
		};
		let server = std::thread::spawn(move || {
			for (expected, range, etag, body) in parts {
				let (mut socket, _) = listener.accept().unwrap();
				let lines = BufReader::new(&socket).lines().map(Result::unwrap).take_while(|line| !line.is_empty());
				assert!(lines.map(|s| s.to_ascii_lowercase()).any(|h| h == format!("range: bytes={expected}")));
				write!(socket, "HTTP/1.1 206 Partial Content\r\nConnection: close\r\nContent-Range: bytes {range}/20\r\nETag: \"{etag}\"\r\n\r\n{body}").unwrap();
			}
		});
		let result = tauri::async_runtime::block_on(fetch_media(&stream, Some((5, 10))));
		server.join().unwrap();
		result
	}

	#[test]
	fn resumes_clean_early_eof_at_the_first_missing_byte() {
		let response = interval_fixture(vec![("5-10", "5-10", "a", "ab"), ("7-10", "7-10", "a", "cdef")]);
		assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
		assert_eq!(response.headers()["content-range"], "bytes 5-10/20");
		assert_eq!(response.headers()["content-length"], "6");
		assert_eq!(response.body(), b"abcdef");
	}

	#[test]
	fn rejects_misaligned_oversized_and_changed_audio() {
		for parts in [
			vec![("5-10", "4-9", "a", "abcdef")],
			vec![("5-10", "5-10", "a", "abcdefg")],
			vec![("5-10", "5-10", "a", "ab"), ("7-10", "7-10", "b", "cdef")],
			vec![("5-10", "5-10", "a", ""); 3],
		] {
			let response = interval_fixture(parts);
			assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
			assert!(response.body().is_empty());
		}
	}

	#[test]
	fn resolution_and_media_failures_are_distinguishable_even_when_both_are_503() {
		assert_eq!(resolution_failure(3, 3), "upstream-session-required");
		assert_eq!(resolution_failure(3, 2), "resolution-unavailable");
		assert_eq!(resolution_failure(0, 0), "resolution-unavailable");
		for reason in [resolution_failure(3, 3), resolution_failure(3, 0), "media-http-error"] {
			let response = stream_failure(StatusCode::SERVICE_UNAVAILABLE, reason);
			assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
			assert_eq!(response.headers()["X-Heard-Stream-Error"], reason);
			assert!(response.headers()["Access-Control-Expose-Headers"].to_str().unwrap().contains("X-Heard-Stream-Error"));
			assert!(response.body().is_empty());
		}
	}

	#[test]
	fn range_caps_to_max_chunk() {
		assert_eq!(parse_range(Some("bytes=-512"), Some(5000)), Some((4488, 4999)));
		assert_eq!(parse_range(Some("bytes=0-"), Some(0)), None);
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
	#[ignore = "requer catálogo, CDN e FFmpeg; decodifica em memória, sem dispositivo de áudio"]
	fn complete_native_tracks() {
		use std::io::Write;
		use std::process::{Command, Stdio};
		tauri::async_runtime::block_on(async {
			let mut failures = Vec::new();
			for (id, seconds) in [("c-sSVY8axz8", 190.02), ("IoW1YoD1Jio", 243.69), ("0y4vSeEhEUI", 489.49)] {
				'codec: for codec in ["opus", "aac"] {
					let uri = format!("heardstream://localhost/{id}?codec={codec}");
					let mut data = Vec::new();
					let mut total = None;
					let mut count = 0;
					while Some(data.len()) != total {
						let start = data.len();
						let req = Request::get(&uri).header("Range", format!("bytes={start}-")).body(Vec::new()).unwrap();
						let res = handle_stream_request(req).await;
						if res.status() != StatusCode::PARTIAL_CONTENT || res.body().is_empty() {
							failures.push(format!("{id} {codec} @{start}: {} {:?}", res.status(), res.headers().get("x-heard-stream-error")));
							continue 'codec;
						}
						let range = res.headers()["content-range"].to_str().unwrap();
						let size = *total.get_or_insert_with(|| range.split_once('/').unwrap().1.parse::<usize>().unwrap());
						assert!(size <= 32 * 1024 * 1024 && start + res.body().len() <= size);
						assert_eq!(range, format!("bytes {start}-{}/{size}", start + res.body().len() - 1));
						data.extend_from_slice(res.body());
						count += 1;
						assert!(count <= 64);
					}
					let mut ffmpeg = Command::new("ffmpeg").args(["-v", "error", "-xerror", "-i", "pipe:0", "-map", "0:a:0", "-progress", "pipe:1", "-f", "null", "-"])
						.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
					ffmpeg.stdin.take().unwrap().write_all(&data).unwrap();
					let output = ffmpeg.wait_with_output().unwrap();
					assert!(output.status.success());
					let duration = String::from_utf8(output.stdout).unwrap().lines().rev()
						.find_map(|line| line.strip_prefix("out_time_us=")?.parse::<f64>().ok()).unwrap() / 1e6;
					println!("{id} {codec}: {count} ranges, {} bytes, {duration:.3}s", data.len());
					assert!((duration - seconds).abs() < 0.25);
				}
			}
			assert!(failures.is_empty(), "{failures:?}");
		});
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
