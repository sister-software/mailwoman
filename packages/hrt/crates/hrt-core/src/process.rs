// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Process telemetry helpers.

/// Returns the process peak resident set size (`VmHWM`) in KiB on Linux.
#[cfg(target_os = "linux")]
pub fn peak_rss_kib() -> Option<u64> {
	let status = std::fs::read_to_string("/proc/self/status").ok()?;
	for line in status.lines() {
		if let Some(rest) = line.strip_prefix("VmHWM:") {
			let value = rest.split_whitespace().next()?;
			return value.parse::<u64>().ok();
		}
	}
	None
}

#[cfg(not(target_os = "linux"))]
pub fn peak_rss_kib() -> Option<u64> {
	None
}
