#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The mwops entry point checks which checkout supplies repoRootPath.
 *
 *   A nested worktree can resolve workspace packages from the checkout above it.
 *   In that case, `yarn clean` would delete the other checkout's build output.
 */

// oxlint-disable-next-line typescript/no-restricted-imports -- The resolver must run before Node can import platform-node.
import { registerHooks } from "node:module"

// oxlint-disable-next-line sister-software/no-process-globals -- The package that provides cliArguments may still be unlinked.
const [verb, name] = process.argv.slice(2, 4)
const cleaning = verb === "release" && (name === "clean" || name === "release.clean")

// After a pull, yarn clean can precede the install that links new workspaces.
// Try normal resolution first so the locality check still sees links to another checkout.
if (cleaning) {
	registerHooks({
		resolve(specifier, context, nextResolve) {
			try {
				return nextResolve(specifier, context)
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ERR_MODULE_NOT_FOUND") throw error

				const workspace = ["platform-node", "sdk"].find((key) => specifier.startsWith(`@mailwoman/${key}/`))

				if (!workspace) throw error

				// Node uses the package's exports map for imports from within the package.
				const parentURL = new URL(`../../packages/${workspace}/package.json`, import.meta.url).href

				return nextResolve(specifier, { ...context, parentURL })
			}
		},
	})
}

const [{ assertCheckoutLocality }, { runCLICommand }] = await Promise.all([
	import("@mailwoman/platform-node/module/checkout-locality"),
	import("@mailwoman/platform-node/scripting/command"),
])

process.exitCode =
	(await runCLICommand(async () => {
		await assertCheckoutLocality(import.meta.dirname)

		const [{ repoRootPath }, { cliArguments }] = await Promise.all([
			import("@mailwoman/platform-node/paths"),
			import("@mailwoman/platform-node/scripting/arguments"),
		])

		const repoRoot = repoRootPath()
		const args = [...cliArguments()]

		if (cleaning) {
			const [{ cleanOperation }, { runResolvedOperation }] = await Promise.all([
				import("#release-kit/operations/clean"),
				import("#ops-cli/run-operation"),
			])

			return runResolvedOperation({
				verb: "release",
				operation: cleanOperation,
				flags: args.slice(2),
				io: {
					stdout: (text) => process.stdout.write(text),
					stderr: (text) => process.stderr.write(text),
				},
				buildContext: (base) => ({ ...base, repoRoot }),
			})
		}

		const [{ trackedFiles }, { dispatch }] = await Promise.all([
			import("@mailwoman/platform-node/repo/git"),
			import("#ops-cli/dispatch"),
		])

		return dispatch(args, {
			stdout: (text) => process.stdout.write(text),
			stderr: (text) => process.stderr.write(text),
			repoRoot,
			trackedFiles: () => trackedFiles(repoRoot),
			watchInterrupts: () => {
				const controller = new AbortController()

				for (const signalName of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
					process.once(signalName, () => controller.abort(new Error(`received ${signalName}`)))
				}

				return controller.signal
			},
		})
	})) ?? 0
