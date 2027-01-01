// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The jurisdiction coverage layer: one Natural Earth map unit per jurisdiction, carrying what a
 *   training run drew from it, the address sources the register holds for it, its address system,
 *   its support-target depth, its published rooftop and street layers, and its board rows.
 *
 *   The training numbers come from a run's realized-draws exposure report,
 *   the rows the trainer drew, rather than from a corpus census.
 *   A census counts rows a run may never sample.
 */

import type { SupportDepth } from "@mailwoman/codex/support"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists, statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { runProcess } from "@mailwoman/platform-node/scripting/process"
import {
	type AddressSourceRegister,
	ingestEligibilityProblems,
	readAddressSourceRegister,
} from "@mailwoman/source-register"
import { LicenseAction } from "@mailwoman/license/actions"
import type { AddressSystemRegistry } from "@mailwoman/neural/tools/address-system-registry"
import { createFeature, createFeatureCollection } from "@mailwoman/spatial/feature"
import { dirname, type PathBuilderLike, resolvePathBuilder } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { readAdmittedCountries, readBoardCoverage } from "#tools/coverage/census"
import { resolveHRTBinary } from "#tools/coverage/core"
import {
	type CountryDataBlocker,
	type DataBlocker,
	type PostcodeGrain,
	readDiagnosticCatalogSignals,
} from "#tools/coverage/diagnostics"
import { deepestSupportTargets } from "#tools/coverage/groupings"
import {
	mapUnitJurisdiction,
	NATURAL_EARTH_RELEASE,
	type NaturalEarthUnit,
} from "#tools/coverage/natural-earth"

/**
 * The source-layer name the jurisdiction tiles use.
 */
export const JURISDICTION_SOURCE_LAYER = "jurisdictions"

/**
 * Numeric rank for each support-target depth, ordered shallowest to deepest so stepped
 * choropleth fills read monotonically (`0` means no support target declared).
 */
export const SUPPORT_TARGET_RANK: Readonly<Record<SupportDepth, number>> = {
	country: 1,
	region: 2,
	locality: 3,
	postcode: 4,
	street: 5,
	"address-point": 6,
}

/**
 * The unary phenomena whose forms the layer counts, from the exposure report's `phenomena` section.
 */
const SHAPE_PHENOMENA = [
	"postcode-precedes-locality",
	"house-number-precedes-street",
	"largest-unit-first",
	"streetless-premise-identity",
	"premise-subdivision-present",
	"fixed-width-numeric-postcode",
] as const

/**
 * One jurisdiction's entry in an exposure report, as far as the layer reads it.
 */
export interface ExposureJurisdiction {
	stages: { realized_draws: { total: number } | null }
	phenomena: Record<string, { realized_draws: Record<string, number> | null }>
}

/**
 * The parts of a `mailwoman.exposure/v1` report the layer reads.
 */
export interface ExposureReport {
	schema: string
	inputs: { output_dir?: string; corpus_dir?: string }
	jurisdictions: Record<string, ExposureJurisdiction>
	address_systems: { systems: Array<{ id: number; rows: { realized_draws?: number } }> }
}

/**
 * Discrete parser-familiarity band derived from street-grammar draws and support targets.
 */
export type ParserFamiliarity = "familiar" | "thin" | "unfamiliar"

/**
 * Compact per-country diagnostic entry written to `jurisdictions-summary.json`.
 */
export interface JurisdictionSummaryEntry {
	name: string
	parser_familiarity: ParserFamiliarity
	draws: number
	street_draws: number
	shape_forms: number
	rooftop_layer: boolean
	street_layer: boolean
	postcode_grain: PostcodeGrain
	poi_count: number
	landmark_count: number
	data_blocker: DataBlocker
	data_blocker_note?: string
	has_locale_fst: boolean
	local_script_share?: number
	support_target?: string
}

/**
 * The properties one jurisdiction feature holds.
 *
 * A measure with no reading is omitted rather than written as zero, because a vector
 * tile property cannot hold null and zero is a reading.
 */
export interface JurisdictionProperties {
	[key: string]: string | number | boolean
	iso2: string
	name: string
	/**
	 * Rows the training run drew from the jurisdiction.
	 */
	draws: number
	/**
	 * Realized draws exhibiting street and house-number grammar (`house-number-precedes-street`).
	 */
	street_draws: number
	/**
	 * Realized draws exhibiting postcode-and-locality grammar (`postcode-precedes-locality`).
	 */
	postcode_draws: number
	/**
	 * Discrete parser familiarity band separating street-trained locales from admin-only draws.
	 */
	parser_familiarity: ParserFamiliarity
	/**
	 * The jurisdiction's draws over all the run's draws.
	 */
	draw_share: number
	/**
	 * Whether the run's config admits the jurisdiction.
	 */
	admitted: boolean
	/**
	 * Distinct address-shape forms among the drawn rows, such as `postcode-precedes-locality=before`.
	 */
	shape_forms: number
	/**
	 * Sources the register lists for the jurisdiction, and the number of them that may enter a corpus.
	 */
	sources: number
	eligible_sources: number
	/**
	 * The register's backbone state, A through D.
	 */
	backbone: string
	board_rows: number
	board_checking_rows: number
	/**
	 * Numeric support-target rank (`0` untargeted, `1` country .. `6` address-point).
	 */
	support_target_rank: number
	/**
	 * Whether a permissive rooftop address-point layer exists for this jurisdiction.
	 */
	rooftop_layer: boolean
	/**
	 * Whether a permissive road-network street table is published for this jurisdiction.
	 */
	street_layer: boolean
	/**
	 * Spatial granularity of the country's postcode catalog (`unit`, `sub-district`, `area`, or `none`).
	 */
	postcode_grain: PostcodeGrain
	/**
	 * Permissive Overture POI count in `poi-rollups.db`.
	 */
	poi_count: number
	/**
	 * Wikidata landmark count in `landmarks.db`.
	 */
	landmark_count: number
	/**
	 * Classification of why no permissive rooftop register is loaded (`none` when rooftop exists).
	 */
	data_blocker: DataBlocker
	/**
	 * Whether a per-locale FST prior ships for this country.
	 */
	has_locale_fst: boolean
}

/**
 * A register source count for one jurisdiction: all its sources, and those
 * with no ingest-eligibility problem.
 */
export interface JurisdictionSourceCount {
	total: number
	eligible: number
}

/**
 * Everything one jurisdiction feature is built from.
 */
export interface JurisdictionInputs {
	exposure: ExposureReport
	jurisdictions: ReadonlyArray<Pick<AddressSourceRegister["jurisdictions"][number], "iso2" | "name" | "backboneState">>
	sources: ReadonlyMap<string, JurisdictionSourceCount>
	systems: AddressSystemRegistry
	admitted: ReadonlySet<string>
	board: ReadonlyMap<string, { rows: number; passed: number }>
	supportTargets?: ReadonlyMap<string, SupportDepth>
	rooftopCountries?: ReadonlySet<string>
	streetCountries?: ReadonlySet<string>
	postcodeGrain?: ReadonlyMap<string, PostcodeGrain>
	poiCounts?: ReadonlyMap<string, number>
	landmarkCounts?: ReadonlyMap<string, number>
	localeFSTCountries?: ReadonlySet<string>
	localScriptShare?: ReadonlyMap<string, number>
	dataBlockers?: ReadonlyMap<string, CountryDataBlocker>
}

interface CatalogIndexJSON {
	countries?: Record<string, unknown>
}

/**
 * Reads the ISO-2 countries that hold permissive rooftop or street-network layers under `dataRoot/db`.
 */
export async function readPublishedLayerCountries(dataRoot: PathBuilderLike): Promise<{
	rooftopCountries: Set<string>
	streetCountries: Set<string>
}> {
	const dbRoot = resolvePathBuilder(dataRoot, "db")
	const rooftopCountries = new Set<string>()
	const streetCountries = new Set<string>()

	const addrIndex = dbRoot("addresses", "index.json")

	if (await pathExists(addrIndex)) {
		const parsed = await readLocalJSONFile<CatalogIndexJSON>(addrIndex)

		for (const cc of Object.keys(parsed.countries ?? {})) {
			rooftopCountries.add(cc.toUpperCase())
		}
	}

	const apDir = dbRoot("address-points")

	if (await pathExists(apDir)) {
		const files = await Globerator.from("address-points-*.db", { cwd: apDir.toString(), absolute: false }).toArray()

		for (const file of files) {
			const stem = file.replaceAll(/^address-points-|\.db$/gu, "")
			const cc = stem.split("-")[0]?.toUpperCase() ?? ""

			if (cc.length === 2) { rooftopCountries.add(cc) }
		}
	}

	if (await pathExists(dbRoot("ban", "address-points-fr.db"))) {
		rooftopCountries.add("FR")
	}

	const streetIndex = dbRoot("streets", "index.json")

	if (await pathExists(streetIndex)) {
		const parsed = await readLocalJSONFile<CatalogIndexJSON>(streetIndex)

		for (const cc of Object.keys(parsed.countries ?? {})) {
			streetCountries.add(cc.toUpperCase())
		}
	}

	return { rooftopCountries, streetCountries }
}

/**
 * Counts each jurisdiction's register sources and the ones `ingestEligibilityProblems` finds no problem with.
 */
export function countRegisterSources(register: AddressSourceRegister): Map<string, JurisdictionSourceCount> {
	const counts = new Map<string, JurisdictionSourceCount>()

	for (const source of register.sources) {
		const count = counts.get(source.iso2) ?? { total: 0, eligible: 0 }

		count.total++

		if (!ingestEligibilityProblems(source, register, { action: LicenseAction.Ingest, offering: null }).length) {
			count.eligible++
		}

		counts.set(source.iso2, count)
	}

	return counts
}

/**
 * The share of `numerator` among `numerator + other`, rounded to three places,
 * or `null` when both are zero.
 */
function share(numerator: number, other: number): number | null {
	const total = numerator + other

	return total > 0 ? Math.round((numerator / total) * 1000) / 1000 : null
}

/**
 * Minimum street-grammar draws that qualify an admitted country as `familiar`.
 */
const FAMILIAR_STREET_DRAWS_MIN = 10_000

/**
 * Minimum distinct address-shape forms paired with a verified locality+ support
 * target that qualify a country as `familiar`.
 */
const FAMILIAR_VERIFIED_SHAPES_MIN = 6

/**
 * Maximum shape forms for a country to remain in the `unfamiliar` (admin-only) band.
 */
const UNFAMILIAR_SHAPES_MAX = 2

/**
 * Classifies parser familiarity for one jurisdiction from its street-grammar exposure,
 * admission state, shape-form diversity, and support target.
 */
export function classifyParserFamiliarity(input: {
	admitted: boolean
	draws: number
	streetDraws: number
	shapeForms: number
	targetRank: number
	boardPassed: number
}): ParserFamiliarity {
	if (!input.admitted || input.draws === 0 || input.shapeForms <= UNFAMILIAR_SHAPES_MAX) {
		return "unfamiliar"
	}

	if (
		input.streetDraws >= FAMILIAR_STREET_DRAWS_MIN ||
		(input.targetRank >= SUPPORT_TARGET_RANK.locality &&
			input.shapeForms >= FAMILIAR_VERIFIED_SHAPES_MIN &&
			input.boardPassed > 0)
	) {
		return "familiar"
	}

	return "thin"
}

/**
 * Builds the properties of every jurisdiction the register enumerates, keyed by ISO alpha-2 code.
 */
export function jurisdictionProperties(inputs: JurisdictionInputs): Map<string, JurisdictionProperties> {
	const totalDraws = Object.values(inputs.exposure.jurisdictions).reduce(
		(sum, entry) => sum + (entry.stages.realized_draws?.total ?? 0),
		0
	)

	const systemDraws = new Map(
		inputs.exposure.address_systems.systems.map((system) => [system.id, system.rows.realized_draws ?? 0])
	)

	const systemKeys = new Map(inputs.systems.systems.map((system) => [system.id, system.key]))

	const localSystem = new Map(
		inputs.systems.members
			.filter((member) => member.script === "local")
			.map((member) => [member.country, member.system])
	)

	const targets = inputs.supportTargets ?? deepestSupportTargets()
	const rooftopCountries = inputs.rooftopCountries ?? new Set<string>()
	const streetCountries = inputs.streetCountries ?? new Set<string>()
	const postcodeGrain = inputs.postcodeGrain ?? new Map<string, PostcodeGrain>()
	const poiCounts = inputs.poiCounts ?? new Map<string, number>()
	const landmarkCounts = inputs.landmarkCounts ?? new Map<string, number>()
	const localeFSTCountries = inputs.localeFSTCountries ?? new Set<string>()
	const localScriptShare = inputs.localScriptShare ?? new Map<string, number>()
	const dataBlockers = inputs.dataBlockers ?? new Map<string, CountryDataBlocker>()

	const result = new Map<string, JurisdictionProperties>()

	for (const jurisdiction of inputs.jurisdictions) {
		const code = jurisdiction.iso2
		const exposure = inputs.exposure.jurisdictions[code]
		const draws = exposure?.stages.realized_draws?.total ?? 0
		const sources = inputs.sources.get(code)
		const board = inputs.board.get(code)
		const targetDepth = targets.get(code) ?? null
		const targetRank = targetDepth ? SUPPORT_TARGET_RANK[targetDepth] : 0

		const forms = SHAPE_PHENOMENA.flatMap((phenomenon) =>
			Object.entries(exposure?.phenomena[phenomenon]?.realized_draws ?? {}).filter(([, count]) => count > 0)
		)

		const postcode = exposure?.phenomena["postcode-precedes-locality"]?.realized_draws
		const postcodeDraws = (postcode?.["before"] ?? 0) + (postcode?.["after"] ?? 0)
		const houseNumber = exposure?.phenomena["house-number-precedes-street"]?.realized_draws
		const streetDraws = (houseNumber?.["before"] ?? 0) + (houseNumber?.["after"] ?? 0)
		const admitted = inputs.admitted.has(code)

		const parserFamiliarity = classifyParserFamiliarity({
			admitted,
			draws,
			streetDraws,
			shapeForms: forms.length,
			targetRank,
			boardPassed: board?.passed ?? 0,
		})

		const blockerInfo = dataBlockers.get(code)
		const hasRooftop = rooftopCountries.has(code)

		const properties: JurisdictionProperties = {
			iso2: code,
			name: jurisdiction.name,
			draws,
			street_draws: streetDraws,
			postcode_draws: postcodeDraws,
			parser_familiarity: parserFamiliarity,
			draw_share: totalDraws > 0 ? draws / totalDraws : 0,
			admitted,
			shape_forms: forms.length,
			sources: sources?.total ?? 0,
			eligible_sources: sources?.eligible ?? 0,
			backbone: jurisdiction.backboneState,
			board_rows: board?.rows ?? 0,
			board_checking_rows: board?.passed ?? 0,
			support_target_rank: targetRank,
			rooftop_layer: hasRooftop,
			street_layer: streetCountries.has(code),
			postcode_grain: postcodeGrain.get(code) ?? "none",
			poi_count: poiCounts.get(code) ?? 0,
			landmark_count: landmarkCounts.get(code) ?? 0,
			data_blocker: blockerInfo?.blocker ?? (hasRooftop ? "none" : "no_open_register"),
			has_locale_fst: localeFSTCountries.has(code),
		}

		if (blockerInfo?.note) {
			properties["data_blocker_note"] = blockerInfo.note
		}

		const scriptShare = localScriptShare.get(code)

		if (typeof scriptShare === "number") {
			properties["local_script_share"] = scriptShare
		}

		if (targetDepth) {
			properties["support_target"] = targetDepth
		}

		const postcodeFirst = share(postcode?.["before"] ?? 0, postcode?.["after"] ?? 0)

		if (postcodeFirst !== null) {
			properties["postcode_first_share"] = postcodeFirst
		}

		const houseNumberFirst = share(houseNumber?.["before"] ?? 0, houseNumber?.["after"] ?? 0)

		if (houseNumberFirst !== null) {
			properties["house_number_first_share"] = houseNumberFirst
		}

		const system = localSystem.get(code)

		if (system) {
			properties["address_system"] = system
			properties["address_system_key"] = systemKeys.get(system) ?? ""
			properties["address_system_draws"] = systemDraws.get(system) ?? 0
		}

		result.set(code, properties)
	}

	return result
}

/**
 * Projects full jurisdiction properties into the compact summary map bundled for client fallback diagnosis.
 */
export function buildJurisdictionSummary(
	properties: ReadonlyMap<string, JurisdictionProperties>
): Record<string, JurisdictionSummaryEntry> {
	const summary: Record<string, JurisdictionSummaryEntry> = {}

	for (const [iso2, entry] of [...properties.entries()].toSorted(([a], [b]) => a.localeCompare(b))) {
		const row: JurisdictionSummaryEntry = {
			name: entry.name,
			parser_familiarity: entry.parser_familiarity,
			draws: entry.draws,
			street_draws: entry.street_draws,
			shape_forms: entry.shape_forms,
			rooftop_layer: entry.rooftop_layer,
			street_layer: entry.street_layer,
			postcode_grain: entry.postcode_grain,
			poi_count: entry.poi_count,
			landmark_count: entry.landmark_count,
			data_blocker: entry.data_blocker,
			has_locale_fst: entry.has_locale_fst,
		}

		if (typeof entry["data_blocker_note"] === "string" && entry["data_blocker_note"]) {
			row.data_blocker_note = entry["data_blocker_note"]
		}

		if (typeof entry["local_script_share"] === "number") {
			row.local_script_share = entry["local_script_share"]
		}

		if (typeof entry["support_target"] === "string" && entry["support_target"]) {
			row.support_target = entry["support_target"]
		}

		summary[iso2] = row
	}

	return summary
}

/**
 * Joins the properties onto the map units.
 *
 * A unit no register jurisdiction owns is left out and counted, and each
 * jurisdiction with no unit is listed.
 */
export function jurisdictionFeatures(
	units: readonly NaturalEarthUnit[],
	properties: ReadonlyMap<string, JurisdictionProperties>
): {
	features: Array<{ type: "Feature"; properties: JurisdictionProperties; geometry: NaturalEarthUnit["geometry"] }>
	unownedUnits: string[]
	unmappedJurisdictions: string[]
} {
	const features = []
	const unownedUnits: string[] = []
	const mapped = new Set<string>()

	for (const unit of units) {
		const code = mapUnitJurisdiction(unit.properties)
		const entry = code ? properties.get(code) : null

		if (!code || !entry) {
			unownedUnits.push(unit.properties.NAME)

			continue
		}

		mapped.add(code)
		features.push(createFeature(unit.geometry, entry))
	}

	return {
		features,
		unownedUnits,
		unmappedJurisdictions: [...properties.keys()].filter((code) => !mapped.has(code)).toSorted(),
	}
}

/**
 * Configures `buildJurisdictionTiles`.
 */
export interface JurisdictionTileOptions {
	/**
	 * The Natural Earth map units, from `fetchNaturalEarthFile`.
	 */
	units: readonly NaturalEarthUnit[]
	/**
	 * A realized-draws exposure report from a training run's checkpoint directory.
	 */
	exposurePath: PathBuilderLike
	/**
	 * The training config whose `country_weights` decides admission.
	 */
	configPath: PathBuilderLike
	casesRoot: PathBuilderLike
	systems: AddressSystemRegistry
	/**
	 * Optional data root used to inspect published permissive rooftop and street catalogs.
	 */
	dataRoot?: PathBuilderLike
	/**
	 * Optional explicit path to the `hrt` binary.
	 */
	hrt?: string
	out: PathBuilderLike
	/**
	 * Optional output path for the compact per-country diagnostic summary JSON.
	 */
	summaryOut?: PathBuilderLike
	maxZoom: number
}

/**
 * The result of a jurisdiction tile build.
 */
export interface JurisdictionTileResult {
	out: string
	features: number
	jurisdictions: number
	unownedUnits: string[]
	unmappedJurisdictions: string[]
	pmtilesBytes: number
}

/**
 * Builds the jurisdiction coverage PMTiles via `hrt geojson`.
 *
 * @throws When the exposure report isn't a `mailwoman.exposure/v1` report, or `hrt geojson` fails.
 */
export async function buildJurisdictionTiles(options: JurisdictionTileOptions): Promise<JurisdictionTileResult> {
	const exposure = await readLocalJSONFile<ExposureReport>(options.exposurePath)

	if (exposure.schema !== "mailwoman.exposure/v1") {
		throw new Error(`${options.exposurePath}: expected a mailwoman.exposure/v1 report, got ${exposure.schema}`)
	}

	const register = await readAddressSourceRegister()

	const layers = options.dataRoot
		? await readPublishedLayerCountries(options.dataRoot)
		: { rooftopCountries: new Set<string>(), streetCountries: new Set<string>() }

	const diagnostics = options.dataRoot
		? await readDiagnosticCatalogSignals(options.dataRoot, register, layers.rooftopCountries)
		: null

	const properties = jurisdictionProperties({
		exposure,
		jurisdictions: register.jurisdictions,
		sources: countRegisterSources(register),
		systems: options.systems,
		admitted: await readAdmittedCountries(options.configPath),
		board: await readBoardCoverage(options.casesRoot),
		supportTargets: deepestSupportTargets(),
		rooftopCountries: layers.rooftopCountries,
		streetCountries: layers.streetCountries,
		...(diagnostics
			? {
					postcodeGrain: diagnostics.postcodeGrain,
					poiCounts: diagnostics.poiCounts,
					landmarkCounts: diagnostics.landmarkCounts,
					localeFSTCountries: diagnostics.localeFSTCountries,
					localScriptShare: diagnostics.localScriptShare,
					dataBlockers: diagnostics.dataBlockers,
				}
			: {}),
	})

	const joined = jurisdictionFeatures(options.units, properties)
	const geojsonPath = `${options.out}.geojson`

	await makeDirectories(dirname(options.out))
	await writeLocalJSONFile(createFeatureCollection(joined.features), geojsonPath)

	if (options.summaryOut) {
		await makeDirectories(dirname(options.summaryOut))
		await writeLocalJSONFile(buildJurisdictionSummary(properties), options.summaryOut)
	}

	const hrtBin = await resolveHRTBinary(options.hrt)

	const hrtArgs = [
		"geojson",
		geojsonPath,
		String(options.out),
		`layer=${JURISDICTION_SOURCE_LAYER}`,
		`max-zoom=${options.maxZoom}`,
		"name=Mailwoman jurisdiction coverage",
		`attribution=Natural Earth ${NATURAL_EARTH_RELEASE} (public domain) · Sister Software`,
	]

	const run = await runProcess(hrtBin, hrtArgs, { reject: false })

	if (run.exitCode !== 0) {
		throw new Error(`hrt geojson exited ${run.exitCode}: ${run.stderr.slice(-400)}`)
	}

	return {
		out: String(options.out),
		features: joined.features.length,
		jurisdictions: properties.size,
		unownedUnits: joined.unownedUnits,
		unmappedJurisdictions: joined.unmappedJurisdictions,
		pmtilesBytes: (await statPath(options.out)).size,
	}
}
