// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Framework-neutral command metadata and the small `node:util.parseArgs`
 * adapter behind Mailwoman's lazy CLI.
 *
 * This module never imports the help renderer.
 * `@isaacs/cliui` is reached only from {@link renderCommandHelp}.
 */

import { type OptionPropertyName, parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type * as React from "react"

type OptionValue = boolean | number | string | boolean[] | number[] | string[]

interface OptionSpecBase {
	description: string
	short?: string
	default?: OptionValue
	multiple?: boolean
	required?: boolean
	/**
	 * The flag this option used to be spelled as, kept working with a notice on stderr
	 * and never shown in help.
	 *
	 * The command treats both spellings as a usage error.
	 */
	deprecatedName?: string
}

interface BooleanOptionSpec extends OptionSpecBase {
	type: "boolean"
	default?: boolean | boolean[]
}

interface NumberOptionSpec extends OptionSpecBase {
	type: "number"
	default?: number | number[]
	hint?: string
	validate?: (value: number) => boolean
	validationMessage?: string
}

interface StringOptionSpec extends OptionSpecBase {
	type: "string"
	default?: string | string[]
	hint?: string
	choices?: readonly string[]
	validate?: (value: string) => boolean
	validationMessage?: string
}

type OptionSpec = BooleanOptionSpec | NumberOptionSpec | StringOptionSpec

interface PositionalSpec {
	name: string
	description: string
	required?: boolean
	multiple?: boolean
	choices?: readonly string[]
	validate?: (value: string) => boolean
	validationMessage?: string
}

export interface CommandSpec {
	name: string
	description: string
	usage?: string
	examples?: readonly string[]
	options?: Readonly<Record<string, OptionSpec>>
	positionals?: readonly PositionalSpec[]
}

export interface ParsedCommand {
	positionals: string[]
	values: Record<string, OptionValue | undefined>

	/**
	 * The options the user typed, each under its current spelling.
	 *
	 * A value in {@linkcode values} whose option is absent here is the option's `default`,
	 * so a command that merges its flags over another source applies only the typed ones.
	 */
	typed: ReadonlySet<string>
}

/**
 * Collapse an intersection of mapped types into one object type, preserving each property's
 * optionality: {@linkcode OptionsOf} builds its required and optional halves separately
 * because a single mapped type cannot vary `?` per key.
 */
type OneObject<Shape> = { [Key in keyof Shape]: Shape[Key] }

/**
 * The value stored in a flag's property before {@linkcode OptionSpec.multiple} is applied.
 *
 * A `choices` list narrows it to that union rather than leaving it `string`.
 */
type OptionScalar<Option> = Option extends { type: "boolean" }
	? boolean
	: Option extends { type: "number" }
		? number
		: Option extends { choices: readonly (infer Choice extends string)[] }
			? Choice
			: string

type OptionValueOf<Option> = Option extends { multiple: true } ? Array<OptionScalar<Option>> : OptionScalar<Option>

/**
 * The flags the router always supplies a value for — one carrying a `default`
 * or declared `required`; every other flag is absent unless the user passes it.
 */
type AlwaysPresentFlag<Options> = {
	[Flag in keyof Options]: Options[Flag] extends { default: unknown }
		? Flag
		: Options[Flag] extends { required: true }
			? Flag
			: never
}[keyof Options]

/**
 * A command's options object, derived from its own `spec` so a property spelled differently from
 * what `optionPropertyName` writes becomes a compile error rather than a silently dead flag.
 *
 * A flag with a `default` or marked `required` is required, every other property
 * optional, `choices` narrows the union.
 * `multiple` widens it to an array.
 */
export type OptionsOf<Spec extends CommandSpec> = Spec["options"] extends infer Options
	? Options extends Readonly<Record<string, OptionSpec>>
		? OneObject<
				{
					[Flag in AlwaysPresentFlag<Options> & string as OptionPropertyName<Flag>]-?: OptionValueOf<Options[Flag]>
				} & {
					[
						Flag in Exclude<keyof Options, AlwaysPresentFlag<Options>> & string as OptionPropertyName<Flag>
					]?: OptionValueOf<Options[Flag]>
				}
			>
		: Record<string, never>
	: Record<string, never>

export class CLIError extends CommandError {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options)
		this.name = "CLIError"
	}
}

export class CLIUsageError extends CLIError {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options)
		this.name = "CLIUsageError"
	}
}

/**
 * Whether an unknown thrown value is a deliberate, user-facing CLI usage error.
 */
export function isCLIUsageError(input: unknown): input is CLIUsageError {
	return input instanceof CLIUsageError
}

const negativeNumberPattern = /^-\d+(?:\.\d+)?(?:e[+-]?\d+)?$/iu
const reservedOptionNames = new Set(["help", "version"])
const reservedOptionShortNames = new Set(["h", "v"])

function validateCommandSpec(spec: CommandSpec): void {
	for (const [name, option] of Object.entries(spec.options ?? {})) {
		if (reservedOptionNames.has(name)) {
			throw new TypeError(`Command ${spec.name} cannot declare root-owned option --${name}.`)
		}

		if (option.short && reservedOptionShortNames.has(option.short)) {
			throw new TypeError(`Command ${spec.name} cannot declare root-owned option -${option.short}.`)
		}

		// A retired spelling that's also a live option would delete the live one's value on every run.
		if (option.deprecatedName && option.deprecatedName in (spec.options ?? {})) {
			throw new TypeError(
				`Command ${spec.name} names --${option.deprecatedName} as the old spelling of --${name} while declaring it.`
			)
		}
	}
}

function protectNegativeNumbers(args: readonly string[]): { args: string[]; restore(value: string): string } {
	const protectedValues = new Map<string, string>()

	const protectedArgs = args.map((value, index) => {
		if (!negativeNumberPattern.test(value)) return value

		const placeholder = `mw-negative-number-${index}`

		protectedValues.set(placeholder, value)

		return placeholder
	})

	return { args: protectedArgs, restore: (value) => protectedValues.get(value) ?? value }
}

function parseNumber(raw: string, name: string, spec: NumberOptionSpec): number {
	const value = Number(raw)

	if (!Number.isFinite(value)) {
		throw new CLIUsageError(`--${name} expects a finite number (received ${stringifyJSON(raw)}).`)
	}

	if (spec.validate && !spec.validate(value)) {
		throw new CLIUsageError(spec.validationMessage ?? `Invalid value for --${name}: ${raw}`)
	}

	return value
}

/**
 * Parse one already-selected command without loading any UI framework or unrelated command module.
 */
export function parseCommand(spec: CommandSpec, args: readonly string[]): ParsedCommand {
	validateCommandSpec(spec)
	const protectedNumbers = protectNegativeNumbers(args)

	const definitions: Record<
		string,
		{
			type: "boolean" | "string"
			short?: string
			multiple?: boolean
			default?: boolean
		}
	> = {
		help: { type: "boolean", short: "h", default: false },
	}

	// The definitions state no option default, so every value the parser answers is one the user typed.
	for (const [name, option] of Object.entries(spec.options ?? {})) {
		definitions[name] = {
			type: option.type === "boolean" ? "boolean" : "string",
			...(option.short ? { short: option.short } : {}),
			...(option.multiple ? { multiple: true } : {}),
		}

		// The retired spelling parses and sets no default.
		// Otherwise, the alias would look supplied on every run and shadow the current flag's value.
		if (option.deprecatedName) {
			definitions[option.deprecatedName] = {
				type: option.type === "boolean" ? "boolean" : "string",
				...(option.multiple ? { multiple: true } : {}),
			}
		}
	}

	let parsed: ReturnType<typeof parseArguments>

	try {
		parsed = parseArguments({
			args: protectedNumbers.args,
			allowNegative: true,
			allowPositionals: true,
			options: definitions,
			strict: true,
		})
	} catch (error) {
		throw new CLIUsageError(error instanceof Error ? error.message : "Could not parse command arguments.", {
			cause: error,
		})
	}

	const values = Object.fromEntries(
		Object.entries(parsed.values).map(([name, value]) => [
			name,
			Array.isArray(value)
				? value.map((item) => (typeof item === "string" ? protectedNumbers.restore(item) : item))
				: typeof value === "string"
					? protectedNumbers.restore(value)
					: value,
		])
	) as Record<string, OptionValue | undefined>

	const typed = new Set<string>()

	for (const [name, option] of Object.entries(spec.options ?? {})) {
		if (values[name] != null) {
			typed.add(name)
		} else if (option.type !== "number" && option.default != null) {
			values[name] = option.default
		}
	}

	for (const [name, option] of Object.entries(spec.options ?? {})) {
		if (option.deprecatedName) {
			const retired = values[option.deprecatedName]

			// The retired key never survives into the bag a command reads, or a command reaching
			// for the old one keeps working past the removal it was warned about.
			values[option.deprecatedName] = undefined

			if (retired) {
				// Both spellings is a usage error rather than a precedence rule.
				if (values[name] !== undefined && values[name] !== option.default) {
					throw new CLIUsageError(`--${option.deprecatedName} is the old name for --${name}; pass one of them.`)
				}

				console.error(`--${option.deprecatedName} is deprecated and will be removed; use --${name}.`)

				values[name] = retired
				typed.add(name)
			}
		}

		const raw = values[name]

		if (values.help !== true && raw == null && option.required) {
			throw new CLIUsageError(`Missing required option: --${name}.`)
		}

		if (option.type === "number") {
			if (raw == null) {
				values[name] = option.default
			} else if (option.multiple) {
				values[name] = (Array.isArray(raw) ? raw : [raw]).map((value) => parseNumber(String(value), name, option))
			} else {
				values[name] = parseNumber(String(raw), name, option)
			}
		} else if (option.type === "string" && raw) {
			for (const value of Array.isArray(raw) ? raw : [raw]) {
				// parseArgs yields strings for a string option, so a non-string here came from the spec's default.
				if (typeof value !== "string") {
					throw new TypeError(`--${name} is a string option, and its value is a ${typeof value}.`)
				}

				if (option.choices && !option.choices.includes(value)) {
					throw new CLIUsageError(`--${name} must be one of: ${option.choices.join(", ")}.`)
				}

				if (option.validate && !option.validate(value)) {
					throw new CLIUsageError(option.validationMessage ?? `Invalid value for --${name}: ${value}`)
				}
			}
		}
	}

	const positionals = parsed.positionals.map(protectedNumbers.restore)
	const positionalSpecs = spec.positionals ?? []
	const required = positionalSpecs.filter((positional) => positional.required).length
	const acceptsMany = positionalSpecs.at(-1)?.multiple === true

	if (values.help !== true && positionals.length < required) {
		const missing = positionalSpecs[positionals.length]
		const positionalUsage = formatPositionalUsage(positionalSpecs)
		const usageLine = `mailwoman ${spec.usage ?? `${spec.name}${positionalUsage ? ` ${positionalUsage}` : ""} [options]`}`

		const details = [
			`Missing required argument: ${missing?.name ?? "argument"}.`,
			"",
			`Usage: ${usageLine}`,
			...(missing ? [`  ${missing.name}  ${missing.description}`] : []),
			"",
			`Run 'mailwoman ${spec.name} --help' for options.`,
		]

		throw new CLIUsageError(details.join("\n"))
	}

	if (values.help !== true && !acceptsMany && positionals.length > positionalSpecs.length) {
		throw new CLIUsageError(`Unexpected argument: ${positionals[positionalSpecs.length]}.`)
	}

	if (values.help !== true) {
		for (const [index, value] of positionals.entries()) {
			const positional = positionalSpecs[Math.min(index, positionalSpecs.length - 1)]

			if (!positional) continue

			if (positional.choices && !positional.choices.includes(value)) {
				throw new CLIUsageError(`${positional.name} must be one of: ${positional.choices.join(", ")}.`)
			}

			if (positional.validate && !positional.validate(value)) {
				throw new CLIUsageError(positional.validationMessage ?? `Invalid value for ${positional.name}: ${value}`)
			}
		}
	}

	return { positionals, values, typed }
}

function formatPositionalUsage(positionals: readonly PositionalSpec[] | undefined): string {
	return (positionals ?? [])
		.map((positional) => {
			const value = `${positional.name}${positional.multiple ? "..." : ""}`

			return positional.required ? `<${value}>` : `[${value}]`
		})
		.join(" ")
}

function optionLabel(name: string, option: OptionSpec): string {
	const displayName = option.type === "boolean" && option.default === true ? `[no-]${name}` : name
	const long = `--${displayName}${option.type === "boolean" ? "" : ` <${option.hint ?? option.type}>`}`

	return option.short ? `-${option.short}, ${long}` : long
}

/**
 * Render detailed help, the only parser path that imports cliui.
 */
export async function renderCommandHelp(spec: CommandSpec): Promise<string> {
	const { cliui } = await import("@isaacs/cliui/min")
	const ui = cliui({ width: process.stdout.columns || 100 })
	const positionalUsage = formatPositionalUsage(spec.positionals)

	ui.div(`Usage: mailwoman ${spec.usage ?? `${spec.name}${positionalUsage ? ` ${positionalUsage}` : ""} [options]`}`)
	ui.div({ text: spec.description, padding: [1, 0, 1, 0] })

	if (spec.positionals?.length) {
		const positionalWidth = Math.min(
			28,
			Math.max(16, ...spec.positionals.map((positional) => positional.name.length + 6))
		)

		ui.div("Arguments:")

		for (const positional of spec.positionals) {
			ui.div({ text: positional.name, width: positionalWidth, padding: [0, 2, 0, 2] }, { text: positional.description })
		}
	}

	const optionRows = [
		{ label: "-h, --help", description: "Show command help" },
		...Object.entries(spec.options ?? {}).map(([name, option]) => {
			const showDefault = option.default !== undefined && !(option.type === "boolean" && option.default === false)
			const suffix = showDefault ? ` (default: ${String(option.default)})` : ""

			return {
				label: optionLabel(name, option),
				description: `${option.description}${suffix}`,
			}
		}),
	]

	const optionWidth = Math.min(38, Math.max(24, ...optionRows.map((row) => row.label.length + 6)))

	ui.div({ text: "Options:", padding: [spec.positionals?.length ? 1 : 0, 0, 0, 0] })

	for (const row of optionRows) {
		ui.div({ text: row.label, width: optionWidth, padding: [0, 2, 0, 2] }, { text: row.description })
	}

	if (spec.examples?.length) {
		ui.div({ text: "Examples:", padding: [1, 0, 0, 0] })

		for (const example of spec.examples) {
			ui.div({ text: example, padding: [0, 0, 0, 2] })
		}
	}

	return ui.toString()
}

/**
 * Validator for count-shaped number options.
 */
export const positiveInteger = (value: number): boolean => Number.isInteger(value) && value > 0

/**
 * A `--locale` option's value has a lower-case language subtag and an optional
 * upper-case region, such as `en` or `en-US`.
 *
 * The check enforces casing because the tag is interpolated into a weights package
 * specifier and a data-root directory path.
 * It admits a tag with no weights package while refusing a family name such as `cjk` or `base-latn`.
 */
export const isLocaleTag = (value: string): boolean => /^[a-z]{2}(-[A-Z]{2})?$/u.test(value)

/**
 * A `--corpus-version` option's value contains the version without the `corpus-v` prefix.
 *
 * Three sites compose a directory name as `corpus-v${version}`, so a value already carrying
 * the prefix produced `corpus-vv0.7.0-de-holdout` on disk and 695 files had to be re-stamped.
 * The check refuses a leading `v` for that reason.
 *
 * It also refuses a path separator because the value is interpolated into a directory name.
 *
 * It accepts a dotted release with an optional suffix, such as `0.7.0` or `0.7.0-de-holdout`,
 * and the bare-integer spellings the older corpora use, such as `8` or `8-jp-full-2026-08-04`.
 */
export const isCorpusVersion = (value: string): boolean => /^\d+(\.\d+)*(-[A-Za-z0-9.]+)*$/u.test(value)

/**
 * A `--corpus-directory` option's value contains the name of one entry
 * under `$MAILWOMAN_DATA_ROOT/corpus/versioned/`.
 *
 * This is a second identifier, distinct from the corpus version {@linkcode isCorpusVersion} accepts.
 * A versioned corpus is written under `v${version}` and holds `corpus-v${version}` inside it.
 *
 * The entry name includes the leading `v` that a corpus version must omit.
 *
 * The launcher's sync (`tools/training/launch/sync.ts`) composes the R2 key
 * and volume path from the same string.
 * All three readers therefore use this spelling.
 *
 * Repository code doesn't derive the entry name.
 * An operator supplies it through `corpus build --out`, and 3 of the 84 entries on the
 * lab host use a label rather than a version (`board-hk`, `board-sg`, `smoke-schema`).
 * The check accepts a leading `v`, a dot, or a bare label.
 *
 * It refuses a path separator, because the value is interpolated into a directory name and an R2 key.
 * It refuses a leading `corpus-`, the spelling of the directory nested inside the entry.
 *
 * That spelling would produce the key `corpus-corpus-v0.7.0-de-holdout`.
 */
export const isCorpusDirectory = (value: string): boolean =>
	/^[A-Za-z0-9][A-Za-z0-9.-]*$/u.test(value) && !value.startsWith("corpus-")

/**
 * Option-descriptor shorthand: a plain string option.
 */
export const stringOption = (description: string) => ({ type: "string", description }) as const

/**
 * Option-descriptor shorthand: a plain number option.
 */
export const numberOption = (description: string) => ({ type: "number", description }) as const

/**
 * Option-descriptor shorthand: a boolean flag defaulting off.
 */
export const booleanOption = (description: string) => ({ type: "boolean", default: false, description }) as const

/**
 * Option-descriptor shorthand for a number option.
 * It refuses zero, negative values and fractions.
 */
export const positiveIntegerOption = (description: string, defaultValue?: number) =>
	({
		type: "number",
		...(!defaultValue ? {} : { default: defaultValue }),
		validate: positiveInteger,
		validationMessage: `${description} must be a positive integer.`,
		description,
	}) as const

/**
 * Typed string read over {@link ParsedCommand.values} — `null` for anything but a string.
 */
export function stringValue(values: Record<string, unknown>, name: string): string | null {
	const value = values[name]

	return typeof value === "string" ? value : null
}

/**
 * Typed boolean read over {@link ParsedCommand.values} — strictly `=== true`.
 */
export function booleanValue(values: Record<string, unknown>, name: string): boolean {
	return values[name] === true
}

/**
 * A boolean flag with no schema default: unstated stays `null` so the library default applies downstream.
 *
 * Only a stated `--flag` / `--no-flag` reaches the consumer as an explicit value.
 */
export function triStateValue(values: Record<string, unknown>, name: string): boolean | null {
	const value = values[name]

	return typeof value === "boolean" ? value : null
}

/**
 * Typed number read over {@link ParsedCommand.values} — `null` for anything but a number.
 */
export function numberValue(values: Record<string, unknown>, name: string): number | null {
	const value = values[name]

	return typeof value === "number" ? value : null
}

/**
 * The shared preamble of every native command: parse against `spec`, answer `--help`,
 * then hand the parsed command to `handler`.
 */
export async function runNativeCommand(
	spec: CommandSpec,
	args: readonly string[],
	handler: (parsed: ParsedCommand) => number | Promise<number>
): Promise<number> {
	const parsed = parseCommand(spec, args)

	if (parsed.values.help === true) {
		process.stdout.write(`${await renderCommandHelp(spec)}\n`)

		return 0
	}

	return handler(parsed)
}

/**
 * Whether Ink redraws its frame in place on `stdout`.
 *
 * Ink renders to stdout, so the frame changes while a command runs only when stdout is a terminal.
 * Elsewhere Ink writes its last frame at exit, and `useStageProgress` writes each stage to stderr instead.
 *
 * The check reads stdout rather than stderr because the frame is what the plain lines replace:
 * `cmd > log` with stderr on a terminal shows the lines there, and `cmd 2> log` keeps the live frame.
 * {@linkcode renderInkCommand} passes this as Ink's `interactive` option, so Ink and the hook agree.
 */
export function redrawsInPlace(stdout: NodeJS.WritableStream): boolean {
	return "isTTY" in stdout && stdout.isTTY === true
}

/**
 * Render one Ink element and answer the process exit code.
 *
 * Ink loads lazily, so the ordinary data path never pays for it.
 */
export async function renderInkCommand(element: React.ReactElement): Promise<number> {
	const { render } = await import("ink")
	const instance = render(element, { interactive: redrawsInPlace(process.stdout) })

	await instance.waitUntilExit()

	return typeof process.exitCode === "number" ? process.exitCode : 0
}
