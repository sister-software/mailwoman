// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Reusable anonymous HTTPS downloader with atomic local disk caching for public raster and index datasets.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::Duration;

const MAX_FETCH_ATTEMPTS: usize = 4;

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn unique_part_path(dest: &Path) -> PathBuf {
	let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
	dest.with_extension(format!(
		"{}.part-{}-{seq}",
		dest.extension().and_then(|s| s.to_str()).unwrap_or("tmp"),
		std::process::id(),
	))
}

fn is_retryable_ureq_error(err: &ureq::Error) -> bool {
	match err {
		ureq::Error::StatusCode(code) => *code == 429 || *code >= 500,
		_ => true,
	}
}

fn backoff_duration(attempt: usize) -> Duration {
	match attempt {
		0 => Duration::from_millis(250),
		1 => Duration::from_secs(1),
		_ => Duration::from_secs(3),
	}
}

fn download_with_retries(url: &str, dest: &Path, optional: bool) -> io::Result<Option<PathBuf>> {
	let mut last_err: Option<io::Error> = None;
	for attempt in 0..MAX_FETCH_ATTEMPTS {
		let response = match ureq::get(url).call() {
			Ok(resp) => resp,
			Err(ureq::Error::StatusCode(404)) if optional => {
				let missing = PathBuf::from(format!("{}.missing", dest.display()));
				let _ = File::create(&missing);
				return Ok(None);
			}
			Err(err) => {
				let retryable = is_retryable_ureq_error(&err);
				last_err = Some(io::Error::other(format!("HTTP GET {url} failed: {err}")));
				if retryable && attempt + 1 < MAX_FETCH_ATTEMPTS {
					thread::sleep(backoff_duration(attempt));
					continue;
				}
				break;
			}
		};

		let tmp = unique_part_path(dest);
		let mut reader = response.into_body().into_reader();
		let copy_result = (|| -> io::Result<()> {
			let mut out = File::create(&tmp)?;
			io::copy(&mut reader, &mut out)?;
			out.flush()?;
			Ok(())
		})();

		match copy_result {
			Ok(()) => {
				fs::rename(&tmp, dest)?;
				return Ok(Some(dest.to_path_buf()));
			}
			Err(err) => {
				let _ = fs::remove_file(&tmp);
				last_err = Some(err);
				if attempt + 1 < MAX_FETCH_ATTEMPTS {
					thread::sleep(backoff_duration(attempt));
					continue;
				}
				break;
			}
		}
	}
	Err(last_err.unwrap_or_else(|| io::Error::other(format!("HTTP GET {url} failed"))))
}

/// Downloads `url` into `dest` when `dest` does not already exist on disk.
///
/// Writes to a sibling temporary file first and atomically renames on completion so interrupted transfers never leave
/// partial GeoTIFFs or JSON manifests in the cache directory. Retries transient network and `429`/`5xx` failures with
/// bounded exponential backoff.
pub fn fetch_to_cache(url: &str, dest: &Path) -> io::Result<PathBuf> {
	if dest.is_file() {
		return Ok(dest.to_path_buf());
	}
	if let Some(parent) = dest.parent() {
		fs::create_dir_all(parent)?;
	}
	download_with_retries(url, dest, false)?
		.ok_or_else(|| io::Error::other(format!("HTTP GET {url} returned no content")))
}

/// Downloads `url` into `dest`, returning `Ok(None)` when the upstream server responds with HTTP 404 (for example,
/// open-ocean cells in Copernicus DEM GLO-30 or ESA WorldCover).
///
/// Writes a zero-byte sibling `.missing` marker on HTTP 404 so repeated runs skip known-absent ocean tiles without
/// extra network requests. Retries transient network and `429`/`5xx` failures with bounded exponential backoff.
pub fn fetch_optional_to_cache(url: &str, dest: &Path) -> io::Result<Option<PathBuf>> {
	if dest.is_file() {
		return Ok(Some(dest.to_path_buf()));
	}
	let missing = PathBuf::from(format!("{}.missing", dest.display()));
	if missing.is_file() {
		return Ok(None);
	}
	if let Some(parent) = dest.parent() {
		fs::create_dir_all(parent)?;
	}
	download_with_retries(url, dest, true)
}

/// Fetches inclusive byte range `[start, end_inclusive]` from `url` using an HTTP `Range` request, retrying transient
/// network and `429`/`5xx` errors with bounded exponential backoff.
pub fn fetch_range_bytes(url: &str, start: u64, end_inclusive: u64) -> io::Result<Vec<u8>> {
	if end_inclusive < start {
		return Ok(Vec::new());
	}
	let range_header = format!("bytes={start}-{end_inclusive}");
	let expected = (end_inclusive - start + 1) as usize;
	let mut last_err: Option<io::Error> = None;

	for attempt in 0..MAX_FETCH_ATTEMPTS {
		let response = match ureq::get(url).header("Range", &range_header).call() {
			Ok(resp) => resp,
			Err(err) => {
				let retryable = is_retryable_ureq_error(&err);
				last_err = Some(io::Error::other(format!(
					"HTTP Range GET {url} ({range_header}) failed: {err}"
				)));
				if retryable && attempt + 1 < MAX_FETCH_ATTEMPTS {
					thread::sleep(backoff_duration(attempt));
					continue;
				}
				break;
			}
		};

		let status = response.status().as_u16();
		let mut buf = Vec::with_capacity(expected.min(64 << 20));
		match response.into_body().into_reader().read_to_end(&mut buf) {
			Ok(_) => {
				if status == 200 {
					let s = (start as usize).min(buf.len());
					let e = ((end_inclusive as usize).saturating_add(1)).min(buf.len());
					return Ok(buf[s..e].to_vec());
				}
				return Ok(buf);
			}
			Err(err) => {
				last_err = Some(err);
				if attempt + 1 < MAX_FETCH_ATTEMPTS {
					thread::sleep(backoff_duration(attempt));
					continue;
				}
				break;
			}
		}
	}

	Err(last_err.unwrap_or_else(|| io::Error::other(format!("HTTP Range GET {url} ({range_header}) failed"))))
}
