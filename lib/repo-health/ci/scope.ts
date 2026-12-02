// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Selects CI suites from changed workspaces and their transitive consumers.
 *
 * Workspace files include fixtures, assets, and configuration.
 * Global changes select every suite.
 *
 * Workspace manifest and `yarn.lock` edits stay scoped when `manifestDiffs` classifies them as
 * workspace-local, and select every suite when diff context is absent or a global field changes.
 */

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { readPackageJSON } from "@mailwoman/core/module/resolve-from"
import { readWorkspaceDirectories } from "@mailwoman/core/repo/workspaces"
import { dirname, isAbsolute, join, relative, resolvePath } from "path-ts"
import ts from "typescript"

import { declaresDataRunner } from "#repo-health/ci/data-runner"
import type { ManifestDiffMap } from "#repo-health/ci/manifest-diff"
import { isTestSource, type RuntimeReads, summarizeRuntimeReads } from "#repo-health/ci/runtime-reads"
import { readImportedPaths } from "#repo-health/effects/census"

/**
 * A workspace records the dependencies used to select its consumers.
 */
export interface CIWorkspace {
	name: string
	directory: string
	dependencies: string[]
	/**
	 * What each of the workspace's modules may read at runtime, by repository-relative path,
	 * for each module that reads a file outside its imports.
	 */
	runtimeReads?: Record<string, RuntimeReads>
	/**
	 * The workspace's test files that skip without an artifact or declare the data runner,
	 * as `declaresDataRunner` reads them.
	 */
	dataRunnerTests?: string[]
}

/**
 * A selection records the tests and jobs required by a change.
 */
export interface CIScope {
	full: boolean
	reasons: string[]
	affected: string[]
	/**
	 * Workspace directories whose `package.json` or `yarn.lock` workspace stanza changed,
	 * plus their transitive consumers.
	 *
	 * Vitest narrowing keeps every test in these directories because module import
	 * graphs omit `exports`, `imports`, and `scripts`.
	 */
	manifestAffected: string[]
	fastFiles: string[]
	slowFiles: string[]
	/**
	 * The selected test files that run on a `mailwoman-data` runner.
	 * Those runners are the only ones that hold the data root.
	 *
	 * The slow files among them run in `unit-slow`, and the other slow files run in `unit-slow-hosted`.
	 */
	dataRootFiles: string[]
	fast: boolean
	slow: boolean
	earth: boolean
	react: boolean
	planetary: boolean
	/**
	 * The browser tests of the private opportunity map application.
	 */
	opportunity: boolean
	worker: boolean
	smoke: boolean
	lexicon: boolean
	docs: boolean
	rust: boolean
	formal: boolean
}

/**
 * The crates the `rust` job tests: the mtf crates, core's Deflate64 crate,
 * the recognizer crates, and the root cargo workspace files.
 *
 * `@mailwoman/mtf`, `@mailwoman/core` and `@mailwoman/recognizer` also build their WebAssembly from them.
 * A change to a crate therefore still selects the owning workspace's suites.
 * A change to a root workspace file selects every suite.
 */
const RUST_CRATE_INPUTS = [
	"packages/core/crates/",
	"packages/mtf/crates/",
	"packages/recognizer/crates/",
	// The `rust` job also checks the generated recognizer families against their generators,
	// so a change to a generated file, an artifact or a family's source table selects it.
	"packages/recognizer/lib/",
	"packages/recognizer/data/",
	"packages/recognizer/tools/",
	"packages/postcode/lib/recognizer/",
	"packages/postcode/lib/legacy-formats/",
	"packages/postcode/data/",
	"packages/postcode/tools/",
	// The `mtf-channels` tests replay these fixtures against the encoder's finders.
	"test/fixtures/postcode-agreement.json",
	"test/fixtures/code-unit-parity.json",
	"packages/mtf/rustfmt.toml",
	"Cargo.toml",
	"Cargo.lock",
	"rust-toolchain.toml",
]

/**
 * The cargo workspace of the Rust trainer crates.
 *
 * It has no npm package.
 * The `rust` job runs its crate tests beside the mtf crates'.
 * A change under it selects that job and no JavaScript suite.
 */
const TRAINER_CRATES = join("packages", "trainer")

/**
 * The trainer's data tables.
 *
 * The neural, mailwoman and mtf JavaScript tests read them through `trainerDataPath`.
 * A change to one therefore selects every suite.
 */
const TRAINER_DATA = join(TRAINER_CRATES, "data")

/**
 * The Lean 4 formal-verification workspace.
 *
 * It has no npm package.
 * A change under it selects the `formal` job and no unrelated JavaScript or Rust suite.
 */
const FORMAL_ROOT = "formal"

/**
 * Non-`formal/` paths verified against the Lean 4 oracle and certificate checker: the differential
 * test suite, the soundness health check, and every verified TypeScript or Rust module.
 */
const FORMAL_INPUTS = [
	"lib/formal/",
	"lib/repo-health/checks/formal/",
	"packages/codex/lib/component.ts",
	"packages/codex/lib/labels/house-number/settlement.ts",
	"packages/core/lib/decoder/build-tree.ts",
	"packages/core/lib/decoder/containment.ts",
	"packages/core/lib/decoder/validate-tree.ts",
	"packages/core/lib/resolver/outcome.ts",
	"packages/evidence/lib/coverage.ts",
	"packages/license/crates/product-license/src/entitlement.rs",
	"packages/license/crates/product-license/src/time.rs",
	"packages/license/lib/expression.ts",
	"packages/license/lib/obligations.ts",
	"packages/license/lib/product/entitlement.ts",
	"packages/license/lib/product/token.ts",
	"packages/license-worker/lib/ledger/machines.ts",
	"packages/license-worker/lib/ledger/schema.ts",
	"packages/license-worker/lib/policy.ts",
	"packages/mailwoman/tools/eval-harness/release/evaluate.run.ts",
	"packages/mailwoman/tools/eval-harness/release/evaluate.ts",
	"packages/mailwoman/tools/eval-harness/release/verify-certificate.ts",
	"packages/mtf/crates/mtf-channels/src/byte_units.rs",
	"packages/mtf/crates/mtf-sampler/src/augment/splice.rs",
	"packages/neural/lib/classifier/script-router.ts",
	"packages/neural/lib/decode/cardinality-filter.ts",
	"packages/neural/lib/decode/semi-markov.ts",
	"packages/neural/lib/decode/viterbi.ts",
	"packages/neural/lib/input/byte-units.ts",
	"packages/neural/lib/weights/families.ts",
	"packages/resolver/lib/admin/containment.ts",
	"packages/resolver/lib/outcome/ordering.ts",
	"packages/trainer/crates/trainer-model/src/crf.rs",
	"packages/trainer/crates/trainer-model/src/span.rs",
	"lib/dev-mcp/process/jobs.ts",
]

/**
 * Whether a repository-relative path lies inside a repository-relative directory.
 */
function isInside(file: string, directory: string): boolean {
	const path = relative(directory, file)

	return path.length > 0 && !path.startsWith("..") && !isAbsolute(path)
}

/**
 * Finds the workspace containing a repository-relative path.
 */
function workspaceForFile(file: string, workspaces: readonly CIWorkspace[]): CIWorkspace | null {
	return workspaces.find((workspace) => file.startsWith(`${workspace.directory}/`)) ?? null
}

/**
 * Identifies tests excluded by the root Vitest configuration.
 */
function excludedFromRootTests(file: string): boolean {
	return /(?:^|\/)(?:react|license-worker|gazetteer-worker)\/|\.(?:browser|workers)\.test\.ts$|\/(?:examples|cypress|out|dist)\/|\/(?:test\/browser|test\/e2e)\/|^docs\/test\/build\//u.test(
		file
	)
}

/**
 * Reads manifest dependencies and literal source imports, including imports in tests,
 * and what each module may read at runtime outside its imports.
 */
export async function readCIWorkspaces(repoRoot: string, files: readonly string[]): Promise<CIWorkspace[]> {
	const directories = await readWorkspaceDirectories(repoRoot)

	const workspaces = await Promise.all(
		directories.map(async (directory): Promise<CIWorkspace> => {
			const manifest = await readPackageJSON(resolvePath(repoRoot, directory, "package.json"))

			if (!manifest.name) throw new Error(`Workspace ${directory} has no name`)

			return {
				name: manifest.name,
				directory,
				dependencies: Object.keys({
					...manifest.dependencies,
					...manifest.devDependencies,
					...manifest.peerDependencies,
					...manifest.optionalDependencies,
				}),
			}
		})
	)

	const names = new Set(workspaces.map((workspace) => workspace.name))

	if (names.size !== workspaces.length) throw new Error("Workspace names are not unique")

	const toolDirectories = new Set(files.flatMap((file) => /^lib\/[^/]+\//u.exec(file)?.[0].slice(0, -1) ?? []))

	for (const directory of toolDirectories) {
		workspaces.push({ name: `@mailwoman/universe/${directory.slice(4)}`, directory, dependencies: [] })
	}

	const queue = files.filter((file) => /\.[cm]?[jt]sx?$/u.test(file) && workspaceForFile(file, workspaces))
	const importedPathsOf = await readImportedPaths({ repoRoot, trackedFiles: files })
	const packageDirectories = new Map(workspaces.map((workspace) => [workspace.name, workspace.directory]))

	await Promise.all(
		Array.from({ length: 8 }, async () => {
			for (let file = queue.shift(); file; file = queue.shift()) {
				const owner = workspaceForFile(file, workspaces)!

				const source = ts.createSourceFile(
					file,
					await readLocalTextFile(resolvePath(repoRoot, file)),
					ts.ScriptTarget.Latest,
					true
				)

				const declaredLoads = new Set<string>()

				const reads = summarizeRuntimeReads(source, file, {
					repoRoot,
					packageDirectories,
					importedPaths: importedPathsOf(file),
					declared: declaredLoads,
				})

				if (reads) {
					;(owner.runtimeReads ??= {})[file] = reads
				}

				if (isTestSource(file) && declaresDataRunner(source.text)) {
					;(owner.dataRunnerTests ??= []).push(file)
				}

				// A declared path that doesn't exist would match no change and drop the tests that depend on it.
				for (const declared of declaredLoads) {
					if (!(await pathExists(resolvePath(repoRoot, declared)))) {
						throw new Error(`${file} declares effect-loads: ${declared}, and no such path exists in the checkout`)
					}
				}

				const addImport = (specifier: string): void => {
					const dependency = specifier.startsWith(".")
						? workspaceForFile(relative(repoRoot, resolvePath(repoRoot, dirname(file), specifier)), workspaces)?.name
						: workspaces.find((workspace) => specifier === workspace.name || specifier.startsWith(`${workspace.name}/`))
								?.name

					if (dependency && dependency !== owner.name && !owner.dependencies.includes(dependency)) {
						owner.dependencies.push(dependency)
					}
				}

				const visit = (node: ts.Node): void => {
					if (
						(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
						node.moduleSpecifier &&
						ts.isStringLiteral(node.moduleSpecifier)
					) {
						addImport(node.moduleSpecifier.text)
					}

					if (
						ts.isCallExpression(node) &&
						(node.expression.kind === ts.SyntaxKind.ImportKeyword ||
							(ts.isIdentifier(node.expression) && node.expression.text === "require"))
					) {
						const argument = node.arguments[0]

						if (argument && ts.isStringLiteral(argument)) {
							addImport(argument.text)
						}
					}

					ts.forEachChild(node, visit)
				}

				visit(source)
			}
		})
	)

	return workspaces
}

/**
 * The test files among `selected` that run on a `mailwoman-data` runner.
 *
 * A file is one when its own runtime reads reach under the data root, when it skips
 * without an artifact, or when it declares the runner.
 */
export function dataRootReaders(workspaces: readonly CIWorkspace[], selected: readonly string[]): string[] {
	const readers = new Set(
		workspaces.flatMap((workspace) => [
			...Object.entries(workspace.runtimeReads ?? {})
				.filter(([, reads]) => reads.dataRoot)
				.map(([file]) => file),
			...(workspace.dataRunnerTests ?? []),
		])
	)

	return [...new Set(selected)].filter((file) => readers.has(file)).toSorted()
}

/**
 * Workspaces whose Yarn scripts or tests run inside the `rust` CI job.
 *
 * A scoped manifest change reaching any of these selects `rust`.
 */
const RUST_MANIFEST_WORKSPACES = new Set(["@mailwoman/recognizer", "@mailwoman/postcode", "@mailwoman/mtf"])

/**
 * Workspaces whose Yarn checks or Vitest suites run inside the `formal` CI job.
 *
 * A scoped manifest change reaching any of these selects `formal`.
 */
const FORMAL_MANIFEST_WORKSPACES = new Set([
	"@mailwoman/universe/formal",
	"@mailwoman/universe/repo-health",
	"mailwoman",
])

/**
 * Expands a seed set of workspace names through reverse dependencies, terminating on cycles.
 */
function expandConsumers(workspaces: readonly CIWorkspace[], seeds: Iterable<string>): Set<string> {
	const closure = new Set(seeds)
	const queue = [...closure]

	for (let dependency = queue.shift(); dependency; dependency = queue.shift()) {
		for (const workspace of workspaces) {
			if (workspace.dependencies.includes(dependency) && !closure.has(workspace.name)) {
				closure.add(workspace.name)
				queue.push(workspace.name)
			}
		}
	}

	return closure
}

/**
 * Computes the suites affected by a diff without executing tests.
 */
export function selectCIScope(
	workspaces: readonly CIWorkspace[],
	files: readonly string[],
	changed: readonly string[],
	published: readonly string[],
	forceFull = false,
	manifestDiffs: ManifestDiffMap = {}
): CIScope {
	const reasons: string[] = forceFull ? ["The event requires every suite."] : []
	const affected = new Set<string>()
	const manifestSeeds = new Set<string>()
	let rust = forceFull
	let formal = forceFull

	for (const file of changed) {
		if (file.endsWith(".md") || file.startsWith(".agents/") || file === "typos.toml") continue

		if (isInside(file, FORMAL_ROOT)) {
			formal = true

			continue
		}

		if (FORMAL_INPUTS.some((input) => file === input || (input.endsWith("/") && file.startsWith(input)))) {
			formal = true
		}

		const owner = workspaceForFile(file, workspaces)

		if (RUST_CRATE_INPUTS.some((input) => file === input || (input.endsWith("/") && file.startsWith(input)))) {
			rust = true
		}

		if (isInside(file, TRAINER_CRATES)) {
			rust = true

			// The data tables beside the crates are read by the JavaScript suites too,
			// so they fall through to the rule for a file no workspace owns.
			if (!isInside(file, TRAINER_DATA)) continue
		}

		if (file === "yarn.lock") {
			const decision = manifestDiffs[file]

			if (!decision) {
				reasons.push(`The change to ${file} requires every suite.`)
			} else if (decision.fullReason != null) {
				reasons.push(decision.fullReason)
			} else {
				for (const workspaceName of decision.workspaces) {
					affected.add(workspaceName)
					manifestSeeds.add(workspaceName)
				}
			}

			continue
		}

		if (!owner || file === `${owner.directory}/package.json` || file === `${owner.directory}/AGENTS.md`) {
			if (owner && file === `${owner.directory}/package.json`) {
				const decision = manifestDiffs[file]

				if (!decision) {
					reasons.push(`The change to ${file} requires every suite.`)
				} else if (decision.fullReason != null) {
					reasons.push(decision.fullReason)
				} else {
					for (const workspaceName of decision.workspaces) {
						affected.add(workspaceName)
						manifestSeeds.add(workspaceName)
					}
				}

				continue
			}

			reasons.push(`The change to ${file} requires every suite.`)

			continue
		}

		affected.add(owner.name)
	}

	const full = reasons.length > 0
	let manifestAffectedNames = new Set<string>()

	if (full) {
		for (const workspace of workspaces) {
			affected.add(workspace.name)
		}

		rust = true
		formal = true
	} else {
		for (const name of expandConsumers(workspaces, affected)) {
			affected.add(name)
		}

		manifestAffectedNames = expandConsumers(workspaces, manifestSeeds)

		if ([...manifestAffectedNames].some((name) => RUST_MANIFEST_WORKSPACES.has(name))) {
			rust = true
		}

		if ([...manifestAffectedNames].some((name) => FORMAL_MANIFEST_WORKSPACES.has(name))) {
			formal = true
		}
	}

	const selected = files.filter((file) => full || affected.has(workspaceForFile(file, workspaces)?.name ?? ""))

	const fastFiles = selected
		.filter((file) => {
			if (!/\.(?:test|spec)\.tsx?$/u.test(file) || /\.(?:integration|full)\.test\.tsx?$/u.test(file)) return false

			if (!file.includes("/")) return true

			if (!/^(?:packages\/[^/]+|lib\/[^/]+|docs)\//u.test(file) || !/\.test\.tsx?$/u.test(file)) return false

			return !excludedFromRootTests(file)
		})
		.toSorted()

	const slowFiles = selected
		.filter(
			(file) => /^(?:packages|lib)\/[^/]+\/.*\.integration\.test\.tsx?$/u.test(file) && !excludedFromRootTests(file)
		)
		.toSorted()

	const has = (name: string): boolean => full || affected.has(name)

	const affectedDirectories = workspaces
		.filter((workspace) => affected.has(workspace.name))
		.map((workspace) => workspace.directory)
		.toSorted()

	const manifestAffectedDirectories = workspaces
		.filter((workspace) => manifestAffectedNames.has(workspace.name))
		.map((workspace) => workspace.directory)
		.toSorted()

	return {
		full,
		reasons,
		affected: affectedDirectories,
		manifestAffected: manifestAffectedDirectories,
		fastFiles,
		slowFiles,
		dataRootFiles: dataRootReaders(workspaces, [...fastFiles, ...slowFiles]),
		fast: full || fastFiles.length > 0,
		slow: full || slowFiles.length > 0,
		earth: has("@mailwoman/earth"),
		react: has("@mailwoman/react"),
		planetary: has("@mailwoman/planetary"),
		opportunity: has("@mailwoman/opportunity-app"),
		// The recognizer engine's first-call tests run under the Workers pool and in Chromium beside the workers' tests.
		worker: has("@mailwoman/license-worker") || has("@mailwoman/gazetteer-worker") || has("@mailwoman/recognizer"),
		smoke:
			full ||
			affectedDirectories.some((directory) => published.includes(directory)) ||
			has("@mailwoman/universe/release-kit") ||
			has("@mailwoman/universe/ops-cli") ||
			has("@mailwoman/universe/release-mcp"),
		lexicon: has("mailwoman") || has("@mailwoman/codex"),
		docs: has("@mailwoman/docs"),
		rust,
		formal,
	}
}
