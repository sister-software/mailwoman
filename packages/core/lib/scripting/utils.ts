// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ConsoleLogger } from "@mailwoman/logger"
import { ResourceError } from "@mailwoman/sdk/errors/schema"
import { defaultRegistry } from "async-init"

/**
 * Print a message to stderr and exit non-zero.
 *
 * Typed `never`, so a caller gets definite-assignment narrowing after the call.
 */
export function failScript(message: string): never {
	process.stderr.write(`${message}\n`)

	process.exit(1)
}

/**
 * Logs an error that occurred while running a script.
 */
export function logScriptError(error: unknown): void {
	ConsoleLogger.error("An error occurred while running the script.")

	const normalizedError = error instanceof ResourceError ? error : ResourceError.wrap(error)

	ConsoleLogger.error(normalizedError)

	if (normalizedError.cause instanceof Error && normalizedError.cause.stack) {
		ConsoleLogger.error("Stack via cause:\n" + normalizedError.cause.stack)
	} else if (normalizedError.stack) {
		ConsoleLogger.error("Stack:\n" + normalizedError.stack)
	}
}

/**
 * A script callback function to invoke.
 *
 * @internal
 */
export type ScriptCallback = (...args: unknown[]) => unknown | Promise<unknown>

/**
 * Cleans up services and exits the script.
 *
 * @param exitCode - Explicit exit code.
 * When omitted, the `process.exitCode` the script set stands, or `0` when it set none.
 * @internal
 */
export function postScriptCleanup(signal: NodeJS.Signals = "SIGTERM", exitCode?: number): Promise<void> {
	ConsoleLogger.debug(`\n[${signal}] Shutting down...`)

	const timeout = setTimeout(() => {
		ConsoleLogger.error("Script did not exit in a timely manner.")

		process.exit(1)
	}, 15_000)

	return defaultRegistry
		.dispose()
		.catch(logScriptError)
		.finally(() => {
			clearTimeout(timeout)
			process.exit(exitCode ?? process.exitCode ?? 0)
		})
}

/**
 * Runs a script callback and handles cleanup.
 *
 * A callback that throws exits 1.
 * A clean return exits with `process.exitCode`, or `0` when the script set none.
 *
 * @internal
 */
export function runScript(scriptCallback: ScriptCallback): Promise<void> {
	process.on("SIGINT", postScriptCleanup)
	process.on("SIGTERM", postScriptCleanup)

	return Promise.resolve()
		.then(() => scriptCallback())
		.then(
			() => postScriptCleanup(),
			(error) => {
				logScriptError(error)

				return postScriptCleanup("SIGTERM", 1)
			}
		)
		.catch(() => postScriptCleanup("SIGTERM", 1))
}

/**
 * The one blessed way to build a child-process environment: the current environment with explicit overrides.
 *
 * Everything outside `core/env` + this module is forbidden from touching `process.env` directly
 * (enforced by `scripts/lint-raw-env-argv.ts`) — read config through `$public`/`$private`.
 */
export function childEnv(overrides: Record<string, string | null | undefined> = {}): NodeJS.ProcessEnv {
	// oxlint-disable-next-line sister-software/no-process-globals -- this function is the blessed child-process environment boundary
	const retainedEnvironment = Object.entries(process.env).filter(
		([key]) => !Object.hasOwn(overrides, key) || overrides[key] != null
	)

	const explicitOverrides = Object.entries(overrides).filter((entry): entry is [string, string] => entry[1] != null)

	return Object.fromEntries([...retainedEnvironment, ...explicitOverrides])
}
