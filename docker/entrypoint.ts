// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Container entrypoint that dispatches server startup, drop-in server shorthands,
 * `mailwoman` CLI subcommands, and backward-compatible script overrides.
 *
 * When started with no arguments and `MAILWOMAN_AUTO_PULL` is set without an existing
 * candidate gazetteer, it runs `mailwoman data pull` before starting `./server.ts`.
 */

import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { pathToFileURL } from "@mailwoman/platform-node/module/file-url"
import { resolvePackageCommand } from "@mailwoman/platform-node/module/package-command"
import { cliArguments, scriptEntryPath } from "@mailwoman/platform-node/scripting/arguments"
import { spawnProcess } from "@mailwoman/platform-node/scripting/process"
import { resolveCandidateDBPath } from "mailwoman/engine/resolver-backend"
import { $public } from "mailwoman/env"

interface PackageBinTarget {
	readonly packageName: string
	readonly binName: string
}

const MAILWOMAN_CLI_TARGET: PackageBinTarget = {
	packageName: "mailwoman",
	binName: "mailwoman",
}

const DROP_IN_TARGETS: Readonly<Record<string, PackageBinTarget>> = {
	nominatim: { packageName: "@mailwoman/nominatim", binName: "nominatim" },
	photon: { packageName: "@mailwoman/photon", binName: "photon" },
	libpostal: { packageName: "@mailwoman/libpostal", binName: "libpostal" },
}

const SCRIPT_EXTENSIONS = [".ts", ".js", ".mjs", ".cjs"] as const
const SCRIPT_PREFIXES = ["./", "../", "/"] as const
const NODE_EVAL_FLAGS = new Set(["-e", "--eval", "-p", "--print"])
const FORWARDED_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const

/**
 * Action resolved by {@link resolveEntrypointAction} from container command arguments.
 */
export type EntrypointAction =
	| { readonly kind: "server" }
	| {
			readonly kind: "dropin"
			readonly name: string
			readonly packageName: string
			readonly binName: string
			readonly args: readonly string[]
	  }
	| {
			readonly kind: "cli"
			readonly packageName: string
			readonly binName: string
			readonly args: readonly string[]
	  }
	| { readonly kind: "script"; readonly script: string; readonly args: readonly string[] }
	| { readonly kind: "node"; readonly args: readonly string[] }

/**
 * Parses `MAILWOMAN_AUTO_PULL` into an ordered list of bundle names.
 *
 * Accepts comma- or whitespace-separated values and returns an empty list when unset or blank.
 */
export function parseAutoPullBundles(raw?: string | null): string[] {
	if (!raw) return []

	return raw.match(/[^\s,]+/gu) ?? []
}

function isScriptPath(token: string): boolean {
	return (
		SCRIPT_PREFIXES.some((prefix) => token.startsWith(prefix)) ||
		SCRIPT_EXTENSIONS.some((extension) => token.endsWith(extension))
	)
}

function isNodeEvalFlag(token: string): boolean {
	return NODE_EVAL_FLAGS.has(token) || token.startsWith("-e=") || token.startsWith("--eval=")
}

/**
 * Resolves container arguments into the server, drop-in, CLI, or script action to run.
 */
export function resolveEntrypointAction(argv: readonly string[]): EntrypointAction {
	if (!argv.length) {
		return { kind: "server" }
	}

	const [first, ...rest] = argv

	if (first === "node" && rest.length) {
		return resolveEntrypointAction(rest)
	}

	if (first === "mailwoman") {
		return {
			kind: "cli",
			...MAILWOMAN_CLI_TARGET,
			args: rest,
		}
	}

	if (first === "server.ts" || first === "./server.ts") {
		if (!rest.length) {
			return { kind: "server" }
		}

		return { kind: "script", script: first, args: rest }
	}

	if (first && isNodeEvalFlag(first)) {
		return { kind: "node", args: argv }
	}

	if (first && Object.hasOwn(DROP_IN_TARGETS, first)) {
		return {
			kind: "dropin",
			name: first,
			...DROP_IN_TARGETS[first]!,
			args: rest.length ? rest : ["serve"],
		}
	}

	if (first && isScriptPath(first)) {
		return { kind: "script", script: first, args: rest }
	}

	return {
		kind: "cli",
		...MAILWOMAN_CLI_TARGET,
		args: argv,
	}
}

async function runChild(file: string, args: readonly string[]): Promise<number> {
	return new Promise<number>((resolve, reject) => {
		const child = spawnProcess(file, args, { stdio: "inherit" })

		const listeners: Array<readonly [NodeJS.Signals, () => void]> = FORWARDED_SIGNALS.map((signal) => {
			const handler = () => {
				child.kill(signal)
			}

			process.on(signal, handler)

			return [signal, handler] as const
		})

		const cleanup = () => {
			for (const [signal, handler] of listeners) {
				process.off(signal, handler)
			}
		}

		child.once("error", (error) => {
			cleanup()
			reject(error)
		})

		child.once("exit", (code, signal) => {
			cleanup()

			if (code != null) {
				resolve(code)

				return
			}

			resolve(signal ? 1 : 0)
		})
	})
}

async function runPackageCLI(target: PackageBinTarget, args: readonly string[]): Promise<number> {
	const command = await resolvePackageCommand(import.meta.url, target.packageName, target.binName)

	return runChild(command.file, [...command.argv, ...args])
}

async function runAutoPullIfConfigured(): Promise<number> {
	const bundles = parseAutoPullBundles($public.MAILWOMAN_AUTO_PULL)

	if (!bundles.length) return 0

	const dataRoot = dataRootPath()
	const existing = await resolveCandidateDBPath(null, dataRoot)

	if (existing) return 0

	console.error(
		`[mailwoman] no gazetteer at ${dataRoot} — running data pull ${bundles.join(" ")} (MAILWOMAN_AUTO_PULL)`
	)

	const exitCode = await runPackageCLI(MAILWOMAN_CLI_TARGET, ["data", "pull", ...bundles])

	if (exitCode !== 0) {
		console.error(
			`[mailwoman] MAILWOMAN_AUTO_PULL failed with exit code ${exitCode}. ` +
				`If ${dataRoot} is mounted read-only (:ro), pull data into a writable volume first or mount ${dataRoot} read-write.`
		)
	}

	return exitCode
}

async function main(): Promise<void> {
	const action = resolveEntrypointAction(cliArguments())

	if (action.kind === "server") {
		const pullCode = await runAutoPullIfConfigured()

		if (pullCode !== 0) {
			process.exit(pullCode)
		}

		const serverURL = new URL("./server.ts", import.meta.url).href
		await import(serverURL)

		return
	}

	let exitCode: number

	if (action.kind === "cli" || action.kind === "dropin") {
		exitCode = await runPackageCLI(action, action.args)
	} else if (action.kind === "node") {
		exitCode = await runChild(process.execPath, action.args)
	} else {
		exitCode = await runChild(process.execPath, [action.script, ...action.args])
	}

	if (exitCode !== 0) {
		process.exit(exitCode)
	}
}

const isDirectEntry = pathToFileURL(scriptEntryPath()).href === import.meta.url

if (isDirectEntry) {
	await main()
}
