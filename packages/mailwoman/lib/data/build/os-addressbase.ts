// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The code-only `os-addressbase` local build recipe: maps a customer-supplied Ordnance Survey
 *   AddressBase Core CSV export (defined by the publicly documented 27-column `docs.os.uk` header)
 *   into a private SQLite `address-points-gb.db` preserving `UPRN`, `USRN`, and `TOID`.
 *
 *   Zero licensed Ordnance Survey or Royal Mail PAF data ships in this repository.
 */

import { countriesDeclaredBy } from "@mailwoman/codex/country/sets"
import {
	ArtifactFormat,
	type ArtifactSourceInput,
	type BuildInput,
	type BuildOutput,
	type BuildPlan,
	type BuildRecipe,
	BuildRecipeName,
	type BuildRequest,
	type BuiltArtifact,
	ServingRole,
} from "@mailwoman/core/layers"
import { assertAdmissibleLicenseExpression } from "@mailwoman/license/obligations"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathToFileURL } from "@mailwoman/platform-node/module/file-url"
import { STREET_KEY_NORMALIZATION, streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { isoDate } from "@mailwoman/sdk/values/time"
import { basename, resolvePath } from "path-ts"

import {
	buildCSVAddressPointsDatabase,
	type CustomAddressPointsColumnMap,
	parseCustomAddressPointsColumnMap,
} from "#data/build/csv-database"

/**
 * The 27-column CSV header publicly documented by Ordnance Survey (`docs.os.uk`) for AddressBase Core.
 *
 * @public
 */
export const OS_ADDRESSBASE_CORE_HEADERS = [
	"UPRN",
	"PARENT_UPRN",
	"UDPRN",
	"USRN",
	"TOID",
	"CLASS",
	"EASTING",
	"NORTHING",
	"LATITUDE",
	"LONGITUDE",
	"RPC",
	"LAST_UPDATE_DATE",
	"SINGLE_LINE_ADDRESS",
	"PO_BOX",
	"ORGANISATION",
	"SUB_BUILDING",
	"BUILDING_NAME",
	"BUILDING_NUMBER",
	"STREET_NAME",
	"LOCALITY",
	"TOWN_NAME",
	"POST_TOWN",
	"ISLAND",
	"POSTCODE",
	"DELIVERY_POINT_SUFFIX",
	"GSS_CODE",
	"CHANGE_CODE",
] as const

/**
 * Default license identifier recorded for customer-supplied Ordnance Survey AddressBase local builds.
 *
 * @public
 */
export const DEFAULT_OS_ADDRESSBASE_LICENSE = "LicenseRef-OrdnanceSurvey-Customer"

/**
 * Default attribution line recorded in the local `layer_manifest` for AddressBase Core builds.
 *
 * @public
 */
export const OS_ADDRESSBASE_ATTRIBUTION =
	"Contains OS data © Crown copyright and database right (customer-licensed AddressBase)"

/**
 * Policy identity recorded in the derivation block of `os-addressbase` artifacts.
 *
 * @public
 */
export const OS_ADDRESSBASE_POLICY = { name: "os/addressbase-core", version: 1 } as const

/**
 * Default column mapping for Ordnance Survey AddressBase Core CSV files.
 *
 * Maps `UPRN` to `source_record_id` and preserves `UPRN`, `USRN`, and `TOID` in `external_ids`.
 *
 * @public
 */
export const OS_ADDRESSBASE_COLUMN_MAP: CustomAddressPointsColumnMap = {
	house_number: ["BUILDING_NUMBER", "BUILDING_NAME"],
	street: "STREET_NAME",
	unit: "SUB_BUILDING",
	locality: ["TOWN_NAME", "POST_TOWN", "LOCALITY"],
	postcode: "POSTCODE",
	lat: "LATITUDE",
	lon: "LONGITUDE",
	source_record_id: "UPRN",
	admin_code: "GSS_CODE",
	external_ids: {
		uprn: "UPRN",
		usrn: "USRN",
		toid: "TOID",
	},
}

const OS_ADDRESSBASE_COUNTRIES = countriesDeclaredBy("os-addressbase", ["GB"])

const OS_ADDRESSBASE_DEFAULT_COUNTRY = [...OS_ADDRESSBASE_COUNTRIES][0]!
const OS_ADDRESSBASE_DEFAULT_SOURCE = `os-addressbase:${OS_ADDRESSBASE_DEFAULT_COUNTRY.toLowerCase()}`

const OS_ADDRESSBASE_FILTER =
	"an AddressBase CSV row with UPRN, STREET_NAME, BUILDING_NUMBER or BUILDING_NAME, and finite LATITUDE/LONGITUDE"

const CSV_INPUT_KEY = "local:os-addressbase-csv"
const COLUMN_MAP_INPUT_KEY = "local:column-map"

function sourceInputOf(input: {
	input: BuildInput
	release: string | null
	sha256: string
	md5: string | null
}): ArtifactSourceInput {
	return {
		publisher: input.input.publisher,
		release: input.release,
		url: null,
		sha256: input.sha256,
		md5: input.md5,
	}
}

/**
 * Creates the code-only `os-addressbase` build recipe.
 *
 * Defaults `--countries` to `GB` and `--license` to `LicenseRef-OrdnanceSurvey-Customer`,
 * and allows an optional `--column-map` override for non-Core AddressBase exports.
 *
 * @public
 */
export function createOSAddressBaseRecipe(): BuildRecipe {
	const supportedCountries: readonly string[] = [...OS_ADDRESSBASE_COUNTRIES]

	const plan = (request: BuildRequest): BuildPlan => {
		const problems: string[] = []
		const inputs: BuildInput[] = []
		const outputs: BuildOutput[] = []

		const requestedCountries = request.countries.length
			? request.countries.map((country) => country.trim().toUpperCase())
			: [OS_ADDRESSBASE_DEFAULT_COUNTRY]

		for (const country of requestedCountries) {
			if (!supportedCountries.includes(country)) {
				problems.push(
					`os-addressbase covers ${supportedCountries.join(", ")} only; got ${country}. Use custom-address-points for other countries.`
				)
			}
		}

		const license = request.license?.trim() || DEFAULT_OS_ADDRESSBASE_LICENSE

		try {
			assertAdmissibleLicenseExpression(license, "os-addressbase --license")
		} catch (error) {
			problems.push((error as Error).message)
		}

		const inputPath = request.inputPath?.trim()
		const columnMapPath = request.columnMapPath?.trim()
		const sourceID = request.sourceID?.trim() || OS_ADDRESSBASE_DEFAULT_SOURCE

		if (!inputPath) {
			problems.push("os-addressbase requires --input <path> pointing to a customer-supplied AddressBase CSV file")
		} else {
			const resolved = resolvePath(inputPath)

			inputs.push({
				key: CSV_INPUT_KEY,
				source: "os-addressbase",
				name: "addressbase-core",
				publisher: sourceID,
				url: pathToFileURL(resolved).href,
				locate: null,
				md5Sidecar: false,
				fileName: basename(resolved),
				license,
				localPath: resolved,
			})
		}

		if (columnMapPath) {
			const resolved = resolvePath(columnMapPath)

			inputs.push({
				key: COLUMN_MAP_INPUT_KEY,
				source: "os-addressbase",
				name: "addressbase-column-map",
				publisher: sourceID,
				url: pathToFileURL(resolved).href,
				locate: null,
				md5Sidecar: false,
				fileName: basename(resolved),
				license,
				localPath: resolved,
			})
		}

		const inputKeys = inputs.map((input) => input.key)

		for (const country of requestedCountries) {
			if (!supportedCountries.includes(country)) continue

			outputs.push({
				country,
				role: ServingRole.AddressPoints,
				fileName: "lookup.db",
				inputs: inputKeys,
				policy: { ...OS_ADDRESSBASE_POLICY },
				scope: { countries: [country], subdivisions: null },
			})
		}

		return {
			recipe: BuildRecipeName.OSAddressBase,
			request: { ...request, countries: requestedCountries },
			inputs,
			outputs,
			problems,
		}
	}

	return {
		name: BuildRecipeName.OSAddressBase,
		countries: () => supportedCountries,
		plan,
		prerequisites: async () => [],
		async build(buildPlan, acquired, options) {
			const csvInput = acquired.get(CSV_INPUT_KEY)

			if (!csvInput) throw new Error("os-addressbase: local AddressBase CSV input was not acquired")

			const mapInput = acquired.get(COLUMN_MAP_INPUT_KEY)

			const columnMap = mapInput
				? parseCustomAddressPointsColumnMap(await readLocalJSONFile<unknown>(mapInput.path), mapInput.path)
				: OS_ADDRESSBASE_COLUMN_MAP

			const license = buildPlan.request.license?.trim() || DEFAULT_OS_ADDRESSBASE_LICENSE
			const source = buildPlan.request.sourceID?.trim() || OS_ADDRESSBASE_DEFAULT_SOURCE
			const built: BuiltArtifact[] = []

			for (const output of buildPlan.outputs) {
				options.signal?.throwIfAborted()

				const cc = output.country.toLowerCase()
				const locale = streetLocaleForCountry(cc)
				const release = csvInput.release ?? isoDate(new Date(options.createdAt))
				const layerDir = resolvePath(options.directory, `os-addressbase-${cc}`)
				const path = resolvePath(layerDir, output.fileName)

				options.onProgress?.(
					`building ${output.country} AddressBase Core address points from ${csvInput.input.fileName}`
				)

				const counts = await buildCSVAddressPointsDatabase({
					country: cc,
					csvPath: csvInput.path,
					columnMap,
					strictOptionalColumns: Boolean(mapInput),
					requiredColumns: mapInput ? [] : ["UPRN"],
					layerName: `os-addressbase-${cc}`,
					source,
					license,
					attribution: OS_ADDRESSBASE_ATTRIBUTION,
					release,
					createdAt: options.createdAt,
					buildSHA: options.builderSHA,
					buildCmd: `mailwoman data build ${BuildRecipeName.OSAddressBase} --countries ${output.country}`,
					sourceSHA256: csvInput.sha256,
					sourceFilename: csvInput.input.fileName,
					sourceSnapshotDate: csvInput.release,
					transformations: [
						mapInput
							? `mapped AddressBase CSV with custom column map ${mapInput.input.fileName}`
							: "mapped docs.os.uk AddressBase Core CSV header (UPRN, USRN, TOID, STREET_NAME, BUILDING_NUMBER/BUILDING_NAME, SUB_BUILDING, TOWN_NAME/POST_TOWN/LOCALITY, POSTCODE, LATITUDE, LONGITUDE)",
						`normalized streets with ${STREET_KEY_NORMALIZATION.algorithm} ${STREET_KEY_NORMALIZATION.version} (${locale})`,
					],
					output: layerDir,
					...(options.signal ? { signal: options.signal } : {}),
					...(options.onProgress ? { log: options.onProgress } : {}),
				})

				built.push({
					output,
					path,
					manifest: {
						role: ServingRole.AddressPoints,
						format: ArtifactFormat.SQLite,
						schemaVersion: 1,
						normalization: { ...STREET_KEY_NORMALIZATION, locale },
						scope: output.scope,
						observedCountries: counts.written ? [output.country] : [],
						coverageEvidence: false,
						sources: [sourceInputOf(csvInput)],
						recipe: BuildRecipeName.OSAddressBase,
						builderSHA: options.builderSHA,
						license,
						derivation: {
							policy: output.policy,
							clipping: null,
							filter: OS_ADDRESSBASE_FILTER,
							counts: { ...counts },
						},
					},
				})
			}

			return built
		},
	}
}
