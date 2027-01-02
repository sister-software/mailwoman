// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Versioned remote catalog manifest (`catalog/v1.json`) hosted on R2 (or a `--host` mirror),
 *   with an explicit fallback to the CLI's bundled `BUNDLES` snapshot when offline or absent.
 *
 *   The R2-hosted catalog decouples new country packs and refreshed artifact
 *   sizes from npm releases of `mailwoman`.
 *   A corrupt live manifest raises an error instead of silently falling back to stale metadata.
 */

import type { ServingRole } from "@mailwoman/core/layers"
import { silentLogger } from "@mailwoman/logger"
import { ResourceError } from "@mailwoman/sdk/errors/schema"
import { isPlainObject } from "@mailwoman/sdk/values/objects"
import { isoSeconds } from "@mailwoman/sdk/values/time"
import { APIClient, isTransientResourceError } from "@mailwoman/transport"

import {
	BUNDLE_ALIASES,
	type BundleArtifact,
	type BundlePart,
	BUNDLES,
	type BundleSourceCensus,
	type DataBundle,
	PUBLIC_BUCKET_BASE_URL,
} from "#data/published/bundles"
import { dataClientHeaders } from "#data/published/remote"

/**
 * Object key of the versioned data catalog relative to {@link PUBLIC_BUCKET_BASE_URL} or `--host`.
 *
 * @public
 */
export const CATALOG_MANIFEST_PATH = "catalog/v1.json"

/**
 * Current catalog schema version.
 */
export const CATALOG_SCHEMA_VERSION = 1

/**
 * Wire format of `catalog/v1.json`.
 */
export interface PublishedCatalogManifest {
	schemaVersion: typeof CATALOG_SCHEMA_VERSION
	generatedAt: string
	bundles: Record<string, DataBundle>
	aliases: Record<string, string>
}

/**
 * Result of {@link loadPublishedCatalog}, stating whether the bundles came from the
 * remote manifest or fell back to the CLI's bundled snapshot.
 */
export type LoadedPublishedCatalog =
	| {
			source: "remote"
			url: string
			manifest: PublishedCatalogManifest
	  }
	| {
			source: "bundled"
			url: string
			reason: string
			manifest: PublishedCatalogManifest
	  }

/**
 * Build a {@link PublishedCatalogManifest} from an in-memory bundle registry.
 */
export function buildPublishedCatalog(
	bundles: Readonly<Record<string, DataBundle>> = BUNDLES,
	aliases: Readonly<Record<string, string>> = BUNDLE_ALIASES,
	generatedAt: string = isoSeconds()
): PublishedCatalogManifest {
	return {
		schemaVersion: CATALOG_SCHEMA_VERSION,
		generatedAt,
		bundles: { ...bundles },
		aliases: { ...aliases },
	}
}

/**
 * Resolve the catalog manifest URL against the public bucket or a `--host` mirror.
 *
 * @public
 */
export function catalogManifestURL(baseURL: string = PUBLIC_BUCKET_BASE_URL): string {
	const base = baseURL.endsWith("/") ? baseURL : `${baseURL}/`

	return `${base}${CATALOG_MANIFEST_PATH}`
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((entry) => typeof entry === "string")
}

function assertValidRightsParts(key: string, raw: unknown): BundlePart[] {
	if (!Array.isArray(raw)) {
		throw new TypeError(`catalog bundle "${key}" has an invalid rights.parts array`)
	}

	const parts: BundlePart[] = []

	for (const entry of raw) {
		if (
			!isPlainObject(entry) ||
			typeof entry["name"] !== "string" ||
			!entry["name"] ||
			typeof entry["publisher"] !== "string" ||
			typeof entry["expression"] !== "string" ||
			typeof entry["selects"] !== "string" ||
			typeof entry["attribution"] !== "string"
		) {
			throw new Error(`catalog bundle "${key}" contains an invalid rights.parts entry`)
		}

		parts.push({
			name: entry["name"],
			publisher: entry["publisher"],
			expression: entry["expression"],
			selects: entry["selects"],
			attribution: entry["attribution"],
			...(typeof entry["offerURL"] === "string" ? { offerURL: entry["offerURL"] } : {}),
		})
	}

	return parts
}

function assertValidSourceCensus(key: string, raw: unknown): BundleSourceCensus {
	if (
		!isPlainObject(raw) ||
		(raw["table"] !== "address_point" && raw["table"] !== "layer_manifest") ||
		raw["column"] !== "source" ||
		(raw["shape"] !== "per-row" && raw["shape"] !== "manifest")
	) {
		throw new Error(`catalog bundle "${key}" has an invalid sourceCensus block`)
	}

	return {
		table: raw["table"],
		column: raw["column"],
		shape: raw["shape"],
		...(raw["family"] === "address-points" || raw["family"] === "interpolation" ? { family: raw["family"] } : {}),
	}
}

function assertValidBundle(key: string, raw: unknown): DataBundle {
	if (!isPlainObject(raw)) {
		throw new Error(`catalog bundle "${key}" must be an object`)
	}

	if (typeof raw["name"] !== "string" || !raw["name"]) {
		throw new Error(`catalog bundle "${key}" is missing a non-empty name`)
	}

	if (typeof raw["description"] !== "string") {
		throw new TypeError(`catalog bundle "${key}" is missing a description`)
	}

	if (!Array.isArray(raw["artifacts"]) || !raw["artifacts"].length) {
		throw new Error(`catalog bundle "${key}" must list at least one artifact`)
	}

	const artifacts: BundleArtifact[] = []

	for (const artifact of raw["artifacts"]) {
		if (
			!isPlainObject(artifact) ||
			typeof artifact["remotePath"] !== "string" ||
			typeof artifact["localPath"] !== "string" ||
			typeof artifact["approxBytes"] !== "number"
		) {
			throw new Error(`catalog bundle "${key}" contains an invalid artifact entry`)
		}

		artifacts.push({
			remotePath: artifact["remotePath"],
			localPath: artifact["localPath"],
			md5Sidecar: artifact["md5Sidecar"] === true,
			approxBytes: artifact["approxBytes"],
			...(artifact["family"] === "address-points" || artifact["family"] === "interpolation"
				? { family: artifact["family"] }
				: {}),
			...(typeof artifact["expression"] === "string" ? { expression: artifact["expression"] } : {}),
			...(typeof artifact["subdivision"] === "string" ? { subdivision: artifact["subdivision"] } : {}),
			...(typeof artifact["stateSlug"] === "string" ? { stateSlug: artifact["stateSlug"] } : {}),
		})
	}

	const rights = raw["rights"]

	if (
		!isPlainObject(rights) ||
		!isStringArray(rights["publishers"]) ||
		typeof rights["expression"] !== "string" ||
		!isStringArray(rights["terms"]) ||
		!isStringArray(rights["conditions"]) ||
		!isStringArray(rights["unresolved"])
	) {
		throw new Error(`catalog bundle "${key}" has an invalid rights block`)
	}

	const parts = rights["parts"] != null ? assertValidRightsParts(key, rights["parts"]) : null
	const sourceCensus = raw["sourceCensus"] != null ? assertValidSourceCensus(key, raw["sourceCensus"]) : null

	return {
		name: raw["name"],
		description: raw["description"],
		artifacts,
		rights: {
			publishers: rights["publishers"],
			expression: rights["expression"],
			terms: rights["terms"],
			conditions: rights["conditions"],
			unresolved: rights["unresolved"],
			...(parts ? { parts } : {}),
		},
		...(sourceCensus ? { sourceCensus } : {}),
		...(typeof raw["role"] === "string" ? { role: raw["role"] as ServingRole } : {}),
		...(raw["activation"] === "selection" ? { activation: "selection" } : {}),
		...(isStringArray(raw["dependencies"]) ? { dependencies: raw["dependencies"] } : {}),
		...(isStringArray(raw["countries"]) ? { countries: raw["countries"] } : {}),
		...(raw["access"] === "licensed" ? { access: "licensed" } : {}),
		...(typeof raw["tier"] === "string" && raw["tier"] ? { tier: raw["tier"] } : {}),
	}
}

/**
 * Validate a parsed JSON object as a {@link PublishedCatalogManifest}.
 *
 * @throws Error when the schema version, bundles map, or aliases map is malformed.
 * @public
 */
export function parsePublishedCatalog(raw: unknown): PublishedCatalogManifest {
	if (!isPlainObject(raw)) {
		throw new Error("published catalog must be a JSON object")
	}

	if (raw["schemaVersion"] !== CATALOG_SCHEMA_VERSION) {
		throw new Error(
			`unsupported published catalog schemaVersion: expected ${CATALOG_SCHEMA_VERSION}, got ${String(raw["schemaVersion"])}`
		)
	}

	if (typeof raw["generatedAt"] !== "string" || !raw["generatedAt"]) {
		throw new Error("published catalog is missing generatedAt")
	}

	if (!isPlainObject(raw["bundles"])) {
		throw new Error("published catalog is missing a bundles object")
	}

	const bundles: Record<string, DataBundle> = {}

	for (const [key, entry] of Object.entries(raw["bundles"])) {
		bundles[key] = assertValidBundle(key, entry)
	}

	const aliases: Record<string, string> = {}

	if (raw["aliases"] != null) {
		if (!isPlainObject(raw["aliases"])) {
			throw new Error("published catalog aliases must be a string map")
		}

		for (const [alias, target] of Object.entries(raw["aliases"])) {
			if (typeof target !== "string" || !target) {
				throw new Error(`published catalog alias "${alias}" must map to a non-empty bundle name`)
			}

			aliases[alias] = target
		}
	}

	return {
		schemaVersion: CATALOG_SCHEMA_VERSION,
		generatedAt: raw["generatedAt"],
		bundles,
		aliases,
	}
}

const CATALOG_FALLBACK_HTTP_STATUSES = new Set<number>([403, 404])

/**
 * Load the published data catalog from R2 (or `--host`), falling back explicitly
 * to the CLI's bundled snapshot when offline, disabled (`fetchLive: false`), or
 * when `catalog/v1.json` isn't yet published (`404`).
 *
 * A 200 response carrying malformed JSON or an invalid schema throws instead of silently falling back.
 */
export async function loadPublishedCatalog(
	opts: {
		host?: string
		client?: APIClient
		fetchLive?: boolean
	} = {}
): Promise<LoadedPublishedCatalog> {
	const url = catalogManifestURL(opts.host)
	const bundled = buildPublishedCatalog()

	if (opts.fetchLive === false) {
		return {
			source: "bundled",
			url,
			reason: "offline mode",
			manifest: bundled,
		}
	}

	const ownsClient = !opts.client

	const client =
		opts.client ??
		new APIClient({
			displayName: "mailwoman data catalog",
			retry: false,
			logger: silentLogger(),
			axios: { headers: await dataClientHeaders(), timeout: 5000 },
		})

	try {
		const response = await client.fetch<unknown>({ method: "get", url })
		const manifest = parsePublishedCatalog(response.data)

		return {
			source: "remote",
			url,
			manifest,
		}
	} catch (error) {
		if (error instanceof ResourceError) {
			if (
				(typeof error.status === "number" && CATALOG_FALLBACK_HTTP_STATUSES.has(error.status)) ||
				isTransientResourceError(error)
			) {
				return {
					source: "bundled",
					url,
					reason: error.status ? `catalog answered HTTP ${error.status}` : error.message,
					manifest: bundled,
				}
			}

			throw error
		}

		// Corrupt schema from a 200 response must surface rather than silently degrade.
		if (
			error instanceof Error &&
			(error.message.startsWith("published catalog") ||
				error.message.startsWith("catalog bundle") ||
				error.message.startsWith("unsupported published catalog"))
		) {
			throw error
		}

		return {
			source: "bundled",
			url,
			reason: error instanceof Error ? error.message : String(error),
			manifest: bundled,
		}
	} finally {
		if (ownsClient) {
			await client[Symbol.asyncDispose]()
		}
	}
}
