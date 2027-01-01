// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Implements `mailwoman coverage build`, which builds Earth's global H3
 *   address-coverage PMTiles archive through `hrt coverage` over the serving rooftop,
 *   street, interpolation, postcode, and salience SQLite databases.
 *
 *   `mailwoman tiles publish` uploads the result to `mailwoman-tiles`.
 */

import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { ByteFormatter } from "@mailwoman/platform-node/fs/formatters"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { Box, Text } from "ink"
import { resolvePath } from "path-ts"

import {
	type CommandComponent,
	type CommandSpec,
	CommandTaskResult,
	splitNumberList,
	StageLine,
	useCommandTask,
	useStageProgress,
} from "#cli-kit"

/**
 * The finest resolution that H3 defines.
 */
const MAX_H3_RESOLUTION = 15

/**
 * The highest tile zoom that `hrt` renders.
 */
const MAX_TILE_ZOOM = 16

const h3 = (description: string, defaultValue: number) =>
	({
		type: "number",
		default: defaultValue,
		validate: (value: number) => Number.isInteger(value) && value >= 0 && value <= MAX_H3_RESOLUTION,
		validationMessage: `${description} must be an integer from 0 to ${MAX_H3_RESOLUTION}.`,
		description,
	}) as const

const unit = (description: string, defaultValue: number) =>
	({
		type: "number",
		default: defaultValue,
		validate: (value: number) => value >= 0 && value <= 1,
		validationMessage: `${description} must be between 0 and 1.`,
		description,
	}) as const

/**
 * The command specification for `mailwoman coverage build`.
 *
 * The generator reads these option names and descriptions.
 * It writes `docs/articles/reference/cli.mdx`.
 * The docs check fails when the page is stale.
 */
export const spec = {
	name: "build",
	description: "Build global H3 address-coverage PMTiles via hrt.",
	options: {
		"data-root": {
			type: "string",
			default: resolvePath(dataRootPath()),
			description: "Mailwoman data root holding db/",
		},
		streets: { type: "boolean", default: true, description: "Include permissive street-network tables" },
		interp: { type: "boolean", default: true, description: "Include interpolation street segments" },
		"fine-res": h3("fine resolution", 9),
		"halo-res": h3("fine halo parent resolution", 7),
		rollup: { type: "string", default: "8,7", description: "Rollup resolutions" },
		"domain-res": h3("domain resolution", 6),
		saturation: { type: "number", default: 25, description: "Point saturation" },
		"sat-seg": { type: "number", default: 8, description: "Segment saturation" },
		"interp-weight": unit("interpolation weight", 0.65),
		"optimistic-gamma": { type: "number", default: 2, description: "Fog exponent" },
		postcode: { type: "boolean", default: true, description: "Add global uncovered-civilization holes" },
		candidate: {
			type: "string",
			default: wofDatabasePath("candidate.db").toString(),
			description: "Candidate database supplying global postcodes",
		},
		admin: {
			type: "string",
			default: wofDatabasePath("admin-global-priority.db").toString(),
			description: "Admin database whose importance build supplies settlement salience",
		},
		ghsl: {
			type: "string",
			description: "Optional path to GHSL GHS_SMOD 1 km GeoTIFF",
		},
		"postcode-ceiling": unit("postcode ceiling", 0.25),
		"salience-floor": unit("salience floor", 0.15),
		"max-zoom": {
			type: "number",
			default: 12,
			validate: (value) => Number.isInteger(value) && value >= 0 && value <= MAX_TILE_ZOOM,
			description: "Max zoom",
		},
		hrt: { type: "string", description: "Path to hrt binary" },
		"ceiling-out": {
			type: "string",
			default: resolvePath(dataRootPath("coverage", "coverage-ceiling-v9.pmtiles")),
			description: "Output ceiling PMTiles (z0-9 admin + GHSL settlements)",
		},
		out: {
			type: "string",
			default: resolvePath(dataRootPath("coverage", "coverage-fine-v8.pmtiles")),
			description: "Output fine-cell PMTiles (z8-12 rooftop + street H3)",
		},
	},
} as const satisfies CommandSpec

/**
 * Builds the coverage tiles through `hrt coverage` and renders a summary.
 */
const CoverageBuild: CommandComponent<typeof spec> = ({ options }) => {
	const progress = useStageProgress()

	const state = useCommandTask(async () => {
		const { buildCoverageTiles } = await import("#tools/coverage/core")

		const importance = options.postcode
			? await (await import("@mailwoman/resolver-wof-sqlite/schema/importance-source")).resolveImportanceForAdmin(
					options.admin
				)
			: null

		const rollup = splitNumberList(options.rollup).filter((n) => Number.isInteger(n) && n < options.fineRes)

		return buildCoverageTiles(
			{
				dataRoot: options.dataRoot,
				fineRes: options.fineRes,
				haloRes: options.haloRes,
				rollup,
				domainRes: options.domainRes,
				saturation: options.saturation,
				satSeg: options.satSeg,
				interpWeight: options.interpWeight,
				optimisticGamma: options.optimisticGamma,
				includeStreets: options.streets,
				includeInterp: options.interp,
				includePostcodeHoles: options.postcode,
				candidateDB: options.postcode ? options.candidate : null,
				importanceDB: importance?.path ?? null,
				ghslSMOD: options.ghsl ?? null,
				postcodeCeiling: options.postcodeCeiling,
				salienceFloor: options.salienceFloor,
				tileMaxZoom: options.maxZoom,
				ceilingOut: options.ceilingOut,
				out: options.out,
				hrt: options.hrt,
			},
			progress.report
		)
	})

	if (state.status === "error") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		const done = state.result

		return (
			<Box flexDirection="column">
				<Text>
					<Text color="green">✓</Text>{" "}
					{done.ceilingOut
						? `ceiling ${done.ceilingFeatures.toLocaleString()} features · ${done.ceilingTiles.toLocaleString()} tiles · ${ByteFormatter.formatIEC(done.ceilingBytes)} | fine ${done.features.toLocaleString()} features · ${done.tiles.toLocaleString()} tiles · ${ByteFormatter.formatIEC(done.pmtilesBytes)}`
						: `${done.features.toLocaleString()} features · ${done.tiles.toLocaleString()} tiles · ${ByteFormatter.formatIEC(done.pmtilesBytes)}`}{" "}
					({done.admin0Polygons} countries, {done.admin1Polygons} regions, {done.pointDBs} rooftop DBs, {done.streetDBs}{" "}
					street DBs, {done.fineOccupiedCells.toLocaleString()} occupied cells, {done.holeCells.toLocaleString()} holes)
				</Text>
				{done.ceilingOut ? <Text dimColor>{done.ceilingOut}</Text> : null}
				<Text dimColor>{done.out}</Text>
			</Box>
		)
	}

	return (
		<Box flexDirection="column">
			<Text>building coverage tiles…</Text>
			<StageLine progress={progress} />
		</Box>
	)
}

export default CoverageBuild
