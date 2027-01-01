// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared flag parser and operation runner for `mwops`.
 *
 * This runner omits registry imports so `release clean` runs before `yarn install`.
 */

import type { Operation, OperationContext } from "@mailwoman/platform-node/scripting"
import { parseArguments, type ParseArgsOptionsConfig } from "@mailwoman/platform-node/scripting/arguments"
import { prettyJSON, stringifyJSON } from "@mailwoman/sdk/values/json"

/**
 * The flags every operation and health command accepts.
 */
export const COMMON_OPTIONS = {
	json: { type: "boolean" },
	"dry-run": { type: "boolean" },
} as const satisfies ParseArgsOptionsConfig

/**
 * Parsed flag values, keyed by long name.
 */
export type ParsedFlags = Record<string, string | boolean | undefined>

/**
 * Minimal output stream interface shared by `cli.ts` and `dispatch.ts`.
 */
export interface OperationIO {
	stdout: (text: string) => void
	stderr: (text: string) => void
}

/**
 * Parse `args` against the declared `options` with `parseArgs` from `node:util`.
 *
 * An undeclared flag, or a string flag without its value, throws.
 * A boolean flag is turned off with its `--no-` form.
 * Arguments that are not flags come back in `rest`, in order.
 */
export function parseFlags(
	args: readonly string[],
	options: ParseArgsOptionsConfig
): { options: ParsedFlags; rest: string[] } {
	const { values, positionals } = parseArguments({
		args: [...args],
		options,
		strict: true,
		allowPositionals: true,
		allowNegative: true,
	})

	return { options: { ...values } as ParsedFlags, rest: positionals }
}

/**
 * Parse flags, validate input, run one already-resolved operation, and write its output.
 */
export async function runResolvedOperation<
	TContext extends OperationContext,
	TInput = unknown,
	TOutput = unknown,
>(options: {
	verb: string
	operation: Operation<string, TContext, TInput, TOutput>
	flags: readonly string[]
	io: OperationIO
	buildContext: (base: OperationContext) => TContext
	exitCode?: (output: TOutput) => number
}): Promise<number> {
	const { verb, operation, flags, io, buildContext, exitCode } = options

	let parsedFlagsValues: ParsedFlags

	try {
		const parsedFlags = parseFlags(flags, { ...operation.options, ...COMMON_OPTIONS })

		if (parsedFlags.rest.length) {
			throw new Error(`unexpected argument ${stringifyJSON(parsedFlags.rest[0])}`)
		}

		parsedFlagsValues = parsedFlags.options
	} catch (error) {
		io.stderr(`mwops ${verb} ${operation.id}: ${error instanceof Error ? error.message : String(error)}\n`)

		return 2
	}

	const json = parsedFlagsValues.json === true

	const context = buildContext({
		dryRun: parsedFlagsValues["dry-run"] === true,
		log: json ? () => {} : (line) => io.stderr(`${line}\n`),
	})

	const { json: _json, "dry-run": _dryRun, ...input } = parsedFlagsValues
	const parsed = operation.inputSchema.safeParse(input)

	if (!parsed.success) {
		io.stderr(`mwops ${verb} ${operation.id}: invalid input — ${parsed.error.message}\n`)

		return 2
	}

	const output = await operation.run(parsed.data, context)

	const renderedOutput = json
		? prettyJSON(output)
		: operation.formatOutput
			? operation.formatOutput(output)
			: String(!output ? "ok" : prettyJSON(output))

	if (renderedOutput) {
		io.stdout(`${renderedOutput}\n`)
	}

	return exitCode?.(output) ?? 0
}
