// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The registry of repository health checks — the only executable entry point of this package.
 *
 *   Knip treats as such.
 *   A check that's not listed here is dead code and knip reports it.
 *
 *   `mwops health <id>` and `mwops health all` iterate this array.
 */

import { checkPassed, type Diagnostic, type RepoCheck, type RepoContext } from "#repo-health/check"
import { bundleGraphCheck } from "#repo-health/checks/bundle-graph"
import { cliFlagPropertiesCheck } from "#repo-health/checks/cli-flag-properties"
import { cloudformationTemplatesCheck } from "#repo-health/checks/cloudformation-templates"
import { collectiveDatabaseArtifactsCheck } from "#repo-health/checks/collective-database-artifacts"
import { corpusSourceInputsCheck } from "#repo-health/checks/corpus-source-inputs"
import { countryBranchesCheck } from "#repo-health/checks/country/branches"
import { noSingleCountryFoundationalSlotCheck } from "#repo-health/checks/country/foundational-slots"
import { countryLiteralSetsCheck } from "#repo-health/checks/country/literal-sets"
import { dataProvenanceCheck } from "#repo-health/checks/data-provenance"
import { debtCheck } from "#repo-health/checks/debt"
import { docLinkTargetsCheck } from "#repo-health/checks/doc-link-targets"
import { duplicateExportedShapeCheck } from "#repo-health/checks/duplicate-exported-shape"
import { exportNameAffixCheck } from "#repo-health/checks/export-name-affix"
import { exportsCheck } from "#repo-health/checks/exports"
import { testOnlyExportsCheck } from "#repo-health/checks/exports/test-only"
import { formalSoundnessCheck } from "#repo-health/checks/formal/soundness"
import { formalTablesCheck } from "#repo-health/checks/formal/tables"
import { licenseRegisterCheck } from "#repo-health/checks/license-register"
import { groupingCoverageCheck } from "#repo-health/checks/locale/grouping-coverage"
import { layoutCitationsCheck } from "#repo-health/checks/locale/layout-citations"
import { localeScopeCheck } from "#repo-health/checks/locale/scope"
import { supportTargetsCheck } from "#repo-health/checks/locale/support-targets"
import { localeTablesCheck } from "#repo-health/checks/locale/tables"
import { manifestTargetsCheck } from "#repo-health/checks/manifest-targets"
import { markdownLinksCheck } from "#repo-health/checks/markdown-links"
import { moduleCohesionCheck } from "#repo-health/checks/module/cohesion"
import { moduleReexportsCheck } from "#repo-health/checks/module/reexports"
import { moduleSurfaceCheck } from "#repo-health/checks/module/surface"
import { nestedIndexCheck } from "#repo-health/checks/nested-index"
import { noRootScriptsCheck } from "#repo-health/checks/no-root-scripts"
import { nodeModulesReacharoundCheck } from "#repo-health/checks/node-modules-reacharound"
import { outcomeKindsCheck } from "#repo-health/checks/outcome-kinds"
import { packageLicenseCheck } from "#repo-health/checks/package-license"
import { prefixDirectoriesCheck } from "#repo-health/checks/prefix-directories"
import { privateNameShadowsCheck } from "#repo-health/checks/private-name-shadows"
import { publishedBundlesCheck } from "#repo-health/checks/published-bundles"
import { readmeI18nCheck } from "#repo-health/checks/readme-i18n"
import { redundantPathBuilderFromCheck } from "#repo-health/checks/redundant-path-builder-from"
import { rightsChainCheck } from "#repo-health/checks/rights-chain"
import { roleSuffixesCheck } from "#repo-health/checks/role-suffixes"
import { runtimeFlagsCheck } from "#repo-health/checks/runtime-flags"
import { noShellScriptsCheck } from "#repo-health/checks/shell-scripts"
import { sideEffectsCheck } from "#repo-health/checks/side-effects"
import { spdxHeaderCheck } from "#repo-health/checks/spdx-header"
import { stalePathLiteralsCheck } from "#repo-health/checks/stale-path-literals"
import { stateColumnWritesCheck } from "#repo-health/checks/state-column-writes"
import { stylesheetCheck } from "#repo-health/checks/stylesheet-check"
import { testLayoutCheck } from "#repo-health/checks/test-layout"
import { thirdPartyNoticesCheck } from "#repo-health/checks/third-party-notices"
import { tsconfigReferencesCheck } from "#repo-health/checks/tsconfig-references"
import { typecheckTestsCheck } from "#repo-health/checks/typecheck-tests"
import { versionSyncCheck } from "#repo-health/checks/version-sync"
import { vocabCensusCheck } from "#repo-health/checks/vocab-census"
import { weightsFamilyCheck } from "#repo-health/checks/weights/family"
import { weightsMaterializationCheck } from "#repo-health/checks/weights/materialization"
import { weightsReconciliationCheck } from "#repo-health/checks/weights/reconciliation"
import { weightsRightsCheck } from "#repo-health/checks/weights/rights"
import { wellKnownCheck } from "#repo-health/checks/well-known"
import { wireIdentifiersCheck } from "#repo-health/checks/wire-identifiers"
import { workflowSelfHostedForkGuardCheck } from "#repo-health/checks/workflows/self-hosted-fork-guard"
import { workspaceExportsCheck, workspaceFilesCheck } from "#repo-health/checks/workspace-manifest"
import { mdxAnglesCheck } from "#repo-health/markdown/mdx-angles"

/**
 * Every health check, in the order `mwops health all` runs them: the ones that only read
 * files first, then the ones that bundle with esbuild or spawn Vale, knip and tsc.
 */
export const checks: ReadonlyArray<RepoCheck> = [
	versionSyncCheck,
	packageLicenseCheck,
	rightsChainCheck,
	spdxHeaderCheck,
	formalSoundnessCheck,
	formalTablesCheck,
	thirdPartyNoticesCheck,
	licenseRegisterCheck,
	wellKnownCheck,
	localeTablesCheck,
	localeScopeCheck,
	supportTargetsCheck,
	layoutCitationsCheck,
	groupingCoverageCheck,
	weightsFamilyCheck,
	weightsRightsCheck,
	weightsReconciliationCheck,
	weightsMaterializationCheck,
	dataProvenanceCheck,
	collectiveDatabaseArtifactsCheck,
	outcomeKindsCheck,
	publishedBundlesCheck,
	testLayoutCheck,
	nodeModulesReacharoundCheck,
	noRootScriptsCheck,
	noShellScriptsCheck,
	manifestTargetsCheck,
	cloudformationTemplatesCheck,
	tsconfigReferencesCheck,
	workspaceExportsCheck,
	workspaceFilesCheck,
	moduleSurfaceCheck,
	moduleCohesionCheck,
	moduleReexportsCheck,
	privateNameShadowsCheck,
	cliFlagPropertiesCheck,
	prefixDirectoriesCheck,
	nestedIndexCheck,
	exportNameAffixCheck,
	roleSuffixesCheck,
	docLinkTargetsCheck,
	markdownLinksCheck,
	readmeI18nCheck,
	workflowSelfHostedForkGuardCheck,
	mdxAnglesCheck,
	duplicateExportedShapeCheck,
	testOnlyExportsCheck,
	stylesheetCheck,
	runtimeFlagsCheck,
	wireIdentifiersCheck,
	corpusSourceInputsCheck,
	stalePathLiteralsCheck,
	redundantPathBuilderFromCheck,
	countryBranchesCheck,
	countryLiteralSetsCheck,
	noSingleCountryFoundationalSlotCheck,
	debtCheck,
	bundleGraphCheck,
	sideEffectsCheck,
	stateColumnWritesCheck,
	vocabCensusCheck,
	exportsCheck,
	typecheckTestsCheck,
]

export function findCheck(id: string): RepoCheck | null {
	return checks.find((check) => check.id === id) ?? null
}

/**
 * Runs `selected` checks with bounded concurrency and returns results in `selected` order.
 *
 * Workers pull from the end of `selected` first so slow subprocess checks registered last
 * (`typecheck-tests`, `exports`, `vocab-census`, `bundle-graph`) start immediately.
 */
export async function runHealthChecks(
	selected: readonly RepoCheck[],
	context: RepoContext,
	concurrency = 4
): Promise<Array<{ id: string; passed: boolean; diagnostics: Diagnostic[] }>> {
	const results = Array.from<{ id: string; passed: boolean; diagnostics: Diagnostic[] }>({ length: selected.length })
	const pending = selected.map((_, index) => index).toReversed()
	const workers = Math.max(1, Math.min(concurrency, selected.length))

	await Promise.all(
		Array.from({ length: workers }, async () => {
			for (let index = pending.shift(); index != null; index = pending.shift()) {
				const check = selected[index]!
				const diagnostics = await check.run(context)

				results[index] = { id: check.id, passed: checkPassed(diagnostics), diagnostics }
			}
		})
	)

	return results
}
