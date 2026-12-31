// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Browser and Cloudflare Workers runtime factories for `@mailwoman/logger`.
 *
 *   Imports no Node built-ins and no Pino runtime so client and Worker bundles stay tiny.
 */

import { type CreateLoggerOptions, type Level, pinoLight, type PinoLightLogger } from "#shared"

/**
 * Environment variable controlling the Node log level threshold.
 *
 * Exported here for type and runtime parity with the Node entry point.
 * Browser and Worker runtimes do not read process environment variables.
 *
 * @public
 */
export const MAILWOMAN_LOG_LEVEL_ENV = "MAILWOMAN_LOG_LEVEL"

/**
 * Create a browser/workerd-safe logger with level filtering and `.prefix(label)` scoping.
 *
 * @public
 */
export function createLogger(options: CreateLoggerOptions = {}): PinoLightLogger {
	return pinoLight(options)
}

/**
 * Async factory mirroring the Node Pino API.
 *
 * In browser and Worker runtimes it resolves to {@link pinoLight}.
 *
 * @public
 */
export function createPinoLogger(options: CreateLoggerOptions = {}): Promise<PinoLightLogger> {
	return Promise.resolve(pinoLight(options))
}

/**
 * Read the active log level.
 *
 * Browser and Worker runtimes have no `MAILWOMAN_LOG_LEVEL` environment variable,
 * so this returns `fallback`.
 *
 * @public
 */
export function readLogLevel(fallback: Level = "warn"): Level {
	return fallback
}
