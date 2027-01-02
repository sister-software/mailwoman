// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Pure string formatting, escaping, byte-size, and duration helpers.
 */

const HTML_ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
}

const BYTES_PER_KIB = 1024
const MS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60

/**
 * Collapses every whitespace run to one space and trims.
 *
 * U+00A0 is whitespace to `\s`, so a no-break space collapses with the rest.
 */
export function normalizeWhitespace(text: string): string {
	return text.replaceAll(/\s+/gu, " ").trim()
}

/**
 * Removes trailing slashes without regex backtracking.
 */
export function withoutTrailingSlashes(text: string): string {
	let end = text.length

	while (end > 0 && text[end - 1] === "/") {
		end -= 1
	}

	return text.slice(0, end)
}

/**
 * Escapes HTML special characters so a markup sink renders `text` literally.
 */
export function escapeHTML(text: string): string {
	return text.replaceAll(/[&<>"']/gu, (character) => HTML_ESCAPES[character] ?? character)
}

/**
 * Formats a byte count using compact binary units (`B`, `KB`, `MB`).
 */
export function formatBytes(bytes: number): string {
	if (bytes < BYTES_PER_KIB) return `${bytes} B`

	if (bytes < BYTES_PER_KIB * BYTES_PER_KIB) return `${(bytes / BYTES_PER_KIB).toFixed(0)} KB`

	return `${(bytes / BYTES_PER_KIB / BYTES_PER_KIB).toFixed(1)} MB`
}

/**
 * Formats milliseconds as whole minutes and seconds (for example `123456` as `"2m 3s"`).
 */
export function formatDuration(ms: number): string {
	const totalSeconds = Math.round(ms / MS_PER_SECOND)
	const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE)
	const seconds = totalSeconds % SECONDS_PER_MINUTE

	return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`
}
