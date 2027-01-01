// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds the US address layer from the NAD, Overture and OpenAddresses sources the register admits.
 */

import { OVERTURE_ADDRESSES_RELEASE } from "@mailwoman/core/asset/overture-pins"
import { allKeyed } from "@mailwoman/core/async/promises"
import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { EXCLUDE_SHARE_ALIKE_SOURCES, EXCLUDE_UNREAD_SOURCES } from "@mailwoman/source-register/us/rights"

import {
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	type CommandComponent,
	useCommandTask,
} from "#cli-kit"

/**
 * Declares the options of `mailwoman situs layer`.
 */
export const spec = {
	name: "layer",
	description: "Build the US address layer, one lookup.db and detail.db per state",
	options: {
		"layer-version": { type: "string", description: "The layer version, an ISO date such as 2026-11-08" },
		root: {
			type: "string",
			description:
				"The directory to build addresses/ under (default: the data root's db). Readers serve the newest version under the data root's db, so a candidate built for verification goes elsewhere",
		},
		"base-version": {
			type: "string",
			description:
				"The published version whose regions a new version's first build keeps for the states it does not rebuild",
		},
		states: { type: "string", description: "Comma-separated USPS state codes to build (default: every state and DC)" },
		omit: {
			type: "string",
			description: "Comma-separated regions to build but leave out of the manifest, such as us-hi",
		},
		release: {
			type: "string",
			default: OVERTURE_ADDRESSES_RELEASE,
			description: "Overture release whose addresses-us.parquet supplies the non-NAD rows",
		},
		plan: { type: "string", description: "OpenAddresses plan JSON listing each run's member and recorded license" },
		"exclude-unread-sources": {
			type: "boolean",
			default: EXCLUDE_UNREAD_SOURCES,
			description:
				"Exclude sources whose register terms are unread or that have no register row. Refused sources are always excluded",
		},
		"exclude-share-alike": {
			type: "boolean",
			default: EXCLUDE_SHARE_ALIKE_SOURCES,
			description: "Exclude sources whose elected terms impose a share-alike obligation (such as CC-BY-SA)",
		},
		jobs: {
			type: "number",
			default: 1,
			description: "States to build at once, each in its own worker process of up to 6 GB heap",
		},
		resume: {
			type: "boolean",
			default: false,
			description: "Keep each region this version already holds, from its build.json, and build the others",
		},
	},
} as const satisfies CommandSpec

/**
 * Builds every requested state's address layer under `db/addresses/us-<state>/<version>/`
 * and writes the US manifest.
 *
 * It prints each state's record counts by source and each source the register excludes.
 */
const SitusAddressLayer: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const version = options.layerVersion

		if (!version || !/^\d{4}-\d{2}-\d{2}$/u.test(version)) {
			throw new CommandError("--layer-version is required, as an ISO date such as 2026-11-08")
		}

		if (!options.plan) throw new CommandError("--plan is required: the OpenAddresses plan JSON")

		const {
			dataRoot: { currentSourcePath, dataRootPath, snapshotSourcePath },
			readers: { readLocalJSONFile },
			paths: { repoRootPath },
			stampManifest: { buildSHA },
			nad: { nadReleaseParquetPath },
			layer: { buildUSAddressLayer },
			paths2: { wofDatabasePath },
		} = await allKeyed({
			dataRoot: import("@mailwoman/platform-node/data-root"),
			readers: import("@mailwoman/platform-node/fs/readers"),
			paths: import("@mailwoman/platform-node/paths"),
			stampManifest: import("@mailwoman/gazetteer/tools/pipeline/manifest/stamp-manifest"),
			nad: import("@mailwoman/corpus/sdk/us/fetch/nad"),
			layer: import("@mailwoman/corpus/sdk/us/address-records/layer"),
			paths2: import("@mailwoman/resolver-wof-sqlite/paths"),
		})

		const lines: string[] = []

		const result = await buildUSAddressLayer({
			root: options.root ?? dataRootPath("db"),
			version,
			...(options.baseVersion ? { baseVersion: options.baseVersion } : {}),
			nadParquet: await nadReleaseParquetPath(),
			overtureParquet: snapshotSourcePath("overture", options.release, "addresses-us.parquet"),
			openAddresses: { plan: await readLocalJSONFile(options.plan), cache: currentSourcePath("openaddresses") },
			...(options.states ? { states: extractDelimited(options.states) } : {}),
			...(options.omit ? { omitFromManifest: extractDelimited(options.omit) } : {}),
			buildSHA: buildSHA(repoRootPath()),
			adminDatabase: wofDatabasePath("admin-global-priority.db"),
			jobs: options.jobs,
			resume: options.resume,
			excludeUnreadSources: options.excludeUnreadSources,
			excludeShareAlikeSources: options.excludeShareAlike,
			onState: (build) => {
				const refused: Record<string, number> = {}

				for (const reasons of Object.values(build.refused)) {
					for (const [reason, count] of Object.entries(reasons)) {
						refused[reason] = (refused[reason] ?? 0) + count
					}
				}

				const refusedText = Object.entries(refused)
					.map(([reason, count]) => `${count.toLocaleString()} ${reason}`)
					.join(", ")

				const formsText =
					typeof build.localityFormsPerRecord === "number"
						? `, ${build.localityFormsPerRecord.toFixed(2)} locality forms/addr`
						: ""

				const line =
					`${build.state}: ${build.records.toLocaleString()} records ` +
					`(NAD ${build.nad.toLocaleString()}, Overture ${build.overture.toLocaleString()}, ` +
					`OpenAddresses ${build.openAddresses.toLocaleString()} from ${build.runs} runs${formsText}) in ${build.seconds} s` +
					(refusedText ? `; refused ${refusedText}` : "")

				lines.push(line)

				console.error(line)

				const gaps = [
					...build.excluded.map((gap) => ["excluded", gap] as const),
					...build.admittedUnread.map((gap) => ["admitted", gap] as const),
				]

				for (const [verdict, { source, reason, registerSources, because }] of gaps) {
					const rows = registerSources.length ? ` (register ${registerSources.join(", ")})` : ""
					const gapLine = `  ${verdict} ${source}: ${reason}${rows}: ${because}`

					lines.push(gapLine)

					console.error(gapLine)
				}
			},
		})

		lines.push(
			`runs the register excludes: ${result.refusedRuns}; runs absent from the cache: ${result.missingRuns}`,
			`manifest: ${result.manifest}`
		)

		return lines
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	return <CommandSummaryLines lines={state.result} />
}

export default SitusAddressLayer
