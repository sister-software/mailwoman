// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * ISO 19160-3 address-register quality validator.
 *
 * Audits a sealed `detail.db` SQLite database and optional companion `lookup.db`
 * and `wof-polygons.db` files across completeness, coordinate validity, duplicates,
 * junk artifacts, ancestry containment, and license obligations.
 */

import { AddressPlacement } from "@mailwoman/core/resolver"
import { type LicenseSummary, summarizeLicense } from "@mailwoman/license/obligations"
import {
	OBLIGATION_REFUSALS,
	type ObligationFinding,
	type ObligationRefusal,
	obligationFindings,
} from "@mailwoman/license/refusals"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { ADDRESS_DUPLICATE_STACK_LIMIT } from "@mailwoman/resolver-wof-sqlite/address/duplicate"
import { classifyPlacement } from "@mailwoman/resolver-wof-sqlite/address/keys/ranking"
import type { AddressLookupDatabase } from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { WOFPolygonStore } from "@mailwoman/resolver-wof-sqlite/polygon-store"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { resolvePath, type PathBuilderLike } from "path-ts"

import { auditRegisterDuplicates } from "#register/duplicates"
import {
	isWithinWGS84Bounds,
	readCompanionManifest,
	readRegisterDetailRows,
	type RegisterDetailRow,
	resolveCompanionLookupDB,
} from "#register/shared"

const DEFAULT_SAMPLE_LIMIT = 25

const PLACEHOLDER_TOKEN_PATTERN = /^_[0-9]+$/u
const ANCIENNE_COMMUNE_PREFIX_PATTERN = /^ancienne commune\s*:/iu
const CONCATENATION_ARTIFACT_PATTERN = /[\r\n\t]|;;|\|\||,,|\|/u

/**
 * Literal column-header tokens observed leaking into address registers.
 *
 * Covers BAN's `lieudit_complement_nom` finding and raw CSV header re-ingestion.
 */
const HEADER_LEAK_TOKENS: ReadonlySet<string> = new Set([
	"lieudit_complement_nom",
	"nom_voie",
	"code_postal",
	"nom_commune",
	"street_raw",
	"street_name",
	"house_number",
	"postcode",
	"locality",
	"source_record_id",
	"lat",
	"lon",
	"latitude",
	"longitude",
])

/**
 * Options for {@linkcode validateAddressRegister}.
 *
 * @public
 */
export interface ValidateAddressRegisterOptions {
	/**
	 * Optional companion `lookup.db` path.
	 *
	 * Omit to auto-detect a sibling `lookup.db` beside `detail.db`.
	 * Pass `null` to skip companion reads.
	 */
	lookupDBPath?: PathBuilderLike | null
	/**
	 * Optional Who's On First `wof-polygons.db` path.
	 *
	 * Verifies point-in-polygon ancestry against `lookup.db`'s `key_place` table.
	 */
	wofPolygonsDBPath?: PathBuilderLike | null
	/**
	 * Distinct street-and-number pairs one source may place at one coordinate before flagging a stack.
	 *
	 * @defaultValue `ADDRESS_DUPLICATE_STACK_LIMIT` (5)
	 */
	stackLimit?: number
	/**
	 * Maximum sample entries retained per diagnostic category.
	 *
	 * @defaultValue `25`
	 */
	sampleLimit?: number
	/**
	 * Obligation classes flagged in `provenance.obligationFindings`.
	 *
	 * @defaultValue All known {@linkcode OBLIGATION_REFUSALS}
	 */
	refuseObligations?: readonly ObligationRefusal[]
	/**
	 * Optional ISO-8601 timestamp recorded in `summary.auditedAt`.
	 */
	auditedAt?: string
}

/**
 * Completeness counts and breakdowns across all records in `detail.db`.
 *
 * @public
 */
export interface RegisterCompletenessMetrics {
	totalRecords: number
	missingPostcode: number
	missingStreetRaw: number
	missingNumber: number
	missingPlacement: number
	missingSourceRecordID: number
	missingLocality: number
	placementBreakdown: Record<AddressPlacement, number>
	statusColumnPresent: boolean
	lifecycleStatusBreakdown: Record<string, number>
}

/**
 * One invalid coordinate sample recorded during an audit.
 *
 * @public
 */
export interface CoordinateIssueSample {
	addressID: number
	sourceRecordID: string
	lat: number | null
	lon: number | null
	reason: "non-finite" | "out-of-range" | "null-island"
}

/**
 * Coordinate validity counts and samples.
 *
 * @public
 */
export interface RegisterCoordinateMetrics {
	valid: number
	outOfRange: number
	nonFinite: number
	nullIsland: number
	samples: CoordinateIssueSample[]
}

/**
 * One stacked-coordinate cluster reported by {@linkcode addressPointStacksSQL}.
 *
 * @public
 */
export interface StackedCoordinateSample {
	sourceID: number
	lat: number
	lon: number
	distinctAddresses: number
}

/**
 * One duplicate address pair detected through the shared address duplicate rules.
 *
 * @public
 */
export interface DuplicatePairSample {
	higherAddressID: number
	lowerAddressID: number
	higherSourceRecordID: string
	lowerSourceRecordID: string
	streetRaw: string
	number: string
	postcode: string | null
	kind: "within-postcode" | "nearby-no-postcode"
}

/**
 * Duplicate and stacked-coordinate diagnostics.
 *
 * @public
 */
export interface RegisterDuplicateMetrics {
	stackThreshold: number
	stackedPointsCount: number
	stackedRecordsTotal: number
	topStackedPoints: StackedCoordinateSample[]
	duplicatePairsCount: number
	duplicateSamples: DuplicatePairSample[]
}

/**
 * One junk or concatenation diagnostic sample.
 *
 * @public
 */
export interface JunkValueSample {
	addressID: number
	sourceRecordID: string
	field: "street_raw" | "number" | "postcode" | "names"
	value: string
	reason:
		| "placeholder-token"
		| "header-leak"
		| "ancienne-commune-prefix"
		| "street-locality-duplicate"
		| "concatenation-artifact"
}

/**
 * Junk and concatenation artifact counts and samples.
 *
 * @public
 */
export interface RegisterJunkMetrics {
	placeholderTokens: number
	headerLeaks: number
	ancienneCommunePrefix: number
	streetLocalityDuplicates: number
	concatenationArtifacts: number
	samples: JunkValueSample[]
}

/**
 * One point-in-polygon mismatch sample against Who's On First polygons.
 *
 * @public
 */
export interface AncestryOutsideSample {
	addressID: number
	wofID: number
	lat: number
	lon: number
}

/**
 * Optional Who's On First point-in-polygon ancestry verification results.
 *
 * @public
 */
export interface RegisterAncestryMetrics {
	polygonsDBPath: string
	checked: number
	contained: number
	outside: number
	missingPolygon: number
	outsideSamples: AncestryOutsideSample[]
}

/**
 * One source row read from companion `lookup.db`.
 *
 * @public
 */
export interface RegisterSourceSummary {
	sourceID: number
	name: string
	license: string | null
	authority: string | null
	records: number
}

/**
 * Provenance and license-obligation findings read from companion `lookup.db`.
 *
 * @public
 */
export interface RegisterProvenanceReport {
	detailDBPath: string
	lookupDBPath: string | null
	manifest: {
		name: string
		version: string
		tier: string
		license: string
		attribution: string | null
		source: string
		sourceVintage: string
		sourceSnapshotDate: string | null
		createdAt: string
		countries: readonly string[] | null
	} | null
	manifestReadError: string | null
	sources: RegisterSourceSummary[]
	licenseSummary: LicenseSummary | null
	obligationFindings: ObligationFinding[]
}

/**
 * One summarized ISO 19160-3 quality issue.
 *
 * @public
 */
export interface RegisterQualityIssue {
	code: string
	severity: "error" | "warning"
	count: number
	message: string
}

/**
 * Complete ISO 19160-3 quality audit report emitted by {@linkcode validateAddressRegister}.
 *
 * @public
 */
export interface AddressRegisterAuditReport {
	summary: {
		standard: "ISO 19160-3"
		auditedAt: string
		pass: boolean
		issueCounts: {
			errors: number
			warnings: number
		}
		issues: RegisterQualityIssue[]
	}
	completeness: RegisterCompletenessMetrics
	coordinates: RegisterCoordinateMetrics
	duplicates: RegisterDuplicateMetrics
	junk: RegisterJunkMetrics
	ancestry: RegisterAncestryMetrics | null
	provenance: RegisterProvenanceReport
}

function isBlank(value: string | null | undefined): boolean {
	return !value || !value.trim().length
}

function classifyCoordinate(lat: number, lon: number): "valid" | "non-finite" | "out-of-range" | "null-island" {
	if (!Number.isFinite(lat) || !Number.isFinite(lon)) return "non-finite"

	if (!isWithinWGS84Bounds(lat, lon)) return "out-of-range"

	if (lat === 0 && lon === 0) return "null-island"

	return "valid"
}

function checkTokenJunk(
	row: RegisterDetailRow,
	field: JunkValueSample["field"],
	value: string,
	junk: RegisterJunkMetrics,
	sampleLimit: number
): void {
	const trimmed = value.trim()

	if (!trimmed) return

	const pushSample = (reason: JunkValueSample["reason"]) => {
		if (junk.samples.length < sampleLimit) {
			junk.samples.push({
				addressID: row.addressID,
				sourceRecordID: row.sourceRecordID,
				field,
				value,
				reason,
			})
		}
	}

	if (PLACEHOLDER_TOKEN_PATTERN.test(trimmed)) {
		junk.placeholderTokens++
		pushSample("placeholder-token")
	}

	if (HEADER_LEAK_TOKENS.has(trimmed.toLowerCase())) {
		junk.headerLeaks++
		pushSample("header-leak")
	}

	if (ANCIENNE_COMMUNE_PREFIX_PATTERN.test(trimmed)) {
		junk.ancienneCommunePrefix++
		pushSample("ancienne-commune-prefix")
	}

	if (CONCATENATION_ARTIFACT_PATTERN.test(value)) {
		junk.concatenationArtifacts++
		pushSample("concatenation-artifact")
	}
}

async function readCompanionSources(lookupDBPath: string): Promise<RegisterSourceSummary[]> {
	using db = new DatabaseClient<AddressLookupDatabase>(lookupDBPath, { readOnly: true })

	if (!tableExists(db, "source")) return []

	const rows = await db
		.selectFrom("source")
		.select(["source_id", "name", "license", "authority", "records"])
		.orderBy("source_id", "asc")
		.execute()

	return rows.map((row) => ({
		sourceID: row.source_id,
		name: row.name,
		license: row.license,
		authority: row.authority,
		records: row.records,
	}))
}

async function auditAncestryPolygons(
	lookupDBPath: string,
	wofPolygonsDBPath: PathBuilderLike,
	sampleLimit: number
): Promise<RegisterAncestryMetrics | null> {
	const resolvedPolygons = resolvePath(wofPolygonsDBPath)

	if (!(await pathExists(resolvedPolygons))) {
		throw new Error(`Who's On First polygons database does not exist: ${resolvedPolygons}`)
	}

	using lookupDB = new DatabaseClient<AddressLookupDatabase>(lookupDBPath, { readOnly: true })

	if (!tableExists(lookupDB, "key_place")) return null

	const placeRows = await lookupDB
		.selectFrom("key_place")
		.select(["address_id", "wof_id", "lat", "lon"])
		.orderBy("address_id", "asc")
		.execute()

	using polygons = new WOFPolygonStore({ path: resolvedPolygons })

	let checked = 0
	let contained = 0
	let outside = 0
	let missingPolygon = 0
	const outsideSamples: AncestryOutsideSample[] = []

	for (const row of placeRows) {
		checked++
		const inside = polygons.containsPoint(row.wof_id, row.lon, row.lat)

		if (inside === null) {
			missingPolygon++
		} else if (inside) {
			contained++
		} else {
			outside++

			if (outsideSamples.length < sampleLimit) {
				outsideSamples.push({
					addressID: row.address_id,
					wofID: row.wof_id,
					lat: row.lat,
					lon: row.lon,
				})
			}
		}
	}

	return {
		polygonsDBPath: resolvedPolygons,
		checked,
		contained,
		outside,
		missingPolygon,
		outsideSamples,
	}
}

/**
 * Audits a sealed `detail.db` and optional companion `lookup.db` and `wof-polygons.db` files.
 *
 * Returns a structured ISO 19160-3 quality report covering completeness, coordinates,
 * duplicates, junk artifacts, ancestry containment, and provenance obligations.
 *
 * @public
 */
export async function validateAddressRegister(
	detailDBPath: PathBuilderLike,
	options: ValidateAddressRegisterOptions = {}
): Promise<AddressRegisterAuditReport> {
	const stackLimit = options.stackLimit ?? ADDRESS_DUPLICATE_STACK_LIMIT
	const sampleLimit = options.sampleLimit ?? DEFAULT_SAMPLE_LIMIT
	const refuseObligations = options.refuseObligations ?? OBLIGATION_REFUSALS
	const auditedAt = options.auditedAt ?? new Date().toISOString()

	const { detailDBPath: resolvedDetail, rows, hasStatusColumn } = await readRegisterDetailRows(detailDBPath)
	const lookupDBPath = await resolveCompanionLookupDB(resolvedDetail, options.lookupDBPath)

	const placementBreakdown: Record<AddressPlacement, number> = {
		[AddressPlacement.Entrance]: 0,
		[AddressPlacement.Rooftop]: 0,
		[AddressPlacement.Parcel]: 0,
		[AddressPlacement.Access]: 0,
		[AddressPlacement.Unknown]: 0,
	}

	const lifecycleStatusBreakdown: Record<string, number> = {}

	const completeness: RegisterCompletenessMetrics = {
		totalRecords: rows.length,
		missingPostcode: 0,
		missingStreetRaw: 0,
		missingNumber: 0,
		missingPlacement: 0,
		missingSourceRecordID: 0,
		missingLocality: 0,
		placementBreakdown,
		statusColumnPresent: hasStatusColumn,
		lifecycleStatusBreakdown,
	}

	const coordinates: RegisterCoordinateMetrics = {
		valid: 0,
		outOfRange: 0,
		nonFinite: 0,
		nullIsland: 0,
		samples: [],
	}

	const junk: RegisterJunkMetrics = {
		placeholderTokens: 0,
		headerLeaks: 0,
		ancienneCommunePrefix: 0,
		streetLocalityDuplicates: 0,
		concatenationArtifacts: 0,
		samples: [],
	}

	for (const row of rows) {
		if (isBlank(row.postcode)) {
			completeness.missingPostcode++
		}

		if (isBlank(row.streetRaw)) {
			completeness.missingStreetRaw++
		}

		if (isBlank(row.number)) {
			completeness.missingNumber++
		}

		if (isBlank(row.placement)) {
			completeness.missingPlacement++
		}

		if (isBlank(row.sourceRecordID)) {
			completeness.missingSourceRecordID++
		}

		const hasLocality = row.names.some(
			(entry) => entry.level === "locality" || entry.level === "postal_city" || entry.level === "borough"
		)

		if (!hasLocality) {
			completeness.missingLocality++
		}

		const placementClass = classifyPlacement(row.placement)

		placementBreakdown[placementClass]++

		if (hasStatusColumn) {
			const statusKey = row.status?.trim() || "unspecified"

			lifecycleStatusBreakdown[statusKey] = (lifecycleStatusBreakdown[statusKey] ?? 0) + 1
		}

		const coordKind = classifyCoordinate(row.lat, row.lon)

		if (coordKind === "valid") {
			coordinates.valid++
		} else {
			if (coordKind === "non-finite") {
				coordinates.nonFinite++
			} else if (coordKind === "out-of-range") {
				coordinates.outOfRange++
			} else {
				coordinates.nullIsland++
			}

			if (coordinates.samples.length < sampleLimit) {
				coordinates.samples.push({
					addressID: row.addressID,
					sourceRecordID: row.sourceRecordID,
					lat: Number.isFinite(row.lat) ? row.lat : null,
					lon: Number.isFinite(row.lon) ? row.lon : null,
					reason: coordKind,
				})
			}
		}

		checkTokenJunk(row, "street_raw", row.streetRaw, junk, sampleLimit)
		checkTokenJunk(row, "number", row.number, junk, sampleLimit)

		if (row.postcode) {
			checkTokenJunk(row, "postcode", row.postcode, junk, sampleLimit)
		}

		const streetTrimmed = row.streetRaw.trim()
		let flaggedStreetLocalityDuplicate = false

		for (const name of row.names) {
			checkTokenJunk(row, "names", name.value, junk, sampleLimit)

			if (
				!flaggedStreetLocalityDuplicate &&
				streetTrimmed &&
				(name.level === "locality" || name.level === "neighborhood" || name.level === "borough") &&
				streetTrimmed.localeCompare(name.value, undefined, { sensitivity: "base" }) === 0
			) {
				flaggedStreetLocalityDuplicate = true

				junk.streetLocalityDuplicates++

				if (junk.samples.length < sampleLimit) {
					junk.samples.push({
						addressID: row.addressID,
						sourceRecordID: row.sourceRecordID,
						field: "street_raw",
						value: row.streetRaw,
						reason: "street-locality-duplicate",
					})
				}
			}
		}
	}

	const sources = lookupDBPath ? await readCompanionSources(lookupDBPath) : []
	const sourceNames = new Map(sources.map((source) => [source.sourceID, source.name]))
	const duplicates = await auditRegisterDuplicates(resolvedDetail, rows, sourceNames, stackLimit, sampleLimit)

	const ancestry =
		lookupDBPath && options.wofPolygonsDBPath
			? await auditAncestryPolygons(lookupDBPath, options.wofPolygonsDBPath, sampleLimit)
			: null

	const manifestRead = lookupDBPath ? await readCompanionManifest(lookupDBPath) : { manifest: null, error: null }
	const manifest = manifestRead.manifest
	const licenseSummary = manifest ? summarizeLicense(manifest.license) : null

	const collectedObligations: ObligationFinding[] = []
	const seenFindingKeys = new Set<string>()

	const collectObligationsFor = (expression: string) => {
		for (const finding of obligationFindings(expression, refuseObligations)) {
			const key = `${finding.refusal}|${finding.identifier}`

			if (seenFindingKeys.has(key)) continue

			seenFindingKeys.add(key)
			collectedObligations.push(finding)
		}
	}

	if (manifest) {
		collectObligationsFor(manifest.license)
	}

	for (const source of sources) {
		if (source.license) {
			collectObligationsFor(source.license)
		}
	}

	const provenance: RegisterProvenanceReport = {
		detailDBPath: resolvedDetail,
		lookupDBPath,
		manifest: manifest
			? {
					name: manifest.name,
					version: manifest.version,
					tier: manifest.tier,
					license: manifest.license,
					attribution: manifest.attribution,
					source: manifest.source,
					sourceVintage: manifest.sourceVintage,
					sourceSnapshotDate: manifest.sourceSnapshotDate ?? null,
					createdAt: manifest.createdAt,
					countries: manifest.countries ?? null,
				}
			: null,
		manifestReadError: manifestRead.error,
		sources,
		licenseSummary,
		obligationFindings: collectedObligations,
	}

	const issues: RegisterQualityIssue[] = []

	const addIssue = (code: string, severity: "error" | "warning", count: number, message: string) => {
		if (count <= 0) return

		issues.push({ code, severity, count, message })
	}

	addIssue(
		"coordinates-non-finite",
		"error",
		coordinates.nonFinite,
		`${coordinates.nonFinite} record(s) contain NaN, NULL, or infinite coordinates.`
	)

	addIssue(
		"coordinates-out-of-range",
		"error",
		coordinates.outOfRange,
		`${coordinates.outOfRange} record(s) fall outside WGS84 bounds (-90..90 lat, -180..180 lon).`
	)

	addIssue(
		"coordinates-null-island",
		"error",
		coordinates.nullIsland,
		`${coordinates.nullIsland} record(s) sit at (0, 0) null-island coordinates.`
	)

	if (ancestry) {
		addIssue(
			"ancestry-outside-polygon",
			"error",
			ancestry.outside,
			`${ancestry.outside} key_place row(s) lie outside their linked Who's On First polygon.`
		)
	}

	if (provenance.manifestReadError) {
		addIssue(
			"manifest-read-error",
			"error",
			1,
			`Companion lookup.db layer_manifest could not be read: ${provenance.manifestReadError}`
		)
	}

	addIssue(
		"license-obligation-refused",
		"error",
		provenance.obligationFindings.length,
		`${provenance.obligationFindings.length} refused license obligation finding(s) detected.`
	)

	addIssue(
		"missing-street",
		"warning",
		completeness.missingStreetRaw,
		`${completeness.missingStreetRaw} record(s) lack street_raw.`
	)

	addIssue(
		"missing-number",
		"warning",
		completeness.missingNumber,
		`${completeness.missingNumber} record(s) lack house number.`
	)

	addIssue(
		"missing-postcode",
		"warning",
		completeness.missingPostcode,
		`${completeness.missingPostcode} record(s) lack postcode.`
	)

	addIssue(
		"missing-source-record-id",
		"warning",
		completeness.missingSourceRecordID,
		`${completeness.missingSourceRecordID} record(s) lack source_record_id.`
	)

	addIssue(
		"stacked-coordinates",
		"warning",
		duplicates.stackedPointsCount,
		`${duplicates.stackedPointsCount} stacked coordinate cluster(s) exceed ${duplicates.stackThreshold} distinct addresses.`
	)

	addIssue(
		"duplicate-addresses",
		"warning",
		duplicates.duplicatePairsCount,
		`${duplicates.duplicatePairsCount} duplicate address pair(s) matched the duplicate rule.`
	)

	const junkTotal =
		junk.placeholderTokens +
		junk.headerLeaks +
		junk.ancienneCommunePrefix +
		junk.streetLocalityDuplicates +
		junk.concatenationArtifacts

	addIssue("junk-values", "warning", junkTotal, `${junkTotal} junk or concatenation artifact(s) detected.`)

	const errors = issues.filter((issue) => issue.severity === "error").length
	const warnings = issues.filter((issue) => issue.severity === "warning").length

	return {
		summary: {
			standard: "ISO 19160-3",
			auditedAt,
			pass: errors === 0,
			issueCounts: { errors, warnings },
			issues,
		},
		completeness,
		coordinates,
		duplicates,
		junk,
		ancestry,
		provenance,
	}
}
