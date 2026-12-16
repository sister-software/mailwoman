#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Command-line entry point for `npm create mailwoman`.
 */

import { spawnSync } from "node:child_process"
import { relative } from "node:path"
import { createInterface } from "node:readline/promises"

import {
	detectPackageManager,
	isProxyAdapter,
	isTemplateID,
	type PackageManager,
	parseCLIArgs,
	PROXY_ADAPTERS,
	type ProxyAdapter,
	readOwnVersion,
	scaffoldProject,
	TEMPLATES,
	type TemplateID,
} from "#index"

function printHelp(): void {
	const lines = [
		"Usage: create-mailwoman [target-dir] [options]",
		"",
		"Options:",
		"  -t, --template <name>         Starter template name",
		"  --adapter <name>              Proxy adapter for drop-in-proxy (nominatim, photon, libpostal, all)",
		"  --with-os                     Include opt-in OS Data Hub delegation in byod-address-layer",
		"  --pm <manager>                Package manager (npm, yarn, pnpm, bun)",
		"  --mailwoman-version <semver>  Override pinned Mailwoman version",
		"  -y, --yes                     Accept defaults without interactive prompts",
		"  --install / --no-install      Run or skip dependency installation",
		"  --force                       Write into a non-empty target directory",
		"  --list                        List available templates and exit",
		"  -v, --version                 Print version and exit",
		"  -h, --help                    Print help and exit",
		"",
		"Templates:",
		...TEMPLATES.map((item) => `  ${item.id.padEnd(20)} ${item.summary}`),
	]

	process.stdout.write(`${lines.join("\n")}\n`)
}

function formatRunCommand(pm: PackageManager, cmd: string): string {
	if (!cmd.startsWith("npm run ")) return cmd

	const script = cmd.slice("npm run ".length)

	if (pm === "yarn") return `yarn ${script}`

	if (pm === "pnpm") return `pnpm ${script}`

	if (pm === "bun") return `bun run ${script}`

	return cmd
}

async function run(): Promise<void> {
	const parsed = parseCLIArgs(process.argv.slice(2))

	if (parsed.help) {
		printHelp()

		return
	}

	if (parsed.version) {
		process.stdout.write(`${await readOwnVersion()}\n`)

		return
	}

	if (parsed.list) {
		for (const item of TEMPLATES) {
			process.stdout.write(`${item.id}\t${item.summary}\n`)
		}

		return
	}

	const interactive = Boolean(process.stdin.isTTY && !parsed.yes && (!parsed.template || !parsed.targetDir))
	let template: TemplateID | undefined = parsed.template
	let adapter: ProxyAdapter = parsed.adapter ?? "nominatim"
	let targetDir = parsed.targetDir
	let withOS = parsed.withOS
	let shouldInstall = parsed.install

	if (interactive) {
		const rl = createInterface({ input: process.stdin, output: process.stdout })

		try {
			if (!template) {
				process.stdout.write("Choose a Mailwoman starter template:\n")

				TEMPLATES.forEach((item, index) => {
					process.stdout.write(`  ${index + 1}. ${item.id} — ${item.summary}\n`)
				})

				const answer = (await rl.question("Template [1-5] (default 1): ")).trim()

				if (!answer) {
					template = TEMPLATES[0]!.id
				} else if (isTemplateID(answer)) {
					template = answer
				} else {
					const idx = Number.parseInt(answer, 10) - 1

					if (Number.isNaN(idx) || idx < 0 || idx >= TEMPLATES.length) {
						throw new Error(`Invalid selection "${answer}".`)
					}

					template = TEMPLATES[idx]!.id
				}
			}

			if (template === "drop-in-proxy" && !parsed.adapter) {
				const answer = (await rl.question(`Compatibility adapter (${PROXY_ADAPTERS.join("/")}) [nominatim]: `)).trim()

				if (answer) {
					if (!isProxyAdapter(answer)) {
						throw new Error(`Unknown adapter "${answer}".`)
					}

					adapter = answer
				}
			}

			if (template === "byod-address-layer" && !parsed.withOS) {
				const answer = (await rl.question("Include optional OS Data Hub API delegation helper? [y/N]: "))
					.trim()
					.toLowerCase()

				withOS = answer === "y" || answer === "yes"
			}

			if (!targetDir) {
				const fallback = `mailwoman-${template}`
				const answer = (await rl.question(`Target directory [${fallback}]: `)).trim()

				targetDir = answer || fallback
			}

			const meta = TEMPLATES.find((item) => item.id === template)!

			if (shouldInstall == null && meta.hasNodeDependencies) {
				const answer = (await rl.question("Install dependencies now? [Y/n]: ")).trim().toLowerCase()

				shouldInstall = answer !== "n" && answer !== "no"
			}
		} finally {
			rl.close()
		}
	}

	if (!template) {
		throw new Error("Missing --template <name>. Run with --list to see available templates.")
	}

	const resolvedTarget = targetDir ?? `mailwoman-${template}`
	const pm = parsed.packageManager ?? detectPackageManager(process.env["npm_config_user_agent"])
	const meta = TEMPLATES.find((item) => item.id === template)!

	const result = await scaffoldProject({
		template,
		targetDir: resolvedTarget,
		mailwomanVersion: parsed.mailwomanVersion,
		adapter,
		withOS,
		force: parsed.force,
	})

	process.stdout.write(
		`Created ${result.template} (Mailwoman ${result.mailwomanVersion}) in ${result.targetDir} (${result.filesWritten.length} files).\n`
	)

	const runInstall = (shouldInstall ?? true) && meta.hasNodeDependencies

	if (runInstall) {
		process.stdout.write(`Installing dependencies with ${pm}...\n`)
		const installResult = spawnSync(pm, ["install"], { cwd: result.targetDir, stdio: "inherit" })

		if (installResult.status !== 0) {
			throw new Error(`${pm} install exited with status ${installResult.status ?? "unknown"}.`)
		}
	}

	const relDir = relative(process.cwd(), result.targetDir) || "."

	process.stdout.write("\nNext steps:\n")
	process.stdout.write(`  cd ${relDir}\n`)

	if (!runInstall && meta.hasNodeDependencies) {
		process.stdout.write(`  ${pm} install\n`)
	}

	for (const step of meta.nextSteps) {
		process.stdout.write(`  ${formatRunCommand(pm, step)}\n`)
	}
}

run().catch((error: unknown) => {
	const message = error instanceof Error ? error.message : String(error)

	process.stderr.write(`create-mailwoman: ${message}\n`)
	process.exit(1)
})
