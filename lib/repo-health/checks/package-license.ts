// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Refuses any workspace manifest whose `license` field disagrees with the workspace policy.
 *
 * Permissive workspaces must ship a plain `LICENSE` matching `LICENSES/<SPDX>.txt`.
 * They must also omit dual-licensed runtime, peer, and optional dependencies.
 */

import { assertAdmissibleLicenseExpression } from "@mailwoman/license/obligations"
import {
	assertValidWorkspaceLicensePolicy,
	expectedWorkspaceLicense,
	expectedWorkspaceTier,
	isPermissiveLicenseExpression,
	mayTierDependOn,
	type PermissiveLicenseExpression,
	type PermissivenessTier,
	WORKSPACE_LICENSE_OVERRIDES,
	workspaceRequiresNoticeFile,
} from "@mailwoman/license/workspace-policy"
import { readLocalJSONFile, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { isFile } from "@mailwoman/platform-node/fs/readers/stat"
import { readWorkspaceDirectories } from "@mailwoman/platform-node/repo/workspaces"
import { resolvePath } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck, type RepoContext } from "#repo-health/check"

interface PackageManifest {
	name?: unknown
	license?: unknown
	private?: unknown
	files?: unknown
	dependencies?: unknown
	peerDependencies?: unknown
	optionalDependencies?: unknown
}

const PLAIN_LICENSE_FILENAME = "LICENSE"
const NOTICE_FILENAME = "NOTICE"
const FORBIDDEN_PERMISSIVE_DEPENDENCY_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"] as const

function normalizeManifestFileEntry(entry: string): string {
	return entry.replace(/^\.\//, "").replace(/^\/+/, "")
}

function normalizeLicenseText(text: string): string {
	return text.replaceAll("\r\n", "\n").trimEnd()
}

function normalizeMITTemplate(text: string): string {
	return normalizeLicenseText(text).replace(/^Copyright \(c\) .+$/mu, "Copyright (c) <COPYRIGHT>")
}

function licenseTextMatches(
	expression: PermissiveLicenseExpression,
	text: string,
	canonicalText: string | null
): boolean {
	if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(text)) return false

	if (canonicalText != null) {
		if (expression === "Apache-2.0") {
			return normalizeLicenseText(text) === normalizeLicenseText(canonicalText)
		}

		return normalizeMITTemplate(text) === normalizeMITTemplate(canonicalText)
	}

	if (expression === "Apache-2.0") {
		return /Apache License/i.test(text) && /Version 2\.0/i.test(text)
	}

	return /MIT License/i.test(text) && /Permission is hereby granted, free of charge/i.test(text)
}

async function readCanonicalLicenseText(
	repoRoot: string,
	expression: PermissiveLicenseExpression
): Promise<string | null> {
	const canonicalPath = resolvePath(repoRoot, "LICENSES", `${expression}.txt`)

	if (!(await isFile(canonicalPath))) return null

	return readLocalTextFile(canonicalPath)
}

function admissibilityDiagnostic(expression: string, file: string): Diagnostic | null {
	try {
		assertAdmissibleLicenseExpression(expression, file)

		return null
	} catch (error) {
		return {
			severity: DiagnosticSeverity.Error,
			message: error instanceof Error ? error.message : String(error),
			file,
			line: null,
			details: null,
		}
	}
}

async function checkPermissiveLicenseFile(
	repoRoot: string,
	workspace: string,
	manifest: PackageManifest,
	expected: PermissiveLicenseExpression
): Promise<Diagnostic | null> {
	if (manifest.private === true) return null

	const file = `${workspace}/package.json`

	const declaredFiles = Array.isArray(manifest.files)
		? manifest.files
				.filter((entry): entry is string => typeof entry === "string")
				.map((entry) => normalizeManifestFileEntry(entry))
		: []

	const plainLicensePath = resolvePath(repoRoot, workspace, PLAIN_LICENSE_FILENAME)

	if (!(await isFile(plainLicensePath))) {
		return {
			severity: DiagnosticSeverity.Error,
			message: `${workspace} declares published permissive license "${expected}" without a local plain "${PLAIN_LICENSE_FILENAME}" file`,
			file,
			line: null,
			details: null,
		}
	}

	if (!declaredFiles.includes(PLAIN_LICENSE_FILENAME)) {
		return {
			severity: DiagnosticSeverity.Error,
			message: `${workspace} declares published permissive license "${expected}" but omits "${PLAIN_LICENSE_FILENAME}" from package.json "files"`,
			file,
			line: null,
			details: null,
		}
	}

	const [licenseText, canonicalText] = await Promise.all([
		readLocalTextFile(plainLicensePath),
		readCanonicalLicenseText(repoRoot, expected),
	])

	if (!licenseTextMatches(expected, licenseText, canonicalText)) {
		return {
			severity: DiagnosticSeverity.Error,
			message: `${workspace}/${PLAIN_LICENSE_FILENAME} does not match the canonical "${expected}" license text${canonicalText != null ? ` in LICENSES/${expected}.txt` : ""}`,
			file: `${workspace}/${PLAIN_LICENSE_FILENAME}`,
			line: 1,
			details: null,
		}
	}

	return null
}

async function checkPermissiveNoticeFile(
	repoRoot: string,
	workspace: string,
	manifest: PackageManifest,
	expected: PermissiveLicenseExpression
): Promise<Diagnostic | null> {
	if (manifest.private === true || !workspaceRequiresNoticeFile(workspace)) return null

	const file = `${workspace}/package.json`

	const declaredFiles = Array.isArray(manifest.files)
		? manifest.files
				.filter((entry): entry is string => typeof entry === "string")
				.map((entry) => normalizeManifestFileEntry(entry))
		: []

	const noticePath = resolvePath(repoRoot, workspace, NOTICE_FILENAME)

	if (!(await isFile(noticePath))) {
		return {
			severity: DiagnosticSeverity.Error,
			message: `${workspace} bundles attributed open data under "${expected}" without a local "${NOTICE_FILENAME}" file`,
			file,
			line: null,
			details: null,
		}
	}

	if (!declaredFiles.includes(NOTICE_FILENAME)) {
		return {
			severity: DiagnosticSeverity.Error,
			message: `${workspace} bundles attributed open data under "${expected}" but omits "${NOTICE_FILENAME}" from package.json "files"`,
			file,
			line: null,
			details: null,
		}
	}

	return null
}

function checkPermissiveWorkspaceDependencies(
	workspace: string,
	manifest: PackageManifest,
	expected: PermissiveLicenseExpression,
	consumerTier: PermissivenessTier,
	expectedTierByPackageName: ReadonlyMap<string, PermissivenessTier>
): Diagnostic[] {
	const file = `${workspace}/package.json`
	const diagnostics: Diagnostic[] = []

	for (const field of FORBIDDEN_PERMISSIVE_DEPENDENCY_FIELDS) {
		const block = manifest[field]

		if (!block || typeof block !== "object" || Array.isArray(block)) continue

		for (const dependencyName of Object.keys(block as Record<string, unknown>)) {
			const dependencyTier = expectedTierByPackageName.get(dependencyName)

			if (dependencyTier == null || mayTierDependOn(consumerTier, dependencyTier)) continue

			diagnostics.push({
				severity: DiagnosticSeverity.Error,
				message: `${workspace} declares "${expected}" (${consumerTier}) but lists incompatible workspace "${dependencyName}" in "${field}" (${dependencyTier})`,
				file,
				line: null,
				details: null,
			})
		}
	}

	return diagnostics
}

async function readPackageManifest(repoRoot: string, file: string): Promise<PackageManifest> {
	return readLocalJSONFile<PackageManifest>(resolvePath(repoRoot, file))
}

/**
 * Runs the workspace license check against an explicit policy override map.
 *
 * @public
 */
export async function checkPackageLicenses(
	context: RepoContext,
	overrides: Readonly<Record<string, PermissiveLicenseExpression>> = WORKSPACE_LICENSE_OVERRIDES
): Promise<Diagnostic[]> {
	const diagnostics: Diagnostic[] = []

	try {
		assertValidWorkspaceLicensePolicy(overrides)
	} catch (error) {
		return [
			{
				severity: DiagnosticSeverity.Error,
				message: error instanceof Error ? error.message : String(error),
				file: "packages/license/lib/workspace-policy.ts",
				line: null,
				details: null,
			},
		]
	}

	const rootManifest = await readPackageManifest(context.repoRoot, "package.json")

	if (typeof rootManifest.license !== "string" || !rootManifest.license) {
		return [
			{
				severity: DiagnosticSeverity.Error,
				message:
					'package.json declares no "license" string, so the repository root states no terms and workspaces have no baseline',
				file: "package.json",
				line: null,
				details: null,
			},
		]
	}

	const rootAdmissibility = admissibilityDiagnostic(rootManifest.license, "package.json")

	if (rootAdmissibility) return [rootAdmissibility]

	const workspaces = await readWorkspaceDirectories(context.repoRoot)

	const loadedWorkspaces = await Promise.all(
		workspaces.map(async (workspace) => {
			const file = `${workspace}/package.json`
			const manifest = await readPackageManifest(context.repoRoot, file)
			const expected = expectedWorkspaceLicense(workspace, overrides)
			const tier = expectedWorkspaceTier(workspace, overrides)

			return { workspace, file, manifest, expected, tier }
		})
	)

	const expectedTierByPackageName = new Map<string, PermissivenessTier>()

	for (const entry of loadedWorkspaces) {
		if (typeof entry.manifest.name === "string" && entry.manifest.name.length) {
			expectedTierByPackageName.set(entry.manifest.name, entry.tier)
		}
	}

	for (const { workspace, file, manifest, expected, tier } of loadedWorkspaces) {
		if (typeof manifest.license !== "string" || !manifest.license) {
			diagnostics.push({
				severity: DiagnosticSeverity.Error,
				message: `${file} declares no "license" string, so the workspace's source states no terms and a published one reaches npm that way`,
				file,
				line: null,
				details: null,
			})

			continue
		}

		const admissibility = admissibilityDiagnostic(manifest.license, file)

		if (admissibility) {
			diagnostics.push(admissibility)

			continue
		}

		if (manifest.license !== expected) {
			diagnostics.push({
				severity: DiagnosticSeverity.Error,
				message: `${workspace} declares "${manifest.license}" where the workspace license policy requires "${expected}"`,
				file,
				line: null,
				details: null,
			})

			continue
		}

		if (isPermissiveLicenseExpression(expected)) {
			const licenseFileDiagnostic = await checkPermissiveLicenseFile(context.repoRoot, workspace, manifest, expected)

			if (licenseFileDiagnostic) {
				diagnostics.push(licenseFileDiagnostic)
			}

			const noticeFileDiagnostic = await checkPermissiveNoticeFile(context.repoRoot, workspace, manifest, expected)

			if (noticeFileDiagnostic) {
				diagnostics.push(noticeFileDiagnostic)
			}

			diagnostics.push(
				...checkPermissiveWorkspaceDependencies(workspace, manifest, expected, tier, expectedTierByPackageName)
			)
		}
	}

	return diagnostics
}

/**
 * Verifies every workspace manifest against the layered workspace license policy.
 */
export const packageLicenseCheck: RepoCheck = {
	id: "package-license",
	description: "Every workspace manifest declares its policy-assigned license in an admissible SPDX form.",
	async run(context) {
		return checkPackageLicenses(context, WORKSPACE_LICENSE_OVERRIDES)
	},
}
