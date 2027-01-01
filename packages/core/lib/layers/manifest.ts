// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Read and write layer manifests and coverage records, validating them on both paths.
 */

import { supportsExclusion, CoverageBasis } from "@mailwoman/evidence"
import { assertAdmissibleLicenseExpression } from "@mailwoman/license/obligations"
import { assertTierMatchesLicense, LayerTier } from "@mailwoman/license/publication"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"
import { sql } from "kysely"

import { LayerFreshnessPolicy, type layerschemahandle } from "#layers/schema"
import { isoDate } from "#utils/time"

/**
 * Join keys available in a layer.
 * At least one key is required.
 */
export interface SpineKeys {
	h3?: { column: string; resolution: number }
	/**
	 * Column containing WOF IDs.
	 */
	wofID?: string
	/**
	 * Column containing address IDs.
	 */
	addressID?: string
	/**
	 * Normalized street column used to join address-point or street-segment layers.
	 */
	street?: { column: string }
}

/**
 * Parsed form of a layer manifest.
 */
export interface LayerManifest {
	name: string
	version: string
	schemaVersion: number
	tier: LayerTier
	license: string
	attribution: string | null
	source: string
	sourceVintage: string
	buildCmd: string
	buildSHA: string
	freshnessPolicy: LayerFreshnessPolicy
	spineKeys: SpineKeys
	createdAt: string
	/**
	 * The number of records each input publisher supplied to this build, keyed by the publisher's own name.
	 *
	 * The count is of the input rather than the rows the artifact kept.
	 * It is recorded here because it cannot be recovered afterwards.
	 *
	 * Overture removes a release from its bucket once a newer one lands.
	 * A build that filtered its input leaves no way to count what the input held.
	 *
	 * `null` means the build didn't record it.
	 * Every artifact built before this field has that state.
	 *
	 * A reader distinguishes that from a recorded zero and never reports the two the same way.
	 */
	sourceRecords: Readonly<Record<string, number>> | null
	/**
	 * The URL the build downloaded its input file from, such as a Geofabrik extract's address.
	 *
	 * `null` or absent means the build didn't record it.
	 * A build whose input has a share-alike license records it, because the license's database-access
	 * terms are met by pointing a recipient at the exact input that produced the artifact.
	 */
	sourceURL?: string | null
	/**
	 * The SHA-256 of the build's input file as lowercase hex.
	 *
	 * `null` or absent means the build didn't record it.
	 * With {@link LayerManifest.sourceURL}, it identifies the artifact's input bytes.
	 *
	 * The URL cannot identify those bytes if the publisher replaces the file at the same address.
	 */
	sourceSHA256?: string | null
	/**
	 * The basename of the build's input file, such as `great-britain-261016.osm.pbf`.
	 *
	 * `null` or absent means the build didn't record it.
	 */
	sourceFilename?: string | null
	/**
	 * The `YYYY-MM-DD` date of the input snapshot from its receipt.
	 *
	 * `null` or absent means the build didn't record a snapshot date.
	 */
	sourceSnapshotDate?: string | null
	/**
	 * Descriptions of the transformations the build applied to the input data.
	 *
	 * `null` or absent means the build didn't record its transformations.
	 * An empty array means the build recorded that it applied no transformations.
	 */
	transformations?: readonly string[] | null
	/**
	 * ISO 3166-1 alpha-2 country codes this layer explicitly covers.
	 *
	 * `null` or absent means the layer is global or didn't declare a country list.
	 */
	countries?: readonly string[] | null
	/**
	 * Locality granularity stored in `locality_norm` (`"place"` or `"finest"`).
	 *
	 * `null` or absent means the build didn't declare a granularity.
	 */
	localityLevel?: "place" | "finest" | null
}

export interface CoverageCell {
	h3Cell: number
	completeness: number
	/**
	 * The evidence basis of `completeness`.
	 *
	 * @defaultValue `SourcePresent`
	 */
	basis?: CoverageBasis
	observedRows: number
}

const BASES = new Set<string>(Object.values(CoverageBasis))

/**
 * Validate a coverage cell before storing or returning it.
 */
function assertCoverageCellInvariants(cell: CoverageCell): void {
	if (!Number.isFinite(cell.completeness) || cell.completeness < 0 || cell.completeness > 1) {
		throw new Error(`layer coverage: completeness must be a finite value in [0, 1], got ${cell.completeness}`)
	}

	if (cell.basis && !BASES.has(cell.basis)) {
		throw new Error(`layer coverage: unknown basis ${stringifyJSON(cell.basis)}`)
	}

	if (!Number.isSafeInteger(cell.observedRows) || cell.observedRows < 0) {
		throw new Error(`layer coverage: observedRows must be a non-negative integer, got ${cell.observedRows}`)
	}

	if (!Number.isSafeInteger(cell.h3Cell) || cell.h3Cell < 0) {
		throw new Error(`layer coverage: h3Cell must be a non-negative 48-bit short cell, got ${cell.h3Cell}`)
	}
}

const TIERS = new Set<string>(Object.values(LayerTier))
const POLICIES = new Set<string>(Object.values(LayerFreshnessPolicy))
const SHA256_HEX = /^[0-9a-f]{64}$/
const ISO_CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/

function isValidISOCalendarDate(value: string): boolean {
	if (!ISO_CALENDAR_DATE.test(value)) return false

	const parsed = new Date(`${value}T00:00:00.000Z`)

	return Number.isFinite(parsed.getTime()) && isoDate(parsed) === value
}

function assertSourceProvenanceInvariants(
	manifest: Pick<LayerManifest, "sourceSHA256" | "sourceFilename" | "sourceSnapshotDate" | "transformations">
): void {
	if (manifest.sourceSHA256 != null && !SHA256_HEX.test(manifest.sourceSHA256)) {
		throw new Error(
			`layer manifest: sourceSHA256 must be 64 lowercase hex characters, got ${stringifyJSON(manifest.sourceSHA256)}`
		)
	}

	if (manifest.sourceFilename != null) {
		const trimmed = manifest.sourceFilename.trim()

		if (
			!trimmed.length ||
			trimmed !== manifest.sourceFilename ||
			/[/\\]/.test(trimmed) ||
			trimmed === "." ||
			trimmed === ".."
		) {
			throw new Error(
				`layer manifest: sourceFilename must be a non-empty basename without path separators, got ${stringifyJSON(manifest.sourceFilename)}`
			)
		}
	}

	if (manifest.sourceSnapshotDate != null && !isValidISOCalendarDate(manifest.sourceSnapshotDate)) {
		throw new Error(
			`layer manifest: sourceSnapshotDate must be a YYYY-MM-DD calendar date, got ${stringifyJSON(manifest.sourceSnapshotDate)}`
		)
	}

	if (manifest.transformations != null) {
		if (!Array.isArray(manifest.transformations)) {
			throw new TypeError("layer manifest: transformations must be an array of non-empty strings")
		}

		for (const entry of manifest.transformations) {
			if (typeof entry !== "string" || !entry.trim().length) {
				throw new Error(`layer manifest: each transformation must be a non-empty string, got ${stringifyJSON(entry)}`)
			}
		}
	}
}

function parseTransformations(raw: string): string[] {
	const parsed = parseJSONStrict<unknown>(raw)

	if (!Array.isArray(parsed)) {
		throw new TypeError("layer manifest: transformations column must be a JSON array of strings")
	}

	for (const entry of parsed) {
		if (typeof entry !== "string" || !entry.trim().length) {
			throw new Error(`layer manifest: transformations column contains invalid entry ${stringifyJSON(entry)}`)
		}
	}

	return parsed as string[]
}

const ISO2_COUNTRY_CODE = /^[A-Z]{2}$/

function assertCountriesInvariant(countries: readonly string[] | null | undefined): void {
	if (countries == null) return

	if (!Array.isArray(countries)) {
		throw new TypeError("layer manifest: countries must be an array of ISO 3166-1 alpha-2 codes")
	}

	for (const code of countries) {
		if (typeof code !== "string" || !ISO2_COUNTRY_CODE.test(code)) {
			throw new Error(
				`layer manifest: each country must be an uppercase ISO 3166-1 alpha-2 code, got ${stringifyJSON(code)}`
			)
		}
	}
}

function parseCountries(raw: string): string[] {
	const parsed = parseJSONStrict<unknown>(raw)

	if (!Array.isArray(parsed)) {
		throw new TypeError("layer manifest: countries column must be a JSON array of ISO 3166-1 alpha-2 codes")
	}

	assertCountriesInvariant(parsed as string[])

	return parsed as string[]
}

function assertLocalityLevelInvariant(level: string | null | undefined): void {
	if (level == null) return

	if (level !== "place" && level !== "finest") {
		throw new Error(`layer manifest: localityLevel must be "place" or "finest", got ${stringifyJSON(level)}`)
	}
}

function assertManifestInvariants(
	manifest: Pick<
		LayerManifest,
		| "tier"
		| "freshnessPolicy"
		| "spineKeys"
		| "license"
		| "sourceSHA256"
		| "sourceFilename"
		| "sourceSnapshotDate"
		| "transformations"
		| "countries"
		| "localityLevel"
	>
): void {
	assertAdmissibleLicenseExpression(manifest.license, "layer manifest")
	assertCountriesInvariant(manifest.countries)
	assertLocalityLevelInvariant(manifest.localityLevel)

	if (!TIERS.has(manifest.tier)) {
		throw new Error(`layer manifest: unknown tier ${stringifyJSON(manifest.tier)}`)
	}

	if (!POLICIES.has(manifest.freshnessPolicy)) {
		throw new Error(`layer manifest: unknown freshness_policy ${stringifyJSON(manifest.freshnessPolicy)}`)
	}

	if (
		!manifest.spineKeys.h3 &&
		!manifest.spineKeys.wofID &&
		!manifest.spineKeys.addressID &&
		!manifest.spineKeys.street
	) {
		throw new Error("layer manifest: at least one spine key (h3, wofID, addressID, street) is required")
	}

	assertSourceProvenanceInvariants(manifest)
}

/**
 * One `layer_coverage` row as a synchronous reader gets it back from `node:sqlite`.
 */
export interface CoverageRow {
	h3_cell: number
	completeness: number
	basis: string | null
	observed_rows: number
}

/**
 * Convert a stored row to a coverage cell.
 *
 * Legacy NULL bases map to `SourcePresent`; missing rows map to null.
 */
export function toCoverageCell(
	row: CoverageRow | null,
	h3CellIndex: string,
	resolution: number
): (CoverageCell & { h3CellIndex: string; resolution: number }) | null {
	if (!row) return null

	return {
		h3Cell: row.h3_cell,
		h3CellIndex,
		resolution,
		completeness: row.completeness,
		basis: (row.basis as CoverageBasis | null) ?? CoverageBasis.SourcePresent,
		observedRows: row.observed_rows,
	}
}

/**
 * Return the only manifest row, throwing unless exactly one exists.
 */
export function singleManifestRow(
	rows: ReadonlyArray<Record<string, string | number | null>>,
	context: string
): Record<string, string | number | null> {
	if (rows.length !== 1) {
		throw new Error(`${context} carries ${rows.length} manifest rows, expected 1`)
	}

	return rows[0]!
}

/**
 * Convert a stored row to a validated manifest.
 * Callers check the layer identity separately.
 */
export function toLayerManifest(row: Record<string, string | number | null>): LayerManifest {
	const manifest: LayerManifest = {
		name: String(row.name),
		version: String(row.version),
		schemaVersion: Number(row.schema_version),
		tier: String(row.tier) as LayerTier,
		license: String(row.license),
		attribution: row.attribution == null ? null : String(row.attribution),
		source: String(row.source),
		sourceVintage: String(row.source_vintage),
		buildCmd: String(row.build_cmd),
		buildSHA: String(row.build_sha),
		freshnessPolicy: String(row.freshness_policy) as LayerFreshnessPolicy,
		spineKeys: parseJSONStrict<SpineKeys>(String(row.spine_keys)),
		createdAt: String(row.created_at),
		sourceRecords:
			row.source_records == null ? null : parseJSONStrict<Record<string, number>>(String(row.source_records)),
		sourceURL: row.source_url == null ? null : String(row.source_url),
		sourceSHA256: row.source_sha256 == null ? null : String(row.source_sha256),
		sourceFilename: row.source_filename == null ? null : String(row.source_filename),
		sourceSnapshotDate: row.source_snapshot_date == null ? null : String(row.source_snapshot_date),
		transformations: row.transformations == null ? null : parseTransformations(String(row.transformations)),
		countries: row.countries == null ? null : parseCountries(String(row.countries)),
		localityLevel: row.locality_level == null ? null : (String(row.locality_level) as "place" | "finest"),
	}

	assertManifestInvariants(manifest)

	return manifest
}

/**
 * Parse one manifest row and verify its layer name.
 */
export function parseManifestRows(
	rows: ReadonlyArray<Record<string, string | number | null>>,
	expectedName: string,
	context: string
): LayerManifest {
	const row = singleManifestRow(rows, context)

	if (String(row.name) !== expectedName) {
		throw new Error(
			`${context} is layer ${stringifyJSON(row.name)}, not ${stringifyJSON(expectedName)} — one publisher, one product, one vocabulary per artifact`
		)
	}

	return toLayerManifest(row)
}

/**
 * Reject empty coverage tables and bases that permit exclusion claims.
 */
export function assertCoverageLicensesNoExclusion(
	bases: ReadonlyArray<string | null>,
	context: string,
	reason: string
): void {
	if (!bases.length) {
		throw new Error(
			`${context} holds no coverage rows — every location would read as unknown, which is indistinguishable from ground the publisher has not mapped`
		)
	}

	for (const value of bases) {
		const basis = (value as CoverageBasis | null) ?? CoverageBasis.SourcePresent

		if (supportsExclusion({ basis })) {
			throw new Error(
				`${context} carries a coverage row on basis ${stringifyJSON(basis)}, which supports an EXCLUSION. ` +
					`${reason} Until a mapped-footprint source is settled, every row must read ${CoverageBasis.SourcePresent}`
			)
		}
	}
}

/**
 * Shared build metadata for polygon-layer manifests.
 */
export interface PolygonLayerBuildStamp {
	/**
	 * Product vintage stored in `version` and `source_vintage`.
	 */
	sourceVintage: string
	buildCmd: string
	buildSHA: string
	/**
	 * Caller-supplied ISO-8601 timestamp for reproducible builds.
	 */
	createdAt: string
	/**
	 * Resolution of the H3 index.
	 */
	indexResolution: number
}

/**
 * Create a versioned-refresh manifest for a polygon layer.
 *
 * @throws When the tier contradicts the license, as {@link assertTierMatchesLicense} decides.
 */
export function polygonLayerManifest(
	options: PolygonLayerBuildStamp,
	product: {
		name: string
		schemaVersion: number
		license: string
		attribution: string
		source: string
		/**
		 * H3 column used by consumers to join.
		 */
		cellColumn: string
		/**
		 * @defaultValue `Shipped`
		 */
		tier?: LayerTier
	}
): LayerManifest {
	const tier = product.tier ?? LayerTier.Shipped

	assertTierMatchesLicense({ tier, license: product.license }, `${product.name} manifest`)

	return {
		name: product.name,
		version: options.sourceVintage,
		schemaVersion: product.schemaVersion,
		tier,
		license: product.license,
		attribution: product.attribution,
		source: product.source,
		sourceVintage: options.sourceVintage,
		buildCmd: options.buildCmd,
		buildSHA: options.buildSHA,
		freshnessPolicy: LayerFreshnessPolicy.VersionedRefresh,
		spineKeys: {
			h3: { column: product.cellColumn, resolution: options.indexResolution },
		},
		createdAt: options.createdAt,
		sourceRecords: null,
	}
}

/**
 * Insert one validated manifest row.
 *
 * The input-file columns are written only when the manifest includes them.
 * A row stamped into a `layer_manifest` table created before those columns existed then still inserts.
 */
export async function writeLayerManifest(db: layerschemahandle, manifest: LayerManifest): Promise<void> {
	assertManifestInvariants(manifest)

	await db
		.insertInto("layer_manifest")
		.values({
			name: manifest.name,
			version: manifest.version,
			schema_version: manifest.schemaVersion,
			tier: manifest.tier,
			license: manifest.license,
			attribution: manifest.attribution,
			source: manifest.source,
			source_vintage: manifest.sourceVintage,
			build_cmd: manifest.buildCmd,
			build_sha: manifest.buildSHA,
			freshness_policy: manifest.freshnessPolicy,
			spine_keys: stringifyJSON(manifest.spineKeys),
			created_at: manifest.createdAt,
			source_records: manifest.sourceRecords ? stringifyJSON(manifest.sourceRecords) : null,
			...(manifest.sourceURL ? { source_url: manifest.sourceURL } : {}),
			...(manifest.sourceSHA256 ? { source_sha256: manifest.sourceSHA256 } : {}),
			...(manifest.sourceFilename ? { source_filename: manifest.sourceFilename } : {}),
			...(manifest.sourceSnapshotDate ? { source_snapshot_date: manifest.sourceSnapshotDate } : {}),
			...(manifest.transformations != null ? { transformations: stringifyJSON(manifest.transformations) } : {}),
			...(manifest.countries != null ? { countries: stringifyJSON(manifest.countries) } : {}),
			...(manifest.localityLevel != null ? { locality_level: manifest.localityLevel } : {}),
		})
		.execute()
}

/**
 * Whether a layer database holds a `layer_manifest` table.
 */
export const LayerManifestState = {
	/**
	 * The table holds one valid row.
	 */
	Present: "present",
	/**
	 * The database has no `layer_manifest` table, so it records no identity, license or provenance.
	 *
	 * An artifact built before the layer interface reads this way until it is rebuilt.
	 */
	Absent: "absent",
} as const

export type LayerManifestState = (typeof LayerManifestState)[keyof typeof LayerManifestState]

/**
 * The result of {@linkcode probeLayerManifest}.
 */
export type LayerManifestRead =
	| { state: typeof LayerManifestState.Present; manifest: LayerManifest }
	| {
			state: typeof LayerManifestState.Absent
			/**
			 * Why no manifest was read.
			 * A report prints it beside the file's path.
			 */
			reason: string
	  }

/**
 * Read and validate the manifest, or report that the database has no manifest table.
 *
 * Only a missing table reads as {@link LayerManifestState.Absent}.
 * An empty table, several rows or an invalid row throws, as {@linkcode readLayerManifest} does.
 *
 * @throws When the table exists and its contents can't be read as one valid manifest.
 */
export async function probeLayerManifest(db: layerschemahandle): Promise<LayerManifestRead> {
	const table = await db
		.selectFrom(sql<{ type: string; name: string }>`sqlite_master`.as("master"))
		.select("master.name")
		.where("master.type", "=", "table")
		.where("master.name", "=", "layer_manifest")
		.executeTakeFirst()

	if (!table) {
		return { state: LayerManifestState.Absent, reason: "the database has no layer_manifest table" }
	}

	return { state: LayerManifestState.Present, manifest: await readManifestRow(db) }
}

/**
 * Read and validate the manifest.
 *
 * @throws When the database has no `layer_manifest` table, or the table holds other than one
 * valid row. {@linkcode probeLayerManifest} reports the missing table as a state instead.
 */
export async function readLayerManifest(db: layerschemahandle): Promise<LayerManifest> {
	const read = await probeLayerManifest(db)

	if (read.state === LayerManifestState.Absent) {
		throw new Error(`layer manifest: ${read.reason}`)
	}

	return read.manifest
}

async function readManifestRow(db: layerschemahandle): Promise<LayerManifest> {
	const rows = await db.selectFrom("layer_manifest").selectAll().execute()

	if (rows.length !== 1) {
		throw new Error(`layer manifest: expected exactly 1 row, found ${rows.length}`)
	}

	const row = rows[0]!

	const manifest: LayerManifest = {
		name: row.name,
		version: row.version,
		schemaVersion: row.schema_version,
		tier: row.tier as LayerTier,
		license: row.license,
		attribution: row.attribution,
		source: row.source,
		sourceVintage: row.source_vintage,
		buildCmd: row.build_cmd,
		buildSHA: row.build_sha,
		freshnessPolicy: row.freshness_policy as LayerFreshnessPolicy,
		spineKeys: parseJSONStrict<SpineKeys>(row.spine_keys),
		createdAt: row.created_at,
		// NULL and a missing column both mean the build recorded no count.
		// An empty object would make the build appear to have counted its publishers and found none.
		sourceRecords: row.source_records ? parseJSONStrict<Record<string, number>>(row.source_records) : null,
		sourceURL: row.source_url ?? null,
		sourceSHA256: row.source_sha256 ?? null,
		sourceFilename: row.source_filename ?? null,
		sourceSnapshotDate: row.source_snapshot_date ?? null,
		transformations: row.transformations != null ? parseTransformations(row.transformations) : null,
		countries: row.countries != null ? parseCountries(row.countries) : null,
		localityLevel: row.locality_level != null ? (row.locality_level as "place" | "finest") : null,
	}

	assertManifestInvariants(manifest)

	return manifest
}

/**
 * Rows per coverage insert, kept below SQLite's bound-variable limit.
 */
export const COVERAGE_INSERT_BATCH = 5000

/**
 * Insert coverage cells in batches below SQLite's parameter limit.
 */
export async function writeLayerCoverage(db: layerschemahandle, cells: CoverageCell[]): Promise<void> {
	if (!cells.length) return

	for (const cell of cells) {
		assertCoverageCellInvariants(cell)
	}

	for (let i = 0; i < cells.length; i += COVERAGE_INSERT_BATCH) {
		const batch = cells.slice(i, i + COVERAGE_INSERT_BATCH)

		await db
			.insertInto("layer_coverage")
			.values(
				batch.map((c) => ({
					h3_cell: c.h3Cell,
					completeness: c.completeness,
					basis: c.basis ?? CoverageBasis.SourcePresent,
					observed_rows: c.observedRows,
				}))
			)
			.execute()
	}
}

/**
 * Read coverage for one H3 cell, or return `null` when no row exists.
 */
export async function readLayerCoverage(db: layerschemahandle, h3Cell: number): Promise<CoverageCell | null> {
	const row = await db.selectFrom("layer_coverage").selectAll().where("h3_cell", "=", h3Cell).executeTakeFirst()

	if (!row) return null

	const cell: CoverageCell = {
		h3Cell: row.h3_cell,
		completeness: row.completeness,
		// Legacy rows without a basis represent source presence.
		basis: (row.basis as CoverageBasis | null) ?? CoverageBasis.SourcePresent,
		observedRows: row.observed_rows,
	}

	assertCoverageCellInvariants(cell)

	return cell
}

/**
 * The source names in a manifest's `source`, which a build joins with `+`.
 *
 * Each name drops a version after `@`, as in `admin-global-priority@2026-11-18`, and a scope
 * after `:`, as in `openstreetmap:de`, because the bare name is what a reader looks up:
 * another layer's manifest name, or a source's location.
 *
 * A `:` that begins `://` belongs to a URL the build recorded as its source,
 * such as `https://api.os.uk/downloads/v1/products/OpenUPRN`, and the name keeps it.
 */
export function manifestSourceNames(source: string): string[] {
	return source
		.split("+")
		.map((part) =>
			part
				.trim()
				.split("@")[0]!
				.split(/:(?!\/\/)/)[0]!
				.trim()
		)
		.filter((part) => part.length > 0)
}

/**
 * Extracts the value after `prefix` from a manifest's `transformations` array,
 * returning `null` when absent or stamped as `"none"`.
 *
 * @public
 */
export function manifestTransformationValue(
	transformations: readonly string[] | null | undefined,
	prefix: string
): string | null {
	const found = transformations?.find((entry) => entry.startsWith(prefix)) ?? null

	if (!found) return null

	const value = found.slice(prefix.length)

	return value.length && value !== "none" ? value : null
}
