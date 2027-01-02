// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The `custom-address-points` local BYOD build recipe.
 *
 *   Streams any customer CSV with an explicit JSON column mapping into a private SQLite
 *   `address-points-<cc>.db` isolated from OpenStreetMap and published open layers.
 */

import { worldCountries } from "@mailwoman/codex/country/sets"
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
import { getCountryByAlpha2 } from "@mailwoman/registry/iso3166/records"
import { STREET_KEY_NORMALIZATION, streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { isoDate } from "@mailwoman/sdk/values/time"
import { basename, resolvePath } from "path-ts"

import { buildCSVAddressPointsDatabase, parseCustomAddressPointsColumnMap } from "#data/build/csv-database"

/**
 * Default license identifier recorded on customer-local BYOD builds when `--license` is omitted.
 *
 * @public
 */
export const DEFAULT_CUSTOMER_LICENSE = "LicenseRef-Customer-Private"

/**
 * Policy identity recorded in the derivation block of `custom-address-points` artifacts.
 *
 * @public
 */
export const CUSTOM_ADDRESS_POINTS_POLICY = { name: "custom/address-points", version: 1 } as const

const CUSTOM_ADDRESS_POINTS_FILTER = "a CSV row with non-empty mapped street, house_number, and finite WGS 84 lat/lon"

const CSV_INPUT_KEY = "local:csv"
const COLUMN_MAP_INPUT_KEY = "local:column-map"

function sanitizeSourceSegment(value: string): string {
	return (
		value
			.trim()
			.toLowerCase()
			.replaceAll(/[^a-z0-9._-]+/g, "-")
			.replaceAll(/^-+|-+$/g, "") || "custom"
	)
}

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
 * Creates the code-only `custom-address-points` build recipe.
 *
 * Reads a customer-supplied local CSV and `--column-map` JSON file, validates the license
 * expression, and builds one sealed private SQLite address-point database per country.
 *
 * @public
 */
export function createCustomAddressPointsRecipe(): BuildRecipe {
	const supportedCountries = [...worldCountries()].toSorted()

	const plan = (request: BuildRequest): BuildPlan => {
		const problems: string[] = []
		const inputs: BuildInput[] = []
		const outputs: BuildOutput[] = []

		if (!request.countries.length) {
			problems.push("the request names no country (pass --countries <CC>)")
		}

		const license = request.license?.trim() || DEFAULT_CUSTOMER_LICENSE

		try {
			assertAdmissibleLicenseExpression(license, "custom-address-points --license")
		} catch (error) {
			problems.push((error as Error).message)
		}

		const inputPath = request.inputPath?.trim()
		const columnMapPath = request.columnMapPath?.trim()

		if (!inputPath) {
			problems.push("custom-address-points requires --input <path> pointing to a local CSV file")
		}

		if (!columnMapPath) {
			problems.push("custom-address-points requires --column-map <json-path> pointing to a column mapping file")
		}

		const firstCountry = request.countries[0]?.trim().toUpperCase() || "xx"
		const sourceID = request.sourceID?.trim() || `custom:${firstCountry.toLowerCase()}`
		const sourceSegment = sanitizeSourceSegment(sourceID)

		if (inputPath) {
			const resolved = resolvePath(inputPath)

			inputs.push({
				key: CSV_INPUT_KEY,
				source: "custom",
				name: sourceSegment,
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
				source: "custom",
				name: `${sourceSegment}-column-map`,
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

		for (const requested of request.countries) {
			const country = requested.trim().toUpperCase()

			if (!getCountryByAlpha2(country)) {
				problems.push(`${country} is not a valid ISO 3166-1 alpha-2 country code`)

				continue
			}

			outputs.push({
				country,
				role: ServingRole.AddressPoints,
				fileName: "lookup.db",
				inputs: inputKeys,
				policy: { ...CUSTOM_ADDRESS_POINTS_POLICY },
				scope: { countries: [country], subdivisions: null },
			})
		}

		return {
			recipe: BuildRecipeName.CustomAddressPoints,
			request,
			inputs,
			outputs,
			problems,
		}
	}

	return {
		name: BuildRecipeName.CustomAddressPoints,
		countries: () => supportedCountries,
		plan,
		prerequisites: async () => [],
		async build(buildPlan, acquired, options) {
			const csvInput = acquired.get(CSV_INPUT_KEY)
			const mapInput = acquired.get(COLUMN_MAP_INPUT_KEY)

			if (!csvInput) throw new Error("custom-address-points: local CSV input was not acquired")

			if (!mapInput) throw new Error("custom-address-points: column map input was not acquired")

			const rawColumnMap = await readLocalJSONFile<unknown>(mapInput.path)
			const columnMap = parseCustomAddressPointsColumnMap(rawColumnMap, mapInput.path)
			const license = buildPlan.request.license?.trim() || DEFAULT_CUSTOMER_LICENSE
			const built: BuiltArtifact[] = []

			for (const output of buildPlan.outputs) {
				options.signal?.throwIfAborted()

				const cc = output.country.toLowerCase()
				const locale = streetLocaleForCountry(cc)
				const source = buildPlan.request.sourceID?.trim() || `custom:${cc}`
				const release = csvInput.release ?? isoDate(new Date(options.createdAt))
				const layerDir = resolvePath(options.directory, `custom-address-points-${cc}`)
				const path = resolvePath(layerDir, output.fileName)

				options.onProgress?.(`building ${output.country} address points from ${csvInput.input.fileName}`)

				const counts = await buildCSVAddressPointsDatabase({
					country: cc,
					csvPath: csvInput.path,
					columnMap,
					strictOptionalColumns: true,
					layerName: `custom-address-points-${cc}`,
					source,
					license,
					attribution: null,
					release,
					createdAt: options.createdAt,
					buildSHA: options.builderSHA,
					buildCmd: `mailwoman data build ${BuildRecipeName.CustomAddressPoints} --countries ${output.country}`,
					sourceSHA256: csvInput.sha256,
					sourceFilename: csvInput.input.fileName,
					sourceSnapshotDate: csvInput.release,
					transformations: [
						`mapped CSV columns with ${mapInput.input.fileName} (sha256 ${mapInput.sha256.slice(0, 12)})`,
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
						recipe: BuildRecipeName.CustomAddressPoints,
						builderSHA: options.builderSHA,
						license,
						derivation: {
							policy: output.policy,
							clipping: null,
							filter: CUSTOM_ADDRESS_POINTS_FILTER,
							counts: { ...counts },
						},
					},
				})
			}

			return built
		},
	}
}
