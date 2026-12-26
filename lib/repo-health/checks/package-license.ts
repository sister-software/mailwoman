// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Refuses any workspace manifest whose `license` field disagrees with the workspace policy.
 *
 * Also checks that published `Apache-2.0` and `MIT` workspaces ship a matching local `LICENSE`
 * or `LICENSE.md` file in `files` rather than omitting it or packing the root AGPL notice.
 */

import { readLocalJSONFile, readLocalTextFile } from "@mailwoman/core/fs/readers"
import { isFile } from "@mailwoman/core/fs/readers/stat"
import {
	assertValidWorkspaceLicensePolicy,
	expectedWorkspaceLicense,
	isPermissiveLicenseExpression,
	type PermissiveLicenseExpression,
	WORKSPACE_LICENSE_OVERRIDES,
} from "@mailwoman/core/repo/workspace-license-policy"
import { readWorkspaceDirectories } from "@mailwoman/core/repo/workspaces"
import { assertAdmissibleLicenseExpression } from "@mailwoman/license/obligations"
import { resolvePath } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck, type RepoContext } from "#repo-health/check"

interface PackageManifest {
	license?: unknown
	private?: unknown
	files?: unknown
}

const LICENSE_FILENAMES = ["LICENSE", "LICENSE.md"] as const

function normalizeManifestFileEntry(entry: string): string {
	return entry.replace(/^\.\//, "").replace(/^\/+/, "")
}

function licenseTextMatches(expression: PermissiveLicenseExpression, text: string): boolean {
	if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(text)) return false

	if (expression === "Apache-2.0") {
		return /Apache License/i.test(text) && /Version 2\.0/i.test(text)
	}

	return /MIT License/i.test(text) || /Permission is hereby granted, free of charge/i.test(text)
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

	let foundFilename: (typeof LICENSE_FILENAMES)[number] | null = null

	for (const candidate of LICENSE_FILENAMES) {
		if (await isFile(resolvePath(repoRoot, workspace, candidate))) {
			foundFilename = candidate

			break
		}
	}

	if (!foundFilename) {
		return {
			severity: DiagnosticSeverity.Error,
			message: `${workspace} declares published permissive license "${expected}" without a local LICENSE or LICENSE.md file`,
			file,
			line: null,
			details: null,
		}
	}

	if (!declaredFiles.includes(foundFilename)) {
		return {
			severity: DiagnosticSeverity.Error,
			message: `${workspace} declares published permissive license "${expected}" but omits "${foundFilename}" from package.json "files"`,
			file,
			line: null,
			details: null,
		}
	}

	const licenseText = await readLocalTextFile(resolvePath(repoRoot, workspace, foundFilename))

	if (!licenseTextMatches(expected, licenseText)) {
		return {
			severity: DiagnosticSeverity.Error,
			message: `${workspace}/${foundFilename} does not match the declared "${expected}" license text`,
			file: `${workspace}/${foundFilename}`,
			line: 1,
			details: null,
		}
	}

	return null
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
				file: "packages/core/lib/repo/workspace-license-policy.ts",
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

	for (const workspace of await readWorkspaceDirectories(context.repoRoot)) {
		const file = `${workspace}/package.json`
		const manifest = await readPackageManifest(context.repoRoot, file)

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

		const expected = expectedWorkspaceLicense(workspace, overrides)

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
