// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Workspace-level licensing policy for the Mailwoman monorepo.
 *
 * This leaf module imports neither `@mailwoman/core` nor Node builtins so `oxlint.config.ts`,
 * repository-health checks, and release-packing audits share one policy module without entering
 * core's Vite import graph.
 */

/**
 * Default dual-license SPDX expression for core platform packages, runtime engines, weights, and tools.
 */
export const CORE_DUAL_LICENSE_EXPRESSION = "AGPL-3.0-only OR LicenseRef-Commercial"

/**
 * Permissive SPDX expressions permitted for explicitly allowlisted SDK, type, or schema workspaces.
 */
export const PERMISSIVE_LICENSE_EXPRESSIONS = ["Apache-2.0", "MIT"] as const

/**
 * A permissive SPDX identifier allowed in {@linkcode WORKSPACE_LICENSE_OVERRIDES}.
 */
export type PermissiveLicenseExpression = (typeof PERMISSIVE_LICENSE_EXPRESSIONS)[number]

/**
 * Any SPDX license expression permitted for a workspace in this monorepo.
 */
export type WorkspaceLicenseExpression = typeof CORE_DUAL_LICENSE_EXPRESSION | PermissiveLicenseExpression

/**
 * Core workspace directories and prefixes that must always remain dual-licensed.
 *
 * The validator refuses any permissive assignment to a matching path.
 */
export const LOCKED_CORE_WORKSPACE_PREFIXES = [
	"packages/mailwoman",
	"packages/core",
	"packages/trainer",
	"packages/neural-weights-",
] as const

/**
 * Explicit allowlist of workspace directories licensed under `Apache-2.0` (thin HTTP/RPC SDKs)
 * or `MIT` (pure types, schemas, and wire glue), mirrored in root `LICENSING.md`.
 */
export const WORKSPACE_LICENSE_OVERRIDES: Readonly<Record<string, PermissiveLicenseExpression>> = {
	"packages/create-mailwoman": "MIT",
	"packages/maplibre-geocoder": "Apache-2.0",
	"packages/sdk": "MIT",
}

const SCRIPT_EXTENSIONS_GLOB = "{js,mjs,cjs,ts,mts,cts,tsx,jsx}"

function normalizeWorkspacePath(workspaceDir: string): string {
	return workspaceDir.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "")
}

/**
 * Reports whether an expression is an allowlisted permissive license (`Apache-2.0` or `MIT`).
 */
export function isPermissiveLicenseExpression(expression: string): expression is PermissiveLicenseExpression {
	return (PERMISSIVE_LICENSE_EXPRESSIONS as readonly string[]).includes(expression)
}

/**
 * Reports whether a workspace directory is locked to {@linkcode CORE_DUAL_LICENSE_EXPRESSION}.
 */
export function isLockedCoreWorkspace(workspaceDir: string): boolean {
	const normalized = normalizeWorkspacePath(workspaceDir)

	return LOCKED_CORE_WORKSPACE_PREFIXES.some((prefix) =>
		prefix.endsWith("-") ? normalized.startsWith(prefix) : normalized === prefix || normalized.startsWith(`${prefix}/`)
	)
}

/**
 * Validates that every override uses an allowed permissive expression without reclassifying core.
 *
 * @throws When a locked core workspace appears in `overrides` or an expression isn't allowed.
 */
export function assertValidWorkspaceLicensePolicy(
	overrides: Readonly<Record<string, string>> = WORKSPACE_LICENSE_OVERRIDES
): void {
	for (const [workspace, expression] of Object.entries(overrides)) {
		const normalized = normalizeWorkspacePath(workspace)

		if (isLockedCoreWorkspace(normalized)) {
			throw new Error(
				`Workspace "${normalized}" is a locked core package and cannot be assigned "${expression}"; it must remain "${CORE_DUAL_LICENSE_EXPRESSION}".`
			)
		}

		if (!isPermissiveLicenseExpression(expression)) {
			throw new Error(
				`Workspace "${normalized}" declares unsupported override license "${expression}"; expected one of ${PERMISSIVE_LICENSE_EXPRESSIONS.join(", ")}.`
			)
		}
	}
}

/**
 * Returns the expected SPDX license expression for a workspace directory.
 */
export function expectedWorkspaceLicense(
	workspaceDir: string,
	overrides: Readonly<Record<string, PermissiveLicenseExpression>> = WORKSPACE_LICENSE_OVERRIDES
): WorkspaceLicenseExpression {
	assertValidWorkspaceLicensePolicy(overrides)

	const normalized = normalizeWorkspacePath(workspaceDir)

	for (const [workspace, expression] of Object.entries(overrides)) {
		if (normalizeWorkspacePath(workspace) === normalized) {
			return expression
		}
	}

	return CORE_DUAL_LICENSE_EXPRESSION
}

/**
 * Returns the expected SPDX license expression for a repository-relative file path.
 */
export function expectedFileLicense(
	repoRelativePath: string,
	overrides: Readonly<Record<string, PermissiveLicenseExpression>> = WORKSPACE_LICENSE_OVERRIDES
): WorkspaceLicenseExpression {
	assertValidWorkspaceLicensePolicy(overrides)

	const normalizedFile = normalizeWorkspacePath(repoRelativePath)
	let matchedLength = -1
	let matchedExpression: WorkspaceLicenseExpression = CORE_DUAL_LICENSE_EXPRESSION

	for (const [workspace, expression] of Object.entries(overrides)) {
		const normalizedWorkspace = normalizeWorkspacePath(workspace)

		if (
			(normalizedFile === normalizedWorkspace || normalizedFile.startsWith(`${normalizedWorkspace}/`)) &&
			normalizedWorkspace.length > matchedLength
		) {
			matchedLength = normalizedWorkspace.length
			matchedExpression = expression
		}
	}

	return matchedExpression
}

/**
 * Generates directory-scoped oxlint override blocks for `sister-software/spdx-header`
 * matching each permissive workspace in `overrides`.
 */
export function oxlintSPDXOverrides(
	copyrightText: string,
	overrides: Readonly<Record<string, PermissiveLicenseExpression>> = WORKSPACE_LICENSE_OVERRIDES
): Array<{
	files: string[]
	rules: {
		"sister-software/spdx-header": ["error", { copyrightText: string; spdxLicenseIdentifier: string }]
	}
}> {
	assertValidWorkspaceLicensePolicy(overrides)

	return Object.entries(overrides).map(([workspace, expression]) => ({
		files: [`${normalizeWorkspacePath(workspace)}/**/*.${SCRIPT_EXTENSIONS_GLOB}`],
		rules: {
			"sister-software/spdx-header": [
				"error",
				{
					copyrightText,
					spdxLicenseIdentifier: expression,
				},
			],
		},
	}))
}
