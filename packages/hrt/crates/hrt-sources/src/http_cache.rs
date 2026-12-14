// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Reusable anonymous HTTPS downloader with atomic local disk caching for public raster and index datasets.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// Downloads `url` into `dest` when `dest` does not already exist on disk.
///
/// Writes to a sibling temporary file first and atomically renames on completion so interrupted transfers never leave
/// partial GeoTIFFs or JSON manifests in the cache directory.
pub fn fetch_to_cache(url: &str, dest: &Path) -> io::Result<PathBuf> {
	if dest.is_file() {
		return Ok(dest.to_path_buf());
	}
	if let Some(parent) = dest.parent() {
		fs::create_dir_all(parent)?;
	}
	let tmp = dest.with_extension(format!(
		"{}.part-{}",
		dest.extension().and_then(|s| s.to_str()).unwrap_or("tmp"),
		std::process::id()
	));

	let response = ureq::get(url)
		.call()
		.map_err(|err| io::Error::other(format!("HTTP GET {url} failed: {err}")))?;

	let mut reader = response.into_body().into_reader();
	let result = (|| -> io::Result<()> {
		let mut out = File::create(&tmp)?;
		io::copy(&mut reader, &mut out)?;
		out.flush()?;
		Ok(())
	})();

	if let Err(err) = result {
		let _ = fs::remove_file(&tmp);
		return Err(err);
	}
	fs::rename(&tmp, dest)?;
	Ok(dest.to_path_buf())
}

/// Downloads `url` into `dest`, returning `Ok(None)` when the upstream server responds with HTTP 404 (for example,
/// open-ocean cells in Copernicus DEM GLO-30 or ESA WorldCover).
///
/// Writes a zero-byte sibling `.missing` marker on HTTP 404 so repeated runs skip known-absent ocean tiles without
/// extra network requests.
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

	let response = match ureq::get(url).call() {
		Ok(resp) => resp,
		Err(ureq::Error::StatusCode(404)) => {
			let _ = File::create(&missing);
			return Ok(None);
		}
		Err(err) => {
			return Err(io::Error::other(format!("HTTP GET {url} failed: {err}")));
		}
	};

	let tmp = dest.with_extension(format!(
		"{}.part-{}",
		dest.extension().and_then(|s| s.to_str()).unwrap_or("tmp"),
		std::process::id()
	));
	let mut reader = response.into_body().into_reader();
	let result = (|| -> io::Result<()> {
		let mut out = File::create(&tmp)?;
		io::copy(&mut reader, &mut out)?;
		out.flush()?;
		Ok(())
	})();

	if let Err(err) = result {
		let _ = fs::remove_file(&tmp);
		return Err(err);
	}
	fs::rename(&tmp, dest)?;
	Ok(Some(dest.to_path_buf()))
}
