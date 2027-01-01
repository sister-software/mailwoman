// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Output goes through {@linkcode writeRawStdout} rather than Ink because an Ink frame at
 *   least as tall as the viewport emits `\x1b[2J\x1b[3J\x1b[H`, and `3J` wipes the scrollback.
 */

import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { ByteFormatter } from "@mailwoman/platform-node/fs/formatters"
import { repoRootPathBuilder } from "@mailwoman/platform-node/paths"

import { type CommandSpec, CommandTaskResult, type CommandComponent, useCommandTask, writeRawStdout } from "#cli-kit"
import {
	buildCommandGaps,
	inventorySentence,
	type InventoryEntry,
	licenseHint,
	Provenance,
	rebuildHint,
	sourceRecordsHint,
	takeInventory,
} from "#data/catalog/inventory"
import { readInstallationState } from "#data/catalog/state"
import { buildLayerReport, layerFamily, layerReportEntryLines, layerReportSummaryLines } from "#data/terms/layer-report"
import { readSourceLocations } from "#data/terms/source-locations"

export const description =
	"Report every database in the data root and whether it records how it was built. `layer_manifest` is " +
	"the interface (docs/engineering/reference/layer-interface.mdx). This report shows how much of the root implements it, " +
	"each license the manifests record with its obligations, and where a user obtains each source."

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "inventory",
	description,
	options: {
		"data-root": { type: "string", description: "Override the data root" },
		depth: {
			type: "string",
			description:
				"Directory levels to walk. Default 3. The db/ group is walked 4 levels, or to this depth when deeper",
		},
		all: {
			type: "boolean",
			default: false,
			description:
				"List every artifact with its build command, license, obligations and source locations. The default shows only the summary",
		},
		json: {
			type: "boolean",
			default: false,
			description:
				"Emit the report as JSON, with each database's license, obligations and source locations under `layers`",
		},
	},
} as const satisfies CommandSpec

/**
 * The rollup is the actionable view: one builder's identical defect across several
 * artifacts reads as one problem per layer family rather than one problem per file.
 */
function rollup(entries: readonly InventoryEntry[]): string[] {
	const by = new Map<string, { total: number; manifested: number; bytes: number }>()

	for (const entry of entries) {
		if (entry.provenance === Provenance.Foreign) continue

		const dir = layerFamily(entry.path)
		const current = by.get(dir) ?? { total: 0, manifested: 0, bytes: 0 }

		current.total++
		current.bytes += entry.bytes

		if (entry.provenance === Provenance.Manifested) {
			current.manifested++
		}

		by.set(dir, current)
	}

	return [...by]
		.toSorted((a, b) => b[1].bytes - a[1].bytes)
		.map(([dir, c]) => {
			const mark = c.manifested === c.total ? "✓" : c.manifested === 0 ? "✗" : "·"

			return `  ${mark} ${String(c.manifested).padStart(3)}/${String(c.total).padEnd(4)} ${ByteFormatter.formatSI(c.bytes).padStart(10)}  ${dir}`
		})
}

const InventoryCommand: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const dataRoot = options.dataRoot ?? dataRootPath()

		const report = await takeInventory({
			dataRoot,
			...(options.depth ? { maxDepth: Number(options.depth) } : {}),
			installation: await readInstallationState(dataRoot),
		})

		const layers = buildLayerReport(report, await readSourceLocations())

		if (options.json) {
			writeRawStdout({ ...report, layers })

			return { ok: true }
		}

		const lines = [
			`mailwoman data inventory`,
			``,
			inventorySentence(report),
			``,
			`by layer family:`,
			...rollup(report.entries),
			``,
			...layerReportSummaryLines(layers),
		]

		// A manifest whose build command cannot run documents no usable build, reported
		// separately from the count because these artifacts pass every "has a manifest" check.
		const repoRoot = repoRootPathBuilder()

		const manifested = report.entries.filter((e) => e.provenance === Provenance.Manifested)

		const broken = (
			await Promise.all(
				manifested.map(async (e) => ({ entry: e, gaps: await buildCommandGaps(e.manifest!.build_cmd, repoRoot) }))
			)
		).filter(({ gaps }) => gaps.length)

		if (broken.length) {
			lines.push(
				``,
				`${broken.length} manifested artifact(s) record a build command that does not resolve in this repo:`,
				...broken.map(
					({ entry, gaps }) =>
						`  ✗ ${entry.path}\n      ${entry.manifest!.build_cmd}\n      missing: ${gaps.join(", ")}`
				)
			)
		}

		if (report.entries.some((e) => e.linkTarget)) {
			lines.push(``, `symlinked — the live choice, recorded nowhere else:`)

			for (const entry of report.entries.filter((e) => e.linkTarget)) {
				lines.push(`  ${entry.path} → ${entry.linkTarget}`)
			}
		}

		if (options.all) {
			lines.push(``, `every artifact:`)

			const layerEntries = new Map(layers.entries.map((entry) => [entry.path, entry]))

			for (const entry of report.entries) {
				lines.push(
					`  ${entry.provenance.padEnd(14)} ${ByteFormatter.formatSI(entry.bytes).padStart(10)}  ${entry.path}${entry.selection ? `  (${entry.selection})` : ""}`
				)

				lines.push(`  ${" ".repeat(14)} ${" ".repeat(10)}  ↳ ${rebuildHint(entry)}`)

				const terms = licenseHint(entry)

				if (terms) {
					lines.push(`  ${" ".repeat(14)} ${" ".repeat(10)}  ↳ ${terms}`)
				}

				const inputs = sourceRecordsHint(entry)

				if (inputs) {
					lines.push(`  ${" ".repeat(14)} ${" ".repeat(10)}  ↳ input records: ${inputs}`)
				}

				const layer = layerEntries.get(entry.path)

				for (const line of layer ? layerReportEntryLines(layer) : []) {
					lines.push(`  ${" ".repeat(14)} ${" ".repeat(10)}  ↳ ${line}`)
				}
			}
		} else {
			lines.push(
				``,
				`Pass --all to list every artifact with the command that would rebuild it, its license and its sources.`
			)
		}

		writeRawStdout(`${lines.join("\n")}\n`)

		return { ok: true }
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	return null
}

export default InventoryCommand
