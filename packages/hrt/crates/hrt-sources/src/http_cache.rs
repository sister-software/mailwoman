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

	let response = ureq::get(url).call().map_err(|err| {
		io::Error::other(format!("HTTP GET {url} failed: {err}"))
	})?;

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
