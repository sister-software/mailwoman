// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Atomic file writes, SHA-256 hex formatting, and deterministic path metadata fingerprinting.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;

use sha2::{Digest, Sha256};

/// Formats a finalized SHA-256 digest as 64 lowercase hex characters.
pub fn format_sha256(hasher: Sha256) -> String {
	hasher.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// Computes the lowercase hex SHA-256 digest of a slice of bytes.
pub fn sha256_hex(bytes: &[u8]) -> String {
	let mut hasher = Sha256::new();
	hasher.update(bytes);
	format_sha256(hasher)
}

/// Computes a deterministic SHA-256 digest over a domain tag followed by null-delimited parts.
pub fn digest_parts(domain: &str, parts: &[&str]) -> String {
	let mut hasher = Sha256::new();
	hasher.update(domain.as_bytes());
	for part in parts {
		hasher.update(b"\0");
		hasher.update(part.as_bytes());
	}
	format_sha256(hasher)
}

/// Writes `bytes` to a sibling temporary file in `path`'s parent directory and atomically renames it into place.
pub fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> io::Result<()> {
	let parent = path.parent().unwrap_or_else(|| Path::new("."));
	fs::create_dir_all(parent)?;
	let tmp = parent.join(format!(
		".{}.{}.tmp",
		path.file_name().and_then(|s| s.to_str()).unwrap_or("file"),
		std::process::id()
	));
	let mut file = File::create(&tmp)?;
	file.write_all(bytes)?;
	file.flush()?;
	drop(file);
	fs::rename(&tmp, path)
}

/// Feeds a file or directory's sorted relative paths, byte lengths, and modification timestamps into `hasher`.
pub fn update_path_fingerprint(hasher: &mut Sha256, label: &str, path: &Path) -> io::Result<()> {
	hasher.update(label.as_bytes());
	hasher.update(b":");
	if path.is_file() {
		let meta = fs::metadata(path)?;
		let mtime = meta
			.modified()
			.ok()
			.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
			.map_or(0, |d| d.as_secs());
		hasher.update(format!("file:{}:{mtime};", meta.len()).as_bytes());
	} else if path.is_dir() {
		let mut files: Vec<(String, u64, u64)> = Vec::new();
		collect_dir_fingerprints(path, path, &mut files)?;
		files.sort();
		for (rel, len, mtime) in files {
			hasher.update(format!("{rel}:{len}:{mtime};").as_bytes());
		}
	}
	Ok(())
}

fn collect_dir_fingerprints(root: &Path, dir: &Path, out: &mut Vec<(String, u64, u64)>) -> io::Result<()> {
	for entry in fs::read_dir(dir)? {
		let entry = entry?;
		let path = entry.path();
		if path.is_dir() {
			collect_dir_fingerprints(root, &path, out)?;
		} else if path.is_file() {
			let meta = entry.metadata()?;
			let mtime = meta
				.modified()
				.ok()
				.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
				.map_or(0, |d| d.as_secs());
			let rel = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().into_owned();
			out.push((rel, meta.len(), mtime));
		}
	}
	Ok(())
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn atomic_write_and_sha256_work_end_to_end() {
		let dir = tempfile::tempdir().unwrap();
		let path = dir.path().join("nested").join("out.txt");
		atomic_write_bytes(&path, b"hello").unwrap();
		assert_eq!(fs::read(&path).unwrap(), b"hello");
		assert_eq!(
			sha256_hex(b"hello"),
			"2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
		);
	}
}
