// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Implements `mailwoman coverage jurisdictions`, which builds the jurisdiction coverage
 *   PMTiles through `hrt geojson`: Natural Earth map units carrying a training run's
 *   realized draws, the register's sources, the address system, support-target depth,
 *   published rooftop and street layer presence, and board rows of each jurisdiction.
 *
 *   `mailwoman tiles publish` uploads the result.
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { ByteFormatter } from "@mailwoman/platform-node/fs/formatters"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { readScopeConfig } from "@mailwoman/platform-node/repo/scope-config"
import { Box, Text } from "ink"
import { resolvePath } from "path-ts"

import { type CommandComponent, type CommandSpec, CommandTaskResult, useCommandTask } from "#cli-kit"

/**
 * The highest tile zoom that `hrt` renders.
 */
const MAX_TILE_ZOOM = 16

/**
 * The command specification for `mailwoman coverage jurisdictions`.
 *
 * The generator reads these option names and descriptions.
 * It writes `docs/articles/reference/cli.mdx`.
 * The docs check fails when the page is stale.
 */
export const spec = {
	name: "jurisdictions",
	description: "Build jurisdiction coverage PMTiles via hrt.",
	options: {
		exposure: {
			type: "string",
			default: resolvePath(dataRootPath("exposure", "exposure-realized-v940.json")),
			description: "Realized-draws report",
		},
		config: { type: "string", description: "Training config" },
		"data-root": {
			type: "string",
			default: resolvePath(dataRootPath()),
			description: "Mailwoman data root holding db/",
		},
		"max-zoom": {
			type: "number",
			default: 8,
			validate: (value) => Number.isInteger(value) && value >= 0 && value <= MAX_TILE_ZOOM,
			description: "Max zoom",
		},
		hrt: { type: "string", description: "Path to hrt binary" },
		out: {
			type: "string",
			default: resolvePath(dataRootPath("coverage", "jurisdictions-v3.pmtiles")),
			description: "Output PMTiles",
		},
		"summary-out": {
			type: "string",
			default: resolvePath(repoRootPath("packages", "earth", "lib", "panels", "jurisdictions-summary.json")),
			description: "Output client fallback summary JSON",
		},
	},
} as const satisfies CommandSpec

/**
 * Builds the jurisdiction tiles and renders a summary.
 */
const CoverageJurisdictions: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const {
			jurisdictions: { buildJurisdictionTiles },
			naturalEarth: { fetchNaturalEarthFile, readNaturalEarthMapUnits },
			addressSystemRegistry: { readAddressSystemRegistry },
		} = await allKeyed({
			jurisdictions: import("#tools/coverage/jurisdictions"),
			naturalEarth: import("#tools/coverage/natural-earth"),
			addressSystemRegistry: import("@mailwoman/neural/tools/address-system-registry"),
		})

		const systems = await readAddressSystemRegistry()

		if (!systems) throw new Error("the address-system registry is missing; run `mailwoman dev generate address-systems`")

		const { resolveTrainingConfig } = await import("#tools/coverage/census")
		const configPath = resolveTrainingConfig(await readScopeConfig(), { requested: options.config }).path

		return buildJurisdictionTiles({
			units: await readNaturalEarthMapUnits(await fetchNaturalEarthFile()),
			exposurePath: options.exposure,
			configPath,
			casesRoot: repoRootPath("packages", "mailwoman", "tools", "eval-harness", "gauntlet", "cases"),
			systems,
			dataRoot: options.dataRoot,
			hrt: options.hrt,
			out: options.out,
			summaryOut: options.summaryOut,
			maxZoom: options.maxZoom,
		})
	})

	if (state.status === "error") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		const done = state.result

		return (
			<Box flexDirection="column">
				<Text>
					<Text color="green">✓</Text> {done.features} map units covering {done.jurisdictions} jurisdictions ·{" "}
					{ByteFormatter.formatIEC(done.pmtilesBytes)}
				</Text>
				<Text dimColor>{done.out}</Text>
				{done.unownedUnits.length ? <Text dimColor>unowned units: {done.unownedUnits.join(", ")}</Text> : null}
				{done.unmappedJurisdictions.length ? (
					<Text dimColor>unmapped jurisdictions: {done.unmappedJurisdictions.join(", ")}</Text>
				) : null}
			</Box>
		)
	}

	return <Text>building jurisdiction tiles…</Text>
}

export default CoverageJurisdictions
