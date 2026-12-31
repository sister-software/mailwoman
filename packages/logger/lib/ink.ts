// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Ink-compatible log sink and Pino writable stream bridge.
 *
 *   Routes structured Pino JSON records (or direct logger calls) into a bounded
 *   subscriber store so an Ink TUI can render logs inside `<Static>` without
 *   interleaved stderr writes tearing cursor positioning.
 *   Kept self-contained so it can be extracted as a standalone package under `github.com/mailwoman/`.
 */

import { Writable } from "node:stream"

import { type BaseConsoleLogger, isLogLevel, type Level, LogLevels, LogLevelSeverity } from "#shared"

/**
 * One normalized log record delivered to an Ink log subscriber.
 */
export interface InkLogRecord {
	id: number
	time: number
	level: Level
	name?: string
	msg: string
	fields: Record<string, unknown>
}

/**
 * Listener invoked whenever a new {@link InkLogRecord} is appended to an {@link InkLogSink}.
 */
export type InkLogListener = (record: InkLogRecord) => void

/**
 * Bounded, observable log store that decouples structured logging from terminal stdout/stderr writes.
 */
export interface InkLogSink {
	push(record: Omit<InkLogRecord, "id">): InkLogRecord
	subscribe(listener: InkLogListener): () => void
	snapshot(): readonly InkLogRecord[]
	clear(): void
}

/**
 * Options for {@link createInkLogSink}.
 */
export interface InkLogSinkOptions {
	/**
	 * Maximum records retained in memory for late subscribers.
	 *
	 * @defaultValue `200`
	 */
	maxEntries?: number
}

const DEFAULT_MAX_INK_LOG_ENTRIES = 200

/**
 * Map Pino's numeric level value (`10..60`) or string level name to a {@link Level}.
 */
function normalizePinoLevel(raw: unknown): Level {
	if (isLogLevel(raw)) return raw

	if (typeof raw === "number") {
		if (raw >= LogLevelSeverity.fatal) return "fatal"

		if (raw >= LogLevelSeverity.error) return "error"

		if (raw >= LogLevelSeverity.warn) return "warn"

		if (raw >= LogLevelSeverity.info) return "info"

		if (raw >= LogLevelSeverity.debug) return "debug"

		return "trace"
	}

	return "info"
}

const RESERVED_PINO_KEYS = new Set(["level", "time", "pid", "hostname", "name", "msg"])

/**
 * Parse one newline-delimited JSON line emitted by Pino into a structured record.
 *
 * Returns `null` on blank lines.
 * Falls back to a plain `info` record when a non-JSON line reaches the stream.
 *
 * @public
 */
export function parsePinoLogLine(line: string): Omit<InkLogRecord, "id"> | null {
	const trimmed = line.trim()

	if (!trimmed) return null

	try {
		// oxlint-disable-next-line no-restricted-properties -- leaf package; @mailwoman/core depends on @mailwoman/logger
		const parsed: unknown = JSON.parse(trimmed)

		if (typeof parsed !== "object" || parsed == null || Array.isArray(parsed)) {
			return { time: Date.now(), level: "info", msg: trimmed, fields: {} }
		}

		const record = parsed as Record<string, unknown>
		const fields: Record<string, unknown> = {}

		for (const [key, value] of Object.entries(record)) {
			if (!RESERVED_PINO_KEYS.has(key)) {
				fields[key] = value
			}
		}

		return {
			time: typeof record["time"] === "number" ? record["time"] : Date.now(),
			level: normalizePinoLevel(record["level"]),
			...(typeof record["name"] === "string" ? { name: record["name"] } : {}),
			msg: typeof record["msg"] === "string" ? record["msg"] : "",
			fields,
		}
	} catch {
		return { time: Date.now(), level: "info", msg: trimmed, fields: {} }
	}
}

/**
 * Create a bounded, observable sink for rendering structured logs inside Ink.
 *
 * @public
 */
export function createInkLogSink(options: InkLogSinkOptions = {}): InkLogSink {
	const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_INK_LOG_ENTRIES)
	let nextID = 1
	let records: InkLogRecord[] = []
	const listeners = new Set<InkLogListener>()

	return {
		push(input) {
			const record: InkLogRecord = { ...input, id: nextID++ }

			records.push(record)

			if (records.length > maxEntries) {
				records = records.slice(records.length - maxEntries)
			}

			for (const listener of listeners) {
				listener(record)
			}

			return record
		},
		subscribe(listener) {
			listeners.add(listener)

			return () => {
				listeners.delete(listener)
			}
		},
		snapshot() {
			return [...records]
		},
		clear() {
			records = []
		},
	}
}

/**
 * Create a Node `Writable` destination stream for Pino that parses NDJSON records into `sink`.
 *
 * @public
 */
export function createInkLogStream(sink: InkLogSink): Writable {
	let remainder = ""

	const emitLine = (line: string) => {
		const record = parsePinoLogLine(line)

		if (record) {
			sink.push(record)
		}
	}

	return new Writable({
		write(chunk: Buffer | string, _encoding, callback) {
			const text = remainder + (typeof chunk === "string" ? chunk : chunk.toString("utf8"))
			let start = 0
			let newlineIndex = text.indexOf("\n", start)

			while (newlineIndex !== -1) {
				emitLine(text.slice(start, newlineIndex))
				start = newlineIndex + 1
				newlineIndex = text.indexOf("\n", start)
			}

			remainder = text.slice(start)
			callback()
		},
		final(callback) {
			if (remainder.length) {
				emitLine(remainder)
				remainder = ""
			}

			callback()
		},
	})
}

/**
 * Create a synchronous {@link BaseConsoleLogger} that pushes records directly into an {@link InkLogSink}.
 *
 * @public
 */
export function createInkLogger(sink: InkLogSink, options: { name?: string; level?: Level } = {}): BaseConsoleLogger {
	const minSeverity = LogLevelSeverity[options.level ?? "info"]
	const logger: Partial<BaseConsoleLogger> = {}

	for (const level of LogLevels) {
		if (LogLevelSeverity[level] < minSeverity) {
			logger[level] = () => {}

			continue
		}

		logger[level] = (...args: unknown[]) => {
			let fields: Record<string, unknown> = {}
			let parts = args

			if (typeof args[0] === "object" && args[0] != null && !(args[0] instanceof Error)) {
				fields = { ...(args[0] as Record<string, unknown>) }
				parts = args.slice(1)
			}

			const msg = parts
				.map((part) => (part instanceof Error ? part.message : typeof part === "string" ? part : String(part)))
				.join(" ")

			sink.push({
				time: Date.now(),
				level,
				...(options.name ? { name: options.name } : {}),
				msg,
				fields,
			})
		}
	}

	return logger as BaseConsoleLogger
}
