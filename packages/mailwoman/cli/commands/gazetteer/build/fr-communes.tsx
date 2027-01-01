// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer build fr-communes` — French communes missing from Who's On First
 *   (post-2016 communes nouvelles and overseas DOM-TOM communes) from Base Adresse Nationale
 *   département CSV dumps (`etalab-2.0`), each row scoped to its parent WOF region.
 *
 *   Sealed 0444.
 *   The pipeline module is lazy-imported so `--help` never faults without optional peers.
 */

import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"

import { type CommandComponent, type CommandSpec, CommandTaskResult, useCommandTask, useStageProgress } from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "fr-communes",
	description: "Build the French BAN missing-communes locality database.",
	options: {
		"csv-dir": {
			type: "string",
			description: "BAN département CSV directory. Default <cache-root>/sources/ban",
		},
		depts: {
			type: "string",
			description: "Comma-separated département codes to scan (default all dumps in csv-dir)",
		},
		admin: {
			type: "string",
			description: "Admin WOF database. Default <data-root>/db/wof/admin-global-priority.db",
		},
		out: {
			type: "string",
			description: "Output database. Default <data-root>/db/wof/localities-fr-ban.db",
		},
		release: {
			type: "string",
			description: "BAN release label recorded in the manifest (default today's UTC date)",
		},
	},
} as const satisfies CommandSpec

const GazetteerBuildFRCommunes: CommandComponent<typeof spec> = ({ options }) => {
	const progress = useStageProgress()

	const state = useCommandTask(async () => {
		const { buildFRCommunesDatabase } = await import("@mailwoman/gazetteer/tools/pipeline/fr/communes")

		const result = await buildFRCommunesDatabase({
			csvDir: options.csvDir,
			depts: options.depts ? extractDelimited(options.depts) : undefined,
			adminPath: options.admin,
			out: options.out,
			release: options.release,
			onProgress: progress.report,
		})

		const breakdown = Object.entries(result.byCountry)
			.toSorted(([a], [b]) => a.localeCompare(b))
			.map(([cc, count]) => `${cc}:${count}`)
			.join(", ")

		return [
			`fr-communes: ${result.inserted} missing communes inserted (${result.scoped} scoped to a WOF region, ` +
				`${result.coveredByAdmin} already covered across ${result.departmentsScanned} départements) → ${result.out} — sealed 0444`,
			...(breakdown ? [`by country: ${breakdown}`] : []),
		].join("\n")
	})

	return <CommandTaskResult state={state} progress={progress} />
}

export default GazetteerBuildFRCommunes
