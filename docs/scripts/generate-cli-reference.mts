// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Generates the published CLI reference page from the compiled command specifications,
 *   so `yarn compile` must run first.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { isFile } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePackageDirectory } from "@mailwoman/platform-node/module/resolvers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { PathBuilder } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { readCommands, type CommandNode, type OptionSpec } from "./cli-schema.mts"

// #region Scope policy

/**
 * The command groups the page documents command by command, where the empty
 * string stands for the top-level commands.
 */
export const DOCUMENTED_GROUPS: readonly string[] = ["", "data", "cloudflare", "skill", "clients", "registry"]

/**
 * One-line summaries for the groups outside {@link DOCUMENTED_GROUPS}, every one of which needs an entry.
 */
export const GROUP_NOTES: Readonly<Record<string, string>> = {
	corpus: "Builds and audits the BIO-labeled training corpus.",
	coverage: "Builds the demo map's address-coverage overlay tiles.",
	dev: "Repository maintenance: source generation, fixture capture, lint passes.",
	eval: "Runs the evaluations that decide whether a model ships.",
	filer: "Record-linkage evaluation over regulatory filings.",
	gazetteer: "Builds every gazetteer artifact, including the candidate and admin databases.",
	gnaf: "Assembles the Australian G-NAF address register.",
	placer: "Trains and evaluates the coarse country placer.",
	release: "Stages model weights for a release and admin-merges a pull request behind its guards.",
	situs: "Builds the US rooftop address-point and interpolation databases.",
	tiger: "Processes US Census TIGER/Line road and boundary data.",
	tiles: "Publishes vector tiles to the demo map's bucket.",
	train: "Resolves the training configurations the model trainer reads.",
	wof: "Prepares and inspects the Who's On First gazetteer source tree.",
}

// #endregion

// #region Derived shapes

/**
 * A row in a command's flag table.
 */
export interface CLIFlag {
	flag: string
	type: string
	/**
	 * The default as rendered for the table, `—` when the flag has none.
	 */
	default: string
	description: string
}

/**
 * A row in a command's positional-argument table.
 */
export interface CLIArgument {
	name: string
	required: boolean
	description: string
}

/**
 * A command as the reference page renders it.
 */
export interface CLICommand {
	path: string
	synopsis: string
	description: string
	args: CLIArgument[]
	flags: CLIFlag[]
}

/**
 * A documented command group and its commands.
 */
export interface CLIGroup {
	name: string
	commands: CLICommand[]
}

/**
 * A command group that the page summarizes in one row.
 */
export interface CLIGroupSummary {
	name: string
	commandCount: number
	note: string
}

/**
 * The collected command tree that the page renders.
 */
export interface CLISurface {
	documented: CLIGroup[]
	undocumented: CLIGroupSummary[]
	totalCommands: number
}

// #endregion

// #region Type + default rendering

function renderType(option: OptionSpec): string {
	if (option.choices) return option.choices.map((value) => `\`${value}\``).join(" \\| ")

	return `${option.type}${option.multiple ? "[]" : ""}`
}

function renderFlag(name: string, option: OptionSpec): string {
	if (option.type === "boolean") return option.default === true ? `--no-${name}` : `--${name}`

	return `--${name}`
}

/**
 * Render a value for the `Default` column, with an absolute path as `environment-dependent`
 * so the page publishes no host paths.
 */
export function renderDefault(value: unknown): string {
	if (value === undefined) return "—"

	if (typeof value === "string") {
		if (value.startsWith("/")) return "environment-dependent"

		return value === "" ? '`""`' : `\`${value}\``
	}

	if (Array.isArray(value)) return `\`${stringifyJSON(value)}\``

	return `\`${String(value)}\``
}

// #endregion

// #region MDX escaping + tables

/**
 * Escape a help string for an MDX table cell, covering the characters MDX,
 * Markdown tables or `oxfmt` interpret.
 */
export function escapeCell(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll("{", "&#123;")
		.replaceAll("}", "&#125;")
		.replaceAll("|", "\\|")
		.replaceAll("*", "\\*")
		.replaceAll("\n", " ")
		.trim()
}

/**
 * Render a Markdown table padded to the column widths that `oxfmt` produces.
 */
export function renderTable(headers: readonly string[], rows: readonly (readonly string[])[]): string {
	const widths = headers.map((header, column) =>
		Math.max(header.length, ...rows.map((row) => (row[column] ?? "").length), 3)
	)

	const line = (cells: readonly string[]): string =>
		`| ${cells.map((cell, column) => cell.padEnd(widths[column]!)).join(" | ")} |`

	return [line(headers), `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`, ...rows.map(line)].join("\n")
}

// #endregion

// #region Collection

function collectCommands(node: CommandNode, prefix: readonly string[], into: CLICommand[]): void {
	const path = [...prefix, node.name]

	if (node.component && node.spec) {
		const flags: CLIFlag[] = Object.entries(node.spec.options ?? {}).map(([name, option]) => ({
			flag: renderFlag(name, option),
			type: renderType(option),
			default: renderDefault(option.default),
			description: option.description,
		}))

		const args = node.spec.positionals ?? []

		const placeholders = args.map((argument) => {
			const name = `${argument.name}${argument.multiple ? "..." : ""}`

			return argument.required ? `<${name}>` : `[${name}]`
		})

		into.push({
			path: path.join(" "),
			synopsis: ["mailwoman", ...path, flags.length ? "[options]" : "", ...placeholders]
				.filter((word) => word.length)
				.join(" "),
			description: node.spec.description,
			args: args.map((argument, index) => ({
				name: placeholders[index]!,
				required: argument.required === true,
				description: argument.description,
			})),
			flags,
		})
	}

	if (node.commands) {
		for (const child of [...node.commands.values()].toSorted((a, b) => a.name.localeCompare(b.name, "en"))) {
			collectCommands(child, path, into)
		}
	}
}

// Paths resolve from the `mailwoman` package root, independent of the working directory.
const packagePath = resolvePackageDirectory("mailwoman")

/**
 * The directory of compiled command modules.
 */
export const COMMANDS_DIRECTORY = packagePath("out", "cli", "commands")
/**
 * The directory of compiled native commands.
 * The generator merges them into the command tree.
 */
export const NATIVE_COMMANDS_DIRECTORY = packagePath("out", "cli", "native", "commands")

/**
 * The compiled command modules under `compiled` whose source under `source` no longer exists.
 *
 * Incremental `tsc -b` leaves a moved or deleted command's output in `out/`,
 * so a stale tree renders commands the checkout no longer has.
 */
export async function compiledCommandsWithoutSource(compiled: PathBuilder, source: PathBuilder): Promise<string[]> {
	const modules = await Globerator.from("**/*.js", { cwd: compiled, absolute: false }).toArray()
	const orphans: string[] = []

	for (const module of modules.filter((entry) => !entry.endsWith(".d.js") && !entry.includes(".test."))) {
		const stem = module.replace(/\.js$/u, "")

		if (!(await isFile(source(`${stem}.ts`))) && !(await isFile(source(`${stem}.tsx`)))) {
			orphans.push(stem)
		}
	}

	return orphans.toSorted()
}

/**
 * Read the compiled commands and split them into documented and summarized groups.
 *
 * @throws When a compiled command has no source, naming each.
 * @throws When a group outside {@link DOCUMENTED_GROUPS} has no {@link GROUP_NOTES} entry.
 */
export async function collectCLISurface(): Promise<CLISurface> {
	const stale = [
		...(await compiledCommandsWithoutSource(COMMANDS_DIRECTORY, packagePath("cli", "commands"))),
		...(await compiledCommandsWithoutSource(NATIVE_COMMANDS_DIRECTORY, packagePath("cli", "native", "commands"))),
	]

	if (stale.length) {
		throw new Error(
			`out/ holds ${stale.length} compiled commands with no source (${stale.join(", ")}). Remove ` +
				"packages/mailwoman/out and run `yarn compile` before rendering the CLI reference."
		)
	}

	const commandsDirectory = COMMANDS_DIRECTORY
	const nativeCommands = await readCommands(NATIVE_COMMANDS_DIRECTORY)
	const tree = await readCommands(commandsDirectory, new Set(nativeCommands.keys()))

	for (const [name, command] of nativeCommands) {
		tree.set(name, command)
	}

	const documented: CLIGroup[] = []
	const undocumented: CLIGroupSummary[] = []
	let totalCommands = 0

	const rootCommands: CLICommand[] = []
	const groups = new Map<string, CommandNode>()

	for (const node of tree.values()) {
		if (node.component && !node.commands) {
			collectCommands(node, [], rootCommands)
		} else {
			groups.set(node.name, node)
		}
	}

	rootCommands.sort((a, b) => a.path.localeCompare(b.path, "en"))
	totalCommands += rootCommands.length

	const byName = new Map<string, CLICommand[]>()

	for (const [name, node] of groups) {
		const commands: CLICommand[] = []

		for (const child of [...(node.commands?.values() ?? [])].toSorted((a, b) => a.name.localeCompare(b.name, "en"))) {
			collectCommands(child, [name], commands)
		}

		if (node.component) {
			collectCommands({ ...node, commands: null }, [], commands)
		}

		commands.sort((a, b) => a.path.localeCompare(b.path, "en"))
		byName.set(name, commands)
		totalCommands += commands.length
	}

	for (const group of DOCUMENTED_GROUPS) {
		if (group === "") {
			documented.push({ name: "", commands: rootCommands })

			continue
		}

		const commands = byName.get(group)

		if (!commands) {
			throw new Error(
				`generate-cli-reference: DOCUMENTED_GROUPS names \`${group}\`, which no longer exists under ` +
					`${commandsDirectory}. Remove it or point it at the group that replaced it.`
			)
		}

		documented.push({ name: group, commands })
	}

	for (const name of [...byName.keys()].toSorted((a, b) => a.localeCompare(b, "en"))) {
		if (DOCUMENTED_GROUPS.includes(name)) continue

		const note = GROUP_NOTES[name]

		if (!note) {
			throw new Error(
				`generate-cli-reference: command group \`${name}\` has no GROUP_NOTES entry. Add one line saying what ` +
					`the group is for, or add it to DOCUMENTED_GROUPS so every one of its commands is published.`
			)
		}

		undocumented.push({ name, commandCount: byName.get(name)!.length, note })
	}

	return { documented, undocumented, totalCommands }
}

// #endregion

// #region Rendering

const FRONTMATTER = [
	"---",
	"title: CLI command reference",
	"description: CLI commands, common examples, flags, and exit statuses.",
	"role: reference",
	"source-of-truth: generated — docs/scripts/generate-cli-reference.mts",
	"---",
	"",
	"{/* Generated by docs/scripts/generate-cli-reference.mts. Edit the command specifications. The generator overwrites this file. */}",
].join("\n")

/**
 * Primary flags surfaced directly for commands with large option surfaces.
 *
 * Other specialized or experimental flags appear in a collapsible section.
 */
const PRIMARY_FLAGS_BY_COMMAND: Readonly<Record<string, readonly string[]>> = {
	geocode: [
		"--locale",
		"--default-country",
		"--data-root",
		"--bias",
		"--format",
		"--json",
		"--stdin",
		"--workers",
		"--debug",
	],
	parse: ["--locale", "--default-country", "--format", "--input-mode", "--resolve", "--debug"],
	license: ["--key", "--secret", "--name", "--email", "--organization", "--online", "--json"],
	register: ["--detail", "--csv", "--country", "--column-map", "--license", "--format", "--json"],
}

const COLLAPSE_THRESHOLD = 10

function groupHeading(name: string): string {
	switch (name) {
		case "":
			return "Core commands"
		case "data":
			return "Data bundle commands (`mailwoman data`)"
		case "skill":
			return "Agent skills (`mailwoman skill`)"
		case "clients":
			return "Client generators (`mailwoman clients`)"
		case "registry":
			return "Record-linkage registry tools (`mailwoman registry`)"
		default:
			return `\`mailwoman ${name}\``
	}
}

function firstSentence(text: string): string {
	const cleaned = escapeCell(text)
	const match = /^(.+?[.!?])(?:\s|$)/.exec(cleaned)

	return match ? match[1]! : cleaned
}

function commandAnchor(path: string): string {
	return `mailwoman-${path.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`
}

function renderFlagsTable(flags: readonly CLIFlag[]): string {
	return renderTable(
		["Flag", "Type", "Default", "Description"],
		flags.map((flag) => [
			`\`${flag.flag}\``,
			flag.type,
			flag.default,
			flag.description ? escapeCell(flag.description) : "—",
		])
	)
}

function renderCommand(command: CLICommand): string {
	const parts: string[] = [`### \`mailwoman ${command.path}\``, ""]

	if (command.description) {
		parts.push(escapeCell(command.description), "")
	}

	parts.push("```sh", command.synopsis, "```", "")

	if (command.args.length) {
		parts.push(
			"**Arguments**",
			"",
			...command.args.map(
				(argument) =>
					`- \`${argument.name}\` (${argument.required ? "required" : "optional"})${argument.description ? ` — ${escapeCell(argument.description)}` : ""}`
			),
			""
		)
	}

	if (command.flags.length) {
		const primaryList = PRIMARY_FLAGS_BY_COMMAND[command.path]

		if (primaryList) {
			const primarySet = new Set(primaryList)
			const primary = command.flags.filter((flag) => primarySet.has(flag.flag))
			const secondary = command.flags.filter((flag) => !primarySet.has(flag.flag))

			if (primary.length) {
				parts.push(renderFlagsTable(primary), "")
			}

			if (secondary.length) {
				parts.push(
					"<details>",
					`<summary>Additional and advanced flags (${secondary.length})</summary>`,
					"",
					renderFlagsTable(secondary),
					"",
					"</details>",
					""
				)
			}
		} else if (command.flags.length > COLLAPSE_THRESHOLD) {
			parts.push(
				"<details>",
				`<summary>Show all ${command.flags.length} flags</summary>`,
				"",
				renderFlagsTable(command.flags),
				"",
				"</details>",
				""
			)
		} else {
			parts.push(renderFlagsTable(command.flags), "")
		}
	} else if (!command.args.length) {
		parts.push("This command takes no arguments or flags.", "")
	}

	return parts.join("\n")
}

/**
 * Render the published CLI reference page directly from the compiled command tree.
 * The same surface always yields the same text.
 */
export function renderRebuildCLIReference(surface: CLISurface): string {
	// oxlint-disable-next-line unicorn/no-array-reduce -- Total is fine here.
	const documentedCount = surface.documented.reduce((total, group) => total + group.commands.length, 0)
	const groupedCount = surface.totalCommands - documentedCount
	const coreCommands = surface.documented.find((group) => group.name === "")?.commands ?? []

	const sections: string[] = [
		FRONTMATTER,
		"",
		"# CLI command reference",
		"",
		`This reference covers the ${documentedCount} commands for parsing, geocoding, managing local data bundles, running HTTP servers, and auditing address registers. It's generated directly from the CLI's command specifications. Run \`mailwoman <command> --help\` to verify flags for your installed version.`,
		"",
		"## Common commands",
		"",
		renderTable(
			["Command", "Purpose", "Exit status"],
			[
				["`mailwoman --version`", "Print the installed `mailwoman` version.", "`0`"],
				[
					'`mailwoman parse "1600 Pennsylvania Ave NW, Washington, DC 20500"`',
					"Parse an address into labeled components with bundled weights.",
					"`0`",
				],
				[
					"`mailwoman data status places`",
					"Check whether the `places` bundle is installed (exits `1` if missing).",
					"`0` or `1`",
				],
				[
					"`mailwoman doctor --verbose`",
					"Inspect runtime, model weights, and geographic databases under `$MAILWOMAN_DATA_ROOT`.",
					"`0`",
				],
				[
					"`mailwoman serve --port 9895`",
					"Start the unified HTTP and OGC API server (parse, geocode, search, DGGS).",
					"Runs until stopped",
				],
			]
		),
		"",
		"See [Run the Mailwoman HTTP server](/tutorials/run-a-server) for server setup, [Data and locales](/reference/data-and-locales) for bundle prerequisites, and [Packages and runtime](/reference/packages-and-runtime) for environment variables.",
		"",
		"## Core command index",
		"",
		renderTable(
			["Command", "Summary"],
			coreCommands.map((command) => [
				`[\`mailwoman ${command.path}\`](#${commandAnchor(command.path)})`,
				firstSentence(command.description),
			])
		),
		"",
		"In the flag tables below, `--no-<name>` disables a default-on behavior, `environment-dependent` means the default resolves from an environment variable at run time, angle brackets (`<arg>`) denote required positional arguments, and square brackets (`[arg]`) denote optional ones.",
		"",
	]

	for (const group of surface.documented) {
		sections.push(`## ${groupHeading(group.name)}`, "")

		for (const command of group.commands) {
			sections.push(renderCommand(command))
		}
	}

	sections.push(
		"## Exit codes",
		"",
		"Every `mailwoman` command uses these exit statuses.",
		"",
		renderTable(
			["Code", "Meaning", "Next step"],
			[
				["`0`", "The command completed, or a verdict command passed.", "None."],
				[
					"`1`",
					"The command failed or returned a failing verdict.",
					"Read stdout and stderr. Expected errors print one message. Unexpected errors include a stack trace.",
				],
			]
		),
		"",
		"Two commands intentionally exit `0` when optional assets are absent:",
		"",
		"- `mailwoman doctor` exits `0` when core runtime and weights checks pass, even if optional geographic databases aren't installed yet.",
		"- `mailwoman parse` falls back to structural stages when neural weights are missing, prints a warning on `stderr`, and keeps `stdout` machine-readable.",
		"",
		"## Repository build and training groups",
		"",
		`The CLI defines ${groupedCount} additional commands across ${surface.undocumented.length} internal groups for building datasets and training models from repository inputs.`,
		"",
		renderTable(
			["Group", "Commands", "Purpose"],
			surface.undocumented.map((group) => [
				`\`mailwoman ${group.name}\``,
				String(group.commandCount),
				escapeCell(group.note),
			])
		),
		"",
		"## See also",
		"",
		"- [Library API](./library.mdx) — callable TypeScript and JavaScript interfaces.",
		"- [HTTP interfaces](./http.mdx) — native, OGC, and compatibility server routes.",
		"- [Packages and runtime](./packages-and-runtime.mdx) — Node requirements and environment settings.",
		"- [Data and locales](./data-and-locales.mdx) — downloadable bundles and locale overlays.",
		"- [Inspect a parse](../tutorials/inspect-a-parse.mdx) — walkthrough of a parse trace.",
		""
	)

	return `${sections.join("\n").replaceAll(/\n{3,}/g, "\n\n")}`
}

// #endregion

/**
 * The path of the generated page.
 */
export const OUTPUT_PATH = repoRootPath("docs", "articles", "reference", "cli.mdx")

/**
 * Collect the command surface and render the page without writing it.
 */
export async function generateCLIReference(): Promise<string> {
	const surface = await collectCLISurface()

	return renderRebuildCLIReference(surface)
}

if (import.meta.main) {
	const surface = await collectCLISurface()

	const rendered = renderRebuildCLIReference(surface)
	const existing = await readLocalTextFile(OUTPUT_PATH).catch(() => null)

	if (existing !== rendered) {
		await writeLocalFile(rendered, OUTPUT_PATH)
	}

	console.log(
		existing === rendered ? "docs/articles/reference/cli.mdx is current" : "Wrote docs/articles/reference/cli.mdx"
	)
}
