// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Template catalog, placeholder rendering, and filesystem scaffolding for `create-mailwoman`.
 */

import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"

import { DEFAULT_MODEL_VERSION, readOwnVersion, TEMPLATE_DEV_VERSIONS } from "#versions"

/**
 * Supported compatibility server adapters for the `drop-in-proxy` template.
 */
export const PROXY_ADAPTERS = ["nominatim", "photon", "libpostal", "all"] as const

export type ProxyAdapter = (typeof PROXY_ADAPTERS)[number]

/**
 * Supported starter template identifiers.
 */
export const TEMPLATE_IDS = [
	"checkout-browser",
	"api-docker",
	"drop-in-proxy",
	"warehouse-dedupe",
	"byod-address-layer",
] as const

export type TemplateID = (typeof TEMPLATE_IDS)[number]

/**
 * Metadata describing one scaffoldable starter template.
 */
export interface TemplateMeta {
	readonly id: TemplateID
	readonly summary: string
	readonly hasNodeDependencies: boolean
	readonly nextSteps: readonly string[]
}

/**
 * Ordered catalog of starter templates offered by `create-mailwoman`.
 */
export const TEMPLATES: readonly TemplateMeta[] = [
	{
		id: "checkout-browser",
		summary: "Vite + TypeScript single-box browser parser using @mailwoman/browser-runtime (WASM SIMD)",
		hasNodeDependencies: true,
		nextSteps: ["npm run dev", "npm run build"],
	},
	{
		id: "api-docker",
		summary: "Docker Compose deployment for ghcr.io/sister-software/mailwoman with :ro mounts and smoke check",
		hasNodeDependencies: false,
		nextSteps: ["cp .env.example .env", "node scripts/pull-data.mjs", "docker compose up -d", "node scripts/smoke.mjs"],
	},
	{
		id: "drop-in-proxy",
		summary: "Nominatim, Photon, or libpostal drop-in compatibility server with shadow-traffic diffing",
		hasNodeDependencies: true,
		nextSteps: ["npm run start:libpostal", "npm run typecheck"],
	},
	{
		id: "warehouse-dedupe",
		summary: "Batch CSV/JSONL CRM address parsing and Fellegi-Sunter deduplication with @mailwoman/match",
		hasNodeDependencies: true,
		nextSteps: ["npm run dedupe", "npm run typecheck"],
	},
	{
		id: "byod-address-layer",
		summary: "Private SQLite address layers (custom CSV / OS AddressBase Core), OGC API, and opt-in OS Data Hub",
		hasNodeDependencies: true,
		nextSteps: ["npm run build:custom:dry", "npm run build:addressbase:dry", "npm run typecheck"],
	},
] as const

export interface ScaffoldOptions {
	readonly template: TemplateID
	readonly targetDir: string
	readonly projectName?: string
	readonly mailwomanVersion?: string
	readonly modelVersion?: string
	readonly adapter?: ProxyAdapter
	readonly withOS?: boolean
	readonly force?: boolean
}

export interface ScaffoldResult {
	readonly targetDir: string
	readonly template: TemplateID
	readonly filesWritten: readonly string[]
	readonly mailwomanVersion: string
}

export function isTemplateID(value: string): value is TemplateID {
	return (TEMPLATE_IDS as readonly string[]).includes(value)
}

export function isProxyAdapter(value: string): value is ProxyAdapter {
	return (PROXY_ADAPTERS as readonly string[]).includes(value)
}

export function sanitizePackageName(raw: string): string {
	const cleaned = raw
		.trim()
		.toLowerCase()
		.replaceAll(/[^a-z0-9._-]+/g, "-")
		.replaceAll(/^[._-]+|[._-]+$/g, "")

	return cleaned || "mailwoman-app"
}

function buildProxyDependencyLines(adapter: ProxyAdapter, versionRange: string): string {
	const deps: Array<[string, string]> = []

	if (adapter === "nominatim" || adapter === "all") {
		deps.push(["@mailwoman/nominatim", versionRange])
	}

	if (adapter === "photon" || adapter === "all") {
		deps.push(["@mailwoman/photon", versionRange])
	}

	if (adapter === "libpostal" || adapter === "all") {
		deps.push(["@mailwoman/libpostal", versionRange])
	}

	deps.push(["mailwoman", versionRange])

	return deps.map(([name, range]) => `\t\t"${name}": "${range}"`).join(",\n")
}

function buildProxyScriptLines(adapter: ProxyAdapter): string {
	const scripts: Array<[string, string]> = []

	if (adapter === "nominatim" || adapter === "all") {
		scripts.push(["start:nominatim", "nominatim serve --port 8080 --host 127.0.0.1"])
	}

	if (adapter === "photon" || adapter === "all") {
		scripts.push(["start:photon", "photon serve --port 2322 --host 127.0.0.1"])
	}

	if (adapter === "libpostal" || adapter === "all") {
		scripts.push(["start:libpostal", "libpostal serve --port 8081 --host 127.0.0.1"])
	}

	scripts.push(
		["data:pull", "mailwoman data pull candidate && mailwoman data pull us --only us-dc"],
		["shadow-diff", "node scripts/shadow-diff.ts"],
		["typecheck", "tsc --noEmit"]
	)

	return scripts.map(([name, cmd]) => `\t\t"${name}": "${cmd}"`).join(",\n")
}

function mapTemplateFilename(relativePath: string): string {
	const stripped = relativePath.endsWith(".tmpl") ? relativePath.slice(0, -5) : relativePath
	const dir = dirname(stripped)
	const base = basename(stripped)

	let mappedBase = base

	if (base === "_gitignore") {
		mappedBase = ".gitignore"
	} else if (base === "_env.example") {
		mappedBase = ".env.example"
	}

	return dir === "." ? mappedBase : join(dir, mappedBase)
}

async function listTemplateFiles(dir: string, prefix = ""): Promise<string[]> {
	const entries = await readdir(dir, { withFileTypes: true })
	const out: string[] = []

	for (const entry of entries) {
		const rel = prefix ? join(prefix, entry.name) : entry.name
		const full = join(dir, entry.name)

		if (entry.isDirectory()) {
			out.push(...(await listTemplateFiles(full, rel)))
		} else if (entry.isFile()) {
			out.push(rel)
		}
	}

	return out.toSorted()
}

function renderTemplateText(source: string, replacements: Readonly<Record<string, string>>): string {
	let result = source

	for (const [token, value] of Object.entries(replacements)) {
		result = result.replaceAll(`{{${token}}}`, value)
	}

	return result
}

async function assertTargetWritable(targetDir: string, force: boolean): Promise<void> {
	try {
		const info = await stat(targetDir)

		if (!info.isDirectory()) {
			throw new Error(`Target path exists and is not a directory: ${targetDir}`)
		}

		const entries = await readdir(targetDir)

		if (entries.length && !force) {
			throw new Error(`Target directory is not empty: ${targetDir}. Pass --force to overwrite files.`)
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			return
		}

		throw error
	}
}

/**
 * Renders one starter template into `options.targetDir`.
 */
export async function scaffoldProject(options: ScaffoldOptions): Promise<ScaffoldResult> {
	const targetDir = resolve(options.targetDir)
	const mailwomanVersion = options.mailwomanVersion ?? (await readOwnVersion())
	const modelVersion = options.modelVersion ?? DEFAULT_MODEL_VERSION
	const adapter: ProxyAdapter = options.adapter ?? "nominatim"
	const withOS = options.withOS ?? false
	const projectName = sanitizePackageName(options.projectName ?? basename(targetDir))
	const versionRange = `^${mailwomanVersion}`

	await assertTargetWritable(targetDir, options.force ?? false)

	const templateRoot = resolve(import.meta.dirname, "..", "templates", options.template)
	const relativeFiles = await listTemplateFiles(templateRoot)

	const replacements: Record<string, string> = {
		PROJECT_NAME: projectName,
		MAILWOMAN_VERSION: mailwomanVersion,
		MAILWOMAN_RANGE: versionRange,
		MODEL_VERSION: modelVersion,
		VITE_VERSION: TEMPLATE_DEV_VERSIONS.vite,
		TYPESCRIPT_VERSION: TEMPLATE_DEV_VERSIONS.typescript,
		TYPES_NODE_VERSION: TEMPLATE_DEV_VERSIONS.typesNode,
		PROXY_ADAPTER: adapter === "all" ? "nominatim" : adapter,
		PROXY_DEPENDENCIES: buildProxyDependencyLines(adapter, versionRange),
		PROXY_SCRIPTS: buildProxyScriptLines(adapter),
		BYOD_OS_DEPENDENCY: withOS ? `\t\t"@mailwoman/geocoder-service": "${versionRange}",\n` : "",
	}

	const filesWritten: string[] = []

	for (const rel of relativeFiles) {
		// Include OS Data Hub hybrid delegation file only when explicitly requested via `--with-os`.
		if (options.template === "byod-address-layer" && rel === join("src", "os-hybrid.ts.tmpl") && !withOS) {
			continue
		}

		const outputRel = mapTemplateFilename(rel)
		const sourcePath = join(templateRoot, rel)
		const destPath = join(targetDir, outputRel)
		const raw = await readFile(sourcePath, "utf8")
		const rendered = renderTemplateText(raw, replacements)

		await mkdir(dirname(destPath), { recursive: true })
		await writeFile(destPath, rendered, "utf8")
		filesWritten.push(outputRel)
	}

	return {
		targetDir,
		template: options.template,
		filesWritten,
		mailwomanVersion,
	}
}
