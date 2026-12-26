// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { isPermissiveLicenseExpression } from "@mailwoman/core/repo/workspace-license-policy"
import { spawnProcessSync } from "@mailwoman/core/scripting/process"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { isPresent } from "@mailwoman/core/values/objects"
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

const PERMISSIVE_LICENSE_TARBALL_ENTRIES = ["./LICENSE", "./LICENSE.md"] as const

/**
 * Returns license-file problems for a published permissive (`Apache-2.0` or `MIT`) tarball.
 *
 * Permissive packages must ship a matching local `LICENSE` or `LICENSE.md` file.
 *
 * @public
 */
export function collectPermissiveLicenseProblems(
	license: string | undefined,
	shipped: Set<string>,
	licenseFileText?: string | null
): string[] {
	if (!license || !isPermissiveLicenseExpression(license)) return []

	const licenseEntry = PERMISSIVE_LICENSE_TARBALL_ENTRIES.find((entry) => shipped.has(entry))

	if (!licenseEntry) {
		return [`declares permissive license "${license}" without packing LICENSE or LICENSE.md in the tarball`]
	}

	if (licenseFileText == null) return []

	if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(licenseFileText)) {
		return [`packs AGPL text in ${licenseEntry} while package.json declares "${license}"`]
	}

	if (license === "Apache-2.0" && !(/Apache License/i.test(licenseFileText) && /Version 2\.0/i.test(licenseFileText))) {
		return [`${licenseEntry} does not match Apache-2.0 license text`]
	}

	if (
		license === "MIT" &&
		!(/MIT License/i.test(licenseFileText) || /Permission is hereby granted, free of charge/i.test(licenseFileText))
	) {
		return [`${licenseEntry} does not match MIT license text`]
	}

	return []
}

function readTarballLicenseText(tarballPath: PathBuilderLike, shipped: Set<string>): string | null {
	const entry = PERMISSIVE_LICENSE_TARBALL_ENTRIES.find((candidate) => shipped.has(candidate))

	if (!entry) return null

	const member = `package/${entry.slice(2)}`
	const read = spawnProcessSync("tar", ["-xzf", tarballPath, "-O", member], { encoding: "utf8" })

	if (read.status !== 0) {
		throw new Error(
			`verify-tarball: could not read ${member} from ${tarballPath} (exit ${read.status}): ${read.stderr}`
		)
	}

	return read.stdout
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

	const licenseText =
		manifest.license && isPermissiveLicenseExpression(manifest.license)
			? readTarballLicenseText(tarballPath, shipped)
			: null

	const licenseProblems = collectPermissiveLicenseProblems(manifest.license, shipped, licenseText)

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
