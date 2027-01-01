// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Release smoke test for `create-mailwoman` templates.
 *
 *   Packs every first-party workspace referenced by the five starter templates into local tarballs,
 *   scaffolds each template via the compiled `create-mailwoman` CLI, installs tarballs with
 *   no hoisting, and verifies typechecking, builds, and offline dry-run / parse commands.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { runFileSync } from "@mailwoman/platform-node/scripting/process"
import { type PathBuilder, type PathBuilderLike, resolvePath } from "path-ts"

import { packWorkspaces, walkWorkspaceClosure } from "#release-kit/release/workspace-closure"

const TEMPLATE_SEEDS = [
	"@mailwoman/browser-runtime",
	"@mailwoman/geocoder-service",
	"@mailwoman/libpostal",
	"@mailwoman/match",
	"@mailwoman/neural",
	"@mailwoman/nominatim",
	"@mailwoman/photon",
	"create-mailwoman",
	"mailwoman",
] as const

interface TemplatePackageManifest {
	name: string
	dependencies?: Record<string, string>
	overrides?: Record<string, string>
	[key: string]: unknown
}

function run(cmd: string, args: PathBuilderLike[], cwd: PathBuilderLike): string {
	try {
		return runFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" })
	} catch (error: unknown) {
		const failed = error as { message?: string; stdout?: string; stderr?: string }

		const details = [failed.stdout?.trim(), failed.stderr?.trim()]
			.filter((part): part is string => typeof part === "string" && part.length > 0)
			.join("\n")

		throw new Error(
			`[smoke-templates] ${cmd} ${args.map((arg) => String(arg)).join(" ")} failed in ${String(cwd)}${details ? `:\n${details}` : ""}`,
			{ cause: error }
		)
	}
}

async function rewriteManifestToTarballs(
	projectDir: PathBuilder,
	tarballDeps: Readonly<Record<string, string>>
): Promise<void> {
	const pkgPath = projectDir("package.json")
	const manifest = await readLocalJSONFile<TemplatePackageManifest>(pkgPath)
	const updatedDeps: Record<string, string> = { ...manifest.dependencies }

	for (const dep of Object.keys(updatedDeps)) {
		if (tarballDeps[dep]) {
			updatedDeps[dep] = tarballDeps[dep]!
		}
	}

	const next: TemplatePackageManifest = {
		...manifest,
		dependencies: updatedDeps,
		overrides: { ...manifest.overrides, ...tarballDeps },
	}

	await writeLocalJSONFile(next, pkgPath)
}

/**
 * Configures {@link smokeTemplates} with the repository root and a log callback.
 */
export interface SmokeTemplatesOptions {
	repoRoot: string
	log: (line: string) => void
}

/**
 * Summary returned by a passing {@link smokeTemplates} run.
 */
export interface SmokeTemplatesReport {
	packed: number
	templatesVerified: string[]
}

/**
 * Scaffolds all five `create-mailwoman` templates against locally packed workspace tarballs
 * and verifies typecheck, build, and runtime smoke commands.
 */
export async function smokeTemplates({ repoRoot, log }: SmokeTemplatesOptions): Promise<SmokeTemplatesReport> {
	await using tmp = await temporaryDirectory("mw-smoke-templates-")
	const tarDir = tmp.path("tarballs")
	const workDir = tmp.path("projects")
	await makeDirectories(tarDir, workDir)

	const closure = await walkWorkspaceClosure(repoRoot, TEMPLATE_SEEDS)

	log(`[smoke-templates] packing ${closure.size} workspaces…`)

	const tarballDeps = await packWorkspaces(repoRoot, closure, tarDir)
	const createBin = resolvePath(repoRoot, "packages", "create-mailwoman", "out", "cli", "main.js")
	const verified: string[] = []

	// 1. checkout-browser
	{
		const dir = workDir("checkout-browser")

		log("[smoke-templates] scaffolding checkout-browser…")
		run("node", [createBin, dir, "--template", "checkout-browser", "--yes", "--no-install"], workDir)
		await rewriteManifestToTarballs(dir, tarballDeps)
		run("npm", ["install", "--no-audit", "--no-fund", "--no-package-lock"], dir)
		run("npm", ["run", "typecheck"], dir)
		run("npm", ["run", "build"], dir)
		run("npm", ["run", "stage-assets"], dir)

		if (!(await pathExists(dir("public", "assets", "neural-infer-simd.wasm")))) {
			throw new Error("[smoke-templates] checkout-browser stage-assets did not stage neural-infer-simd.wasm")
		}

		verified.push("checkout-browser")
	}

	// 2. api-docker
	{
		const dir = workDir("api-docker")

		log("[smoke-templates] scaffolding api-docker…")
		run("node", [createBin, dir, "--template", "api-docker", "--yes", "--no-install"], workDir)
		run("node", ["--check", dir("scripts", "pull-data.mjs")], dir)
		run("node", ["--check", dir("scripts", "smoke.mjs")], dir)

		if (!(await pathExists(dir("docker-compose.yml")))) {
			throw new Error("[smoke-templates] api-docker did not write docker-compose.yml")
		}

		verified.push("api-docker")
	}

	// 3. drop-in-proxy (--adapter all)
	{
		const dir = workDir("drop-in-proxy")

		log("[smoke-templates] scaffolding drop-in-proxy (--adapter all)…")
		run("node", [createBin, dir, "--template", "drop-in-proxy", "--adapter", "all", "--yes", "--no-install"], workDir)
		await rewriteManifestToTarballs(dir, tarballDeps)
		run("npm", ["install", "--no-audit", "--no-fund", "--no-package-lock"], dir)
		run("npm", ["run", "typecheck"], dir)
		verified.push("drop-in-proxy")
	}

	// 4. warehouse-dedupe
	{
		const dir = workDir("warehouse-dedupe")

		log("[smoke-templates] scaffolding warehouse-dedupe…")
		run("node", [createBin, dir, "--template", "warehouse-dedupe", "--yes", "--no-install"], workDir)
		await rewriteManifestToTarballs(dir, tarballDeps)
		run("npm", ["install", "--no-audit", "--no-fund", "--no-package-lock"], dir)
		run("npm", ["run", "typecheck"], dir)
		const dedupeOut = run("npm", ["run", "dedupe"], dir)

		if (!dedupeOut.includes('"clusterCount"')) {
			throw new Error(`[smoke-templates] warehouse-dedupe output missing clusterCount:\n${dedupeOut.slice(0, 400)}`)
		}

		verified.push("warehouse-dedupe")
	}

	// 5. byod-address-layer (--with-os)
	{
		const dir = workDir("byod-address-layer")

		log("[smoke-templates] scaffolding byod-address-layer (--with-os)…")
		run("node", [createBin, dir, "--template", "byod-address-layer", "--with-os", "--yes", "--no-install"], workDir)
		await rewriteManifestToTarballs(dir, tarballDeps)
		run("npm", ["install", "--no-audit", "--no-fund", "--no-package-lock"], dir)
		run("npm", ["run", "typecheck"], dir)
		run("npm", ["run", "build:custom:dry"], dir)
		run("npm", ["run", "build:addressbase:dry"], dir)
		verified.push("byod-address-layer")
	}

	return { packed: closure.size, templatesVerified: verified }
}
