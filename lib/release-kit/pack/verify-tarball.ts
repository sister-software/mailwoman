// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { isPresent } from "@mailwoman/core/values/objects"
import {
	isPermissiveLicenseExpression,
	mayTierDependOn,
	PermissivenessTier,
	tierForLicenseExpression,
	WORKSPACE_LICENSE_OVERRIDES,
	workspaceRequiresNoticeFile,
} from "@mailwoman/license/workspace-policy"
import { spawnProcessSync } from "@mailwoman/platform-node/scripting/process"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import type { PathBuilderLike } from "path-ts"
import { TextSpliterator } from "spliterator"

import { collectExportTargets } from "#release-kit/pack/publish/exports"

const GLOB_PATTERN = /[*?[\]{}]/

/**
 * File extensions that hold data rows rather than code: OpenStreetMap extracts
 * and change files, the SQLite and GeoPackage databases the layer builders write,
 * and the GeoJSON, Parquet, JSONL and CSV interchange formats.
 */
const DATA_FILE_EXTENSIONS = [
	".pbf",
	".osm",
	".o5m",
	".osc",
	".db",
	".sqlite",
	".sqlite3",
	".gpkg",
	".geojson",
	".geojsonl",
	".parquet",
	".jsonl",
	".csv",
] as const

interface TarballContents {
	manifest: {
		name?: string
		license?: string
		files?: unknown
		exports?: unknown
		imports?: unknown
		bin?: unknown
		dependencies?: Record<string, unknown>
		peerDependencies?: Record<string, unknown>
		optionalDependencies?: Record<string, unknown>
		/**
		 * Repository-specific package metadata.
		 *
		 * `codeOnly: true` declares that the package distributes code and no data rows.
		 * A package whose builders produce databases under a share-alike license declares it,
		 * so the data it builds, and that data's license, stay with the operator who builds it.
		 * The tarball holds only code.
		 */
		mailwoman?: { codeOnly?: boolean }
	}

	shipped: Set<string>
}

/**
 * Returns the shipped entries whose extension marks them as data rows.
 */
export function collectDataFileEntries(shipped: Iterable<string>): string[] {
	return [...shipped].filter((entry) =>
		DATA_FILE_EXTENSIONS.some((extension) => entry.toLowerCase().endsWith(extension))
	)
}

function normalizeEntry(entry: string): string {
	const trimmed = entry.replace(/\/+$/, "")

	if (trimmed.startsWith("./")) return trimmed

	return `./${trimmed.replace(/^\/+/, "")}`
}

function isShipped(entry: string, shipped: Set<string>): boolean {
	if (shipped.has(entry)) return true

	const prefix = `${entry}/`

	for (const path of shipped) {
		if (path.startsWith(prefix)) return true
	}

	return false
}

/**
 * Returns a manifest's literal `files` entries, dropping globs and `!` negations, the predicate the
 * Hugging Face weights fetch plan also uses so it materializes exactly the entries this audit requires.
 */
export function literalFilesEntries(files: unknown): string[] {
	if (!Array.isArray(files)) return []

	return files
		.filter((entry): entry is string => typeof entry === "string")
		.filter((entry) => !entry.startsWith("!") && !GLOB_PATTERN.test(entry))
}

/**
 * Returns the literal `files` entries that the tarball doesn't contain.
 */
export function collectMissingFileEntries(files: unknown, shipped: Set<string>): string[] {
	return literalFilesEntries(files).filter((entry) => !isShipped(normalizeEntry(entry), shipped))
}

/**
 * Returns every `*` pattern target in an exports or imports map.
 */
function collectPatternTargets(map: unknown): string[] {
	if (typeof map === "string") return map.includes("*") ? [map] : []

	if (!map || typeof map !== "object") return []

	return Object.values(map).flatMap(collectPatternTargets)
}

/**
 * Reports whether at least one shipped path matches a single-`*` pattern target.
 *
 * Node substitutes the `*` with any string, including one that contains `/`.
 */
function isPatternShipped(target: string, shipped: Set<string>): boolean {
	const [prefix, suffix] = normalizeEntry(target).split("*") as [string, string]

	for (const path of shipped) {
		if (path.length > prefix.length + suffix.length && path.startsWith(prefix) && path.endsWith(suffix)) return true
	}

	return false
}

/**
 * Returns the `exports` targets that the tarball doesn't contain.
 *
 * A concrete target must be shipped, and a `*` pattern target must match at least one shipped file.
 */
export function collectMissingExportTargets(exports: unknown, shipped: Set<string>): string[] {
	return [
		...collectExportTargets(exports ?? {}).filter((target) => !isShipped(normalizeEntry(target), shipped)),
		...collectPatternTargets(exports).filter((target) => !isPatternShipped(target, shipped)),
	]
}

/**
 * Returns the package-import targets that the tarball doesn't contain, under the same rules as exports.
 */
export function collectMissingImportTargets(imports: unknown, shipped: Set<string>): string[] {
	return [
		...collectExportTargets(imports ?? {}).filter((target) => !isShipped(normalizeEntry(target), shipped)),
		...collectPatternTargets(imports).filter((target) => !isPatternShipped(target, shipped)),
	]
}

function collectBinTargets(bin: unknown): string[] {
	if (typeof bin === "string") return [bin]

	if (!bin || typeof bin !== "object") return []

	return Object.values(bin as Record<string, unknown>).filter((target): target is string => typeof target === "string")
}

/**
 * Returns the `bin` targets the tarball doesn't contain.
 *
 * Since no other check reconciles `bin` with `files`, an unbuilt target would otherwise
 * publish without error and fail only when a user runs it.
 */
export function collectMissingBinTargets(bin: unknown, shipped: Set<string>): string[] {
	return collectBinTargets(bin).filter((target) => !isShipped(normalizeEntry(target), shipped))
}

const PLAIN_LICENSE_TARBALL_ENTRY = "./LICENSE"
const NOTICE_TARBALL_ENTRY = "./NOTICE"
const FORBIDDEN_PERMISSIVE_DEPENDENCY_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"] as const

const SHIPPED_CODE_ENTRY_PATTERN = /^\.\/(?:out\/.*\.(?:js|d\.ts)|(?:lib|cli)\/.*\.tsx?)$/u

const MAILWOMAN_IMPORT_SPECIFIER_PATTERN =
	/(?:\b(?:from|import)\s+|\b(?:import|require)\s*\(\s*)["']((?:@mailwoman\/[^"'/]+|mailwoman)(?:\/[^"']*)?)["']/gu

function workspaceDirToPackageName(workspaceDir: string): string {
	const normalized = workspaceDir.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "")

	if (normalized === "packages/mailwoman") return "mailwoman"

	if (normalized === "packages/create-mailwoman") return "create-mailwoman"

	if (normalized.startsWith("packages/")) return `@mailwoman/${normalized.slice("packages/".length)}`

	return normalized
}

function packageNameToWorkspaceDir(packageName: string): string {
	if (packageName === "mailwoman") return "packages/mailwoman"

	if (packageName === "create-mailwoman") return "packages/create-mailwoman"

	if (packageName.startsWith("@mailwoman/")) return `packages/${packageName.slice("@mailwoman/".length)}`

	return packageName
}

function defaultPackageTiers(): ReadonlyMap<string, PermissivenessTier> {
	const tiers = new Map<string, PermissivenessTier>()

	for (const [workspaceDir, expression] of Object.entries(WORKSPACE_LICENSE_OVERRIDES)) {
		const tier = tierForLicenseExpression(expression)

		if (tier) {
			tiers.set(workspaceDirToPackageName(workspaceDir), tier)
		}
	}

	return tiers
}

function resolveConsumerTier(license: string | undefined): PermissivenessTier | null {
	if (!license || !isPermissiveLicenseExpression(license)) return null

	return tierForLicenseExpression(license)
}

function isAllowedDependency(
	consumerTier: PermissivenessTier,
	packageRoot: string,
	allowedOrTiers: ReadonlySet<string> | ReadonlyMap<string, PermissivenessTier>
): boolean {
	if ("get" in allowedOrTiers) {
		const dependencyTier = allowedOrTiers.get(packageRoot) ?? PermissivenessTier.DualCore

		return mayTierDependOn(consumerTier, dependencyTier)
	}

	return allowedOrTiers.has(packageRoot)
}

function packageRootFromSpecifier(specifier: string): string | null {
	if (specifier === "mailwoman" || specifier.startsWith("mailwoman/")) return "mailwoman"

	if (specifier.startsWith("@mailwoman/")) {
		const parts = specifier.split("/")

		return parts.length >= 2 ? `@mailwoman/${parts[1]}` : null
	}

	return null
}

/**
 * Returns license-file problems for a published permissive (`Apache-2.0` or `MIT`) tarball.
 *
 * Permissive packages must ship a matching plain `LICENSE` file.
 * They must not pack `COMMERCIAL-LICENSE.md` or AGPL text.
 *
 * @public
 */
export function collectPermissiveLicenseProblems(
	license: string | undefined,
	shipped: Set<string>,
	licenseFileText?: string | null,
	packageName?: string
): string[] {
	if (!license || !isPermissiveLicenseExpression(license)) return []

	const problems: string[] = []

	for (const entry of shipped) {
		if (/^\.\/commercial-license(?:\..+)?$/i.test(entry)) {
			problems.push(`packs ${entry} while package.json declares permissive license "${license}"`)
		}
	}

	if (
		packageName &&
		workspaceRequiresNoticeFile(packageNameToWorkspaceDir(packageName)) &&
		!shipped.has(NOTICE_TARBALL_ENTRY)
	) {
		problems.push(`declares "${license}" with bundled attributed data without packing NOTICE in the tarball`)
	}

	if (!shipped.has(PLAIN_LICENSE_TARBALL_ENTRY)) {
		problems.push(`declares permissive license "${license}" without packing plain LICENSE in the tarball`)

		return problems
	}

	if (licenseFileText == null) return problems

	if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(licenseFileText)) {
		problems.push(`packs AGPL text in ${PLAIN_LICENSE_TARBALL_ENTRY} while package.json declares "${license}"`)
	} else if (
		license === "Apache-2.0" &&
		!(/Apache License/i.test(licenseFileText) && /Version 2\.0/i.test(licenseFileText))
	) {
		problems.push(`${PLAIN_LICENSE_TARBALL_ENTRY} does not match Apache-2.0 license text`)
	} else if (
		license === "MIT" &&
		!(/MIT License/i.test(licenseFileText) && /Permission is hereby granted, free of charge/i.test(licenseFileText))
	) {
		problems.push(`${PLAIN_LICENSE_TARBALL_ENTRY} does not match MIT license text`)
	}

	return problems
}

/**
 * Returns dual-licensed dependencies found in a permissive package manifest.
 *
 * @public
 */
export function collectPermissiveDependencyProblems(
	manifest: Pick<TarballContents["manifest"], "license" | "dependencies" | "peerDependencies" | "optionalDependencies">,
	permissivePackages: ReadonlySet<string> | ReadonlyMap<string, PermissivenessTier> = defaultPackageTiers()
): string[] {
	const consumerTier = resolveConsumerTier(manifest.license)

	if (!consumerTier) return []

	const problems: string[] = []

	for (const field of FORBIDDEN_PERMISSIVE_DEPENDENCY_FIELDS) {
		const block = manifest[field]

		if (!block || typeof block !== "object" || Array.isArray(block)) continue

		for (const depName of Object.keys(block)) {
			const root = packageRootFromSpecifier(depName)

			if (root == null || isAllowedDependency(consumerTier, root, permissivePackages)) continue

			problems.push(`declares permissive license "${manifest.license}" but lists incompatible "${depName}" in ${field}`)
		}
	}

	return problems
}

/**
 * Scans shipped code and declaration files for imports targeting incompatible
 * `@mailwoman/*` or `mailwoman` packages.
 *
 * @public
 */
export function collectPermissiveImportProblems(
	license: string | undefined,
	shippedFiles: ReadonlyMap<string, string>,
	permissivePackages: ReadonlySet<string> | ReadonlyMap<string, PermissivenessTier> = defaultPackageTiers()
): string[] {
	const consumerTier = resolveConsumerTier(license)

	if (!consumerTier) return []

	const problems: string[] = []

	for (const [entry, content] of shippedFiles) {
		if (!SHIPPED_CODE_ENTRY_PATTERN.test(entry)) continue

		const seenSpecifiers = new Set<string>()

		for (const match of content.matchAll(MAILWOMAN_IMPORT_SPECIFIER_PATTERN)) {
			const specifier = match[1]

			if (!specifier || seenSpecifiers.has(specifier)) continue

			const root = packageRootFromSpecifier(specifier)

			if (root == null || isAllowedDependency(consumerTier, root, permissivePackages)) continue

			seenSpecifiers.add(specifier)
			problems.push(`ships ${entry} importing incompatible "${specifier}" in a "${license}" tarball`)
		}
	}

	return problems
}

function readTarballMemberText(tarballPath: PathBuilderLike, entry: string): string {
	const member = `package/${entry.slice(2)}`

	const read = spawnProcessSync("tar", ["-xzf", tarballPath, "-O", member], {
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
	})

	if (read.status !== 0) {
		throw new Error(
			`verify-tarball: could not read ${member} from ${tarballPath} (exit ${read.status}): ${read.stderr}`
		)
	}

	return read.stdout
}

function readTarballLicenseText(tarballPath: PathBuilderLike, shipped: Set<string>): string | null {
	if (!shipped.has(PLAIN_LICENSE_TARBALL_ENTRY)) return null

	return readTarballMemberText(tarballPath, PLAIN_LICENSE_TARBALL_ENTRY)
}

function readTarballCodeFiles(tarballPath: PathBuilderLike, shipped: Set<string>): Map<string, string> {
	const contents = new Map<string, string>()

	for (const entry of shipped) {
		if (!SHIPPED_CODE_ENTRY_PATTERN.test(entry)) continue

		contents.set(entry, readTarballMemberText(tarballPath, entry))
	}

	return contents
}

function readTarball(tarballPath: PathBuilderLike): TarballContents {
	const listing = spawnProcessSync("tar", ["-tzf", tarballPath], { encoding: "utf8" })

	if (listing.status !== 0) {
		throw new Error(`verify-tarball: tar -tzf failed for ${tarballPath} (exit ${listing.status}): ${listing.stderr}`)
	}

	const manifestRead = spawnProcessSync("tar", ["-xzf", tarballPath, "-O", "package/package.json"], {
		encoding: "utf8",
	})

	if (manifestRead.status !== 0) {
		throw new Error(
			`verify-tarball: could not read package.json from ${tarballPath} (exit ${manifestRead.status}): ${manifestRead.stderr}`
		)
	}

	const shipped = TextSpliterator.from(listing.stdout)
		.filter(isPresent)
		.map((line) => normalizeEntry(line.replace(/^package\//, "")))
		.toSet()

	return { manifest: parseJSONStrict<TarballContents["manifest"]>(manifestRead.stdout), shipped }
}

/**
 * Counts the manifest promises that {@link verifyTarball} checked in a tarball that passed.
 */
export interface TarballAudit {
	name: string

	/**
	 * The number of `files` entries checked, excluding globs and `!` negations.
	 */
	literalFiles: number

	/**
	 * The number of `exports` targets checked, excluding wildcard patterns.
	 */
	exportTargets: number

	/**
	 * The number of `bin` targets checked.
	 */
	binTargets: number
}

/**
 * Audits a packed tarball against its manifest's `files`, `exports`, `imports`
 * and `bin` entries, throwing with every missing path listed.
 *
 * Callers publish only when this returns because a published version cannot be withdrawn.
 */
export function verifyTarball(tarballPath: PathBuilderLike): TarballAudit {
	const { manifest, shipped } = readTarball(tarballPath)
	const name = manifest.name ?? tarballPath.toString()
	const missingFiles = collectMissingFileEntries(manifest.files, shipped)
	const missingExports = collectMissingExportTargets(manifest.exports, shipped)
	const missingImports = collectMissingImportTargets(manifest.imports, shipped)
	const missingBins = collectMissingBinTargets(manifest.bin, shipped)
	const dataFiles = manifest.mailwoman?.codeOnly ? collectDataFileEntries(shipped) : []

	const isPermissive = Boolean(manifest.license && isPermissiveLicenseExpression(manifest.license))
	const licenseText = isPermissive ? readTarballLicenseText(tarballPath, shipped) : null
	const shippedCodeFiles = isPermissive ? readTarballCodeFiles(tarballPath, shipped) : new Map<string, string>()

	const licenseProblems = [
		...collectPermissiveLicenseProblems(manifest.license, shipped, licenseText, manifest.name),
		...collectPermissiveDependencyProblems(manifest),
		...collectPermissiveImportProblems(manifest.license, shippedCodeFiles),
	]

	if (dataFiles.length) {
		throw new Error(
			[
				`verify-tarball: ${name} declares mailwoman.codeOnly and ships data files — refusing to publish:`,
				...dataFiles.map((entry) => `  - ${entry}`),
			].join("\n")
		)
	}

	if (
		missingFiles.length ||
		missingExports.length ||
		missingImports.length ||
		missingBins.length ||
		licenseProblems.length
	) {
		const lines = [`verify-tarball: ${name} does not contain what its manifest promises — refusing to publish:`]

		for (const entry of missingFiles) {
			lines.push(`  - files["${entry}"] is not in the tarball (declared, never packed — build or fetch it first)`)
		}

		for (const target of missingExports) {
			lines.push(`  - exports target ${target} is not in the tarball`)
		}

		for (const target of missingImports) {
			lines.push(`  - imports target ${target} is not in the tarball`)
		}

		for (const target of missingBins) {
			lines.push(`  - bin target ${target} is not in the tarball (npm would PATH-link a file that isn't there)`)
		}

		for (const problem of licenseProblems) {
			lines.push(`  - ${problem}`)
		}

		throw new Error(lines.join("\n"))
	}

	return {
		name,
		literalFiles: literalFilesEntries(manifest.files).length,
		exportTargets: collectExportTargets(manifest.exports ?? {}).length,
		binTargets: collectBinTargets(manifest.bin).length,
	}
}

/**
 * Formats the audit summary line that every publish path prints.
 */
export function formatTarballAudit(audit: Pick<TarballAudit, "literalFiles" | "exportTargets" | "binTargets">): string {
	return `${audit.literalFiles} literal files, ${audit.exportTargets} export targets, ${audit.binTargets} bin targets`
}
