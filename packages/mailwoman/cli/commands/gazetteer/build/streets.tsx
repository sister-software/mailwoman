// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `mailwoman gazetteer build streets` builds schema v2 permissive street tables.
 *
 * It writes a per-country `manifest.json` and optionally updates `streets/index.json`
 * from any registered national road-network adapter.
 * Each SQLite artifact is sealed 0444.
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import type { StreetTableCounts } from "@mailwoman/gazetteer/tools/pipeline/streets"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { stringifyJSON } from "@mailwoman/sdk/values/json"

import {
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	type CommandComponent,
	useCommandTask,
	useStageProgress,
} from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "streets",
	description: "Build schema v2 street tables and manifests from a national road-network adapter.",
	options: {
		source: {
			type: "string",
			required: true,
			choices: [
				"au-roads",
				"br-ibge",
				"ca-statcan",
				"ch-swisstopo",
				"es-ign",
				"fi-digiroad",
				"fr-bd-topo",
				"gb-os-open-roads",
				"jp-gsi",
				"mx-inegi",
				"nl-nwb",
				"no-elveg",
				"nz-linz",
				"sg-lta",
				"tw-moi",
				"us-tiger",
				"za-municipal",
			],
			description:
				"Road-network source adapter (au-roads, br-ibge, ca-statcan, ch-swisstopo, es-ign, fi-digiroad, fr-bd-topo, gb-os-open-roads, jp-gsi, mx-inegi, nl-nwb, no-elveg, nz-linz, sg-lta, tw-moi, us-tiger, za-municipal)",
		},
		input: {
			type: "string",
			description: "Source input directory. Defaults to the selected adapter's staged source directory",
		},
		out: {
			type: "string",
			description: "Output version directory. Defaults to <data-root>/db/streets/<cc>/<version>",
		},
		"layer-version": {
			type: "string",
			description: "Build version recorded in manifest.json and streets/index.json. Defaults to UTC YYYY-MM-DD",
		},
		release: {
			type: "string",
			description: "Upstream source release recorded in manifest.json and layer_manifest",
		},
		attribution: {
			type: "string",
			description: "Optional publisher attribution override recorded in manifest.json and layer_manifest",
		},
		subdivision: {
			type: "string",
			description: "Optional region or ISO 3166-2 subdivision filter (for example US-NY or us-ny)",
		},
		index: {
			type: "string",
			description:
				"Optional streets/index.json catalog path to update (defaults to <data-root>/db/streets/index.json when --out is omitted)",
		},
		candidate: {
			type: "string",
			description: "Candidate gazetteer database. Default <data-root>/db/wof/candidate.db",
		},
		boundaries: {
			type: "string",
			description: "Boundary polygon database. Default <data-root>/db/wof/wof-polygons.db when present",
		},
	},
} as const satisfies CommandSpec

const GazetteerBuildStreets: CommandComponent<typeof spec> = ({ options }) => {
	const progress = useStageProgress<StreetTableCounts>({ describe: stringifyJSON })

	const state = useCommandTask(async () => {
		const {
			streetsBuild: { buildStreetSource },
			corePaths: { repoRootPath },
			stampManifest: { buildSHA },
		} = await allKeyed({
			streetsBuild: import("@mailwoman/gazetteer/tools/pipeline/streets/build"),
			corePaths: import("@mailwoman/platform-node/paths"),
			stampManifest: import("@mailwoman/gazetteer/tools/pipeline/manifest/stamp-manifest"),
		})

		const indexPath = options.index ?? (options.out ? undefined : dataRootPath("db", "streets", "index.json"))

		const buildCmd = [
			"mailwoman gazetteer build streets",
			`--source ${options.source}`,
			...(options.subdivision ? [`--subdivision ${options.subdivision}`] : []),
		].join(" ")

		const result = await buildStreetSource({
			source: options.source,
			input: options.input,
			out: options.out,
			version: options.layerVersion,
			release: options.release,
			attribution: options.attribution,
			subdivision: options.subdivision,
			indexPath,
			candidatePath: options.candidate,
			boundariesPath: options.boundaries,
			buildCmd,
			buildSHA: buildSHA(repoRootPath()),
			onRegionProgress: (region, counts) => progress.report(region, counts),
		})

		const totalStreets = result.regions.reduce((sum, region) => sum + region.counts.streets, 0)
		const totalCrossings = result.regions.reduce((sum, region) => sum + region.counts.crossings, 0)

		return [
			`streets (${result.adapter}, ${result.country} ${result.version}): ${result.regions.length} region(s), ${totalStreets} streets, ${totalCrossings} crossings`,
			`manifest → ${result.manifestPath} (${result.manifest.regions.length} region(s))`,
			...(result.indexPath ? [`index → ${result.indexPath}`] : []),
		]
	})

	if (state.status !== "done") return <CommandTaskResult state={state} progress={progress} />

	return <CommandSummaryLines lines={state.result} />
}

export default GazetteerBuildStreets
