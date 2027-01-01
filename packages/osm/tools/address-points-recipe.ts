// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The `osm-address-points` build recipe: one address-point database per requested
 *   country, derived from a Geofabrik extract.
 *
 *   `mailwoman data build osm-address-points --countries <cc>` runs it through the installer.
 *   The installer acquires the inputs, validates each output and activates it.
 *
 *   Countries that share a region read one acquired extract.
 *   A country derived from a region that holds other countries is clipped to its outline,
 *   and the outline's digest is recorded in that country's derivation.
 *
 *   A country derived from its own extract isn't clipped, as the command-line builder has never clipped one.
 */

import {
	ArtifactFormat,
	type ArtifactSourceInput,
	type BuildInput,
	type BuildOutput,
	type BuildPlan,
	type BuildPrerequisite,
	type BuildRecipe,
	BuildRecipeName,
	type BuildRequest,
	type BuiltArtifact,
	ServingRole,
} from "@mailwoman/core/layers"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { getCountryByAlpha2 } from "@mailwoman/registry/iso3166/records"
import { STREET_KEY_NORMALIZATION } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import type { ParsedGeometry } from "@mailwoman/spatial"
import { resolvePath } from "path-ts"

import { OSM_LICENSE } from "#license"
import { createOutlineContainment } from "#sdk/country-outline"
import { geofabrikExtractURL, type GeofabrikRegion, geofabrikRegions } from "#sdk/geofabrik/regions"
import { streetLocaleForOSMCountry, supportedOSMCountries } from "#street-locale"
import { buildRooftopDatabase } from "#tools/rooftop-database"

/**
 * The row filter the recipe applies, recorded in each artifact's derivation.
 */
export const ADDRESS_POINT_FILTER = "a node or area tagged addr:housenumber and addr:street, with a finite coordinate"

/**
 * The uniform recipe policy identity recorded in each built artifact's derivation.
 *
 * Replaces per-country extraction policy files.
 * Region selection comes from `geofabrikRegions` and geoBoundaries ISO-3166
 * alpha-3 codes come from `@mailwoman/registry`.
 */
export const OSM_ADDRESS_POINTS_POLICY = { name: "osm/address-points", version: 1 } as const

/**
 * The base URL of the geoBoundaries API.
 * Its per-country metadata lists each outline's download URL.
 */
export const GEOBOUNDARIES_BASE_URL = "https://www.geoboundaries.org/"

/**
 * Where the recipe's inputs are downloaded from, and which regions it may acquire.
 *
 * A test serves both hosts from a local registry.
 */
export interface OSMRecipeOptions {
	geofabrikBaseURL?: string
	geoBoundariesBaseURL?: string
	/**
	 * The regions a request may name, such as a mirror's own region holding several countries.
	 *
	 * @defaultValue {@linkcode geofabrikRegions}
	 */
	regions?: readonly GeofabrikRegion[]
}

function regionKey(region: GeofabrikRegion): string {
	return `geofabrik:${region.id}`
}

function outlineKey(iso3: string): string {
	return `geoboundaries:${iso3}`
}

/**
 * Picks the default Geofabrik region for a country: its own full single-country extract
 * when listed, otherwise the first non-partial region holding it, otherwise any region holding it.
 */
function defaultRegionFor(country: string, allRegions: readonly GeofabrikRegion[]): GeofabrikRegion | null {
	const matching = allRegions.filter((region) => region.countries.includes(country))

	if (!matching.length) return null

	return (
		matching.find((region) => region.countries.length === 1 && !region.partial.includes(country)) ??
		matching.find((region) => !region.partial.includes(country)) ??
		matching[0]!
	)
}

/**
 * Whether a country derived from `region` is clipped: the region holds another
 * country, or holds part of this one.
 */
function clipsCountry(region: GeofabrikRegion, country: string): boolean {
	return region.countries.length > 1 || region.partial.includes(country)
}

function regionFileName(region: GeofabrikRegion): string {
	return `${region.id.split("/").at(-1)}.osm.pbf`
}

/**
 * The `osm-address-points` recipe, reading its inputs from `sources`.
 */
export function createOSMAddressPointsRecipe(recipeOptions: OSMRecipeOptions = {}): BuildRecipe {
	const geofabrik = recipeOptions.geofabrikBaseURL
	const geoBoundaries = recipeOptions.geoBoundariesBaseURL ?? GEOBOUNDARIES_BASE_URL
	const regionList = recipeOptions.regions ?? geofabrikRegions()
	const regions = new Map(regionList.map((region) => [region.id, region]))
	const regionOf = (id: string) => regions.get(id.replaceAll(/^\/+|\/+$/g, "")) ?? null
	const located = new Set(supportedOSMCountries().map((country) => country.toUpperCase()))

	const buildable = [...located]
		.filter((country) => defaultRegionFor(country, regionList) !== null && getCountryByAlpha2(country) !== null)
		.toSorted()

	const plan = (request: BuildRequest): BuildPlan => {
		const problems: string[] = []
		const inputs = new Map<string, BuildInput>()
		const outputs: BuildOutput[] = []
		const named = request.region ? regionOf(request.region) : null

		if (request.region && !named) {
			problems.push(`region ${request.region} is not a Geofabrik region this build lists`)
		}

		if (!request.countries.length) {
			problems.push("the request names no country")
		}

		for (const requested of request.countries) {
			const country = requested.toUpperCase()
			const countryRecord = getCountryByAlpha2(country)

			if (!located.has(country) || !countryRecord) {
				problems.push(
					`${country} has no registered OpenStreetMap address-point build; the build supports ${buildable.join(", ")}`
				)

				continue
			}

			// Use the request's `--region` value when supplied.
			// Otherwise, select the country's own full Geofabrik extract when listed.
			const region = named ?? defaultRegionFor(country, regionList)

			if (!region) {
				problems.push(`${country} has no listed Geofabrik region in this build`)

				continue
			}

			if (!region.countries.includes(country)) {
				const listed = regionList
					.filter((candidate) => candidate.countries.includes(country))
					.map((candidate) => candidate.id)

				problems.push(
					`region ${region.id} does not hold ${country}` +
						(listed.length ? `; listed regions holding ${country}: ${listed.join(", ")}` : "")
				)

				continue
			}

			inputs.set(regionKey(region), {
				key: regionKey(region),
				source: "geofabrik",
				name: region.id,
				publisher: "Geofabrik",
				url: geofabrikExtractURL(region, geofabrik),
				locate: null,
				md5Sidecar: true,
				fileName: regionFileName(region),
				license: OSM_LICENSE,
			})

			const keys = [regionKey(region)]

			if (clipsCountry(region, country)) {
				const iso3 = countryRecord.alpha3

				inputs.set(outlineKey(iso3), {
					key: outlineKey(iso3),
					source: "geoboundaries",
					name: `${iso3}-ADM0`,
					publisher: "geoBoundaries",
					url: new URL(`api/current/gbOpen/${iso3}/ADM0/`, geoBoundaries).toString(),
					locate: { field: "gjDownloadURL" },
					md5Sidecar: false,
					fileName: `${iso3}-ADM0.geojson`,
					// geoBoundaries states a license per boundary.
					// The metadata supplies the download URL.
					license: "LicenseRef-geoBoundaries-per-boundary",
				})

				keys.push(outlineKey(iso3))
			}

			outputs.push({
				country,
				role: ServingRole.AddressPoints,
				fileName: "lookup.db",
				inputs: keys,
				policy: { ...OSM_ADDRESS_POINTS_POLICY },
				scope: { countries: [country], subdivisions: null },
			})
		}

		return {
			recipe: BuildRecipeName.OSMAddressPoints,
			request,
			inputs: [...inputs.values()],
			outputs,
			problems,
		}
	}

	return {
		name: BuildRecipeName.OSMAddressPoints,
		countries: () => buildable,
		plan,
		async prerequisites(): Promise<BuildPrerequisite[]> {
			try {
				const { stdout } = await runFile("ogr2ogr", ["--version"])

				return [{ name: "ogr2ogr", satisfied: true, detail: stdout.trim() }]
			} catch (error) {
				return [
					{
						name: "ogr2ogr",
						satisfied: false,
						detail:
							`ogr2ogr could not run (${(error as Error).message}). The OpenStreetMap build reads the extract ` +
							"with GDAL's OSM driver: install GDAL (the gdal-bin package on Debian and Ubuntu, `brew install gdal` on macOS).",
					},
				]
			}
		},
		async build(buildPlan, acquired, options) {
			const built: BuiltArtifact[] = []

			for (const output of buildPlan.outputs) {
				options.signal?.throwIfAborted()

				const [dataKey, clipKey] = output.inputs
				const data = acquired.get(dataKey!)

				if (!data) throw new Error(`${output.country}: input ${dataKey} was not acquired`)

				const clip = clipKey ? acquired.get(clipKey) : null

				if (clipKey && !clip) throw new Error(`${output.country}: outline ${clipKey} was not acquired`)

				let within: ((lon: number, lat: number) => boolean) | undefined

				if (clip) {
					const outline = await readLocalJSONFile<{ features?: Array<{ geometry: ParsedGeometry }> }>(clip.path)
					const geometry = outline.features?.[0]?.geometry

					if (!geometry) throw new Error(`${clip.path} holds no outline feature`)

					within = createOutlineContainment(geometry)
				}

				const country = output.country.toLowerCase()
				const layerDir = resolvePath(options.directory, `osm-address-points-${country}`)
				const path = resolvePath(layerDir, output.fileName)

				options.onProgress?.(
					`building ${output.country} from ${data.input.name}${clip ? `, clipped to ${clip.input.name}` : ""}`
				)

				const counts = await buildRooftopDatabase({
					country,
					slug: country,
					pbf: data.path,
					release: data.release ?? "unknown",
					createdAt: options.createdAt,
					buildSHA: options.builderSHA,
					buildCmd: `mailwoman data build ${BuildRecipeName.OSMAddressPoints} --countries ${output.country}`,
					output: layerDir,
					provenance: {
						filename: data.input.fileName,
						sourceURL: data.url,
						sourceSHA256: data.sha256,
						snapshotDate: data.release,
					},
					recover: false,
					recoverRadiusKm: 0,
					...(within ? { within } : {}),
					...(options.signal ? { signal: options.signal } : {}),
					...(options.onProgress ? { log: options.onProgress } : {}),
				})

				const sourceOf = (input: typeof data): ArtifactSourceInput => ({
					publisher: input.input.publisher,
					release: input.release,
					url: input.url,
					sha256: input.sha256,
					md5: input.md5,
				})

				built.push({
					output,
					path,
					manifest: {
						role: ServingRole.AddressPoints,
						format: ArtifactFormat.SQLite,
						schemaVersion: 1,
						normalization: { ...STREET_KEY_NORMALIZATION, locale: streetLocaleForOSMCountry(country) },
						scope: output.scope,
						observedCountries: counts.written ? [output.country] : [],
						// The spine schema writes no per-cell coverage table, so a miss supports no negative answer.
						coverageEvidence: false,
						sources: clip ? [sourceOf(data), sourceOf(clip)] : [sourceOf(data)],
						recipe: BuildRecipeName.OSMAddressPoints,
						builderSHA: options.builderSHA,
						license: OSM_LICENSE,
						derivation: {
							policy: output.policy,
							clipping: clip
								? { description: `geoBoundaries gbOpen ADM0 ${clip.input.name.split("-")[0]}`, sha256: clip.sha256 }
								: null,
							filter: ADDRESS_POINT_FILTER,
							counts: { ...counts },
						},
					},
				})
			}

			return built
		},
	}
}
