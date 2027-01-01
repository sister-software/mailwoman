// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds a national address-point database from Overture (`--country`).
 *
 * Also builds a US state database from OpenAddresses CSVs (`--state` with `--oa-csv`).
 */

import { OVERTURE_ADDRESSES_RELEASE } from "@mailwoman/core/asset/overture-pins"
import { allKeyed } from "@mailwoman/core/async/promises"
import type { LayerSourceExclusion } from "@mailwoman/license/admission"
import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import type { AddressSourceTerms } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import type { AddressRecord } from "@mailwoman/resolver-wof-sqlite/address/record"
import { EXCLUDE_SHARE_ALIKE_SOURCES, EXCLUDE_UNREAD_SOURCES } from "@mailwoman/source-register/us/rights"
import { basename, dirname, resolvePath } from "path-ts"

import {
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	type CommandComponent,
	useCommandTask,
} from "#cli-kit"

/**
 * Declares the options of `mailwoman situs address-points`.
 */
export const spec = {
	name: "address-points",
	description: "Build a national Overture or OpenAddresses state address-point database",
	options: {
		state: {
			type: "string",
			description: "US state abbreviation (requires --oa-csv; use mailwoman situs layer for the US address layer)",
		},
		country: {
			type: "string",
			description:
				"ISO alpha-2 country for a NATIONAL build from addresses-<cc>.parquet (registered in national-overture.ts)",
		},
		bbox: {
			type: "string",
			description: "minLon,minLat,maxLon,maxLat — drop rows whose coordinate falls outside (national builds)",
		},
		release: {
			type: "string",
			default: OVERTURE_ADDRESSES_RELEASE,
			description: "Overture release (the addresses-theme pin, for --country builds)",
		},
		out: { type: "string", description: "Output DB path" },
		"license-filter": { type: "string", description: "Dataset allow-list (for --country builds)" },
		threads: { type: "string", description: "DuckDB thread cap" },
		"oa-csv": { type: "string", description: "OpenAddresses CSV paths (required with --state)" },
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
	},
} as const satisfies CommandSpec

/**
 * The OpenAddresses run a CSV holds, read from its path: `…/us/hi/honolulu.csv` as an
 * OpenAddresses archive lays it out, or `us__hi__honolulu.csv` as the source cache names it.
 *
 * @throws When the path holds no run id, because a file the register cannot
 * place is never admitted silently.
 */
function openAddressesMemberOf(path: string): string {
	const file = basename(path).replace(/\.csv$/u, "")
	const cached = /^([a-z]{2})__([a-z0-9_-]+)__([a-z0-9_.-]+)$/u.exec(file)

	if (cached) return `${cached[1]}/${cached[2]}/${cached[3]}`

	const laidOut = /(?:^|\/)([a-z]{2})\/([a-z0-9_-]+)\/([a-z0-9_.-]+)\.csv$/u.exec(path)

	if (laidOut) return `${laidOut[1]}/${laidOut[2]}/${laidOut[3]}`

	throw new CommandError(
		`--oa-csv ${path} holds no OpenAddresses run id; call the file us__<state>__<run>.csv or keep the archive's us/<state>/<run>.csv path`
	)
}

/**
 * The manifest fields that name a build's inputs: the license, the attribution,
 * the source and each source's row count under its wire id.
 *
 * An Overture build records Overture's terms over the kept datasets,
 * because each allow-list has different terms.
 * An OpenAddresses build's rows come from the runs' own publishers rather than from Overture.
 *
 * So each run is joined to its register rows as the US address layer joins it.
 */
async function manifestTerms(options: {
	openAddresses: boolean
	overtureLicense: string
	counts: ReadonlyArray<readonly [dataset: string, rows: number]>
	allowedDatasets: ReadonlySet<string>
	sourceIDOf: (dataset: string) => string
}): Promise<{ license: string; attribution: string; source: string; sourceRecords: Record<string, number> }> {
	const sourceRecords = Object.fromEntries(options.counts.map(([dataset, rows]) => [options.sourceIDOf(dataset), rows]))

	if (options.openAddresses) {
		const { addressSourcesManifestTerms } = await import("#data/terms/mixed-layer")
		const terms = await addressSourcesManifestTerms({ country: "US", sourceRecords })

		return { license: terms.license, attribution: terms.attribution, source: "openaddresses", sourceRecords }
	}

	const datasets = options.allowedDatasets.size
		? [...options.allowedDatasets]
		: options.counts.map(([dataset]) => dataset)

	return {
		// The manifest accepts only an SPDX expression that the obligations table knows.
		license: options.overtureLicense,
		attribution: `Overture addresses (${datasets.toSorted().join(", ")})`,
		source: "overture-addresses",
		sourceRecords,
	}
}

/**
 * The number of `--bbox` fields: minLon, minLat, maxLon, maxLat.
 */
const BBOX_FIELDS = 4

/**
 * DuckDB SQL expressions that project one country's Overture `address_levels` array
 * into the `locality` and `admin_code` columns of `address_point`.
 */
export interface OvertureAddressLevelsProjection {
	/**
	 * SQL expression yielding the locality name fed to `normalizeLocalityForKeyLocale`.
	 */
	localitySQL: string
	/**
	 * SQL expression yielding the `admin_code` column value, or `NULL` when the country's
	 * Overture levels record no administrative code stored in `address_point`.
	 */
	adminCodeSQL: string
}

/**
 * Per-country DuckDB projections from Overture `address_levels` to `(locality, admin_code)`.
 *
 * Overture writes each national register's administrative hierarchy into `address_levels`
 * in that register's own depth and order rather than one uniform layout.
 *
 * - `TW`: `[縣市, 鄉鎮市區, 村里]` (3 levels).
 *   The `zh` lookup keys locality as `縣市` + `鄉鎮市區` and stores the 村里 in `admin_code`.
 * - `IT`: `[regione, provincia, comune]` (3 levels, 0 postcodes in 2026-05-20.0).
 *   The comune at level 3 is the locality, and no reader reads `admin_code`.
 * - `ES`: `[municipio]` (1 level).
 *   Level 1 is the locality.
 * - `NL`: `[woonplaats]` (1 level).
 *   Level 1 is the locality.
 * - `MX`: `[estado, municipio/localidad]` (2 levels).
 *   Level 2 is the locality, and no reader reads `admin_code`.
 * - `NZ`: `[town_city, suburb_locality]` (2 levels, or 1 level `[locality]` on rural rows, 0 postcodes).
 *   Level 2 (`suburb_locality`) matches how New Zealand street addresses write their
 *   locality, falling back to level 1 on 1-level rural rows.
 * - `CZ`: `[obec]` (1 level; `postal_city` holds `část obce`).
 *   Level 1 is the municipality.
 * - `FI`: `[kunta]` (1 level).
 *   Level 1 is the municipality.
 * - `NO`: `[kommune]` (1 level) alongside `postal_city` (`poststed`, 100% populated).
 *   `postal_city` holds the postal place name Norwegian addresses write, falling back to level 1.
 * - `PT`: `[localidade]` (1 level).
 *   Level 1 is the locality.
 * - `DK`: `[region, postby]` (2 levels).
 *   Level 2 is the postal town.
 * - `BE`: `[region_code, municipality]` in `2026-11-18.0` (2 levels)
 *   and `[municipality]` in `2026-06-17.0` (1 level).
 *   Level 2 falls back to level 1 so both vintages project the municipality.
 * - `AT`: `[Gemeinde, Ortschaft]` (2 levels).
 *   Level 1 holds the unabbreviated municipality name where level 2 abbreviates qualifiers.
 * - `CH`: `[locality]` (1 level).
 *   Level 1 is the locality.
 * - `PL`: `[województwo, gmina, miejscowość]` (3 levels).
 *   Level 3 is the locality (`miejscowość`).
 * - `CA`: `[province, municipality]` (2 levels).
 *   Level 2 is the municipality.
 * - `BR`: `[uf, município]` (2 levels).
 *   Level 2 is the municipality.
 * - `JP`: `[prefecture, municipality]` (2 levels, 0 postcodes, block-level `街区レベル`).
 *   The projection joins levels 1 and 2 to match the prefecture + municipality prefix.
 * - `LU`: `[locality]` (1 level).
 *   Level 1 is the locality.
 * - `LV`: `[municipality_or_city, town_or_parish, village]`
 *   (3 levels, trailing levels NULL for state cities and towns).
 *   Level 3 falls back to level 2 and then level 1 to project the finest populated locality.
 * - `SI`: `[statistična regija, občina, naselje]` (3 levels).
 *   Level 3 (`naselje`) is the settlement name, falling back to level 2 (`občina`).
 * - `SG`: `["Singapore"]` (1 level).
 *   Level 1 is the city-state locality.
 * - `LI`: `[locality]` (1 level).
 *   Level 1 is the municipality or village locality.
 */
// country-branch: Overture publishes each national register's own `address_levels` depth
// and order without level-type metadata.
// A schema column tagging each element's placetype would replace this table.
const OVERTURE_ADDRESS_LEVELS_PROJECTIONS: Readonly<Record<string, OvertureAddressLevelsProjection>> = {
	TW: {
		localitySQL:
			"nullif(concat(coalesce(trim(address_levels[1].value), ''), coalesce(trim(address_levels[2].value), '')), '')",
		adminCodeSQL: "nullif(trim(address_levels[3].value), '')",
	},
	IT: {
		localitySQL: "nullif(trim(address_levels[3].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	ES: {
		localitySQL: "nullif(trim(address_levels[1].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	NL: {
		localitySQL: "nullif(trim(address_levels[1].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	MX: {
		localitySQL: "nullif(trim(address_levels[2].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	NZ: {
		localitySQL: "coalesce(nullif(trim(address_levels[2].value), ''), nullif(trim(address_levels[1].value), ''))",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	CZ: {
		localitySQL: "nullif(trim(address_levels[1].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	FI: {
		localitySQL: "nullif(trim(address_levels[1].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	NO: {
		localitySQL: "coalesce(nullif(trim(postal_city), ''), nullif(trim(address_levels[1].value), ''))",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	PT: {
		localitySQL: "nullif(trim(address_levels[1].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	DK: {
		localitySQL: "nullif(trim(address_levels[2].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	BE: {
		localitySQL: "coalesce(nullif(trim(address_levels[2].value), ''), nullif(trim(address_levels[1].value), ''))",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	AT: {
		localitySQL: "nullif(trim(address_levels[1].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	CH: {
		localitySQL: "nullif(trim(address_levels[1].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	PL: {
		localitySQL: "nullif(trim(address_levels[3].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	CA: {
		localitySQL: "nullif(trim(address_levels[2].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	BR: {
		localitySQL: "nullif(trim(address_levels[2].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	JP: {
		localitySQL:
			"nullif(concat(coalesce(trim(address_levels[1].value), ''), coalesce(trim(address_levels[2].value), '')), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	LU: {
		localitySQL: "nullif(trim(address_levels[1].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	LV: {
		localitySQL:
			"coalesce(nullif(trim(address_levels[3].value), ''), nullif(trim(address_levels[2].value), ''), nullif(trim(address_levels[1].value), ''))",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	SI: {
		localitySQL: "coalesce(nullif(trim(address_levels[3].value), ''), nullif(trim(address_levels[2].value), ''))",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	SG: {
		localitySQL: "nullif(trim(address_levels[1].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
	LI: {
		localitySQL: "nullif(trim(address_levels[1].value), '')",
		adminCodeSQL: "CAST(NULL AS VARCHAR)",
	},
}

/**
 * Returns the DuckDB SQL expressions that project a country's Overture `address_levels`
 * array into `locality` and `admin_code`.
 *
 * @throws When the country has no registered projection.
 * Each national Overture parquet orders its administrative levels differently,
 * so guessing writes the wrong level into `locality_norm`.
 */
export function overtureAddressLevelsProjection(country: string): OvertureAddressLevelsProjection {
	const code = country.trim().toUpperCase()
	const projection = OVERTURE_ADDRESS_LEVELS_PROJECTIONS[code]

	if (!projection) {
		const supported = Object.keys(OVERTURE_ADDRESS_LEVELS_PROJECTIONS).toSorted().join(", ")

		throw new CommandError(
			`No Overture address_levels projection is registered for country "${country}" (registered: ${supported}). ` +
				"Inspect addresses-<cc>.parquet's address_levels layout and add an entry to OVERTURE_ADDRESS_LEVELS_PROJECTIONS."
		)
	}

	return projection
}

/**
 * Builds an address-point database that maps `(street, number)` within a postcode
 * or locality scope to an exact point, then prints its provenance summary.
 *
 * `--country` builds one national database for `OvertureNationalDatabaseProvider`.
 * `--state` with `--oa-csv` builds one US state database from OpenAddresses CSVs.
 *
 * The Overture US path in `--state` is retired.
 * `mailwoman situs layer` builds the keyed US address layer instead.
 *
 * An `--oa-csv` build admits each run through the US address layer's register admission.
 * A refused source never reaches the database, and the summary lists each exclusion.
 *
 * A `--country` build reads every dataset because the US table maps no other countries.
 *
 * Keys come from the shared normalizer in `@mailwoman/resolver-wof-sqlite`,
 * which the lookup tier also applies at query time.
 * The command needs `@duckdb/node-api` and the optional `@mailwoman/resolver-wof-sqlite`.
 *
 * It builds into a temp path, seals the result, and swaps it into place.
 *
 * An Overture `--country` build records Overture's terms in the manifest.
 * An `--oa-csv` build joins each run to its register rows under `LicenseRef-US-Mixed`,
 * unless every row elects one SPDX expression.
 * Both record each source's row count.
 */
const SitusAddressPoints: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const {
			client: { DatabaseClient },
			dataRoot: { dataRootPath, snapshotSourcePath },
			paths: { addressPointDatabaseRoot },
		} = await allKeyed({
			client: import("@mailwoman/sqlite/client"),
			dataRoot: import("@mailwoman/platform-node/data-root"),
			paths: import("@mailwoman/resolver-wof-sqlite/paths"),
		})

		const OA_MODE = Boolean(options.oaCSV)
		const COUNTRY = options.country?.toUpperCase()

		if (!options.state && !COUNTRY) {
			throw new CommandError("--country (e.g. TW) or --state with --oa-csv is required")
		}

		if (options.state && COUNTRY) {
			throw new CommandError("--state and --country are two builds; pass one")
		}

		if (options.state && !OA_MODE) {
			throw new CommandError(
				"The Overture US path in `situs address-points --state` is retired; " +
					"build the keyed US address layer with `mailwoman situs layer`, or pass `--oa-csv` for OpenAddresses CSVs"
			)
		}

		if (COUNTRY && OA_MODE) {
			throw new CommandError("--country does not take --oa-csv")
		}

		const bbox = options.bbox?.split(",").map(Number)

		if (bbox && (bbox.length !== BBOX_FIELDS || bbox.some((value) => !Number.isFinite(value)))) {
			throw new CommandError("--bbox must be minLon,minLat,maxLon,maxLat")
		}

		const STATE = options.state?.toUpperCase() ?? ""

		const PARQUET = COUNTRY
			? snapshotSourcePath("overture", options.release, `addresses-${COUNTRY.toLowerCase()}.parquet`)
			: null

		const SCOPE = COUNTRY ?? STATE

		const { licenseForOvertureCountry, nationalAddressLayerPath, streetLocaleForOvertureCountry } =
			await import("#geocode/layers/national-overture")

		const rawOut = resolvePath(
			options.out ??
				(COUNTRY
					? nationalAddressLayerPath(dataRootPath(), COUNTRY)
					: addressPointDatabaseRoot(dataRootPath())(`address-points-us-${STATE.toLowerCase()}`, "lookup.db"))
		)

		const lookupPath = basename(rawOut) === "lookup.db" ? rawOut : resolvePath(rawOut, "lookup.db")
		const detailPath = resolvePath(dirname(lookupPath), "detail.db")

		// Dynamic imports keep optional build dependencies out of the default CLI startup graph.
		let keysBuild: typeof import("@mailwoman/resolver-wof-sqlite/address/keys/build")
		let addressRecord: typeof import("@mailwoman/resolver-wof-sqlite/address/record")
		let streetNormalize: typeof import("@mailwoman/resolver-wof-sqlite/labels/street")

		try {
			keysBuild = await import("@mailwoman/resolver-wof-sqlite/address/keys/build")
			addressRecord = await import("@mailwoman/resolver-wof-sqlite/address/record")
			streetNormalize = await import("@mailwoman/resolver-wof-sqlite/labels/street")
		} catch {
			throw new CommandError(
				"situs address-points requires `@mailwoman/resolver-wof-sqlite` to be installed (the shared address-layer builder + normalizer)."
			)
		}

		let DuckDBInstance: typeof import("@duckdb/node-api").DuckDBInstance

		try {
			;({ DuckDBInstance } = await import("@duckdb/node-api"))
		} catch {
			throw new CommandError(
				"@duckdb/node-api is not installed — `situs address-points` is a maintainer-only data command"
			)
		}

		const { buildAddressLayer } = keysBuild
		const { AddressNameForm, collectAddressNames } = addressRecord

		const {
			canonicalizeRouteKey,
			normalizeHouseNumberForKey,
			normalizeStreetForKeyLocale,
			streetLocaleForCountry,
			streetLocaleForSurface,
		} = streetNormalize

		// A build keys with the locale its provider reads with, and a build without
		// a country is a United States state build.
		const { streetLocale, levelsProjection } = COUNTRY
			? {
					streetLocale: streetLocaleForOvertureCountry(COUNTRY),
					levelsProjection: overtureAddressLevelsProjection(COUNTRY),
				}
			: { streetLocale: streetLocaleForCountry("US"), levelsProjection: null }

		// An empty allow-list keeps every dataset.
		const allowedDatasets: Set<string> = new Set(extractDelimited(options.licenseFilter).map((d) => d.toLowerCase()))

		const instance = await DuckDBInstance.create()
		const duck = await instance.connect()

		// The national driver caps threads so concurrent builds do not oversubscribe cores.
		if (options.threads && /^\d+$/.test(options.threads)) {
			await duck.run(`SET threads TO ${options.threads}`)
		}

		// DuckDB applies the license filter so the parquet scan drops ineligible rows before transfer.
		const datasetFilter = allowedDatasets.size
			? `AND lower(sources[1].dataset) IN (${[...allowedDatasets].map((d) => `'${d}'`).join(", ")})`
			: ""

		// These counts cover every row DuckDB returns, before the JavaScript-side drops.
		const datasetCounts = new Map<string, number>()
		let kept = 0
		let totalReturned = 0

		let excluded: readonly LayerSourceExclusion[] = []
		let admittedUnread: readonly LayerSourceExclusion[] = []
		let oaCSVList = ""
		let oaMembers: string[] = []

		if (OA_MODE) {
			// An OpenAddresses CSV run is admitted by its register decisions, as the US address layer admits it.
			const {
				rights: { readUSAddressSourceAdmission },
				admission: { createSourceAdmitter },
			} = await allKeyed({
				rights: import("@mailwoman/source-register/us/rights"),
				admission: import("@mailwoman/license/admission"),
			})

			const admitter = createSourceAdmitter(
				await readUSAddressSourceAdmission(undefined, undefined, { excludeShareAlike: options.excludeShareAlike }),
				options.excludeUnreadSources ?? EXCLUDE_UNREAD_SOURCES
			)

			const admittedPaths = extractDelimited(options.oaCSV).filter((p) =>
				admitter.admits(`openaddresses:${openAddressesMemberOf(p)}`)
			)

			oaMembers = [...new Set(admittedPaths.map((p) => openAddressesMemberOf(p)))]
			oaCSVList = admittedPaths.map((p) => `'${p}'`).join(", ")

			excluded = admitter.excluded
			admittedUnread = admitter.admittedUnread

			if (!oaCSVList) {
				throw new CommandError(
					`the register admits none of the --oa-csv files: ${excluded.map((e) => `${e.source} (${e.reason})`).join(", ")}`
				)
			}
		}

		// A row's wire source id, and the vintage its `source_release` column and the manifest record.
		const sourceIDOf = (dataset: string) => (OA_MODE ? `openaddresses:${dataset}` : `overture:${dataset}`)
		const sourceVintage = OA_MODE ? "openaddresses-latest" : options.release
		const overtureLicense = COUNTRY ? licenseForOvertureCountry(COUNTRY) : "CDLA-Permissive-2.0"

		const bboxFilter = bbox ? `AND lon BETWEEN ${bbox[0]} AND ${bbox[2]} AND lat BETWEEN ${bbox[1]} AND ${bbox[3]}` : ""

		const sourceTerms = new Map<string, AddressSourceTerms>()

		if (OA_MODE) {
			for (const member of oaMembers) {
				sourceTerms.set(sourceIDOf(member), { license: null, authority: null })
			}
		} else {
			const distinctDatasets = await duck.runAndReadAll(`
				SELECT DISTINCT coalesce(sources[1].dataset, 'unknown') AS dataset
				FROM read_parquet('${PARQUET!}')
				WHERE country = '${COUNTRY!}'
					AND nullif(trim(street), '') IS NOT NULL
					AND nullif(trim(number), '') IS NOT NULL
					${bboxFilter}
					${datasetFilter}
			`)

			for (const row of distinctDatasets.getRowObjects() as Array<{ dataset: unknown }>) {
				const dataset = String(row.dataset ?? "unknown")

				sourceTerms.set(sourceIDOf(dataset), { license: overtureLicense, authority: null })
			}
		}

		const streamSQL = OA_MODE
			? `SELECT
							NUMBER AS number, STREET AS street, NULLIF(trim(UNIT), '') AS unit,
							NULLIF(trim(POSTCODE), '') AS postcode,
							NULLIF(trim(CITY), '') AS locality,
							filename AS dataset,
							LAT AS lat, LON AS lon
						FROM read_csv([${oaCSVList}], header = true, all_varchar = true, filename = true)
						WHERE nullif(trim(STREET), '') IS NOT NULL AND nullif(trim(NUMBER), '') IS NOT NULL`
			: `SELECT
							number, street, unit, postcode,
							${levelsProjection!.localitySQL} AS locality,
							${levelsProjection!.adminCodeSQL} AS admin_code,
							sources[1].dataset AS dataset,
							lat, lon
						FROM read_parquet('${PARQUET!}')
						WHERE country = '${COUNTRY!}'
							AND nullif(trim(street), '') IS NOT NULL
							AND nullif(trim(number), '') IS NOT NULL
							${bboxFilter}
							${datasetFilter}`

		// country-branch: `--state` is the US OpenAddresses state-build mode; `--country` handles all other countries.
		const countryUpper = COUNTRY ?? "US"
		const subdivision = COUNTRY ? null : `US-${STATE}`

		async function* streamAddressRecords(): AsyncGenerator<AddressRecord> {
			// The scan streams one DataChunk at a time because large national files overflow
			// the V8 heap when the whole result is materialized.
			const stream = await duck.stream(streamSQL)
			const colNames = stream.columnNames()

			for (let chunk = await stream.fetchChunk(); chunk && chunk.rowCount > 0; chunk = await stream.fetchChunk()) {
				const rows = chunk.getRowObjects(colNames) as Record<string, unknown>[]

				for (const r of rows) {
					totalReturned++
					const dataset = OA_MODE ? openAddressesMemberOf(String(r.dataset)) : String(r.dataset ?? "unknown")

					datasetCounts.set(dataset, (datasetCounts.get(dataset) ?? 0) + 1)

					const streetRaw = String(r.street)
					const streetKey = normalizeStreetForKeyLocale(streetRaw, streetLocaleForSurface(streetRaw, streetLocale))

					if (!streetKey) continue

					const lat = Number(r.lat)
					const lon = Number(r.lon)

					if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue

					const number = normalizeHouseNumberForKey(String(r.number), streetLocale)

					if (!number) continue

					const names = collectAddressNames(streetLocale)

					if (r.locality) {
						names.add("locality", AddressNameForm.Written, String(r.locality))
					}

					const source = sourceIDOf(dataset)

					if (!sourceTerms.has(source)) {
						sourceTerms.set(source, { license: OA_MODE ? null : overtureLicense, authority: null })
					}

					kept++

					yield {
						source,
						sourceRecordID: `${SCOPE.toLowerCase()}:${totalReturned}`,
						country: countryUpper,
						subdivision,
						number,
						unit: r.unit ? String(r.unit).trim().toLowerCase() : null,
						streetRaw,
						streetKey,
						routeKey: canonicalizeRouteKey(streetKey),
						postcode: r.postcode ? String(r.postcode).trim() : null,
						names: names.names,
						adminCode: r.admin_code ? String(r.admin_code) : null,
						lat,
						lon,
						placement: null,
						authority: null,
					}
				}
			}
		}

		const {
			stampManifest: { buildSHA },
			layers: { LayerFreshnessPolicy },
			publication: { LayerTier },
			paths: { repoRootPath },
		} = await allKeyed({
			stampManifest: import("@mailwoman/gazetteer/tools/pipeline/manifest/stamp-manifest"),
			layers: import("@mailwoman/core/layers"),
			publication: import("@mailwoman/license/publication"),
			paths: import("@mailwoman/platform-node/paths"),
		})

		const preliminaryTerms = await manifestTerms({
			openAddresses: OA_MODE,
			overtureLicense,
			counts: [...sourceTerms.keys()].map((id) => [id.replace(/^(?:openaddresses|overture):/u, ""), 1]),
			allowedDatasets,
			sourceIDOf,
		})

		await buildAddressLayer({
			records: streamAddressRecords(),
			sources: sourceTerms,
			manifest: {
				name: COUNTRY ? `address-points-${COUNTRY.toLowerCase()}` : `address-points-us-${STATE.toLowerCase()}`,
				version: sourceVintage,
				tier: LayerTier.BuildLocal,
				license: preliminaryTerms.license,
				attribution: preliminaryTerms.attribution,
				source: preliminaryTerms.source,
				sourceVintage,
				buildCmd: "mailwoman situs address-points",
				buildSHA: buildSHA(repoRootPath()),
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: new Date().toISOString(),
			},
			lookupPath,
			detailPath,
		})

		console.error(`${totalReturned} ${SCOPE} rows from ${OA_MODE ? "OpenAddresses" : basename(PARQUET!)}`)

		using lookupDB = new DatabaseClient<unknown>(lookupPath, { readOnly: true })

		const stats = lookupDB
			.prepare(
				"SELECT (SELECT count(*) FROM key_region) AS n, " +
					"(SELECT count(DISTINCT street) FROM key_region) AS streets, " +
					"(SELECT count(DISTINCT scope) FROM key_postcode) AS postcodes"
			)
			.get() as Record<string, number>

		// The summary always includes provenance so operators can audit database licenses.
		const lines: string[] = [
			`${kept} points → ${lookupPath}`,
			`${totalReturned} ${SCOPE} rows from ${OA_MODE ? "OpenAddresses" : basename(PARQUET!)}`,
			`distinct streets: ${stats.streets} · postcodes: ${stats.postcodes}`,
			`provenance (${SCOPE}, ${OA_MODE ? "OpenAddresses latest runs" : `release ${options.release}`}):`,
		]

		const sortedDatasets = [...datasetCounts.entries()].toSorted((a, b) => b[1] - a[1])

		for (const [dataset, count] of sortedDatasets) {
			lines.push(`  ${sourceIDOf(dataset).padEnd(28)} ${count.toLocaleString()} rows`)
		}

		for (const exclusion of excluded) {
			lines.push(`  excluded ${exclusion.source}: ${exclusion.reason}: ${exclusion.because}`)
		}

		for (const exclusion of admittedUnread) {
			lines.push(`  admitted unread ${exclusion.source}: ${exclusion.reason}: ${exclusion.because}`)
		}

		if (COUNTRY && allowedDatasets.size) {
			// The main query already excluded filtered rows, so a second count measures what the filter dropped.
			const totalResult = await duck.runAndReadAll(`
						SELECT count(*) AS n
						FROM read_parquet('${PARQUET!}')
						WHERE country = '${COUNTRY}'
							AND nullif(trim(street), '') IS NOT NULL
							AND nullif(trim(number), '') IS NOT NULL
							${bboxFilter}
					`)

			const totalUnfiltered = Number((totalResult.getRowObjects()[0] as Record<string, unknown>).n)
			const keptCount = totalReturned
			const droppedCount = totalUnfiltered - keptCount

			lines.push(
				`license-filter: ${[...allowedDatasets].join(", ")} → kept ${keptCount.toLocaleString()} / dropped ${droppedCount.toLocaleString()} (of ${totalUnfiltered.toLocaleString()} total parquet rows for ${SCOPE})`
			)
		}

		return lines
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		return <CommandSummaryLines lines={state.result} />
	}

	return null
}

export default SitusAddressPoints
