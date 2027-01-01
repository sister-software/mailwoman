// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import { pathToFileURL } from "@mailwoman/platform-node/module/file-url"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { optionPropertyName } from "@mailwoman/platform-node/scripting/arguments"
import { createElement } from "react"
import type { ComponentType } from "react"
import { Globerator } from "spliterator/node/fs"

import {
	commandPathCandidates,
	declaredCommandDescription,
	declaredCommandName,
	isPrefixDirectoryFor,
} from "#cli/native/command/names"
import { CLIUsageError, type CommandSpec, parseCommand, renderCommandHelp, renderInkCommand } from "#cli/native/spec"

interface CommandModule {
	spec?: CommandSpec
	run?: (args: readonly string[]) => Promise<number>
	default?: ComponentType<{ options: unknown; args: unknown[]; typed: ReadonlySet<string> }>
}

/**
 * The compiled command tree.
 *
 * The commands are TSX.
 * Node loads TSX only after compilation.
 *
 * The router therefore reads `out/cli/commands/` even when the package's `#` imports have handed
 * it the source router, anchored at the package rather than counted in `..` from this file.
 */
const COMMANDS_ROOT = pathToFileURL(`${resolvePackagePath("mailwoman", "out", "cli", "commands")}/`)

const commandURL = (parts: readonly string[], index = false): URL =>
	new URL(`${parts.join("/")}${index ? "/index" : ""}.js`, COMMANDS_ROOT)

/**
 * What a user types rather than what the files are called: a prefix directory contributes
 * its children as `<directory>-<child>` rather than itself.
 */
async function listCommandNames(directory: URL): Promise<string[]> {
	const entries = await Globerator.from("*", { cwd: directory, withFileTypes: true, onlyFiles: false }).toArray()
	const names: string[] = []

	for (const entry of entries) {
		if (entry.isFile() && entry.name.endsWith(".js") && entry.name !== "index.js") {
			names.push(entry.name.replace(/\.js$/u, ""))

			continue
		}

		if (!entry.isDirectory()) continue

		const nested = new URL(`${entry.name}/`, directory)
		const children = await Globerator.from("*", { cwd: nested, withFileTypes: true, onlyFiles: false }).toArray()
		const hasIndex = children.some((child) => child.isFile() && child.name === "index.js")

		const commands = children.filter(
			(child) => child.isFile() && child.name.endsWith(".js") && child.name !== "index.js"
		)

		// A prefix directory offers no command of its own and every command under it declares the
		// directory's name as its prefix, unlike a namespace that looks identical from outside.
		const declared = hasIndex
			? []
			: await Promise.all(
					commands.map(async (child) =>
						declaredCommandName(await readLocalTextFile(new URL(child.name, nested)), child.name.replace(/\.js$/u, ""))
					)
				)

		if (isPrefixDirectoryFor(entry.name, declared)) {
			names.push(...declared)

			continue
		}

		names.push(entry.name)
	}

	return names
}

/**
 * The path segments one typed command name resolves to under `within`,
 * trying the literal spelling first and only then the prefix-directory readings,
 * so the layout can change without renaming anything the user types.
 */
async function resolveSegment(within: readonly string[], segment: string): Promise<string[] | null> {
	for (const candidate of commandPathCandidates(segment)) {
		const parts = [...within, ...candidate]

		if ((await tryStat(commandURL(parts))) || (await tryStat(commandURL(parts, true)))) return candidate

		if (await tryStat(new URL(`${parts.join("/")}/`, COMMANDS_ROOT))) return candidate
	}

	return null
}

async function runCommand(module: CommandModule, commandPath: string, argv: readonly string[]): Promise<number> {
	if (!module.spec) throw new TypeError(`Command ${commandPath} does not export a CommandSpec.`)

	if (!module.run && !module.default) throw new TypeError(`Command ${commandPath} has no executable component.`)
	const spec = { ...module.spec, name: commandPath }
	const parsed = parseCommand(spec, argv)

	if (parsed.values.help === true) {
		process.stdout.write(`${await renderCommandHelp(spec)}\n`)

		return 0
	}

	if (module.run) {
		return module.run(argv)
	}

	const options = Object.fromEntries(
		Object.entries(parsed.values).map(([name, value]) => [optionPropertyName(name), value])
	)

	return renderInkCommand(createElement(module.default!, { options, args: parsed.positionals, typed: parsed.typed }))
}

const COMMAND_GROUP_SUMMARIES: Readonly<Record<string, string>> = {
	clients: "Generate typed HTTP SDK clients from the OpenAPI schema.",
	cloudflare: "Bootstrap R2 data buckets and verify Cloudflare Workers replicas.",
	corpus: "Build, inspect, and manage training corpora.",
	coverage: "Report per-jurisdiction data and locale coverage.",
	data: "Pull, inspect, build, and prune local geographic data bundles.",
	dev: "Developer utilities and artifact generators.",
	eval: "Run parser and geocoder evaluation harnesses.",
	filer: "Build and inspect regulatory filing layers.",
	gazetteer: "Build and inspect Who's On First and street gazetteers.",
	gnaf: "Inspect and build Australian G-NAF address layers.",
	parse: "Parse an address into labeled components without gazetteer lookup.",
	placer: "Inspect and probe country-placement models.",
	poi: "Build and query point-of-interest layers.",
	registry: "Run and inspect address-registry batch pipelines.",
	release: "Stage and verify model weight releases.",
	situs: "Build and inspect address-point and interpolation layers.",
	skill: "Install or update Mailwoman coding-agent skills.",
	tiger: "Fetch and process US Census TIGER/Line datasets.",
	tiles: "Build vector tile overlays and map assets.",
	train: "Prepare, audit, and launch model training runs.",
	wof: "Inspect and maintain Who's On First source repositories.",
}

async function readCommandSummary(directory: URL, name: string): Promise<string> {
	for (const candidateParts of commandPathCandidates(name)) {
		const joined = candidateParts.join("/")
		const directFile = new URL(`${joined}.js`, directory)
		const indexFile = new URL(`${joined}/index.js`, directory)

		for (const candidate of [directFile, indexFile]) {
			if (await tryStat(candidate)) {
				const description = declaredCommandDescription(await readLocalTextFile(candidate))

				if (description) return description
			}
		}
	}

	return directory.href === COMMANDS_ROOT.href ? (COMMAND_GROUP_SUMMARIES[name] ?? "") : ""
}

async function groupHelp(parts: readonly string[]): Promise<number> {
	const directory = new URL(`${parts.join("/")}/`, COMMANDS_ROOT)
	const commands = (await listCommandNames(directory)).toSorted()

	const entries = await Promise.all(
		commands.map(async (command) => [command, await readCommandSummary(directory, command)] as const)
	)

	const width = Math.max(18, ...entries.map(([name]) => name.length + 2))

	process.stdout.write(`Usage: mailwoman ${parts.join(" ")} <command> [options]\n\nCommands:\n`)

	for (const [command, summary] of entries) {
		process.stdout.write(summary ? `  ${command.padEnd(width)}${summary}\n` : `  ${command}\n`)
	}

	return 0
}

async function rootHelp(): Promise<number> {
	const filesystemCommands = await listCommandNames(COMMANDS_ROOT)

	const { nativeCommandRoutes } = await import("#cli/native/router")

	const summaries = await Promise.all(
		filesystemCommands.map(async (name) => [name, await readCommandSummary(COMMANDS_ROOT, name)] as const)
	)

	const commands = new Map<string, string>(summaries)

	for (const [name, route] of Object.entries(nativeCommandRoutes)) {
		commands.set(name, route.summary)
	}

	const sorted = [...commands].toSorted(([a], [b]) => a.localeCompare(b))
	const width = Math.max(18, ...sorted.map(([name]) => name.length + 2))

	process.stdout.write("Usage: mailwoman <command> [options]\n\nCommands:\n")

	for (const [name, summary] of sorted) {
		process.stdout.write(summary ? `  ${name.padEnd(width)}${summary}\n` : `  ${name}\n`)
	}

	process.stdout.write("\nOptions:\n  -h, --help        Show help\n  -v, --version     Show version\n")

	return 0
}

export async function dispatchCommand(argv: readonly string[]): Promise<number> {
	if (!argv.length || argv[0] === "--help" || argv[0] === "-h") return rootHelp()
	const commandParts: string[] = []

	// The path each accepted segment resolved to.
	// It differs from `commandParts`, the name the user typed, whenever a prefix
	// directory stands between them.
	const filesystemParts: string[] = []

	for (const value of argv) {
		if (value.startsWith("-")) break

		const resolved = await resolveSegment(filesystemParts, value)

		if (!resolved) break

		filesystemParts.push(...resolved)
		commandParts.push(value)
	}

	if (!commandParts.length) {
		throw new CLIUsageError(`Unknown command: ${argv[0] ?? "(none)"}.\nRun 'mailwoman --help' for available commands.`)
	}

	const direct = commandURL(filesystemParts)
	const index = commandURL(filesystemParts, true)
	const selected = (await tryStat(direct)) ? direct : (await tryStat(index)) ? index : null

	if (!selected) return groupHelp(filesystemParts)

	// effect-loads: packages/mailwoman/cli/commands
	return import(selected.href).then((module) =>
		runCommand(module, commandParts.join(" "), argv.slice(commandParts.length))
	)
}
