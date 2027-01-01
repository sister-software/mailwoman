// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Verifies that every cross-project TypeScript import is backed by a transitive project reference
 *   and that the project reference graph contains no cycle.
 *
 *   TypeScript 7's `tsc -b` caches declaration files across projects within a single invocation.
 *   When project A imports a workspace package owned by project B without a transitive reference to B,
 *   `tsc -b` can check A before or concurrently with B and cache B's stale `.d.ts` files before B emits
 *   its updated declarations. Every later project in that build then reads the stale declarations and
 *   fails until a second `yarn compile` runs.
 */

import { escapeRegExp } from "@mailwoman/core/strings/regexp"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { readWorkspaceDirectories } from "@mailwoman/platform-node/repo/workspaces"
import { dirname, relative, resolvePath } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck, type RepoContext } from "#repo-health/check"
import { type CompileScope, tsconfigGlob } from "#repo-health/checks/manifest-targets"
import { parseContextSource, readContextSource, readContextSources } from "#repo-health/context"
import { moduleSpecifiers, parseTypeScriptConfigText } from "#repo-health/ts-ast"

const TYPESCRIPT_SOURCE_PATTERN = /\.(?:ts|tsx|mts|cts)$/u
const DECLARATION_PATTERN = /\.d\.(?:ts|mts|cts)$/u
const SUBROOT_SEGMENTS = new Set(["sdk", "tools", "cli"])

interface LoadedProject {
	/**
	 * Repo-relative path to the tsconfig file, with forward slashes.
	 */
	configPath: string
	/**
	 * Repo-relative directory containing the tsconfig file, or `"."` for the root config.
	 */
	dir: string
	scope: CompileScope
	references: string[]
}

function normalizeRelative(repoRoot: string, absolutePath: string): string {
	return relative(repoRoot, absolutePath).replaceAll("\\", "/")
}

function resolveReferencePath(repoRoot: string, fromConfigPath: string, referencePath: string): string {
	const fromDir = dirname(resolvePath(repoRoot, fromConfigPath))
	const resolved = resolvePath(fromDir, referencePath)
	const configFile = resolved.endsWith(".json") ? resolved : resolvePath(resolved, "tsconfig.json")

	return normalizeRelative(repoRoot, configFile)
}

interface ParsedConfig {
	include?: unknown
	exclude?: unknown
	references?: unknown
}

async function loadProjectGraph(context: RepoContext, diagnostics: Diagnostic[]): Promise<Map<string, LoadedProject>> {
	const projects = new Map<string, LoadedProject>()
	const queue = ["tsconfig.json"]

	while (queue.length) {
		const configPath = queue.shift()!

		if (projects.has(configPath)) continue

		const absolutePath = resolvePath(context.repoRoot, configPath)
		const text = await readContextSource(context, configPath)
		const parsed = parseTypeScriptConfigText(absolutePath, text)
		const raw = (parsed.config ?? {}) as ParsedConfig
		const scope: CompileScope = {}

		if (Array.isArray(raw.include)) {
			scope.include = raw.include.filter((entry): entry is string => typeof entry === "string")
		}

		if (Array.isArray(raw.exclude)) {
			scope.exclude = raw.exclude.filter((entry): entry is string => typeof entry === "string")
		}

		const references: string[] = []

		if (Array.isArray(raw.references)) {
			for (const entry of raw.references) {
				const refPath =
					entry != null && typeof entry === "object" && "path" in entry && typeof entry.path === "string"
						? entry.path
						: null

				if (!refPath) continue

				const target = resolveReferencePath(context.repoRoot, configPath, refPath)
				const targetAbsolute = resolvePath(context.repoRoot, target)

				if (!(await pathExists(targetAbsolute))) {
					diagnostics.push({
						severity: DiagnosticSeverity.Error,
						message: `Project reference "${refPath}" resolves to missing file ${target}.`,
						file: configPath,
						line: null,
						details: null,
					})

					continue
				}

				references.push(target)

				if (!projects.has(target)) {
					queue.push(target)
				}
			}
		}

		const dir = normalizeRelative(context.repoRoot, dirname(absolutePath)) || "."

		projects.set(configPath, { configPath, dir, scope, references })
	}

	return projects
}

/**
 * Finds cycles in the directed project-reference graph and reports one error per distinct cycle.
 */
function findReferenceCycles(projects: ReadonlyMap<string, LoadedProject>): Diagnostic[] {
	const state = new Map<string, "visiting" | "visited">()
	const stack: string[] = []
	const reported = new Set<string>()
	const diagnostics: Diagnostic[] = []

	const visit = (node: string): void => {
		state.set(node, "visiting")
		stack.push(node)

		for (const target of projects.get(node)?.references ?? []) {
			const targetState = state.get(target)

			if (targetState === "visiting") {
				const start = stack.indexOf(target)
				const cycle = [...stack.slice(start), target]
				const key = cycle.join(" -> ")

				if (!reported.has(key)) {
					reported.add(key)

					diagnostics.push({
						severity: DiagnosticSeverity.Error,
						message: `Project reference cycle: ${key}.`,
						file: target,
						line: null,
						details: null,
					})
				}
			} else if (targetState == null) {
				visit(target)
			}
		}

		stack.pop()
		state.set(node, "visited")
	}

	for (const projectPath of projects.keys()) {
		if (state.get(projectPath) == null) {
			visit(projectPath)
		}
	}

	return diagnostics
}

/**
 * Computes every project transitively referenced by `projectPath`.
 */
function transitiveReferences(
	projects: ReadonlyMap<string, LoadedProject>,
	projectPath: string,
	cache: Map<string, Set<string>>
): Set<string> {
	const existing = cache.get(projectPath)

	if (existing) return existing

	const reachable = new Set<string>()
	const stack = [...(projects.get(projectPath)?.references ?? [])]

	while (stack.length) {
		const current = stack.pop()!

		if (reachable.has(current)) continue

		reachable.add(current)

		for (const next of projects.get(current)?.references ?? []) {
			if (!reachable.has(next)) {
				stack.push(next)
			}
		}
	}

	cache.set(projectPath, reachable)

	return reachable
}

/**
 * Maps each workspace package name (and the root package name) to its repo-relative directory.
 */
async function readPackageDirectories(repoRoot: string): Promise<{
	rootName: string | null
	byName: Map<string, string>
}> {
	const byName = new Map<string, string>()
	const rootManifest = await readPackageJSON(resolvePath(repoRoot, "package.json"))
	const rootName = typeof rootManifest.name === "string" ? rootManifest.name : null

	if (rootName) {
		byName.set(rootName, ".")
	}

	const workspaces = await readWorkspaceDirectories(repoRoot)

	for (const workspace of workspaces) {
		const manifestPath = resolvePath(repoRoot, workspace, "package.json")

		if (!(await pathExists(manifestPath))) continue

		const manifest = await readPackageJSON(manifestPath)

		if (typeof manifest.name === "string") {
			byName.set(manifest.name, workspace)
		}
	}

	return { rootName, byName }
}

/**
 * Splits a bare module specifier into its package name and subpath.
 *
 * Returns `null` for relative, subpath (`#`), or Node built-in specifiers.
 */
function splitPackageSpecifier(specifier: string): { packageName: string; subpath: string } | null {
	if (specifier.startsWith(".") || specifier.startsWith("#") || specifier.startsWith("node:")) {
		return null
	}

	const parts = specifier.split("/")

	if (specifier.startsWith("@")) {
		if (parts.length < 2) return null

		return { packageName: `${parts[0]}/${parts[1]}`, subpath: parts.slice(2).join("/") }
	}

	return { packageName: parts[0]!, subpath: parts.slice(1).join("/") }
}

/**
 * Maps a workspace import specifier to the tsconfig project that compiles it.
 *
 * Returns `null` when the specifier is external or points to a non-compiled asset, such as `package.json`.
 */
function resolveTargetProject(
	specifier: string,
	rootName: string | null,
	packageDirs: ReadonlyMap<string, string>,
	projects: ReadonlyMap<string, LoadedProject>
): string | null {
	const parsed = splitPackageSpecifier(specifier)

	if (!parsed) return null

	const targetDir = packageDirs.get(parsed.packageName)

	if (targetDir == null) return null

	if (parsed.packageName === rootName) {
		// Root JSON and config exports are not compiled by `lib/tsconfig.json`.
		if (
			parsed.subpath === "" ||
			parsed.subpath === "package.json" ||
			parsed.subpath.endsWith(".json") ||
			parsed.subpath.startsWith("config/")
		) {
			return null
		}

		return projects.has("lib/tsconfig.json") ? "lib/tsconfig.json" : null
	}

	if (parsed.subpath === "package.json" || parsed.subpath.endsWith(".json")) {
		return null
	}

	const firstSegment = parsed.subpath.split("/")[0] ?? ""

	if (SUBROOT_SEGMENTS.has(firstSegment)) {
		const subrootConfig = `${targetDir}/${firstSegment}/tsconfig.json`

		if (projects.has(subrootConfig)) {
			return subrootConfig
		}
	}

	const workspaceConfig = `${targetDir}/tsconfig.json`

	return projects.has(workspaceConfig) ? workspaceConfig : null
}

/**
 * Precompiles a project's `include` and `exclude` globs once so file matching avoids recompiling regexes.
 */
function compileScopeMatcher(scope: CompileScope): (localPath: string) => boolean {
	const includes = scope.include?.map(tsconfigGlob) ?? null
	const excludes = scope.exclude?.map(tsconfigGlob) ?? null

	return (localPath) => {
		if (includes && !includes.some((pattern) => pattern.test(localPath))) return false

		if (excludes?.some((pattern) => pattern.test(localPath))) return false

		return true
	}
}

/**
 * Returns tracked TypeScript source files owned by `project` according to its `include` and `exclude` globs.
 */
function projectSourceFiles(project: LoadedProject, tsFiles: readonly string[]): string[] {
	if (project.scope.include && !project.scope.include.length) {
		return []
	}

	const prefix = project.dir === "." ? "" : `${project.dir}/`
	const matches = compileScopeMatcher(project.scope)
	const files: string[] = []

	for (const file of tsFiles) {
		if (prefix && !file.startsWith(prefix)) continue

		const localPath = prefix ? file.slice(prefix.length) : file

		if (matches(localPath)) {
			files.push(file)
		}
	}

	return files
}

/**
 * Builds the shortest quoted-specifier prefix that can resolve to each project.
 *
 * Files mentioning no unreached project's prefix skip full AST parsing.
 */
function projectSpecifierPrefixes(
	rootName: string | null,
	packageDirs: ReadonlyMap<string, string>,
	projects: ReadonlyMap<string, LoadedProject>
): Map<string, string> {
	const prefixes = new Map<string, string>()

	if (rootName && projects.has("lib/tsconfig.json")) {
		prefixes.set("lib/tsconfig.json", rootName)
	}

	for (const [packageName, dir] of packageDirs) {
		if (packageName === rootName) continue

		const baseConfig = `${dir}/tsconfig.json`

		if (projects.has(baseConfig)) {
			prefixes.set(baseConfig, packageName)
		}

		for (const segment of SUBROOT_SEGMENTS) {
			const subrootConfig = `${dir}/${segment}/tsconfig.json`

			if (projects.has(subrootConfig)) {
				prefixes.set(subrootConfig, `${packageName}/${segment}`)
			}
		}
	}

	return prefixes
}

/**
 * Verifies that the project-reference graph is acyclic and covers every cross-project workspace import.
 */
export const tsconfigReferencesCheck: RepoCheck = {
	id: "tsconfig-references",
	description:
		"Every workspace import in a compiled TypeScript project is covered by an acyclic transitive project reference.",
	async run(context) {
		const diagnostics: Diagnostic[] = []
		const projects = await loadProjectGraph(context, diagnostics)

		diagnostics.push(...findReferenceCycles(projects))

		const { rootName, byName: packageDirs } = await readPackageDirectories(context.repoRoot)
		const prefixesByProject = projectSpecifierPrefixes(rootName, packageDirs, projects)

		const tsFiles = context.trackedFiles.filter(
			(file) => TYPESCRIPT_SOURCE_PATTERN.test(file) && !DECLARATION_PATTERN.test(file)
		)

		const filesByProject = new Map<string, string[]>()
		const uniqueFiles = new Set<string>()

		for (const project of projects.values()) {
			if (project.configPath === "tsconfig.json") continue

			const files = projectSourceFiles(project, tsFiles)

			if (!files.length) continue

			filesByProject.set(project.configPath, files)

			for (const file of files) {
				uniqueFiles.add(file)
			}
		}

		// Warm the context's source cache in parallel before walking each project.
		await readContextSources(context, [...uniqueFiles])

		const specifiersByFile = new Map<string, readonly string[]>()
		const reachableCache = new Map<string, Set<string>>()

		for (const [configPath, files] of filesByProject) {
			const reachable = transitiveReferences(projects, configPath, reachableCache)
			const unreachedPrefixes: string[] = []

			for (const [targetConfig, prefix] of prefixesByProject) {
				if (targetConfig === configPath || reachable.has(targetConfig)) continue

				unreachedPrefixes.push(escapeRegExp(prefix))
			}

			if (!unreachedPrefixes.length) continue

			const unreachedPattern = new RegExp(`["'\`](?:${unreachedPrefixes.join("|")})(?:["'\`/])`, "u")
			const missingByTarget = new Map<string, string[]>()

			for (const file of files) {
				const text = await readContextSource(context, file)

				if (!unreachedPattern.test(text)) continue

				let specifiers = specifiersByFile.get(file)

				if (!specifiers) {
					const source = await parseContextSource(context, file)

					specifiers = moduleSpecifiers(source, { includeTypeOnly: true })
					specifiersByFile.set(file, specifiers)
				}

				for (const specifier of specifiers) {
					const target = resolveTargetProject(specifier, rootName, packageDirs, projects)

					if (!target || target === configPath || reachable.has(target)) continue

					const sites = missingByTarget.get(target) ?? []

					sites.push(`${file}: ${specifier}`)
					missingByTarget.set(target, sites)
				}
			}

			for (const [target, sites] of missingByTarget) {
				diagnostics.push({
					severity: DiagnosticSeverity.Error,
					message:
						`${configPath} imports from ${target} without a transitive project reference; ` +
						`add a reference so \`tsc -b\` builds ${target} before ${configPath}.`,
					file: configPath,
					line: null,
					details: sites,
				})
			}
		}

		return diagnostics
	},
}
