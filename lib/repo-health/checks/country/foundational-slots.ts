// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Reports single-country foundational slots in runtime and Worker packages.
 *
 *   Runtime geocoding, autocomplete, browser, and Worker code must discover national
 *   street tables, address layers, interpolation tables, postcodes, FSTs, and overlays
 *   from manifests and `LayerCatalog` rather than hardcoding one country or publisher.
 *
 *   Three shapes are flagged inside runtime and Worker packages:
 *   - `artifact-key`: country- or publisher-specific artifact keys, URLs, or filenames
 *     (`streets/gb-`, `street/us/`, `os-open-roads`, `coastal-england`, `zoning-ireland`,
 *     `postcode-gb.bin`, `fst-en-US-slim.bin`).
 *   - `single-country-slot`: single-country service tokens (`createToken("ban")`), option
 *     properties or declarations (`preferGB*`, `usInterpolation*`, `usStateFile*`), and
 *     national publisher wire unions or literals (`"os-open-roads"`, `"tiger_range"`).
 *   - `static-country-map`: 1–2 country static layer-discovery maps or lists
 *     (`ADDRESS_LAYER_VERSIONS = { US }`, `NATIONAL_REGISTER_COUNTRIES = ["au"]`, `{ gb: ... }`).
 *
 *   Legacy P2 sites tracked by #3842 sit in {@link FOUNDATIONAL_SLOT_BASELINE}.
 *   Any new violation fails CI immediately.
 *   When a legacy site is removed, a warning reports that the baseline can shrink.
 */

import { hasCountry, worldCountries } from "@mailwoman/codex/country/sets"
import { relative } from "path-ts"
import ts from "typescript"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"
import { collectionLiteral } from "#repo-health/checks/country/branches"
import { parseContextSource } from "#repo-health/context"
import { trackedSourcePaths } from "#repo-health/tracked-sources"

/**
 * Runtime and Worker source roots guarded against single-country foundational slots.
 */
const RUNTIME_FOUNDATIONAL_ROOTS: readonly string[] = [
	"packages/gazetteer-worker/lib/",
	"packages/engine-worker/lib/",
	"packages/api-worker/lib/",
	"packages/api/lib/",
	"packages/earth/lib/",
	"packages/mailwoman/lib/geocode/",
	"packages/mailwoman/lib/services/",
	"packages/mailwoman/lib/browser-runtime/",
	"packages/resolver/lib/",
	"packages/resolver-wof-wasm/lib/",
	"packages/ogc/lib/",
	"packages/nominatim/lib/",
	"packages/photon/lib/",
]

/**
 * Classification of one single-country foundational slot finding.
 */
type FoundationalSlotKind = "artifact-key" | "single-country-slot" | "static-country-map"

/**
 * One detected single-country foundational slot in a runtime or Worker source file.
 */
interface FoundationalSlotFinding {
	file: string
	line: number
	kind: FoundationalSlotKind
	symbol: string
	detail: string
}

/**
 * One tracked legacy P2 violation admitted until its tracking issue removes it.
 */
interface FoundationalSlotBaselineEntry {
	file: string
	kind: FoundationalSlotKind
	symbol: string
	issue: string
}

/**
 * Legacy P2 foundational slots tracked for removal in #3842.
 *
 * Do not add new entries here.
 * Remove entries as #3842 burns down each legacy site.
 */
const FOUNDATIONAL_SLOT_BASELINE: readonly FoundationalSlotBaselineEntry[] = [
	{
		file: "packages/earth/lib/runtime/street-lookups.ts",
		kind: "single-country-slot",
		symbol: "usInterpolationSlug",
		issue: "#3842",
	},
	{
		file: "packages/engine-worker/lib/release-pipeline.ts",
		kind: "single-country-slot",
		symbol: "preferGBSectorPostcodes",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/load-assets.ts",
		kind: "single-country-slot",
		symbol: "preferGBSectorPostcodes",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/manifest.ts",
		kind: "artifact-key",
		symbol: "postcode-us.bin",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/manifest.ts",
		kind: "artifact-key",
		symbol: "postcode-de.bin",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/manifest.ts",
		kind: "artifact-key",
		symbol: "postcode-fr.bin",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/resources.ts",
		kind: "artifact-key",
		symbol: "street/us/${...}/${...}/${...}.db",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/resources.ts",
		kind: "single-country-slot",
		symbol: "US_INTERPOLATION_EXTRACT_VERSION",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/resources.ts",
		kind: "static-country-map",
		symbol: "ADDRESS_LAYER_VERSIONS",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/resources.ts",
		kind: "single-country-slot",
		symbol: "preferGBSectorPostcodes",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/resources.ts",
		kind: "artifact-key",
		symbol: "postcode-gb.bin",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/resources.ts",
		kind: "artifact-key",
		symbol: "postcode-gb-sectors.bin",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/resources.ts",
		kind: "artifact-key",
		symbol: "fst-en-US-slim.bin",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/browser-runtime/resources.ts",
		kind: "artifact-key",
		symbol: "fst-en-US.bin",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/geocode/layers/paths.ts",
		kind: "artifact-key",
		symbol: "coastal-england.db",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/geocode/layers/paths.ts",
		kind: "artifact-key",
		symbol: "zoning-ireland.db",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/geocode/layers/registers.ts",
		kind: "static-country-map",
		symbol: "NATIONAL_REGISTER_COUNTRIES",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/geocode/layers/registers.ts",
		kind: "static-country-map",
		symbol: "REGISTER_SOURCE_LOCATIONS",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/geocode/layers/us/state-files.ts",
		kind: "single-country-slot",
		symbol: "usStateFileSources",
		issue: "#3842",
	},
	{
		file: "packages/mailwoman/lib/services/entry/node.ts",
		kind: "single-country-slot",
		symbol: "BANLayerService",
		issue: "#3842",
	},
	{
		file: "packages/resolver-wof-wasm/lib/httpvfs/street.ts",
		kind: "single-country-slot",
		symbol: "tiger_range",
		issue: "#3842",
	},
]

const ARTIFACT_KEY_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
	{
		pattern: /(?:^|\/|\})streets\/[a-z]{2}-/u,
		reason: "hardcodes a country-specific street table key under `streets/`",
	},
	{
		pattern: /(?:^|\/|\})street\/[a-z]{2}\//u,
		reason: "hardcodes a country-specific street/interpolation path under `street/<cc>/`",
	},
	{
		pattern: /(?:^|\/|:|\})os-open-roads(?:\b|-|\/|\.)/iu,
		reason: "hardcodes publisher `os-open-roads` in a runtime artifact key or literal",
	},
	{
		pattern: /(?:^|\/|\})coastal-england(?:\.db)?\b/iu,
		reason: "hardcodes jurisdiction-specific overlay filename `coastal-england`",
	},
	{
		pattern: /(?:^|\/|\})zoning-ireland(?:\.db)?\b/iu,
		reason: "hardcodes jurisdiction-specific overlay filename `zoning-ireland`",
	},
	{
		pattern: /(?:^|\/|\})postcode-[a-z]{2}(?:-[a-z0-9-]+)?\.bin\b/iu,
		reason: "hardcodes a country-specific postcode binary filename",
	},
	{
		pattern: /(?:^|\/|\})fst-[a-z]{2,3}-[A-Z]{2}(?:-[a-z0-9-]+)?\.bin\b/u,
		reason: "hardcodes a single-locale FST binary filename",
	},
	{
		pattern: /(?:^|\/|\})(?:address-points|interpolation)-[a-z]{2}-/iu,
		reason: "hardcodes a country-specific address-point or interpolation filename",
	},
]

const SINGLE_COUNTRY_PUBLISHER_TOKENS = new Set([
	"ban",
	"os-open-roads",
	"ordnance-survey",
	"tiger",
	"gnaf",
	"linz",
	"bag",
	"bano",
])

const SINGLE_COUNTRY_WIRE_LITERALS = new Set([
	"os-open-roads",
	"os-open-roads:gb",
	"tiger_range",
	"tiger:us",
	"ordnance-survey",
	"geoscape",
	"ign-ban",
])

const PREFER_COUNTRY_OPTION = /^prefer([A-Z]{2})[A-Z]/u

const COUNTRY_PREFIXED_SLOT =
	/^([a-z]{2})(?:Interpolation|StateFile|StreetTable|AddressLayer|OpenRoads|SectorPostcode)/u

const UPPER_COUNTRY_PREFIXED_SLOT =
	/^([A-Z]{2})_(?:INTERPOLATION|STATE_FILE|STREET_TABLE|ADDRESS_LAYER|OPEN_ROADS|SECTOR_POSTCODE)/u

const STATIC_LAYER_MAP_NAME =
	/(?:LAYER|VERSION|FILE|REGISTER|STREET|ADDRESS|CATALOG|MANIFEST|ENDPOINT|BUNDLE|COUNTRY|COUNTRIES)/iu

const TWO_LETTER_CODE = /^[A-Za-z]{2}$/u
const EXCLUDED_SOURCE = /\/test\/|\.test\.tsx?$|\.generated\.tsx?$/u

let knownCountries: ReturnType<typeof worldCountries> | null = null

function isKnownCountryCode(code: string): boolean {
	if (!TWO_LETTER_CODE.test(code)) return false

	knownCountries ??= worldCountries()

	return hasCountry(knownCountries, code.toUpperCase())
}

/**
 * Returns whether a repository-relative path sits inside the runtime/Worker guardrail scope.
 */
function isRuntimeFoundationalFile(file: string): boolean {
	if (!/\.tsx?$/u.test(file) || EXCLUDED_SOURCE.test(file)) return false

	return RUNTIME_FOUNDATIONAL_ROOTS.some((root) => file.startsWith(root))
}

function unwrapExpression(node: ts.Expression): ts.Expression {
	let current = node

	while (
		ts.isAsExpression(current) ||
		ts.isSatisfiesExpression(current) ||
		ts.isParenthesizedExpression(current) ||
		ts.isNonNullExpression(current)
	) {
		current = current.expression
	}

	return current
}

function isModuleSpecifier(node: ts.Node): boolean {
	const parent = node.parent

	if (!parent) return false

	if ((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node) {
		return true
	}

	return (
		ts.isCallExpression(parent) &&
		parent.expression.kind === ts.SyntaxKind.ImportKeyword &&
		parent.arguments[0] === node
	)
}

function templatePatternText(node: ts.TemplateExpression): string {
	let text = node.head.text

	for (const span of node.templateSpans) {
		text += "${...}" + span.literal.text
	}

	return text
}

function normalizeArtifactSymbol(text: string): string {
	const cleaned = text.replace(/^\$\{\.\.\.\}/u, "").trim()

	return cleaned || text.trim()
}

function singleCountrySlotNameReason(name: string): string | null {
	const preferMatch = PREFER_COUNTRY_OPTION.exec(name)

	if (preferMatch && isKnownCountryCode(preferMatch[1]!)) {
		return `single-country option/binding \`${name}\` targets country ${preferMatch[1]}`
	}

	const lowerMatch = COUNTRY_PREFIXED_SLOT.exec(name)

	if (lowerMatch && isKnownCountryCode(lowerMatch[1]!)) {
		return `single-country foundational symbol \`${name}\` targets country ${lowerMatch[1]!.toUpperCase()}`
	}

	const upperMatch = UPPER_COUNTRY_PREFIXED_SLOT.exec(name)

	if (upperMatch && isKnownCountryCode(upperMatch[1]!)) {
		return `single-country foundational constant \`${name}\` targets country ${upperMatch[1]}`
	}

	return null
}

function declaredBindingName(node: ts.Node): string | null {
	if (
		(ts.isVariableDeclaration(node) ||
			ts.isFunctionDeclaration(node) ||
			ts.isPropertySignature(node) ||
			ts.isPropertyDeclaration(node) ||
			ts.isPropertyAssignment(node) ||
			ts.isShorthandPropertyAssignment(node)) &&
		node.name &&
		(ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
	) {
		return node.name.text
	}

	return null
}

function isStaticOneOrTwoCountryMap(initializer: ts.Expression): string[] | null {
	const inner = unwrapExpression(initializer)

	if (ts.isObjectLiteralExpression(inner)) {
		if (!inner.properties.length || inner.properties.length > 2) return null

		const codes: string[] = []

		for (const prop of inner.properties) {
			if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) return null

			const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null

			if (!key || !isKnownCountryCode(key)) return null

			codes.push(key.toUpperCase())
		}

		return codes
	}

	const array = collectionLiteral(inner)

	if (!array || !array.elements.length || array.elements.length > 2) return null

	const codes: string[] = []

	for (const element of array.elements) {
		if (!ts.isStringLiteralLike(element) || !isKnownCountryCode(element.text)) return null

		codes.push(element.text.toUpperCase())
	}

	return codes
}

/**
 * Scans parsed TypeScript source files for single-country foundational slots.
 */
function findFoundationalSlots(
	files: ReadonlyArray<{ file: string; source: ts.SourceFile }>
): FoundationalSlotFinding[] {
	const found: FoundationalSlotFinding[] = []

	for (const { file, source } of files) {
		if (!isRuntimeFoundationalFile(file)) continue

		const reportedKeys = new Set<string>()

		const report = (node: ts.Node, kind: FoundationalSlotKind, symbol: string, detail: string): void => {
			const dedupeKey = `${kind}:${symbol}`

			if (reportedKeys.has(dedupeKey)) return
			reportedKeys.add(dedupeKey)

			found.push({
				file,
				line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
				kind,
				symbol,
				detail,
			})
		}

		const visit = (node: ts.Node): void => {
			// 1. Country- or publisher-specific artifact keys, URLs, and filenames.
			if (ts.isStringLiteralLike(node) && !isModuleSpecifier(node) && !ts.isLiteralTypeNode(node.parent)) {
				const text = node.text

				for (const { pattern, reason } of ARTIFACT_KEY_PATTERNS) {
					if (pattern.test(text)) {
						report(node, "artifact-key", normalizeArtifactSymbol(text), `${reason}: \`${text}\``)

						break
					}
				}
			} else if (ts.isTemplateExpression(node)) {
				const text = templatePatternText(node)

				for (const { pattern, reason } of ARTIFACT_KEY_PATTERNS) {
					if (pattern.test(text)) {
						report(node, "artifact-key", normalizeArtifactSymbol(text), `${reason}: \`${text}\``)

						break
					}
				}
			}

			// 2. Single-country service tokens (`createToken("ban")`, etc.).
			if (
				ts.isVariableDeclaration(node) &&
				ts.isIdentifier(node.name) &&
				node.initializer &&
				ts.isCallExpression(unwrapExpression(node.initializer))
			) {
				const call = unwrapExpression(node.initializer) as ts.CallExpression

				if (
					ts.isIdentifier(call.expression) &&
					call.expression.text === "createToken" &&
					call.arguments[0] &&
					ts.isStringLiteralLike(call.arguments[0]) &&
					SINGLE_COUNTRY_PUBLISHER_TOKENS.has(call.arguments[0].text.toLowerCase())
				) {
					report(
						node,
						"single-country-slot",
						node.name.text,
						`service token \`${node.name.text}\` hardcodes national publisher token \`${call.arguments[0].text}\``
					)
				}
			}

			// 3. Single-country option properties, functions, and bindings (`preferGB*`, `usInterpolation*`).
			const bindingName = declaredBindingName(node)

			if (bindingName) {
				const reason = singleCountrySlotNameReason(bindingName)

				if (reason) {
					report(node, "single-country-slot", bindingName, reason)
				}

				const initializer = (node as { initializer?: ts.Expression }).initializer

				if (initializer && STATIC_LAYER_MAP_NAME.test(bindingName)) {
					const codes = isStaticOneOrTwoCountryMap(initializer)

					if (codes) {
						report(
							node,
							"static-country-map",
							bindingName,
							`static ${codes.length}-country discovery map \`${bindingName}\` hardcodes [${codes.join(", ")}] instead of manifest discovery`
						)
					}
				}
			}

			// 4. National publisher wire literals in types (such as `"os-open-roads"` or `"tiger_range"`).
			if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) {
				const value = node.literal.text

				if (SINGLE_COUNTRY_WIRE_LITERALS.has(value)) {
					report(
						node,
						"single-country-slot",
						value,
						`publisher-specific wire type literal \`${value}\` couples the runtime contract to one national publisher`
					)
				}
			}

			node.forEachChild(visit)
		}

		source.forEachChild(visit)
	}

	return found
}

function baselineKey(entry: Pick<FoundationalSlotBaselineEntry, "file" | "kind" | "symbol">): string {
	return `${entry.file}|${entry.kind}|${entry.symbol}`
}

/**
 * Evaluates findings against a tracked baseline allowlist.
 *
 * Unbaselined findings return `Error` diagnostics.
 * Resolved baseline entries return `Warning` diagnostics so legacy debt burns down monotonically.
 */
function evaluateFoundationalSlots(
	findings: readonly FoundationalSlotFinding[],
	baseline: readonly FoundationalSlotBaselineEntry[] = FOUNDATIONAL_SLOT_BASELINE
): Diagnostic[] {
	const baselineByKey = new Map(baseline.map((entry) => [baselineKey(entry), entry]))
	const matchedKeys = new Set<string>()
	const diagnostics: Diagnostic[] = []

	for (const finding of findings) {
		const key = baselineKey(finding)

		if (baselineByKey.has(key)) {
			matchedKeys.add(key)

			continue
		}

		diagnostics.push({
			severity: DiagnosticSeverity.Error,
			message:
				`Single-country foundational slot (${finding.kind}): ${finding.detail}. ` +
				"Discover national artifacts from country manifests or `LayerCatalog` instead of adding country- or publisher-specific runtime slots.",
			file: finding.file,
			line: finding.line,
			details: null,
		})
	}

	for (const entry of baseline) {
		if (matchedKeys.has(baselineKey(entry))) continue

		diagnostics.push({
			severity: DiagnosticSeverity.Warning,
			message:
				`Legacy foundational slot baseline entry (${entry.kind}: \`${entry.symbol}\`, tracked in ${entry.issue}) ` +
				"is no longer present — remove it from `FOUNDATIONAL_SLOT_BASELINE` in `lib/repo-health/checks/country/foundational-slots.ts`.",
			file: entry.file,
			line: null,
			details: null,
		})
	}

	return diagnostics
}

/**
 * The `no-single-country-foundational-slot` check.
 *
 * Blocks new country- or publisher-specific foundational slots in runtime and Worker packages
 * while tracking remaining P2 legacy sites in {@link FOUNDATIONAL_SLOT_BASELINE}.
 */
export const noSingleCountryFoundationalSlotCheck: RepoCheck = {
	id: "no-single-country-foundational-slot",
	description:
		"Runtime and Worker packages discover national artifacts through manifests and LayerCatalog rather than single-country foundational slots.",
	async run(context) {
		const paths = (await trackedSourcePaths(context, { existingOnly: true })).filter((path) =>
			isRuntimeFoundationalFile(relative(context.repoRoot, path))
		)

		const files: Array<{ file: string; source: ts.SourceFile }> = []

		for (const path of paths) {
			files.push({
				file: relative(context.repoRoot, path),
				source: await parseContextSource(context, path, { setParentNodes: true }),
			})
		}

		return evaluateFoundationalSlots(findFoundationalSlots(files))
	},
}
