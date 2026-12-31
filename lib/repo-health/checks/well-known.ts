// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Validates the static `.well-known` compliance files published by Mailwoman.
 *
 * Enforces RFC 9116 `security.txt` renewal before expiry.
 * Checks parity between repository and web-origin `funding-manifest-urls`.
 *
 * Verifies GPC, TDMRep, and RFC 9727 `api-catalog` schemas and host boundaries.
 */

import { createHash, sha256Hex } from "@mailwoman/core/crypto/hash"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { isFileSync, tryStat } from "@mailwoman/core/fs/readers/stat"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { basename, dirname, resolvePath } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"

const SECURITY_TXT_FILE = "docs/static/.well-known/security.txt"
const SECURITY_ASC_FILE = "docs/static/.well-known/security.asc"
const WKD_POLICY_FILE = "docs/static/.well-known/openpgpkey/policy"
const WKD_KEY_FILE = "docs/static/.well-known/openpgpkey/hu/t5s8ztdbon8yzntexy6oz5y48etqsnbb"
const DOCS_FUNDING_URLS_FILE = "docs/static/.well-known/funding-manifest-urls"
const ROOT_FUNDING_URLS_FILE = ".well-known/funding-manifest-urls"
const API_CATALOG_FILE = "docs/static/.well-known/api-catalog"
const CSAF_PROVIDER_METADATA_FILE = "docs/static/.well-known/csaf/provider-metadata.json"
const CSAF_DIR = "docs/static/csaf"
const CSAF_INDEX_FILE = `${CSAF_DIR}/index.txt`
const CSAF_CHANGES_FILE = `${CSAF_DIR}/changes.csv`
const TDMREP_FILE = "docs/static/.well-known/tdmrep.json"
const GPC_FILES = ["docs/static/.well-known/gpc.json", "packages/earth/public/.well-known/gpc.json"] as const

const MIN_EXPIRY_LEAD_DAYS = 30
const MAX_EXPIRY_HORIZON_DAYS = 400
const MS_PER_DAY = 86_400_000
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const PGP_FINGERPRINT_PATTERN = /^[0-9a-fA-F]{40,}$/u

const PRIVATE_CATALOG_HOSTS = ["license.mailwoman.post", "kb.mailwoman.post", "engine.internal"] as const

const PRIVATE_CSAF_REFERENCES = [
	...PRIVATE_CATALOG_HOSTS,
	"mailwoman/www",
	"mailwoman/cloud",
	"mailwoman/enterprise",
	"mailwoman/evals",
	"mailwoman/internal",
] as const

function errorAt(file: string, message: string): Diagnostic {
	return {
		severity: DiagnosticSeverity.Error,
		message,
		file,
		line: null,
		details: null,
	}
}

async function readRequiredText(repoRoot: string, file: string, diagnostics: Diagnostic[]): Promise<string | null> {
	const fullPath = resolvePath(repoRoot, file)

	if (!isFileSync(fullPath)) {
		diagnostics.push(errorAt(file, `${file} is missing`))

		return null
	}

	return readLocalTextFile(fullPath)
}

function unwrapClearsignedBody(text: string): string {
	const lines = text.split(/\r?\n/u)

	if (lines[0]?.trim() !== "-----BEGIN PGP SIGNED MESSAGE-----") {
		return text
	}

	let index = 1

	// Skip PGP clearsign armor headers (such as `Hash: SHA256`) through the blank separator line.
	while (index < lines.length && lines[index]!.trim() !== "") {
		index++
	}

	index++

	const body: string[] = []

	for (; index < lines.length; index++) {
		const line = lines[index]!

		if (line.trim() === "-----BEGIN PGP SIGNATURE-----") break

		// RFC 4880 dash-escaping prefixes lines starting with `-` with `- `.
		body.push(line.startsWith("- ") ? line.slice(2) : line)
	}

	return body.join("\n")
}

function parseSecurityFields(text: string): Map<string, string[]> {
	const fields = new Map<string, string[]>()

	for (const rawLine of unwrapClearsignedBody(text).split(/\r?\n/u)) {
		const line = rawLine.trim()

		if (!line || line.startsWith("#")) continue

		const colon = line.indexOf(":")

		if (colon === -1) continue

		const key = line.slice(0, colon).trim()
		const value = line.slice(colon + 1).trim()
		const existing = fields.get(key)

		if (existing) {
			existing.push(value)
		} else {
			fields.set(key, [value])
		}
	}

	return fields
}

async function checkSecurityTxt(repoRoot: string, diagnostics: Diagnostic[]): Promise<void> {
	const text = await readRequiredText(repoRoot, SECURITY_TXT_FILE, diagnostics)

	if (text === null) return

	const fields = parseSecurityFields(text)

	for (const required of ["Contact", "Encryption", "Expires", "Canonical", "Policy", "CSAF"]) {
		if (!fields.get(required)?.length) {
			diagnostics.push(
				errorAt(SECURITY_TXT_FILE, `${SECURITY_TXT_FILE} is missing required RFC 9116 field \`${required}:\``)
			)
		}
	}

	const expiresValues = fields.get("Expires") ?? []

	if (expiresValues.length > 1) {
		diagnostics.push(errorAt(SECURITY_TXT_FILE, `${SECURITY_TXT_FILE} must declare exactly one \`Expires:\` field`))
	}

	const rawExpires = expiresValues[0]

	if (!rawExpires) return

	const expiresMs = Date.parse(rawExpires)

	if (!Number.isFinite(expiresMs)) {
		diagnostics.push(
			errorAt(SECURITY_TXT_FILE, `${SECURITY_TXT_FILE} has an unparseable \`Expires:\` timestamp (${rawExpires})`)
		)

		return
	}

	const remainingDays = (expiresMs - Date.now()) / MS_PER_DAY

	if (remainingDays < MIN_EXPIRY_LEAD_DAYS) {
		diagnostics.push(
			errorAt(
				SECURITY_TXT_FILE,
				`${SECURITY_TXT_FILE} expires in ${Math.floor(remainingDays)} day(s) (${rawExpires}); renew \`Expires:\` at least ${MIN_EXPIRY_LEAD_DAYS} days before expiry`
			)
		)
	} else if (remainingDays > MAX_EXPIRY_HORIZON_DAYS) {
		diagnostics.push(
			errorAt(
				SECURITY_TXT_FILE,
				`${SECURITY_TXT_FILE} \`Expires:\` (${rawExpires}) is more than ${MAX_EXPIRY_HORIZON_DAYS} days ahead; RFC 9116 recommends renewing within one year`
			)
		)
	}
}

async function checkFundingManifestURLs(repoRoot: string, diagnostics: Diagnostic[]): Promise<void> {
	const rootText = await readRequiredText(repoRoot, ROOT_FUNDING_URLS_FILE, diagnostics)
	const docsText = await readRequiredText(repoRoot, DOCS_FUNDING_URLS_FILE, diagnostics)

	if (rootText === null || docsText === null) return

	if (rootText.trim() !== docsText.trim()) {
		diagnostics.push(
			errorAt(DOCS_FUNDING_URLS_FILE, `${DOCS_FUNDING_URLS_FILE} differs from ${ROOT_FUNDING_URLS_FILE}`)
		)
	}
}

async function checkGPCFile(repoRoot: string, file: string, diagnostics: Diagnostic[]): Promise<void> {
	const text = await readRequiredText(repoRoot, file, diagnostics)

	if (text === null) return

	let parsed: unknown

	try {
		parsed = parseJSONStrict<unknown>(text)
	} catch {
		diagnostics.push(errorAt(file, `${file} is not valid JSON`))

		return
	}

	const record = parsed as { gpc?: unknown; lastUpdate?: unknown } | null

	if (!record || typeof record !== "object" || record.gpc !== true) {
		diagnostics.push(errorAt(file, `${file} must declare \`"gpc": true\``))
	}

	if (typeof record?.lastUpdate !== "string" || !ISO_DATE_PATTERN.test(record.lastUpdate)) {
		diagnostics.push(errorAt(file, `${file} must declare a \`YYYY-MM-DD\` \`lastUpdate\` string`))
	}
}

async function checkTDMRep(repoRoot: string, diagnostics: Diagnostic[]): Promise<void> {
	const text = await readRequiredText(repoRoot, TDMREP_FILE, diagnostics)

	if (text === null) return

	let parsed: unknown

	try {
		parsed = parseJSONStrict<unknown>(text)
	} catch {
		diagnostics.push(errorAt(TDMREP_FILE, `${TDMREP_FILE} is not valid JSON`))

		return
	}

	if (!Array.isArray(parsed) || !parsed.length) {
		diagnostics.push(errorAt(TDMREP_FILE, `${TDMREP_FILE} must be a non-empty JSON array of TDMRep rules`))

		return
	}

	for (const entry of parsed as Array<{ location?: unknown; "tdm-reservation"?: unknown }>) {
		if (
			!entry ||
			typeof entry !== "object" ||
			typeof entry.location !== "string" ||
			!entry.location.startsWith("/") ||
			(entry["tdm-reservation"] !== 0 && entry["tdm-reservation"] !== 1)
		) {
			diagnostics.push(
				errorAt(
					TDMREP_FILE,
					`${TDMREP_FILE} entries must declare a path \`location\` and \`tdm-reservation\` of 0 or 1`
				)
			)

			return
		}
	}
}

async function checkAPICatalog(repoRoot: string, diagnostics: Diagnostic[]): Promise<void> {
	const text = await readRequiredText(repoRoot, API_CATALOG_FILE, diagnostics)

	if (text === null) return

	let parsed: unknown

	try {
		parsed = parseJSONStrict<unknown>(text)
	} catch {
		diagnostics.push(errorAt(API_CATALOG_FILE, `${API_CATALOG_FILE} is not valid JSON`))

		return
	}

	const catalog = parsed as { linkset?: unknown } | null

	if (!catalog || typeof catalog !== "object" || !Array.isArray(catalog.linkset) || !catalog.linkset.length) {
		diagnostics.push(
			errorAt(API_CATALOG_FILE, `${API_CATALOG_FILE} must declare a non-empty RFC 9727 \`linkset\` array`)
		)

		return
	}

	for (const entry of catalog.linkset as Array<{ anchor?: unknown }>) {
		if (
			!entry ||
			typeof entry !== "object" ||
			typeof entry.anchor !== "string" ||
			!entry.anchor.startsWith("https://")
		) {
			diagnostics.push(
				errorAt(API_CATALOG_FILE, `${API_CATALOG_FILE} linkset entries must declare an \`https://\` \`anchor\``)
			)

			return
		}
	}

	for (const forbidden of PRIVATE_CATALOG_HOSTS) {
		if (text.includes(forbidden)) {
			diagnostics.push(errorAt(API_CATALOG_FILE, `${API_CATALOG_FILE} must not expose private host \`${forbidden}\``))
		}
	}
}

async function checkOpenPGPWKD(repoRoot: string, diagnostics: Diagnostic[]): Promise<void> {
	const ascText = await readRequiredText(repoRoot, SECURITY_ASC_FILE, diagnostics)

	if (ascText !== null && !ascText.includes("-----BEGIN PGP PUBLIC KEY BLOCK-----")) {
		diagnostics.push(
			errorAt(SECURITY_ASC_FILE, `${SECURITY_ASC_FILE} must contain an ASCII-armored OpenPGP public key block`)
		)
	}

	const policyStat = await tryStat(resolvePath(repoRoot, WKD_POLICY_FILE))

	if (!policyStat?.isFile()) {
		diagnostics.push(errorAt(WKD_POLICY_FILE, `${WKD_POLICY_FILE} is missing`))
	} else if (policyStat.size) {
		diagnostics.push(errorAt(WKD_POLICY_FILE, `${WKD_POLICY_FILE} must be a 0-byte WKD policy file`))
	}

	const wkdKeyStat = await tryStat(resolvePath(repoRoot, WKD_KEY_FILE))

	if (!wkdKeyStat?.isFile()) {
		diagnostics.push(errorAt(WKD_KEY_FILE, `${WKD_KEY_FILE} is missing`))
	} else if (!wkdKeyStat.size) {
		diagnostics.push(errorAt(WKD_KEY_FILE, `${WKD_KEY_FILE} must contain a non-empty binary OpenPGP public key`))
	}
}

function cleanCSAFFileName(id: string): string {
	return `${id
		.toLowerCase()
		.replace(/\.json$/u, "")
		.replaceAll(/[^+\-a-z0-9]+/gu, "_")}.json`
}

function sha512Hex(data: string): string {
	return createHash("sha512").update(data).digest("hex")
}

function stripCSVQuotes(value: string): string {
	const trimmed = value.trim()

	return trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2 ? trimmed.slice(1, -1) : trimmed
}

function checkNoPrivateCSAFReferences(file: string, content: string, diagnostics: Diagnostic[]): void {
	for (const forbidden of PRIVATE_CSAF_REFERENCES) {
		if (content.includes(forbidden)) {
			diagnostics.push(errorAt(file, `${file} must not expose private host or repository \`${forbidden}\``))
		}
	}
}

async function checkCSAFProviderMetadata(repoRoot: string, diagnostics: Diagnostic[]): Promise<void> {
	const text = await readRequiredText(repoRoot, CSAF_PROVIDER_METADATA_FILE, diagnostics)

	if (text === null) return

	checkNoPrivateCSAFReferences(CSAF_PROVIDER_METADATA_FILE, text, diagnostics)

	let parsed: unknown

	try {
		parsed = parseJSONStrict<unknown>(text)
	} catch {
		diagnostics.push(errorAt(CSAF_PROVIDER_METADATA_FILE, `${CSAF_PROVIDER_METADATA_FILE} is not valid JSON`))

		return
	}

	const metadata = parsed as {
		metadata_version?: unknown
		canonical_url?: unknown
		distributions?: unknown
		public_openpgp_keys?: unknown
		role?: unknown
	} | null

	if (!metadata || typeof metadata !== "object" || metadata.metadata_version !== "2.0") {
		diagnostics.push(
			errorAt(CSAF_PROVIDER_METADATA_FILE, `${CSAF_PROVIDER_METADATA_FILE} must declare \`"metadata_version": "2.0"\``)
		)
	}

	if (metadata?.canonical_url !== "https://mailwoman.post/.well-known/csaf/provider-metadata.json") {
		diagnostics.push(
			errorAt(
				CSAF_PROVIDER_METADATA_FILE,
				`${CSAF_PROVIDER_METADATA_FILE} must declare canonical_url https://mailwoman.post/.well-known/csaf/provider-metadata.json`
			)
		)
	}

	const distributions = Array.isArray(metadata?.distributions)
		? (metadata.distributions as Array<{ directory_url?: unknown }>)
		: []

	if (!distributions.some((entry) => entry?.directory_url === "https://mailwoman.post/csaf/")) {
		diagnostics.push(
			errorAt(
				CSAF_PROVIDER_METADATA_FILE,
				`${CSAF_PROVIDER_METADATA_FILE} must include directory_url https://mailwoman.post/csaf/`
			)
		)
	}

	const keys = Array.isArray(metadata?.public_openpgp_keys)
		? (metadata.public_openpgp_keys as Array<{ fingerprint?: unknown; url?: unknown }>)
		: []

	if (
		!keys.length ||
		!keys.every(
			(key) =>
				typeof key?.fingerprint === "string" &&
				PGP_FINGERPRINT_PATTERN.test(key.fingerprint) &&
				key.url === "https://mailwoman.post/.well-known/security.asc"
		)
	) {
		diagnostics.push(
			errorAt(
				CSAF_PROVIDER_METADATA_FILE,
				`${CSAF_PROVIDER_METADATA_FILE} must list an OpenPGP key fingerprint pointing at https://mailwoman.post/.well-known/security.asc`
			)
		)
	}
}

async function checkCSAFDirectory(repoRoot: string, diagnostics: Diagnostic[]): Promise<void> {
	const indexText = await readRequiredText(repoRoot, CSAF_INDEX_FILE, diagnostics)
	const changesText = await readRequiredText(repoRoot, CSAF_CHANGES_FILE, diagnostics)

	if (indexText === null || changesText === null) return

	const indexPaths = indexText
		.split(/\r?\n/u)
		.map((line) => line.trim())
		.filter((line) => line.length)

	if (!indexPaths.length) {
		diagnostics.push(errorAt(CSAF_INDEX_FILE, `${CSAF_INDEX_FILE} must list at least one CSAF advisory`))

		return
	}

	const changeTimestamps = new Map<string, string>()
	let previousMs: number | null = null

	for (const rawLine of changesText.split(/\r?\n/u)) {
		const line = rawLine.trim()

		if (!line) continue

		const comma = line.indexOf(",")

		if (comma === -1) {
			diagnostics.push(errorAt(CSAF_CHANGES_FILE, `${CSAF_CHANGES_FILE} contains a malformed row (${line})`))

			return
		}

		const relPath = stripCSVQuotes(line.slice(0, comma))
		const timestamp = stripCSVQuotes(line.slice(comma + 1))
		const parsedMs = Date.parse(timestamp)

		if (!Number.isFinite(parsedMs)) {
			diagnostics.push(errorAt(CSAF_CHANGES_FILE, `${CSAF_CHANGES_FILE} has an invalid timestamp (${timestamp})`))

			return
		}

		if (previousMs !== null && parsedMs > previousMs) {
			diagnostics.push(errorAt(CSAF_CHANGES_FILE, `${CSAF_CHANGES_FILE} must be sorted in descending timestamp order`))
		}

		previousMs = parsedMs
		changeTimestamps.set(relPath, timestamp)
	}

	const indexSet = new Set(indexPaths)

	if (indexSet.size !== changeTimestamps.size || !indexPaths.every((entry) => changeTimestamps.has(entry))) {
		diagnostics.push(
			errorAt(CSAF_CHANGES_FILE, `${CSAF_CHANGES_FILE} and ${CSAF_INDEX_FILE} must list the same advisory paths`)
		)
	}

	const listingCache = new Map<string, string | null>()

	for (const relPath of indexPaths) {
		const advisoryFile = `${CSAF_DIR}/${relPath}`
		const rawAdvisory = await readRequiredText(repoRoot, advisoryFile, diagnostics)

		if (rawAdvisory === null) continue

		checkNoPrivateCSAFReferences(advisoryFile, rawAdvisory, diagnostics)

		let parsed: unknown

		try {
			parsed = parseJSONStrict<unknown>(rawAdvisory)
		} catch {
			diagnostics.push(errorAt(advisoryFile, `${advisoryFile} is not valid JSON`))

			continue
		}

		const doc = (
			parsed as {
				document?: {
					csaf_version?: unknown
					tracking?: {
						id?: unknown
						initial_release_date?: unknown
						current_release_date?: unknown
					}
				}
			} | null
		)?.document

		const tracking = doc?.tracking
		const fileName = basename(advisoryFile)
		const folderYear = basename(dirname(advisoryFile))

		if (
			doc?.csaf_version !== "2.0" ||
			typeof tracking?.id !== "string" ||
			typeof tracking.initial_release_date !== "string" ||
			typeof tracking.current_release_date !== "string"
		) {
			diagnostics.push(errorAt(advisoryFile, `${advisoryFile} is missing required CSAF 2.0 tracking fields`))

			continue
		}

		if (cleanCSAFFileName(tracking.id) !== fileName) {
			diagnostics.push(errorAt(advisoryFile, `${advisoryFile} filename does not match tracking ID ${tracking.id}`))
		}

		const initialMs = Date.parse(tracking.initial_release_date)

		if (!Number.isFinite(initialMs) || String(new Date(initialMs).getUTCFullYear()) !== folderYear) {
			diagnostics.push(errorAt(advisoryFile, `${advisoryFile} year directory does not match initial_release_date`))
		}

		const recordedTimestamp = changeTimestamps.get(relPath)

		if (recordedTimestamp && recordedTimestamp !== tracking.current_release_date) {
			diagnostics.push(
				errorAt(
					advisoryFile,
					`${advisoryFile} current_release_date (${tracking.current_release_date}) differs from ${CSAF_CHANGES_FILE} (${recordedTimestamp})`
				)
			)
		}

		const sha256File = `${advisoryFile}.sha256`
		const sha256Text = await readRequiredText(repoRoot, sha256File, diagnostics)

		if (sha256Text !== null && sha256Text.trim().split(/\s+/u)[0]?.toLowerCase() !== sha256Hex(rawAdvisory)) {
			diagnostics.push(errorAt(sha256File, `${sha256File} digest does not match ${advisoryFile}`))
		}

		const sha512File = `${advisoryFile}.sha512`
		const sha512Text = await readRequiredText(repoRoot, sha512File, diagnostics)

		if (sha512Text !== null && sha512Text.trim().split(/\s+/u)[0]?.toLowerCase() !== sha512Hex(rawAdvisory)) {
			diagnostics.push(errorAt(sha512File, `${sha512File} digest does not match ${advisoryFile}`))
		}

		const ascFile = `${advisoryFile}.asc`
		const ascText = await readRequiredText(repoRoot, ascFile, diagnostics)

		if (ascText !== null && !ascText.includes("-----BEGIN PGP SIGNATURE-----")) {
			diagnostics.push(errorAt(ascFile, `${ascFile} must contain an ASCII-armored OpenPGP detached signature`))
		}

		const listingFile = `${CSAF_DIR}/${folderYear}/index.html`

		if (!listingCache.has(listingFile)) {
			listingCache.set(listingFile, await readRequiredText(repoRoot, listingFile, diagnostics))
		}

		const listingHTML = listingCache.get(listingFile)

		if (listingHTML !== null && listingHTML !== undefined && !listingHTML.includes(`href="${fileName}"`)) {
			diagnostics.push(errorAt(listingFile, `${listingFile} must link to ${fileName}`))
		}
	}
}

/**
 * The `well-known` check: verifies committed `.well-known` compliance files and `security.txt` expiry.
 */
export const wellKnownCheck: RepoCheck = {
	id: "well-known",
	description: "Committed `.well-known` compliance files are valid, consistent, and unexpired.",
	async run(context) {
		const diagnostics: Diagnostic[] = []

		await checkSecurityTxt(context.repoRoot, diagnostics)
		await checkOpenPGPWKD(context.repoRoot, diagnostics)
		await checkFundingManifestURLs(context.repoRoot, diagnostics)

		for (const file of GPC_FILES) {
			await checkGPCFile(context.repoRoot, file, diagnostics)
		}

		await checkTDMRep(context.repoRoot, diagnostics)
		await checkAPICatalog(context.repoRoot, diagnostics)
		await checkCSAFProviderMetadata(context.repoRoot, diagnostics)
		await checkCSAFDirectory(context.repoRoot, diagnostics)

		return diagnostics
	},
}
