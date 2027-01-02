// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Schema, strict validation, key derivation, and merge helpers for OpenStreetMap
 *   planet release manifests (`release.json`).
 *
 *   Every OpenStreetMap-derived artifact shares one planet date (`YYYY-MM-DD`).
 *   This module stays free of Node filesystem imports so browser runtimes and Workers can share it.
 */

import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { isoDate } from "@mailwoman/sdk/values/time"
/**
 * Number of previous planet dates retained alongside the current release during a swap.
 *
 * Browser and Worker range caches key by URL and byte offset, so a date is never overwritten in place.
 */
export const OSM_PLANET_RETENTION_COUNT = 1

/**
 * Default maximum fractional coverage drop tolerated between consecutive planet dates (2%).
 */
export const DEFAULT_MAX_COVERAGE_DROP = 0.02

/**
 * Artifact kinds produced from one OpenStreetMap planet snapshot.
 */
export const OSMPlanetArtifactKind = {
	Staging: "staging",
	Address: "address",
	Street: "street",
	POI: "poi",
	Feature: "feature",
	Places: "places",
	Tiles: "tiles",
} as const

export type OSMPlanetArtifactKind = (typeof OSMPlanetArtifactKind)[keyof typeof OSMPlanetArtifactKind]

const ARTIFACT_KINDS = new Set<string>(Object.values(OSMPlanetArtifactKind))
const ISO_CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/u
const SHA256_HEX = /^[0-9a-f]{64}$/u
const COUNTRY_CODE = /^[A-Z]{2}$/u

/**
 * Per-country coverage figures recorded for an artifact in `release.json`.
 */
export interface OSMPlanetCountryCoverage {
	/**
	 * Count of rows or features present for the country in this artifact.
	 */
	rowCount: number
	/**
	 * Optional fractional coverage in `[0, 1]` when the builder computes one.
	 */
	coverageRatio?: number
}

/**
 * One OpenStreetMap-derived artifact listed in a planet date's `release.json`.
 */
export interface OSMPlanetArtifact {
	kind: OSMPlanetArtifactKind
	/**
	 * Optional uppercase ISO 3166-1 alpha-2 country code for country-scoped artifacts.
	 */
	country?: string
	/**
	 * Bucket-relative object key or release-root-relative path, with forward slashes and no leading slash.
	 */
	path: string
	/**
	 * Lowercase hex SHA-256 digest of the artifact bytes.
	 */
	sha256: string
	/**
	 * Exact byte length of the artifact.
	 */
	bytes: number
	/**
	 * Exact row or feature count recorded by the builder.
	 */
	rowCount: number
	/**
	 * Optional per-country coverage summary keyed by uppercase ISO 3166-1 alpha-2 code.
	 */
	coverageSummary?: Record<string, OSMPlanetCountryCoverage>
}

/**
 * The complete manifest for one OpenStreetMap planet release (`release.json`).
 */
export interface OSMPlanetReleaseManifest {
	/**
	 * The OpenStreetMap planet date (`YYYY-MM-DD`) that versions every artifact in this release.
	 */
	planetDate: string
	/**
	 * Lowercase hex SHA-256 digest of the source planet PBF file.
	 */
	planetSHA256: string
	/**
	 * ISO-8601 UTC timestamp recording when the manifest was written or updated.
	 */
	createdAt: string
	/**
	 * Previous active planet date (`YYYY-MM-DD`), or `null` for an initial release.
	 */
	previousPlanetDate: string | null
	/**
	 * Number of previous planet dates kept readable beside this release.
	 */
	retentionCount: number
	/**
	 * Artifacts derived from this planet date, sorted deterministically.
	 */
	artifacts: readonly OSMPlanetArtifact[]
}

/**
 * Input accepted by {@linkcode createOSMPlanetReleaseManifest}.
 */
export interface CreateOSMPlanetReleaseManifestInput {
	planetDate: string
	planetSHA256: string
	createdAt: string
	previousPlanetDate?: string | null
	retentionCount?: number
	artifacts?: readonly OSMPlanetArtifact[]
}

/**
 * A country whose coverage dropped between `previousPlanetDate` and `planetDate`.
 */
export interface OSMPlanetCoverageDrop {
	kind: OSMPlanetArtifactKind
	country: string
	metric: "rowCount" | "coverageRatio"
	previous: number
	current: number
	dropFraction: number
}

/**
 * Reports whether `value` is a valid `YYYY-MM-DD` calendar date.
 */
export function isOSMPlanetDate(value: string): boolean {
	if (!ISO_CALENDAR_DATE.test(value)) return false

	const parsed = new Date(`${value}T00:00:00.000Z`)

	return Number.isFinite(parsed.getTime()) && isoDate(parsed) === value
}

/**
 * Throws when `value` isn't a valid `YYYY-MM-DD` calendar date.
 *
 * @throws When `value` fails strict ISO calendar date validation.
 */
export function assertOSMPlanetDate(value: unknown, label = "planetDate"): asserts value is string {
	if (typeof value !== "string") {
		throw new TypeError(`osm planet release: ${label} must be a string, got ${typeof value}`)
	}

	if (!isOSMPlanetDate(value)) {
		throw new Error(`osm planet release: ${label} must be a valid YYYY-MM-DD date, got ${stringifyJSON(value)}`)
	}
}

function assertSHA256(value: unknown, label: string): asserts value is string {
	if (typeof value !== "string") {
		throw new TypeError(`osm planet release: ${label} must be a string, got ${typeof value}`)
	}

	if (!SHA256_HEX.test(value)) {
		throw new Error(`osm planet release: ${label} must be 64 lowercase hex characters, got ${stringifyJSON(value)}`)
	}
}

function assertISOTimestamp(value: unknown, label: string): asserts value is string {
	if (typeof value !== "string") {
		throw new TypeError(`osm planet release: ${label} must be a string, got ${typeof value}`)
	}

	const parsed = Date.parse(value)

	if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) {
		throw new Error(`osm planet release: ${label} must be an ISO-8601 UTC timestamp, got ${stringifyJSON(value)}`)
	}
}

function assertNonNegativeInteger(value: unknown, label: string): asserts value is number {
	if (typeof value !== "number" || !Number.isSafeInteger(value)) {
		throw new TypeError(`osm planet release: ${label} must be a safe integer, got ${stringifyJSON(value)}`)
	}

	if (value < 0) {
		throw new Error(`osm planet release: ${label} must be non-negative, got ${value}`)
	}
}

function assertRelativeArtifactPath(value: unknown, label: string): asserts value is string {
	if (typeof value !== "string") {
		throw new TypeError(`osm planet release: ${label} must be a string, got ${typeof value}`)
	}

	if (!value.length || value.startsWith("/") || value.includes("\\") || value.split("/").includes("..")) {
		throw new Error(
			`osm planet release: ${label} must be a non-empty relative forward-slash path, got ${stringifyJSON(value)}`
		)
	}
}

function validateCoverageSummary(raw: unknown, label: string): Record<string, OSMPlanetCountryCoverage> | undefined {
	if (raw === undefined) return undefined

	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new TypeError(`osm planet release: ${label} must be an object keyed by uppercase ISO alpha-2 code`)
	}

	const entries = Object.entries(raw).toSorted(([a], [b]) => a.localeCompare(b))
	const summary: Record<string, OSMPlanetCountryCoverage> = {}

	for (const [country, entry] of entries) {
		if (!COUNTRY_CODE.test(country)) {
			throw new Error(
				`osm planet release: ${label} key must be an uppercase ISO alpha-2 code, got ${stringifyJSON(country)}`
			)
		}

		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
			throw new TypeError(`osm planet release: ${label}.${country} must be an object`)
		}

		const candidate = entry as Record<string, unknown>

		assertNonNegativeInteger(candidate["rowCount"], `${label}.${country}.rowCount`)

		const normalized: OSMPlanetCountryCoverage = { rowCount: candidate["rowCount"] }

		if (candidate["coverageRatio"] !== undefined) {
			const ratio = candidate["coverageRatio"]

			if (typeof ratio !== "number" || !Number.isFinite(ratio)) {
				throw new TypeError(`osm planet release: ${label}.${country}.coverageRatio must be a finite number`)
			}

			if (ratio < 0 || ratio > 1) {
				throw new Error(`osm planet release: ${label}.${country}.coverageRatio must be in [0, 1], got ${ratio}`)
			}

			normalized.coverageRatio = ratio
		}

		summary[country] = normalized
	}

	return summary
}

function validateArtifact(raw: unknown, label: string): OSMPlanetArtifact {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new TypeError(`osm planet release: ${label} must be an object`)
	}

	const candidate = raw as Record<string, unknown>
	const kind = candidate["kind"]

	if (typeof kind !== "string") {
		throw new TypeError(`osm planet release: ${label}.kind must be a string`)
	}

	if (!ARTIFACT_KINDS.has(kind)) {
		throw new Error(`osm planet release: ${label}.kind must be a known artifact kind, got ${stringifyJSON(kind)}`)
	}

	let country: string | undefined

	if (candidate["country"] !== undefined) {
		if (typeof candidate["country"] !== "string") {
			throw new TypeError(`osm planet release: ${label}.country must be a string`)
		}

		if (!COUNTRY_CODE.test(candidate["country"])) {
			throw new Error(
				`osm planet release: ${label}.country must be an uppercase ISO alpha-2 code, got ${stringifyJSON(candidate["country"])}`
			)
		}

		country = candidate["country"]
	}

	assertRelativeArtifactPath(candidate["path"], `${label}.path`)
	assertSHA256(candidate["sha256"], `${label}.sha256`)
	assertNonNegativeInteger(candidate["bytes"], `${label}.bytes`)
	assertNonNegativeInteger(candidate["rowCount"], `${label}.rowCount`)

	const coverageSummary = validateCoverageSummary(candidate["coverageSummary"], `${label}.coverageSummary`)

	return {
		kind: kind as OSMPlanetArtifactKind,
		...(country ? { country } : {}),
		path: candidate["path"],
		sha256: candidate["sha256"],
		bytes: candidate["bytes"],
		rowCount: candidate["rowCount"],
		...(coverageSummary ? { coverageSummary } : {}),
	}
}

function compareArtifacts(a: OSMPlanetArtifact, b: OSMPlanetArtifact): number {
	const kindOrder = a.kind.localeCompare(b.kind)

	if (kindOrder !== 0) return kindOrder

	const countryOrder = (a.country ?? "").localeCompare(b.country ?? "")

	if (countryOrder !== 0) return countryOrder

	return a.path.localeCompare(b.path)
}

/**
 * Validates and normalizes an OpenStreetMap planet `release.json` payload.
 *
 * Every field is checked strictly so malformed or partial manifests fail immediately.
 *
 * @throws When any required field is missing, mistyped, or violates manifest invariants.
 */
export function parseOSMPlanetReleaseManifest(raw: unknown): OSMPlanetReleaseManifest {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new TypeError("osm planet release: manifest must be a JSON object")
	}

	const candidate = raw as Record<string, unknown>

	assertOSMPlanetDate(candidate["planetDate"], "planetDate")
	assertSHA256(candidate["planetSHA256"], "planetSHA256")
	assertISOTimestamp(candidate["createdAt"], "createdAt")

	let previousPlanetDate: string | null = null

	if (candidate["previousPlanetDate"] !== null) {
		assertOSMPlanetDate(candidate["previousPlanetDate"], "previousPlanetDate")

		if (candidate["previousPlanetDate"] >= candidate["planetDate"]) {
			throw new Error(
				`osm planet release: previousPlanetDate (${candidate["previousPlanetDate"]}) must be earlier than planetDate (${candidate["planetDate"]})`
			)
		}

		previousPlanetDate = candidate["previousPlanetDate"]
	}

	const retentionCount = candidate["retentionCount"]

	if (typeof retentionCount !== "number" || !Number.isSafeInteger(retentionCount)) {
		throw new TypeError(
			`osm planet release: retentionCount must be a safe integer, got ${stringifyJSON(retentionCount)}`
		)
	}

	if (retentionCount < 1) {
		throw new Error(`osm planet release: retentionCount must be at least 1, got ${retentionCount}`)
	}

	const rawArtifacts = candidate["artifacts"]

	if (!Array.isArray(rawArtifacts)) {
		throw new TypeError("osm planet release: artifacts must be an array")
	}

	const seenPaths = new Set<string>()
	const artifacts: OSMPlanetArtifact[] = []

	for (const [index, entry] of rawArtifacts.entries()) {
		const artifact = validateArtifact(entry, `artifacts[${index}]`)

		if (seenPaths.has(artifact.path)) {
			throw new Error(`osm planet release: duplicate artifact path ${stringifyJSON(artifact.path)}`)
		}

		seenPaths.add(artifact.path)
		artifacts.push(artifact)
	}

	artifacts.sort(compareArtifacts)

	return {
		planetDate: candidate["planetDate"],
		planetSHA256: candidate["planetSHA256"],
		createdAt: candidate["createdAt"],
		previousPlanetDate,
		retentionCount,
		artifacts,
	}
}

/**
 * Builds a validated {@linkcode OSMPlanetReleaseManifest} with default retention of one previous date.
 *
 * @public
 */
export function createOSMPlanetReleaseManifest(input: CreateOSMPlanetReleaseManifestInput): OSMPlanetReleaseManifest {
	return parseOSMPlanetReleaseManifest({
		planetDate: input.planetDate,
		planetSHA256: input.planetSHA256,
		createdAt: input.createdAt,
		previousPlanetDate: input.previousPlanetDate ?? null,
		retentionCount: input.retentionCount ?? OSM_PLANET_RETENTION_COUNT,
		artifacts: input.artifacts ?? [],
	})
}

/**
 * Returns a new manifest with `artifact` inserted or replacing an existing entry at the same path.
 *
 * Consumer builds use this helper to register their output in a planet date's
 * `release.json` without clobbering sibling consumer entries.
 *
 * @public
 */
export function upsertOSMPlanetArtifact(
	manifest: OSMPlanetReleaseManifest,
	artifact: OSMPlanetArtifact,
	updatedAt?: string
): OSMPlanetReleaseManifest {
	const validatedManifest = parseOSMPlanetReleaseManifest(manifest)
	const validatedArtifact = validateArtifact(artifact, "artifact")
	const remaining = validatedManifest.artifacts.filter((entry) => entry.path !== validatedArtifact.path)

	return parseOSMPlanetReleaseManifest({
		...validatedManifest,
		createdAt: updatedAt ?? validatedManifest.createdAt,
		artifacts: [...remaining, validatedArtifact],
	})
}

/**
 * Bucket-relative key of one planet date's `release.json`.
 */
export function osmPlanetReleaseManifestKey(planetDate: string): string {
	assertOSMPlanetDate(planetDate)

	return `osm-planet/${planetDate}/release.json`
}

/**
 * Options for deriving one OpenStreetMap artifact's bucket key under a planet date.
 */
export interface OSMPlanetArtifactKeyOptions {
	/**
	 * ISO 3166-1 alpha-2 country code, normalized to lowercase in keys.
	 */
	country?: string
	/**
	 * Optional filename override within the artifact kind's dated prefix.
	 */
	name?: string
}

/**
 * Derives the canonical bucket-relative key of an OpenStreetMap-derived artifact for `planetDate`.
 *
 * `places` keeps the live `osm-places/planet-<date>/places-osm.db` prefix so existing
 * Worker bindings switch dates when `OSM_RELEASE` updates without renaming bucket objects.
 */
export function osmPlanetArtifactKey(
	planetDate: string,
	kind: OSMPlanetArtifactKind,
	options: OSMPlanetArtifactKeyOptions = {}
): string {
	assertOSMPlanetDate(planetDate)

	const country = options.country?.toLowerCase()

	if (country !== undefined && !/^[a-z]{2}$/u.test(country)) {
		throw new Error(`osm planet release: country must be an ISO alpha-2 code, got ${stringifyJSON(options.country)}`)
	}

	const name = options.name

	if (name !== undefined) {
		assertRelativeArtifactPath(name, "name")
	}

	switch (kind) {
		case OSMPlanetArtifactKind.Places: {
			return `osm-places/planet-${planetDate}/${name ?? "places-osm.db"}`
		}
		case OSMPlanetArtifactKind.Staging: {
			return `osm-planet/${planetDate}/staging/${name ?? "manifest.json"}`
		}
		case OSMPlanetArtifactKind.Address: {
			if (!country) {
				throw new Error("osm planet release: address artifacts require a country code")
			}

			return `osm-planet/${planetDate}/address/${name ?? `address-points-${country}.db`}`
		}
		case OSMPlanetArtifactKind.Street: {
			return country
				? `osm-planet/${planetDate}/street/${country}/${name ?? "streets.db"}`
				: `osm-planet/${planetDate}/street/${name ?? "streets.db"}`
		}
		case OSMPlanetArtifactKind.POI: {
			return `osm-planet/${planetDate}/poi/${name ?? "poi-osm.db"}`
		}
		case OSMPlanetArtifactKind.Feature: {
			return `osm-planet/${planetDate}/feature/${name ?? "features.db"}`
		}
		case OSMPlanetArtifactKind.Tiles: {
			return `osm-planet/${planetDate}/tiles/${name ?? `planet-${planetDate}.pmtiles`}`
		}
	}
}

interface CountryMetricTotals {
	rowCount: number
	coverageRatio: number | null
}

function collectCountryCoverage(manifest: OSMPlanetReleaseManifest): Map<string, CountryMetricTotals> {
	const totals = new Map<string, CountryMetricTotals>()

	for (const artifact of manifest.artifacts) {
		if (artifact.coverageSummary) {
			for (const [country, entry] of Object.entries(artifact.coverageSummary)) {
				const key = `${artifact.kind}:${country}`
				const existing = totals.get(key)

				if (!existing) {
					totals.set(key, {
						rowCount: entry.rowCount,
						coverageRatio: entry.coverageRatio ?? null,
					})
				} else {
					existing.rowCount += entry.rowCount

					if (entry.coverageRatio != null) {
						existing.coverageRatio =
							existing.coverageRatio == null
								? entry.coverageRatio
								: Math.min(existing.coverageRatio, entry.coverageRatio)
					}
				}
			}

			continue
		}

		if (artifact.country) {
			const key = `${artifact.kind}:${artifact.country}`
			const existing = totals.get(key)

			if (!existing) {
				totals.set(key, { rowCount: artifact.rowCount, coverageRatio: null })
			} else {
				existing.rowCount += artifact.rowCount
			}
		}
	}

	return totals
}

/**
 * Reports every `(kind, country)` whose coverage dropped by more than
 * `maxCoverageDrop` between `previous` and `current`.
 *
 * Compares both `rowCount` and optional `coverageRatio` when present on both dates.
 */
export function compareOSMPlanetCoverage(
	current: OSMPlanetReleaseManifest,
	previous: OSMPlanetReleaseManifest,
	maxCoverageDrop: number = DEFAULT_MAX_COVERAGE_DROP
): OSMPlanetCoverageDrop[] {
	if (!Number.isFinite(maxCoverageDrop) || maxCoverageDrop < 0 || maxCoverageDrop > 1) {
		throw new TypeError(`osm planet release: maxCoverageDrop must be a finite number in [0, 1], got ${maxCoverageDrop}`)
	}

	const previousTotals = collectCountryCoverage(previous)
	const currentTotals = collectCountryCoverage(current)
	const drops: OSMPlanetCoverageDrop[] = []

	for (const [key, prev] of previousTotals.entries()) {
		const [kind, country] = key.split(":") as [OSMPlanetArtifactKind, string]
		const curr = currentTotals.get(key) ?? { rowCount: 0, coverageRatio: prev.coverageRatio == null ? null : 0 }

		if (prev.rowCount > 0) {
			const dropFraction = (prev.rowCount - curr.rowCount) / prev.rowCount

			if (dropFraction > maxCoverageDrop) {
				drops.push({
					kind,
					country,
					metric: "rowCount",
					previous: prev.rowCount,
					current: curr.rowCount,
					dropFraction,
				})
			}
		}

		if (prev.coverageRatio != null && prev.coverageRatio > 0 && curr.coverageRatio != null) {
			const dropFraction = (prev.coverageRatio - curr.coverageRatio) / prev.coverageRatio

			if (dropFraction > maxCoverageDrop) {
				drops.push({
					kind,
					country,
					metric: "coverageRatio",
					previous: prev.coverageRatio,
					current: curr.coverageRatio,
					dropFraction,
				})
			}
		}
	}

	return drops.toSorted((a, b) => {
		const kindOrder = a.kind.localeCompare(b.kind)

		if (kindOrder !== 0) return kindOrder

		const countryOrder = a.country.localeCompare(b.country)

		if (countryOrder !== 0) return countryOrder

		return a.metric.localeCompare(b.metric)
	})
}
