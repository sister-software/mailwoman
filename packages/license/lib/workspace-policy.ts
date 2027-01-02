// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Outbound permissiveness lattice, workspace licensing policy, and SPDX header helpers.
 *
 * This zero-dependency leaf imports neither `zod`, `@mailwoman/core`, nor Node builtins so
 * `oxlint.config.ts`, repository-health checks, and release-packing audits share one policy
 * module without entering core's Vite import graph.
 */

import { LicenseObligation } from "#obligations"
import { LayerTier } from "#publication"

/**
 * Outbound licensing tiers ordered from most permissive to strongest copyleft.
 */
export const PermissivenessTier = {
	/**
	 * Public domain dedication (`CC0-1.0`).
	 */
	PublicDomain: "public-domain",
	/**
	 * Minimal permissive license (`MIT`) for pure wire types, primitives, and scaffolders.
	 */
	PermissiveMinimal: "permissive-minimal",
	/**
	 * Patent-grant permissive license (`Apache-2.0`) for client SDKs and standards registries.
	 */
	PermissivePatent: "permissive-patent",
	/**
	 * Default dual-licensed core (`AGPL-3.0-only OR LicenseRef-Commercial`).
	 */
	DualCore: "dual-core",
	/**
	 * Ecosystem-mandated copyleft (`GPL-2.0`), such as QGIS plugin hosts.
	 */
	EcosystemCopyleft: "ecosystem-copyleft",
} as const

/**
 * One of the {@linkcode PermissivenessTier} values.
 */
export type PermissivenessTier = (typeof PermissivenessTier)[keyof typeof PermissivenessTier]

/**
 * Default dual-license SPDX expression for core platform packages, runtime engines, weights, and tools.
 */
export const CORE_DUAL_LICENSE_EXPRESSION = "AGPL-3.0-only OR LicenseRef-Commercial"

/**
 * Permissive SPDX expressions permitted for explicitly allowlisted SDK, registry,
 * type, or scaffolder workspaces.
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
 * Capability envelope for one outbound {@linkcode PermissivenessTier}.
 */
export interface TierCapabilities {
	readonly spdx: string
	readonly obligations: readonly LicenseObligation[]
	readonly mayDependOnTiers: readonly PermissivenessTier[]
	readonly permitsBundlingDataObligations: readonly LicenseObligation[]
	readonly allowedArtifactTiers: readonly LayerTier[]
}

/**
 * Outbound capability lattice for every {@linkcode PermissivenessTier}.
 *
 * A workspace at tier `A` may depend on a workspace at tier `B` only when `B`
 * appears in `TIER_CAPABILITIES[A].mayDependOnTiers`.
 */
export const TIER_CAPABILITIES: Readonly<Record<PermissivenessTier, TierCapabilities>> = {
	[PermissivenessTier.PublicDomain]: {
		spdx: "CC0-1.0",
		obligations: [],
		mayDependOnTiers: [PermissivenessTier.PublicDomain],
		permitsBundlingDataObligations: [],
		allowedArtifactTiers: [LayerTier.Shipped],
	},
	[PermissivenessTier.PermissiveMinimal]: {
		spdx: "MIT",
		obligations: [LicenseObligation.Attribution],
		mayDependOnTiers: [PermissivenessTier.PublicDomain, PermissivenessTier.PermissiveMinimal],
		permitsBundlingDataObligations: [LicenseObligation.Attribution],
		allowedArtifactTiers: [LayerTier.Shipped],
	},
	[PermissivenessTier.PermissivePatent]: {
		spdx: "Apache-2.0",
		obligations: [LicenseObligation.Attribution, LicenseObligation.NoticePassThrough],
		mayDependOnTiers: [
			PermissivenessTier.PublicDomain,
			PermissivenessTier.PermissiveMinimal,
			PermissivenessTier.PermissivePatent,
		],
		permitsBundlingDataObligations: [LicenseObligation.Attribution, LicenseObligation.NoticePassThrough],
		allowedArtifactTiers: [LayerTier.Shipped],
	},
	[PermissivenessTier.DualCore]: {
		spdx: CORE_DUAL_LICENSE_EXPRESSION,
		obligations: [LicenseObligation.Attribution, LicenseObligation.ShareAlike, LicenseObligation.SourceOffer],
		mayDependOnTiers: [
			PermissivenessTier.PublicDomain,
			PermissivenessTier.PermissiveMinimal,
			PermissivenessTier.PermissivePatent,
			PermissivenessTier.DualCore,
		],
		permitsBundlingDataObligations: [
			LicenseObligation.Attribution,
			LicenseObligation.NoticePassThrough,
			LicenseObligation.Indemnity,
		],
		allowedArtifactTiers: [LayerTier.Shipped, LayerTier.BuildLocal, LayerTier.Private],
	},
	[PermissivenessTier.EcosystemCopyleft]: {
		spdx: "GPL-2.0",
		obligations: [LicenseObligation.Attribution, LicenseObligation.ShareAlike],
		mayDependOnTiers: [
			PermissivenessTier.PublicDomain,
			PermissivenessTier.PermissiveMinimal,
			PermissivenessTier.PermissivePatent,
			PermissivenessTier.DualCore,
			PermissivenessTier.EcosystemCopyleft,
		],
		permitsBundlingDataObligations: [
			LicenseObligation.Attribution,
			LicenseObligation.NoticePassThrough,
			LicenseObligation.Indemnity,
		],
		allowedArtifactTiers: [LayerTier.Shipped, LayerTier.BuildLocal, LayerTier.Private],
	},
}

/**
 * Architectural roles used to classify workspaces in {@linkcode WORKSPACE_LICENSE_POLICY}.
 */
export type WorkspaceRole =
	| "wire-types"
	| "primitives"
	| "standards-registry"
	| "client-sdk"
	| "scaffolder"
	| "core-engine"
	| "weights"
	| "tooling"

/**
 * Policy assignment for a single workspace directory.
 */
export interface WorkspaceLicensePolicyEntry {
	readonly tier: PermissivenessTier
	readonly role: WorkspaceRole
	/**
	 * When `true` on a {@linkcode PermissivenessTier.PermissivePatent} workspace, the package must ship
	 * a `NOTICE` file recording upstream open-data attributions and declare `"NOTICE"` in `files`.
	 */
	readonly bundlesAttributedData?: boolean
}

/**
 * Core workspace directories and prefixes that must always remain at {@linkcode PermissivenessTier.DualCore}.
 *
 * The validator refuses any permissive assignment to a matching path.
 */
export const LOCKED_CORE_WORKSPACE_PREFIXES = [
	"packages/mailwoman",
	"packages/core",
	"packages/license",
	"packages/trainer",
	"packages/neural-weights-",
] as const

/**
 * Explicit allowlist of permissively licensed workspace directories with their tier
 * and role, mirrored in root `LICENSING.md`.
 */
export const WORKSPACE_LICENSE_POLICY: Readonly<Record<string, WorkspaceLicensePolicyEntry>> = {
	"packages/codex": {
		tier: PermissivenessTier.PermissivePatent,
		role: "standards-registry",
		bundlesAttributedData: true,
	},
	"packages/create-mailwoman": {
		tier: PermissivenessTier.PermissiveMinimal,
		role: "scaffolder",
	},
	"packages/logger": {
		tier: PermissivenessTier.PermissiveMinimal,
		role: "primitives",
	},
	"packages/maplibre-geocoder": {
		tier: PermissivenessTier.PermissivePatent,
		role: "client-sdk",
	},
	"packages/platform-node": {
		tier: PermissivenessTier.PermissiveMinimal,
		role: "primitives",
	},
	"packages/registry": {
		tier: PermissivenessTier.PermissivePatent,
		role: "standards-registry",
		bundlesAttributedData: true,
	},
	"packages/sdk": {
		tier: PermissivenessTier.PermissiveMinimal,
		role: "wire-types",
	},
	"packages/transport": {
		tier: PermissivenessTier.PermissiveMinimal,
		role: "primitives",
	},
}

/**
 * Flat SPDX override map derived from {@linkcode WORKSPACE_LICENSE_POLICY} for
 * callers that expect workspace-path to SPDX-expression pairs.
 */
export const WORKSPACE_LICENSE_OVERRIDES: Readonly<Record<string, PermissiveLicenseExpression>> = Object.freeze(
	Object.fromEntries(
		Object.entries(WORKSPACE_LICENSE_POLICY).map(([workspace, entry]) => [
			workspace,
			TIER_CAPABILITIES[entry.tier].spdx as PermissiveLicenseExpression,
		])
	)
)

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
 * Maps a workspace SPDX license expression to its {@linkcode PermissivenessTier}, or `null` when unknown.
 */
export function tierForLicenseExpression(expression: string): PermissivenessTier | null {
	for (const [tier, capabilities] of Object.entries(TIER_CAPABILITIES) as Array<
		[PermissivenessTier, TierCapabilities]
	>) {
		if (capabilities.spdx === expression) return tier
	}

	return null
}

/**
 * Reports whether a workspace at `consumerTier` may depend on a workspace at `dependencyTier`.
 */
export function mayTierDependOn(consumerTier: PermissivenessTier, dependencyTier: PermissivenessTier): boolean {
	return TIER_CAPABILITIES[consumerTier].mayDependOnTiers.includes(dependencyTier)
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
 * Returns the {@linkcode WorkspaceLicensePolicyEntry} for a workspace directory,
 * defaulting unlisted workspaces to {@linkcode PermissivenessTier.DualCore}.
 */
export function expectedWorkspacePolicyEntry(workspaceDir: string): WorkspaceLicensePolicyEntry {
	const normalized = normalizeWorkspacePath(workspaceDir)

	for (const [workspace, entry] of Object.entries(WORKSPACE_LICENSE_POLICY)) {
		if (normalizeWorkspacePath(workspace) === normalized) return entry
	}

	return { tier: PermissivenessTier.DualCore, role: "core-engine" }
}

/**
 * Reports whether a workspace directory must ship a plain `NOTICE` file because it is a
 * {@linkcode PermissivenessTier.PermissivePatent} workspace that bundles attributed open data.
 */
export function workspaceRequiresNoticeFile(workspaceDir: string): boolean {
	const entry = expectedWorkspacePolicyEntry(workspaceDir)

	return entry.tier === PermissivenessTier.PermissivePatent && entry.bundlesAttributedData === true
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
 * Returns the expected {@linkcode PermissivenessTier} for a workspace directory.
 */
export function expectedWorkspaceTier(
	workspaceDir: string,
	overrides: Readonly<Record<string, PermissiveLicenseExpression>> = WORKSPACE_LICENSE_OVERRIDES
): PermissivenessTier {
	const expression = expectedWorkspaceLicense(workspaceDir, overrides)

	return tierForLicenseExpression(expression) ?? PermissivenessTier.DualCore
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

/**
 * The copyright holders an SPDX file header names.
 *
 * Contributors keep the copyright in their own contributions, because `CONTRIBUTING.md` asks for a license grant.
 */
export const SPDX_FILE_COPYRIGHT_TEXT = "Teffen Ellis and Mailwoman contributors"

/**
 * Mailwoman's default SPDX header values in the shape `@sister.software/oxlint-config` expects.
 */
export const SPDX_HEADER_OPTIONS = {
	copyrightText: SPDX_FILE_COPYRIGHT_TEXT,
	spdxLicenseIdentifier: CORE_DUAL_LICENSE_EXPRESSION,
} as const

/**
 * Resolves the expected SPDX header options for a repository-relative source file path.
 */
export function spdxHeaderOptionsForPath(
	repoRelativePath: string,
	overrides: Readonly<Record<string, PermissiveLicenseExpression>> = WORKSPACE_LICENSE_OVERRIDES
): { readonly copyrightText: string; readonly spdxLicenseIdentifier: string } {
	return {
		copyrightText: SPDX_FILE_COPYRIGHT_TEXT,
		spdxLicenseIdentifier: expectedFileLicense(repoRelativePath, overrides),
	}
}

/**
 * Repository paths whose content is generated or vendored, or whose exact lines a test or docs page reads.
 *
 * A directory entry ends with `/`; regular expressions test the full repository-relative path.
 */
export const SPDX_HEADER_EXEMPT_PATHS: readonly (string | RegExp)[] = [
	// Yarn's own release bundle.
	".yarn/",
	// The Vale fixtures assert alerts by line.
	"config/vale/fixtures/",
	// A docs page prints the whole text of a snippet file to its reader.
	/^docs\/.+\.snippet\.(?:ts|mts|tsx)$/,
]

/**
 * The comment syntax a header is written in.
 */
export const SourceHeaderSyntax = {
	/**
	 * `//` line comments: JavaScript, TypeScript, Rust, Java and C++.
	 */
	Slash: "slash",
	/**
	 * `#` line comments: shell.
	 */
	Hash: "hash",
	/**
	 * One `/* … *\/` comment per line: CSS.
	 */
	CSS: "css",
} as const

/**
 * A comment syntax from {@linkcode SourceHeaderSyntax}.
 */
export type SourceHeaderSyntax = (typeof SourceHeaderSyntax)[keyof typeof SourceHeaderSyntax]

function spdxHeaderLines(syntax: SourceHeaderSyntax, licenseExpression: string): readonly [string, string] {
	const tags = [`SPDX-FileCopyrightText: ${SPDX_FILE_COPYRIGHT_TEXT}`, `SPDX-License-Identifier: ${licenseExpression}`]

	switch (syntax) {
		case SourceHeaderSyntax.Slash:
			return [`// ${tags[0]}`, `// ${tags[1]}`]
		case SourceHeaderSyntax.Hash:
			return [`# ${tags[0]}`, `# ${tags[1]}`]
		case SourceHeaderSyntax.CSS:
			return [`/* ${tags[0]} */`, `/* ${tags[1]} */`]
	}
}

/**
 * The header text a generator writes before a module's own content: both SPDX lines and the blank line.
 *
 * When `repoRelativePath` is passed, the license expression resolves through
 * {@linkcode expectedFileLicense} so generators targeting permissively licensed
 * workspaces emit the workspace's own SPDX identifier.
 */
export function spdxHeaderText(syntax: SourceHeaderSyntax, repoRelativePath?: string): string {
	const licenseExpression = repoRelativePath ? expectedFileLicense(repoRelativePath) : CORE_DUAL_LICENSE_EXPRESSION

	return `${spdxHeaderLines(syntax, licenseExpression).join("\n")}\n\n`
}
