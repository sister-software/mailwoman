// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Dependency-free accessors for process arguments.
 *
 * They stay separate from script cleanup and logging so latency-sensitive CLI
 * dispatchers can read argv without loading other graphs.
 * ResourceError and ConsoleLogger belong to those graphs.
 * Async initialization also belongs there.
 */

import { parseArgs, type ParseArgsConfig } from "node:util"

import { TextSpliterator } from "spliterator"

export type { ParseArgsConfig, ParseArgsOptionsConfig } from "node:util"

export type UnsafeCLIArgument = string & { __unsafeCLIArgumentBrand: never }

export type UnsafeCLIArguments = ReadonlyArray<UnsafeCLIArgument>

/**
 * The one blessed accessor for user CLI arguments.
 */
export function cliArguments(): UnsafeCLIArguments {
	// TypeScript rejects `string[] as ReadonlyArray<Branded>` but accepts `string as Branded`.
	// This accessor applies the brand once instead of repeating that assertion at each call site.
	// oxlint-disable-next-line sister-software/no-process-globals -- this function is the blessed argv accessor
	return process.argv.slice(2).map((value) => value as UnsafeCLIArgument)
}

/**
 * Forward the CLI arguments to a child process.
 *
 * Use it only when its arguments are being passed to a child process.
 */
export function passThroughCLIArguments(): readonly unknown[] {
	// oxlint-disable-next-line sister-software/no-process-globals -- Forwarding arguments to a child process.
	return process.argv.slice(2)
}

/**
 * The path of the executing script (`argv[1]`).
 */
export function scriptEntryPath(): string {
	// oxlint-disable-next-line sister-software/no-process-globals -- this function is the blessed argv entry-path accessor
	return process.argv[1]!
}

/**
 * Split a string on a delimiter and return the non-empty trimmed entries.
 */
export function extractDelimited(value?: unknown, delimiter = ","): string[] {
	const normalized = typeof value === "string" ? value.trim() : null

	if (!normalized) return []

	return TextSpliterator.from(normalized, { delimiter }).toArray()
}

/**
 * A flag's value, or a thrown error naming the flag and the command that needs it,
 * because `parseArgs` has no required-option concept and an absent `--name` would
 * otherwise fail far from the flag that caused it.
 */
export function requiredArgument(scope: string, name: string, value: string | null | undefined): string {
	if (!value) {
		throw new Error(`${scope}: --${name} is required`)
	}

	return value
}

/**
 * A flag's string value read as a safe integer.
 *
 * @throws When the value isn't one, naming the flag and the value.
 */
export function integerArgument(name: string, value: string): number {
	const parsed = Number(value)

	if (!Number.isSafeInteger(parsed)) throw new TypeError(`--${name} must be an integer, got ${value}`)

	return parsed
}

/**
 * Kebab segments whose property spelling capitalizes the whole acronym, because a
 * segment missing here derives a property the command's own `Options` doesn't declare:
 * the flag still parses but reaches the component under a name no code reads,
 * so add the segment here when a flag contains an acronym.
 */
export const OPTION_INITIALISMS = {
	csv: "CSV",
	db: "DB",
	html: "HTML",
	ids: "IDs",
	json: "JSON",
	jsonl: "JSONL",
	km: "KM",
	osm: "OSM",
	svg: "SVG",
	xml: "XML",
} as const

/**
 * Shared by {@linkcode optionPropertyName} and {@linkcode OptionPropertyName}
 * so the value and the type can never capitalize a segment differently.
 */
type InitialismOf<Segment extends string> = Segment extends keyof typeof OPTION_INITIALISMS
	? (typeof OPTION_INITIALISMS)[Segment]
	: Capitalize<Segment>

type TailPropertyName<Value extends string> = Value extends `${infer Head}-${infer Tail}`
	? `${InitialismOf<Head>}${TailPropertyName<Tail>}`
	: InitialismOf<Value>

/**
 * {@linkcode optionPropertyName} at the type level so a command's option properties
 * derive from its flags rather than being restated beside them.
 *
 * The two are read from the one {@linkcode OPTION_INITIALISMS} declaration
 * and must agree for a flag to bind.
 */
export type OptionPropertyName<Value extends string> = Value extends `${infer Head}-${infer Tail}`
	? `${Head}${TailPropertyName<Tail>}`
	: Value

/**
 * Convert a kebab-case option name to its TypeScript property name.
 *
 * The repository-health `cli-flag-properties` check calls this, so a flag with an
 * undeclared property fails a check rather than silently having no effect at runtime.
 */
export function optionPropertyName(value: string): string {
	const [head = "", ...tail] = value.split("-")

	return (
		head +
		tail
			.map((part) =>
				Object.hasOwn(OPTION_INITIALISMS, part)
					? OPTION_INITIALISMS[part as keyof typeof OPTION_INITIALISMS]
					: `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`
			)
			.join("")
	)
}

/**
 * Parse CLI arguments against a `node:util` `parseArgs` config, defaulting `args` to
 * {@linkcode cliArguments} so a script never reads `process.argv` itself.
 *
 * A caller that's already taken a command name off the front passes the remainder
 * as `config.args` and it is used as given.
 */
export function parseArguments<T extends ParseArgsConfig>(config: T): ReturnType<typeof parseArgs<T>> {
	// The builtin types its result from the whole config object.
	// An `args` value changes the type even though the parsed shape depends only
	// on `options` and `allowPositionals`.
	// `T` includes both settings.
	return parseArgs({ args: [...cliArguments()], ...config }) as ReturnType<typeof parseArgs<T>>
}
