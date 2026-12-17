// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Platform-neutral logging types, level ordering, stderr-safe console sink,
 *   and test/silent loggers shared across Node, browser, and Cloudflare Workers.
 */

/* oxlint-disable no-console -- this module implements the console fallback sink */

import type { BaseLogger as PinoBaseLogger, Level as PinoLevel, LogFn as PinoLogFn, Logger as PinoLogger } from "pino"

export type Logger = PinoLogger

export type Level = PinoLevel

export type LogFn = PinoLogFn

export type BaseLogger = Pick<PinoBaseLogger, Exclude<Level, "fatal">>

export type BaseConsoleLogger = Record<Level, LogFn>

export type IRuntimeLogger = BaseConsoleLogger

/**
 * Labels log levels in plain console output, keyed by level.
 */
export const LogLevelLabel = {
	info: "[INFO]",
	warn: "[WARN]",
	error: "[ERROR]",
	debug: "[DEBUG]",
	trace: "[TRACE]",
	fatal: "[FATAL]",
} as const satisfies Record<Level, string>

/**
 * Numeric severity matching Pino's level thresholds, so level filtering agrees
 * across Pino and the lightweight console fallback.
 */
export const LogLevelSeverity = {
	trace: 10,
	debug: 20,
	info: 30,
	warn: 40,
	error: 50,
	fatal: 60,
} as const satisfies Record<Level, number>

/**
 * All supported log levels in declaration order.
 */
export const LogLevels = Object.keys(LogLevelLabel) as Level[]

/**
 * Type guard verifying whether a raw string matches a valid {@link Level}.
 */
export function isLogLevel(value: unknown): value is Level {
	return typeof value === "string" && Object.hasOwn(LogLevelSeverity, value)
}

/**
 * Options accepted when constructing a lightweight console or Node logger.
 */
export interface CreateLoggerOptions {
	name?: string | null
	level?: Level
}

type LoggerFactory = (prefix?: string | null, ...args: string[]) => Logger

let cachedSink: Console | null = null

/**
 * Resolve the console sink lazily so importing this module triggers no I/O or global setup.
 *
 * Under Node, both stdout and stderr of the created `Console` point at `process.stderr`
 * so diagnostic messages never corrupt machine-readable stdout (such as `--json` output).
 * Browsers and Workers use their ambient `console`.
 */
function diagnosticsSink(): Console {
	if (cachedSink) return cachedSink

	// oxlint-disable-next-line sister-software/no-process-globals -- the stream object itself rather than configuration
	const stderr = globalThis.process?.stderr

	const ConsoleConstructor = (
		globalThis.console as {
			Console?: new (options: { stdout: NodeJS.WritableStream; stderr: NodeJS.WritableStream }) => Console
		}
	).Console

	cachedSink = stderr && ConsoleConstructor ? new ConsoleConstructor({ stdout: stderr, stderr }) : console

	return cachedSink
}

function sinkMethodFor(sink: Console, level: Level): (...args: unknown[]) => void {
	if (level === "info" || level === "warn" || level === "error" || level === "debug" || level === "trace") {
		const candidate = sink[level]

		if (typeof candidate === "function") return candidate as (...args: unknown[]) => void
	}

	return sink.log as (...args: unknown[]) => void
}

function emitToConsole(sink: Console, level: Level, head: string, callArgs: unknown[]): void {
	const method = sinkMethodFor(sink, level)

	if (callArgs.length && typeof callArgs[0] === "string") {
		method.call(sink, `${head} ${callArgs[0]}`, ...callArgs.slice(1))

		return
	}

	method.call(sink, head, ...callArgs)
}

/**
 * Create a prefixed console-backed logger writing to stderr under Node and to `console` elsewhere.
 */
export const createConsoleLogger: LoggerFactory = (prefix, ...args) => {
	const msgPrefix = prefix ? `(${prefix}):` : ":"
	const logger: Partial<Logger> = { msgPrefix }

	for (const level of LogLevels) {
		const label = LogLevelLabel[level]
		const head = [label, msgPrefix, ...args].join(" ")

		logger[level] = (...callArgs: unknown[]) => {
			emitToConsole(diagnosticsSink(), level, head, callArgs)
		}
	}

	return logger as Logger
}

/**
 * Lightweight logger returned by {@link pinoLight} with level metadata and child scoping.
 */
export interface PinoLightLogger extends BaseConsoleLogger {
	prefix(label: string): PinoLightLogger
	level: Level
}

/**
 * Create a lightweight logger matching the Pino level contract, filtering records below `options.level`.
 */
export function pinoLight(options: CreateLoggerOptions = {}): PinoLightLogger {
	const minSeverity = LogLevelSeverity[options.level ?? "info"]
	const base = createConsoleLogger(options.name ?? null)
	const filtered: Partial<BaseConsoleLogger> = {}

	for (const level of LogLevels) {
		filtered[level] = LogLevelSeverity[level] < minSeverity ? () => {} : base[level]
	}

	return {
		...(filtered as BaseConsoleLogger),
		level: options.level ?? "info",
		prefix: (label: string) => pinoLight({ ...options, name: label }),
	}
}

/**
 * A logger that discards every level, for commands or tests whose caller owns stdout.
 */
export function silentLogger(): BaseConsoleLogger {
	const logger: Partial<BaseConsoleLogger> = {}

	for (const level of LogLevels) {
		logger[level] = () => {}
	}

	return logger as BaseConsoleLogger
}

/**
 * One captured call recorded by {@link createCollectorLogger}.
 */
export interface CollectedLogEntry {
	level: Level
	args: unknown[]
}

/**
 * In-memory logger that appends each call to `entries` for assertions without touching stdio.
 *
 * @public
 */
export function createCollectorLogger(): { logger: BaseConsoleLogger; entries: CollectedLogEntry[] } {
	const entries: CollectedLogEntry[] = []
	const logger: Partial<BaseConsoleLogger> = {}

	for (const level of LogLevels) {
		logger[level] = (...args: unknown[]) => {
			entries.push({ level, args })
		}
	}

	return { logger: logger as BaseConsoleLogger, entries }
}

function createDefaultConsoleLogger(): BaseConsoleLogger {
	const logger: Partial<BaseConsoleLogger> = {}

	for (const level of LogLevels) {
		const label = LogLevelLabel[level]

		logger[level] = (...args: unknown[]) => {
			emitToConsole(diagnosticsSink(), level, `${label} :`, args)
		}
	}

	return logger as BaseConsoleLogger
}

const defaultLogger = createDefaultConsoleLogger()

/**
 * Shared console-backed logger with `.prefix(label)` for scoped diagnostics.
 *
 * Writes to stderr under Node and to the ambient console in browsers and Workers.
 */
export const ConsoleLogger: BaseConsoleLogger & { prefix: (label: string, ...args: string[]) => Logger } = {
	info: defaultLogger.info,
	warn: defaultLogger.warn,
	error: defaultLogger.error,
	debug: defaultLogger.debug,
	trace: defaultLogger.trace,
	fatal: defaultLogger.fatal,
	prefix: (label: string, ...args: string[]) => createConsoleLogger(label, ...args),
}

/**
 * Cast an object to a sorted list of non-empty string entries for log rendering.
 */
export function castToLoggableEntries<T extends Record<string, unknown>>(input: T): [keyof T, string][] {
	return Object.entries(input)
		.toSorted(([keyA], [keyB]) => keyA.localeCompare(keyB))
		.filter(([_key, value]) => Boolean(value) && typeof value === "string") as [keyof T, string][]
}

/**
 * Options for pretty-printing a logged object.
 */
export interface StringifyLoggedObjectOptions {
	description: string
	showValues?: boolean
}

/**
 * Format a flat configuration object for diagnostics, masking values unless `showValues` is true.
 */
export function stringifyLoggedObject(
	input: Record<string, unknown>,
	{ description, showValues }: StringifyLoggedObjectOptions
): string {
	const lines = castToLoggableEntries(input).map(([key, value]) => {
		const printedValue = showValues ? value : "*".repeat(value.length)

		return `${String(key)}: ${printedValue}`
	})

	return `${description}\n\n${lines.join("\n")}\n`
}
