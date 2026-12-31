// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Deterministic OASIS CSAF 2.0 advisory and static provider directory generator.
 *
 *   Emits strictly public `sister-software/mailwoman` artifacts under `docs/static/csaf/`
 *   and `docs/static/.well-known/csaf/provider-metadata.json`.
 *   Routine npm and container releases do not invoke this operation.
 *
 *   Usage: yarn mwops release csaf [--version <x.y.z>] [--id <advisory-id>] [--date <iso8601>] [--sync-only]
 */

import { createHash, sha256Hex } from "@mailwoman/core/crypto/hash"
import { readLocalTextFile, sortedGlob } from "@mailwoman/core/fs/readers"
import { isFileSync } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, toLinesText, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { readPackageJSON } from "@mailwoman/core/module/resolve-from"
import { isoSeconds } from "@mailwoman/core/utils"
import { parseJSONStrict, prettyJSON } from "@mailwoman/core/values/json"
import { basename, dirname, PathBuilder, relative, resolvePathBuilder } from "path-ts"

/**
 * Public web origin serving Mailwoman's `.well-known` and CSAF endpoints.
 */
export const CSAF_ORIGIN = "https://mailwoman.post"

/**
 * Directory root URL advertised in `provider-metadata.json`.
 */
export const CSAF_DIRECTORY_URL = `${CSAF_ORIGIN}/csaf/`

/**
 * Canonical URL for Mailwoman's OASIS CSAF 2.0 `provider-metadata.json`.
 */
export const CSAF_PROVIDER_METADATA_URL = `${CSAF_ORIGIN}/.well-known/csaf/provider-metadata.json`

/**
 * Public OpenPGP key URL advertised in both `security.txt` and `provider-metadata.json`.
 */
export const CSAF_SECURITY_KEY_URL = `${CSAF_ORIGIN}/.well-known/security.asc`

/**
 * Primary OpenPGP key fingerprint for `Mailwoman Security <security@mailwoman.post>`.
 */
export const CSAF_SECURITY_KEY_FINGERPRINT = "21128BD7B912497513E2EA097D320DD7A9D5AED9"

/**
 * Internal hosts and private companion repositories that public CSAF files must never mention.
 */
export const CSAF_FORBIDDEN_PRIVATE_REFERENCES = [
	"license.mailwoman.post",
	"kb.mailwoman.post",
	"engine.internal",
	"mailwoman/www",
	"mailwoman/cloud",
	"mailwoman/enterprise",
	"mailwoman/evals",
	"mailwoman/internal",
] as const

export type CSAFProviderRole = "csaf_publisher" | "csaf_provider" | "csaf_trusted_provider"

export interface CSAFPublisher {
	category: "vendor"
	contact_details: string
	issuing_authority: string
	name: string
	namespace: string
}

export interface CSAFInformationalAdvisory {
	document: {
		category: "csaf_informational_advisory"
		csaf_version: "2.0"
		distribution: {
			text: string
			tlp: {
				label: "WHITE"
				url: string
			}
		}
		lang: string
		notes: Array<{
			category: "summary" | "details" | "general" | "description"
			text: string
			title: string
		}>
		publisher: CSAFPublisher
		references: Array<{
			category: "self" | "external"
			summary: string
			url: string
		}>
		title: string
		tracking: {
			current_release_date: string
			generator: {
				date: string
				engine: {
					name: string
					version: string
				}
			}
			id: string
			initial_release_date: string
			revision_history: Array<{
				date: string
				number: string
				summary: string
			}>
			status: "final" | "draft" | "interim"
			version: string
		}
	}
	product_tree: {
		branches: Array<{
			category: "vendor"
			name: string
			branches: Array<{
				category: "product_name"
				name: string
				branches: Array<{
					category: "product_version"
					name: string
					product: {
						name: string
						product_id: string
						product_identification_helper: {
							purl: string
						}
					}
				}>
			}>
		}>
	}
}

export interface CSAFProviderMetadata {
	canonical_url: string
	distributions: Array<{
		directory_url: string
	}>
	last_updated: string
	list_on_CSAF_aggregators: boolean
	metadata_version: "2.0"
	mirror_on_CSAF_aggregators: boolean
	public_openpgp_keys: Array<{
		fingerprint: string
		url: string
	}>
	publisher: CSAFPublisher
	role: CSAFProviderRole
}

export interface BuildInformationalAdvisoryOptions {
	version: string
	advisoryID: string
	releaseDate: string
	revision?: string
	summary?: string
	details?: string
}

export interface BuildProviderMetadataOptions {
	lastUpdated: string
	listOnAggregators?: boolean
	mirrorOnAggregators?: boolean
	role?: CSAFProviderRole
}

export interface GenerateCSAFOptions {
	repoRoot: string
	version?: string
	advisoryID?: string
	releaseDate?: string
	listOnAggregators?: boolean
	syncOnly?: boolean
	csafDir?: string
	providerMetadataPath?: string
	log: (line: string) => void
}

export interface GenerateCSAFReport {
	version: string
	advisoryPath: string | null
	providerMetadataPath: string
	advisories: string[]
}

const DEFAULT_PUBLISHER: CSAFPublisher = {
	category: "vendor",
	contact_details: `Email: security@mailwoman.post (OpenPGP fingerprint ${CSAF_SECURITY_KEY_FINGERPRINT}). See ${CSAF_ORIGIN}/.well-known/security.txt.`,
	issuing_authority:
		"Sister Software maintains Mailwoman and publishes security advisories for public sister-software/mailwoman releases.",
	name: "Sister Software",
	namespace: CSAF_ORIGIN,
}

const RFC3339_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u

/**
 * Normalizes a CSAF tracking ID into the standard lowercase filename mandated by OASIS CSAF 2.0 section 5.1.
 */
export function cleanCSAFFileName(id: string): string {
	const lowered = id.toLowerCase().replace(/\.json$/u, "")

	return `${lowered.replaceAll(/[^+\-a-z0-9]+/gu, "_")}.json`
}

/**
 * Computes lowercase hexadecimal SHA-512 over UTF-8 content.
 */
export function sha512Hex(data: string | NodeJS.ArrayBufferView): string {
	return createHash("sha512").update(data).digest("hex")
}

/**
 * Rejects any private Mailwoman host or private repository reference before publishing CSAF output.
 */
export function assertNoPrivateCSAFReferences(content: string, label: string): void {
	for (const forbidden of CSAF_FORBIDDEN_PRIVATE_REFERENCES) {
		if (content.includes(forbidden)) {
			throw new Error(`${label} must not reference private host or repository \`${forbidden}\``)
		}
	}
}

function normalizeReleaseDate(raw?: string): string {
	const value = raw ?? isoSeconds()

	if (!RFC3339_UTC_PATTERN.test(value) || !Number.isFinite(Date.parse(value))) {
		throw new TypeError(`Invalid RFC 3339 UTC release date: ${value}`)
	}

	return value
}

/**
 * Builds an OASIS CSAF 2.0 `csaf_informational_advisory` document for a public Mailwoman release.
 */
export function buildInformationalAdvisory(options: BuildInformationalAdvisoryOptions): CSAFInformationalAdvisory {
	const releaseDate = normalizeReleaseDate(options.releaseDate)
	const year = new Date(releaseDate).getUTCFullYear()
	const fileName = cleanCSAFFileName(options.advisoryID)
	const revision = options.revision ?? "1.0.0"

	const summary =
		options.summary ??
		`Public Mailwoman ${options.version} release artifacts (npm package and GHCR container image) completed release security scanning with no open known-affected vulnerabilities at publication.`

	const details =
		options.details ??
		`This informational advisory covers the public sister-software/mailwoman ${options.version} release published on npm (mailwoman@${options.version}) and GitHub Container Registry (ghcr.io/sister-software/mailwoman:${options.version}). Production dependency bills of materials are published in CycloneDX 1.5 and SPDX 2.3 formats at ${CSAF_ORIGIN}/sbom/ and ${CSAF_ORIGIN}/.well-known/sbom. Vulnerability reports are accepted at security@mailwoman.post under https://github.com/sister-software/mailwoman/blob/main/SECURITY.md.`

	return {
		document: {
			category: "csaf_informational_advisory",
			csaf_version: "2.0",
			distribution: {
				text: "Disclosure is not limited.",
				tlp: {
					label: "WHITE",
					url: "https://www.first.org/tlp/",
				},
			},
			lang: "en-US",
			notes: [
				{
					category: "summary",
					title: `Baseline security review for Mailwoman ${options.version}`,
					text: summary,
				},
				{
					category: "details",
					title: "Scope and verification artifacts",
					text: details,
				},
			],
			publisher: DEFAULT_PUBLISHER,
			references: [
				{
					category: "self",
					summary: "Canonical CSAF 2.0 informational advisory JSON",
					url: `${CSAF_DIRECTORY_URL}${year}/${fileName}`,
				},
				{
					category: "external",
					summary: `CycloneDX 1.5 SBOM for Mailwoman ${options.version}`,
					url: `${CSAF_ORIGIN}/sbom/mailwoman-${options.version}.cdx.json`,
				},
				{
					category: "external",
					summary: `SPDX 2.3 SBOM for Mailwoman ${options.version}`,
					url: `${CSAF_ORIGIN}/sbom/mailwoman-${options.version}.spdx.json`,
				},
				{
					category: "external",
					summary: "Mailwoman vulnerability disclosure policy",
					url: "https://github.com/sister-software/mailwoman/blob/main/SECURITY.md",
				},
			],
			title: `Mailwoman ${options.version} Baseline Security Review`,
			tracking: {
				current_release_date: releaseDate,
				generator: {
					date: releaseDate,
					engine: {
						name: "mailwoman-release-kit",
						version: options.version,
					},
				},
				id: options.advisoryID,
				initial_release_date: releaseDate,
				revision_history: [
					{
						date: releaseDate,
						number: revision,
						summary: `Initial publication of the Mailwoman ${options.version} baseline security review.`,
					},
				],
				status: "final",
				version: revision,
			},
		},
		product_tree: {
			branches: [
				{
					category: "vendor",
					name: "Sister Software",
					branches: [
						{
							category: "product_name",
							name: "Mailwoman",
							branches: [
								{
									category: "product_version",
									name: `${options.version} (npm)`,
									product: {
										name: `Sister Software Mailwoman ${options.version} (npm)`,
										product_id: `MAILWOMAN-${options.version}-NPM`,
										product_identification_helper: {
											purl: `pkg:npm/mailwoman@${options.version}`,
										},
									},
								},
								{
									category: "product_version",
									name: `${options.version} (container)`,
									product: {
										name: `Sister Software Mailwoman ${options.version} (container)`,
										product_id: `MAILWOMAN-${options.version}-OCI`,
										product_identification_helper: {
											purl: `pkg:oci/mailwoman@${options.version}?repository_url=ghcr.io/sister-software/mailwoman`,
										},
									},
								},
							],
						},
					],
				},
			],
		},
	}
}

/**
 * Builds `provider-metadata.json` conforming to OASIS CSAF 2.0 `provider_json_schema.json`.
 */
export function buildProviderMetadata(options: BuildProviderMetadataOptions): CSAFProviderMetadata {
	const lastUpdated = normalizeReleaseDate(options.lastUpdated)

	return {
		canonical_url: CSAF_PROVIDER_METADATA_URL,
		distributions: [
			{
				directory_url: CSAF_DIRECTORY_URL,
			},
		],
		last_updated: lastUpdated,
		list_on_CSAF_aggregators: options.listOnAggregators ?? false,
		metadata_version: "2.0",
		mirror_on_CSAF_aggregators: options.mirrorOnAggregators ?? true,
		public_openpgp_keys: [
			{
				fingerprint: CSAF_SECURITY_KEY_FINGERPRINT,
				url: CSAF_SECURITY_KEY_URL,
			},
		],
		publisher: DEFAULT_PUBLISHER,
		role: options.role ?? "csaf_trusted_provider",
	}
}

function escapeHTML(value: string): string {
	return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
}

/**
 * Renders a minimal static HTML5 directory listing for OASIS CSAF 2.0 Requirement 14.
 */
export function renderDirectoryListingHTML(title: string, entries: readonly string[]): string {
	const escapedTitle = escapeHTML(title)
	const links = entries.map((entry) => `\t\t<li><a href="${escapeHTML(entry)}">${escapeHTML(entry)}</a></li>`)

	return [
		"<!doctype html>",
		'<html lang="en">',
		"\t<head>",
		'\t\t<meta charset="utf-8">',
		`\t\t<title>${escapedTitle}</title>`,
		"\t</head>",
		"\t<body>",
		`\t\t<h1>${escapedTitle}</h1>`,
		"\t\t<ul>",
		...links,
		"\t\t</ul>",
		"\t</body>",
		"</html>",
		"",
	].join("\n")
}

interface ParsedAdvisoryEntry {
	relativePath: string
	year: string
	fileName: string
	currentReleaseDate: string
	currentReleaseMs: number
	sha256: string
	sha512: string
}

/**
 * Rebuilds checksums, `index.txt`, `changes.csv`, HTML directory listings, and `provider-metadata.json`.
 */
export async function generateCSAF(options: GenerateCSAFOptions): Promise<GenerateCSAFReport> {
	const { log } = options
	const repoRoot = PathBuilder.from(options.repoRoot)

	const version =
		options.version ??
		(await readPackageJSON<{ version: string }>(repoRoot("packages", "mailwoman", "package.json"))).version

	const csafDir = options.csafDir ? resolvePathBuilder(repoRoot, options.csafDir) : repoRoot("docs", "static", "csaf")

	const providerMetadataPath = options.providerMetadataPath
		? resolvePathBuilder(repoRoot, options.providerMetadataPath)
		: repoRoot("docs", "static", ".well-known", "csaf", "provider-metadata.json")

	const releaseDate = normalizeReleaseDate(options.releaseDate)
	const year = String(new Date(releaseDate).getUTCFullYear())

	let createdAdvisoryPath: string | null = null

	if (!options.syncOnly) {
		const advisoryID = options.advisoryID ?? `MAILWOMAN-${year}-0001`
		const fileName = cleanCSAFFileName(advisoryID)
		const advisory = buildInformationalAdvisory({ version, advisoryID, releaseDate })
		const serialized = prettyJSON(advisory, true, 2)

		assertNoPrivateCSAFReferences(serialized, fileName)

		const targetPath = csafDir(year, fileName)

		await writeLocalTextFile(serialized, targetPath)

		createdAdvisoryPath = targetPath.toString()

		log(`[csaf] wrote ${relative(repoRoot, targetPath)}`)
	}

	await makeDirectories(csafDir)

	const advisoryFiles = await sortedGlob(csafDir, "*/*.json")
	const entries: ParsedAdvisoryEntry[] = []
	const filesByYear = new Map<string, string[]>()

	for (const file of advisoryFiles) {
		const relPath = relative(csafDir, file).replaceAll("\\", "/")
		const folderYear = basename(dirname(file))
		const fileName = basename(file)
		const rawText = await readLocalTextFile(file)

		assertNoPrivateCSAFReferences(rawText, relPath)

		const parsed = parseJSONStrict<{
			document?: {
				csaf_version?: unknown
				tracking?: {
					id?: unknown
					initial_release_date?: unknown
					current_release_date?: unknown
				}
			}
		}>(rawText)

		const tracking = parsed.document?.tracking

		if (
			parsed.document?.csaf_version !== "2.0" ||
			typeof tracking?.id !== "string" ||
			typeof tracking.initial_release_date !== "string" ||
			typeof tracking.current_release_date !== "string"
		) {
			throw new Error(`${relPath} is missing required CSAF 2.0 tracking fields`)
		}

		const expectedName = cleanCSAFFileName(tracking.id)

		if (fileName !== expectedName) {
			throw new Error(`${relPath} filename must match tracking ID ${tracking.id} (${expectedName})`)
		}

		const initialMs = Date.parse(tracking.initial_release_date)
		const currentMs = Date.parse(tracking.current_release_date)

		if (!Number.isFinite(initialMs) || !Number.isFinite(currentMs)) {
			throw new TypeError(`${relPath} has an unparseable release timestamp`)
		}

		const expectedYear = String(new Date(initialMs).getUTCFullYear())

		if (folderYear !== expectedYear) {
			throw new Error(`${relPath} must live in year folder ${expectedYear}/`)
		}

		const sha256 = sha256Hex(rawText)
		const sha512 = sha512Hex(rawText)

		await writeLocalTextFile(`${sha256}  ${fileName}\n`, csafDir(folderYear, `${fileName}.sha256`))
		await writeLocalTextFile(`${sha512}  ${fileName}\n`, csafDir(folderYear, `${fileName}.sha512`))

		entries.push({
			relativePath: relPath,
			year: folderYear,
			fileName,
			currentReleaseDate: tracking.current_release_date,
			currentReleaseMs: currentMs,
			sha256,
			sha512,
		})

		const yearList = filesByYear.get(folderYear) ?? []

		yearList.push(fileName, `${fileName}.sha256`, `${fileName}.sha512`)

		if (isFileSync(csafDir(folderYear, `${fileName}.asc`).toString())) {
			yearList.push(`${fileName}.asc`)
		}

		filesByYear.set(folderYear, yearList)
	}

	const indexLines = entries.map((entry) => entry.relativePath).toSorted()

	await writeLocalTextFile(toLinesText(indexLines), csafDir("index.txt"))

	const changesLines = [...entries]
		.toSorted((left, right) => {
			if (left.currentReleaseMs !== right.currentReleaseMs) {
				return right.currentReleaseMs - left.currentReleaseMs
			}

			return left.relativePath.localeCompare(right.relativePath)
		})
		.map((entry) => `"${entry.relativePath}","${entry.currentReleaseDate}"`)

	await writeLocalTextFile(toLinesText(changesLines), csafDir("changes.csv"))

	const years = [...filesByYear.keys()].toSorted()

	for (const folderYear of years) {
		const listed = [...new Set(filesByYear.get(folderYear))].toSorted()

		await writeLocalTextFile(
			renderDirectoryListingHTML(`Mailwoman CSAF Advisories (${folderYear})`, listed),
			csafDir(folderYear, "index.html")
		)
	}

	const rootEntries = [...years.map((folderYear) => `${folderYear}/`), "changes.csv", "index.txt"]

	await writeLocalTextFile(renderDirectoryListingHTML("Mailwoman CSAF Advisories", rootEntries), csafDir("index.html"))

	let latestTimestamp: string | null = null

	for (const entry of entries) {
		if (!latestTimestamp || Date.parse(entry.currentReleaseDate) > Date.parse(latestTimestamp)) {
			latestTimestamp = entry.currentReleaseDate
		}
	}

	const providerMetadata = buildProviderMetadata({
		lastUpdated: latestTimestamp ?? releaseDate,
		...(options.listOnAggregators !== undefined ? { listOnAggregators: options.listOnAggregators } : {}),
	})

	const providerJSON = prettyJSON(providerMetadata)

	assertNoPrivateCSAFReferences(providerJSON, "provider-metadata.json")

	await writeLocalTextFile(providerJSON, providerMetadataPath)

	log(`[csaf] synced ${entries.length} advisory file(s) and ${relative(repoRoot, providerMetadataPath)}`)

	return {
		version,
		advisoryPath: createdAdvisoryPath,
		providerMetadataPath: providerMetadataPath.toString(),
		advisories: indexLines,
	}
}
