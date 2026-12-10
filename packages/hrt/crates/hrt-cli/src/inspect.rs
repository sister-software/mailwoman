// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Header-only PMTiles archive inspection and pre-upload validation (`hrt inspect`).
//!
//! Reads only the 127-byte PMTiles v3 header and JSON metadata slice via positional I/O so validation runs in
//! milliseconds even on multi-hundred-gigabyte planet archives.

use std::path::Path;
use std::process::ExitCode;

use hrt_pmtiles::Reader;

/// Parsed vector layer identifiers from a PMTiles JSON metadata object.
fn extract_vector_layer_ids(metadata_json: &str) -> Vec<String> {
	let mut ids = Vec::new();
	let Some(start) = metadata_json.find("\"vector_layers\"") else {
		return ids;
	};
	let rest = &metadata_json[start..];
	let mut cursor = rest;
	while let Some(pos) = cursor.find("\"id\"") {
		cursor = &cursor[pos + 4..];
		let trimmed = cursor.trim_start();
		let Some(after_colon) = trimmed.strip_prefix(':') else {
			continue;
		};
		let after_ws = after_colon.trim_start();
		let Some(after_quote) = after_ws.strip_prefix('"') else {
			continue;
		};
		if let Some(end_quote) = after_quote.find('"') {
			let layer_id = &after_quote[..end_quote];
			if !layer_id.is_empty() && !ids.iter().any(|existing| existing == layer_id) {
				ids.push(layer_id.to_owned());
			}
			cursor = &after_quote[end_quote + 1..];
		} else {
			break;
		}
	}
	ids
}

/// Runs `hrt inspect <archive.pmtiles> [min-tiles=<n>] [min-bytes=<n>] [require-layer=<name>[,...]]`.
pub fn run(args: &[String]) -> ExitCode {
	let Some(path_arg) = args.first() else {
		eprintln!("inspect requires <archive.pmtiles>");
		return ExitCode::from(2);
	};
	let mut min_tiles: u64 = 1;
	let mut min_bytes: u64 = 128;
	let mut required_layers: Vec<String> = Vec::new();

	for option in &args[1..] {
		if let Some(text) = option.strip_prefix("min-tiles=") {
			match text.parse::<u64>() {
				Ok(n) => min_tiles = n,
				Err(_) => {
					eprintln!("min-tiles must be a non-negative integer, but was {text}");
					return ExitCode::from(2);
				}
			}
		} else if let Some(text) = option.strip_prefix("min-bytes=") {
			match text.parse::<u64>() {
				Ok(n) => min_bytes = n,
				Err(_) => {
					eprintln!("min-bytes must be a non-negative integer, but was {text}");
					return ExitCode::from(2);
				}
			}
		} else if let Some(names) = option.strip_prefix("require-layer=") {
			required_layers.extend(names.split(',').filter(|s| !s.is_empty()).map(str::to_owned));
		} else {
			eprintln!("inspect takes min-tiles=<n>, min-bytes=<n>, and require-layer=<name>[,...], but got {option}");
			return ExitCode::from(2);
		}
	}

	let path = Path::new(path_arg);
	let file_bytes = match std::fs::metadata(path) {
		Ok(meta) => meta.len(),
		Err(error) => {
			eprintln!("inspect failed: could not stat {}: {error}", path.display());
			return ExitCode::FAILURE;
		}
	};
	let reader = match Reader::open(path) {
		Ok(reader) => reader,
		Err(error) => {
			eprintln!("inspect failed: could not open {}: {error}", path.display());
			return ExitCode::FAILURE;
		}
	};
	let metadata_bytes = match reader.metadata() {
		Ok(bytes) => bytes,
		Err(error) => {
			eprintln!(
				"inspect failed: could not read metadata from {}: {error}",
				path.display()
			);
			return ExitCode::FAILURE;
		}
	};
	let metadata_text = String::from_utf8_lossy(&metadata_bytes);
	let layers = extract_vector_layer_ids(&metadata_text);
	let h = &reader.header;

	println!(
		"archive={} bytes={} tiles={} entries={} contents={} zooms={}..={} type={:?} layers={}",
		path.display(),
		file_bytes,
		h.addressed_tiles,
		h.tile_entries,
		h.tile_contents,
		h.min_zoom,
		h.max_zoom,
		h.tile_type,
		if layers.is_empty() {
			"(none)".to_owned()
		} else {
			layers.join(",")
		}
	);

	let mut failures = Vec::new();
	if file_bytes < min_bytes {
		failures.push(format!("archive size {file_bytes} B is below min-bytes={min_bytes}"));
	}
	if h.addressed_tiles < min_tiles {
		failures.push(format!(
			"addressed_tiles {} is below min-tiles={min_tiles}",
			h.addressed_tiles
		));
	}
	for required in &required_layers {
		if !layers.iter().any(|found| found == required) {
			failures.push(format!("missing required layer {required}"));
		}
	}

	if failures.is_empty() {
		ExitCode::SUCCESS
	} else {
		for failure in failures {
			eprintln!("inspect validation failed: {failure}");
		}
		ExitCode::FAILURE
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use hrt_pmtiles::{tile_id, Writer, WriterOptions};

	#[test]
	fn extract_vector_layer_ids_reads_all_ids() {
		let json = r#"{"vector_layers":[{"id":"roads","fields":{}},{"id":"buildings","fields":{}}]}"#;
		assert_eq!(extract_vector_layer_ids(json), vec!["roads", "buildings"]);
	}

	#[test]
	fn inspect_validates_tiles_bytes_and_layers() {
		let dir = tempfile::tempdir().unwrap();
		let path = dir.path().join("sample.pmtiles");
		let mut writer = Writer::new(WriterOptions::default(), tempfile::tempfile().unwrap());
		writer.add_tile(tile_id(0, 0, 0), b"tile-bytes").unwrap();
		let mut out = std::fs::File::create(&path).unwrap();
		let meta = br#"{"vector_layers":[{"id":"roads"},{"id":"buildings"}]}"#;
		writer.finish(meta, &mut out).unwrap();

		let ok_args = vec![
			path.display().to_string(),
			"min-tiles=1".into(),
			"require-layer=roads,buildings".into(),
		];
		assert_eq!(run(&ok_args), ExitCode::SUCCESS);

		let bad_layer = vec![path.display().to_string(), "require-layer=roads,places".into()];
		assert_eq!(run(&bad_layer), ExitCode::FAILURE);

		let too_few = vec![path.display().to_string(), "min-tiles=2".into()];
		assert_eq!(run(&too_few), ExitCode::FAILURE);
	}
}
