// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Node.js runtime factories for `@mailwoman/logger`.
 *
 *   Uses optional `pino` when installed, writing to stderr by default or a caller-provided
 *   destination stream such as `@mailwoman/logger/ink`.
 *   Falls back to {@link pinoLight} when `pino` isn't installed.
 */

import type { Writable } from "node:stream"

import {
	type BaseConsoleLogger,
	type CreateLoggerOptions,
	isLogLevel,
	type Level,
	pinoLight,
	type PinoLightLogger,
} from "#shared"

/**
 * Environment variable controlling default diagnostic verbosity under Node.
 *
 * @public
 */
export const MAILWOMAN_LOG_LEVEL_ENV = "MAILWOMAN_LOG_LEVEL"

/**
 * Read the active log level from `MAILWOMAN_LOG_LEVEL`, falling back to `fallback`.
 *
 * @public
 */
export function readLogLevel(fallback: Level = "warn"): Level {
	// oxlint-disable-next-line sister-software/no-process-globals -- leaf logger package cannot import @mailwoman/core/env
	const raw = process.env[MAILWOMAN_LOG_LEVEL_ENV]?.trim().toLowerCase()

	return isLogLevel(raw) ? raw : fallback
}

/**
 * Options for {@link createPinoLogger} under Node.js.
 *
 * @public
 */
export interface CreateNodeLoggerOptions extends CreateLoggerOptions {
	/**
	 * Custom writable destination stream (for example, `createInkLogStream(sink)`).
	 *
	 * Defaults to file descriptor 2 (stderr) so stdout remains safe for structured command output.
	 */
	stream?: Writable
}

/**
 * Create a synchronous stderr-backed logger respecting `MAILWOMAN_LOG_LEVEL`.
 *
 * @public
 */
export function createLogger(options: CreateLoggerOptions = {}): PinoLightLogger {
	return pinoLight({
		...options,
		level: options.level ?? readLogLevel("warn"),
	})
}

/**
 * Create a structured Pino logger when the optional `pino` peer dependency is installed,
 * falling back to {@link pinoLight} otherwise.
 *
 * Writes to stderr (`fd = 2`) by default unless `options.stream` supplies a destination stream.
 *
 * @public
 */
export async function createPinoLogger(
	options: CreateNodeLoggerOptions = {}
): Promise<BaseConsoleLogger & { level: string }> {
	const level = options.level ?? readLogLevel("info")

	try {
		const mod = await import("pino")
		const pinoFactory = mod.pino ?? mod.default
		const destination = options.stream ?? pinoFactory.destination(2)

		const instance = pinoFactory(
			{
				...(options.name ? { name: options.name } : {}),
				level,
			},
			destination
		)

		return {
			trace: instance.trace.bind(instance),
			debug: instance.debug.bind(instance),
			info: instance.info.bind(instance),
			warn: instance.warn.bind(instance),
			error: instance.error.bind(instance),
			fatal: instance.fatal.bind(instance),
			level: instance.level,
		}
	} catch {
		return pinoLight({
			...options,
			level,
		})
	}
}
