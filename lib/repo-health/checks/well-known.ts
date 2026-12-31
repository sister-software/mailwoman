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

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { isFileSync, tryStat } from "@mailwoman/core/fs/readers/stat"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { resolvePath } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"

const SECURITY_TXT_FILE = "docs/static/.well-known/security.txt"
const SECURITY_ASC_FILE = "docs/static/.well-known/security.asc"
const WKD_POLICY_FILE = "docs/static/.well-known/openpgpkey/policy"
const WKD_KEY_FILE = "docs/static/.well-known/openpgpkey/hu/t5s8ztdbon8yzntexy6oz5y48etqsnbb"
const DOCS_FUNDING_URLS_FILE = "docs/static/.well-known/funding-manifest-urls"
const ROOT_FUNDING_URLS_FILE = ".well-known/funding-manifest-urls"
const API_CATALOG_FILE = "docs/static/.well-known/api-catalog"
const TDMREP_FILE = "docs/static/.well-known/tdmrep.json"
const GPC_FILES = ["docs/static/.well-known/gpc.json", "packages/earth/public/.well-known/gpc.json"] as const

const MIN_EXPIRY_LEAD_DAYS = 30
const MAX_EXPIRY_HORIZON_DAYS = 400
const MS_PER_DAY = 86_400_000
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

const PRIVATE_CATALOG_HOSTS = ["license.mailwoman.post", "kb.mailwoman.post", "engine.internal"] as const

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

	for (const required of ["Contact", "Encryption", "Expires", "Canonical", "Policy"]) {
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

		return diagnostics
	},
}
