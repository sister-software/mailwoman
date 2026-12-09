// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Parameter sweep runner (`hrt titrate`) for locking thread count, sort-chunk size, and gzip compression level on a
//! regional OpenStreetMap extract.
//!
//! Each configuration point runs in an isolated child process invoking `hrt basemap-test` so rayon thread-pool sizing
//! and Linux `VmHWM` peak resident memory measurements stay independent across runs.

use std::io;
use std::path::Path;
use std::process::{Command, ExitCode};
use std::time::Instant;

/// Parsed configuration for a `hrt titrate` sweep.
#[derive(Debug, PartialEq, Eq)]
struct TitrateConfig {
	input: String,
	threads: Vec<usize>,
	chunk_mbs: Vec<usize>,
	gzip_levels: Vec<u32>,
	repeat: usize,
	passthrough: Vec<String>,
}

/// Measured result of one isolated `basemap-test` child run.
#[derive(Debug, Clone, PartialEq)]
struct RunMeasurement {
	threads: usize,
	chunk_mb: usize,
	gzip_level: u32,
	run_index: usize,
	wall_seconds: f64,
	peak_rss_kib: Option<u64>,
	tiles: Option<u64>,
	records: Option<u64>,
	archive_bytes: u64,
}

/// Parses a comma-separated list of positive integers.
fn parse_positive_list(text: &str, name: &str) -> Result<Vec<usize>, String> {
	let mut values = Vec::new();
	for part in text.split(',') {
		let parsed = part
			.parse::<usize>()
			.map_err(|_| format!("{name} entries must be positive integers, but got {part}"))?;
		if parsed == 0 {
			return Err(format!("{name} entries must be >= 1, but got {part}"));
		}
		values.push(parsed);
	}
	if values.is_empty() {
		return Err(format!("{name} requires at least one value"));
	}
	Ok(values)
}

/// Parses a comma-separated list of gzip compression levels (`0` through `9`).
fn parse_gzip_list(text: &str) -> Result<Vec<u32>, String> {
	let mut values = Vec::new();
	for part in text.split(',') {
		let parsed = part
			.parse::<u32>()
			.map_err(|_| format!("gzip-level entries must be integers 0 to 9, but got {part}"))?;
		if parsed > 9 {
			return Err(format!("gzip-level entries must be 0 to 9, but got {part}"));
		}
		values.push(parsed);
	}
	if values.is_empty() {
		return Err("gzip-level requires at least one value".to_owned());
	}
	Ok(values)
}

fn parse_config(args: &[String]) -> Result<TitrateConfig, String> {
	let Some(input) = args.first() else {
		return Err("titrate requires <input.osm.pbf>".to_owned());
	};
	let mut threads = vec![4, 8, 16];
	let mut chunk_mbs = vec![64];
	let mut gzip_levels = vec![6];
	let mut repeat = 1usize;
	let mut passthrough = Vec::new();
	let mut has_layer = false;

	for option in &args[1..] {
		if let Some(text) = option.strip_prefix("threads=") {
			threads = parse_positive_list(text, "threads")?;
		} else if let Some(text) = option.strip_prefix("chunk-mb=") {
			chunk_mbs = parse_positive_list(text, "chunk-mb")?;
		} else if let Some(text) = option.strip_prefix("gzip-level=") {
			gzip_levels = parse_gzip_list(text)?;
		} else if let Some(text) = option.strip_prefix("repeat=") {
			repeat = text
				.parse::<usize>()
				.ok()
				.filter(|&n| n >= 1)
				.ok_or_else(|| format!("repeat must be an integer >= 1, but was {text}"))?;
		} else {
			if option.starts_with("layer=") {
				has_layer = true;
			}
			passthrough.push(option.clone());
		}
	}

	if !has_layer {
		passthrough.push("layer=roads,places,pois,landuse,infrastructure,boundaries".to_owned());
	}

	Ok(TitrateConfig {
		input: input.clone(),
		threads,
		chunk_mbs,
		gzip_levels,
		repeat,
		passthrough,
	})
}

/// Extracts `(records, tiles, peak_rss_kib)` from `basemap-test` stderr output.
fn parse_stderr_metrics(stderr: &str) -> (Option<u64>, Option<u64>, Option<u64>) {
	let mut records = None;
	let mut tiles = None;
	let mut peak_rss_kib = None;
	for line in stderr.lines() {
		let trimmed = line.trim();
		if let Some(rest) = trimmed.strip_prefix("sorted ") {
			let mut parts = rest.split_whitespace();
			let parsed_records = parts.next().and_then(|v| v.parse::<u64>().ok());
			let label_records = parts.next();
			let into = parts.next();
			let parsed_tiles = parts.next().and_then(|v| v.parse::<u64>().ok());
			let label_tiles = parts.next();
			if label_records == Some("records") && into == Some("into") && label_tiles == Some("tiles") {
				records = parsed_records;
				tiles = parsed_tiles;
			}
		} else if let Some(rest) = trimmed.strip_prefix("peak rss: ") {
			let mut parts = rest.split_whitespace();
			let parsed_kib = parts.next().and_then(|v| v.parse::<u64>().ok());
			let unit = parts.next();
			if unit == Some("KiB") {
				peak_rss_kib = parsed_kib;
			}
		}
	}
	(records, tiles, peak_rss_kib)
}

/// Formats a Markdown summary table for completed titration runs.
fn format_table(rows: &[RunMeasurement]) -> String {
	let mut out = String::new();
	out.push_str(
		"| Threads | Chunk (MiB) | Gzip | Run | Wall (s) | Peak RSS (MiB) | Tiles | Records | Archive (MiB) |\n",
	);
	out.push_str(
		"| ------: | ----------: | ---: | --: | -------: | -------------: | ----: | ------: | ------------: |\n",
	);
	for row in rows {
		let rss = row
			.peak_rss_kib
			.map(|kib| format!("{:.1}", kib as f64 / 1024.0))
			.unwrap_or_else(|| "n/a".to_owned());
		let tiles = row.tiles.map(|n| n.to_string()).unwrap_or_else(|| "n/a".to_owned());
		let records = row.records.map(|n| n.to_string()).unwrap_or_else(|| "n/a".to_owned());
		let archive_mib = row.archive_bytes as f64 / (1024.0 * 1024.0);
		out.push_str(&format!(
			"| {} | {} | {} | {} | {:.2} | {} | {} | {} | {:.2} |\n",
			row.threads,
			row.chunk_mb,
			row.gzip_level,
			row.run_index,
			row.wall_seconds,
			rss,
			tiles,
			records,
			archive_mib
		));
	}
	out
}

fn run_point(
	exe: &Path,
	config: &TitrateConfig,
	temp_dir: &Path,
	threads: usize,
	chunk_mb: usize,
	gzip_level: u32,
	run_index: usize,
) -> io::Result<RunMeasurement> {
	let out_path = temp_dir.join(format!(
		"titrate-t{threads}-c{chunk_mb}-g{gzip_level}-r{run_index}.pmtiles"
	));
	let started = Instant::now();
	let mut cmd = Command::new(exe);
	cmd.env("RAYON_NUM_THREADS", threads.to_string())
		.arg("basemap-test")
		.arg(&config.input)
		.arg(&out_path)
		.arg(format!("chunk-mb={chunk_mb}"))
		.arg(format!("gzip-level={gzip_level}"))
		.args(&config.passthrough);

	let output = cmd.output()?;
	let wall_seconds = started.elapsed().as_secs_f64();
	let stderr = String::from_utf8_lossy(&output.stderr);
	if !output.status.success() {
		return Err(io::Error::other(format!(
			"basemap-test failed (threads={threads}, chunk-mb={chunk_mb}, gzip-level={gzip_level}):\n{stderr}"
		)));
	}
	let archive_bytes = std::fs::metadata(&out_path)?.len();
	let _ = std::fs::remove_file(&out_path);
	let (records, tiles, peak_rss_kib) = parse_stderr_metrics(&stderr);

	Ok(RunMeasurement {
		threads,
		chunk_mb,
		gzip_level,
		run_index,
		wall_seconds,
		peak_rss_kib,
		tiles,
		records,
		archive_bytes,
	})
}

/// Runs `hrt titrate <input.osm.pbf> [threads=...] [chunk-mb=...] [gzip-level=...] [repeat=...] [basemap-test args...]`.
pub fn run(args: &[String]) -> ExitCode {
	let config = match parse_config(args) {
		Ok(config) => config,
		Err(message) => {
			eprintln!("titrate: {message}");
			return ExitCode::from(2);
		}
	};
	let exe = match std::env::current_exe() {
		Ok(path) => path,
		Err(error) => {
			eprintln!("titrate: could not locate hrt executable: {error}");
			return ExitCode::FAILURE;
		}
	};
	let temp_dir = match tempfile::tempdir() {
		Ok(dir) => dir,
		Err(error) => {
			eprintln!("titrate: could not create scratch directory: {error}");
			return ExitCode::FAILURE;
		}
	};

	let total = config.threads.len() * config.chunk_mbs.len() * config.gzip_levels.len() * config.repeat;
	eprintln!(
		"titrating {} across {} configurations (threads={:?}, chunk-mb={:?}, gzip-level={:?}, repeat={})",
		config.input, total, config.threads, config.chunk_mbs, config.gzip_levels, config.repeat
	);

	let mut results = Vec::with_capacity(total);
	let mut completed = 0usize;
	for &threads in &config.threads {
		for &chunk_mb in &config.chunk_mbs {
			for &gzip_level in &config.gzip_levels {
				for run_index in 1..=config.repeat {
					completed += 1;
					eprintln!(
						"[{completed}/{total}] threads={threads} chunk-mb={chunk_mb} gzip-level={gzip_level} run={run_index}"
					);
					match run_point(&exe, &config, temp_dir.path(), threads, chunk_mb, gzip_level, run_index) {
						Ok(row) => {
							eprintln!(
								"  -> {:.2} s, peak rss {} MiB, {} tiles, {:.2} MiB archive",
								row.wall_seconds,
								row.peak_rss_kib
									.map(|kib| format!("{:.1}", kib as f64 / 1024.0))
									.unwrap_or_else(|| "n/a".to_owned()),
								row.tiles.unwrap_or(0),
								row.archive_bytes as f64 / (1024.0 * 1024.0)
							);
							results.push(row);
						}
						Err(error) => {
							eprintln!("titrate failed: {error}");
							return ExitCode::FAILURE;
						}
					}
				}
			}
		}
	}

	print!("{}", format_table(&results));
	ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn parse_config_handles_defaults_and_passthrough() {
		let args: Vec<String> = vec![
			"region.osm.pbf".into(),
			"borders=borders.json".into(),
			"threads=2,4".into(),
			"chunk-mb=32,64".into(),
			"gzip-level=1,6".into(),
			"repeat=2".into(),
		];
		let config = parse_config(&args).unwrap();
		assert_eq!(config.input, "region.osm.pbf");
		assert_eq!(config.threads, vec![2, 4]);
		assert_eq!(config.chunk_mbs, vec![32, 64]);
		assert_eq!(config.gzip_levels, vec![1, 6]);
		assert_eq!(config.repeat, 2);
		assert_eq!(
			config.passthrough,
			vec![
				"borders=borders.json",
				"layer=roads,places,pois,landuse,infrastructure,boundaries"
			]
		);
	}

	#[test]
	fn parse_config_rejects_out_of_range_gzip_level() {
		let args: Vec<String> = vec!["region.osm.pbf".into(), "gzip-level=10".into()];
		assert!(parse_config(&args).is_err());
	}

	#[test]
	fn parse_stderr_metrics_extracts_counts_and_peak_rss() {
		let stderr = "\
progress z14 written: 120 tiles in 1 s
render: RenderCounts { features: 10 }
sorted 47721 records into 493 tiles
archive: ArchiveSummary { tiles: 493 }
peak rss: 524288 KiB
built out.pmtiles in 1.25s
";
		assert_eq!(parse_stderr_metrics(stderr), (Some(47_721), Some(493), Some(524_288)));
	}

	#[test]
	fn format_table_renders_markdown_rows() {
		let table = format_table(&[RunMeasurement {
			threads: 8,
			chunk_mb: 64,
			gzip_level: 6,
			run_index: 1,
			wall_seconds: 12.34,
			peak_rss_kib: Some(1_048_576),
			tiles: Some(12_345),
			records: Some(678_900),
			archive_bytes: 10 * 1024 * 1024,
		}]);
		assert!(table.contains("| 8 | 64 | 6 | 1 | 12.34 | 1024.0 | 12345 | 678900 | 10.00 |"));
	}
}
