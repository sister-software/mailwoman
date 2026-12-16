// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { afterEach, describe, expect, test } from "vitest"

import {
	DEFAULT_MODEL_VERSION,
	detectPackageManager,
	parseCLIArgs,
	readOwnVersion,
	scaffoldProject,
	TEMPLATE_DEV_VERSIONS,
	TEMPLATE_IDS,
} from "#index"

const createdDirs: string[] = []

async function makeTempTarget(prefix: string): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), prefix))

	createdDirs.push(dir)

	return dir
}

afterEach(async () => {
	while (createdDirs.length) {
		const dir = createdDirs.pop()!

		await rm(dir, { recursive: true, force: true })
	}
})

describe("create-mailwoman CLI argument and package-manager parsing", () => {
	test("detectPackageManager maps npm_config_user_agent prefixes", () => {
		expect(detectPackageManager(undefined)).toBe("npm")
		expect(detectPackageManager("npm/10.9.0 node/v24.0.0")).toBe("npm")
		expect(detectPackageManager("pnpm/9.15.0 npm/? node/v24.0.0")).toBe("pnpm")
		expect(detectPackageManager("yarn/4.19.0 npm/? node/v24.0.0")).toBe("yarn")
		expect(detectPackageManager("bun/1.2.0")).toBe("bun")
	})

	test("parseCLIArgs parses template, adapter, tri-state install flags, and --with-os", () => {
		const parsed = parseCLIArgs([
			"my-app",
			"--template",
			"byod-address-layer",
			"--with-os",
			"--no-install",
			"--pm",
			"pnpm",
			"--yes",
			"--force",
		])

		expect(parsed).toEqual({
			targetDir: "my-app",
			template: "byod-address-layer",
			adapter: undefined,
			packageManager: "pnpm",
			mailwomanVersion: undefined,
			withOS: true,
			yes: true,
			install: false,
			force: true,
			list: false,
			help: false,
			version: false,
		})
	})

	test("parseCLIArgs rejects unknown template and adapter names", () => {
		expect(() => parseCLIArgs(["--template", "nonexistent"])).toThrow(/Unknown template/)
		expect(() => parseCLIArgs(["--adapter", "bing"])).toThrow(/Unknown adapter/)
		expect(() => parseCLIArgs(["--pm", "pip"])).toThrow(/Unknown package manager/)
	})
})

describe("create-mailwoman template scaffolding", () => {
	test("scaffolds all five templates cleanly without leftover placeholders", async () => {
		for (const template of TEMPLATE_IDS) {
			const root = await makeTempTarget(`create-mw-${template}-`)
			const targetDir = join(root, "sample-project")

			const result = await scaffoldProject({
				template,
				targetDir,
				adapter: template === "drop-in-proxy" ? "all" : undefined,
			})

			expect(result.template).toBe(template)
			expect(result.filesWritten.length).toBeGreaterThan(3)
			expect(result.mailwomanVersion).toBe(await readOwnVersion())

			for (const rel of result.filesWritten) {
				const content = await readFile(join(targetDir, rel), "utf8")

				expect(content, `${template}/${rel} contained unrendered token`).not.toMatch(/\{\{[A-Z0-9_]+\}\}/u)
			}
		}
	})

	test("byod-address-layer includes src/os-hybrid.ts and @mailwoman/geocoder-service only with --with-os", async () => {
		const root = await makeTempTarget("create-mw-os-")
		const withoutOS = join(root, "without-os")
		const withOS = join(root, "with-os")

		const resWithout = await scaffoldProject({ template: "byod-address-layer", targetDir: withoutOS, withOS: false })
		const resWith = await scaffoldProject({ template: "byod-address-layer", targetDir: withOS, withOS: true })

		expect(resWithout.filesWritten).not.toContain(join("src", "os-hybrid.ts"))
		expect(resWith.filesWritten).toContain(join("src", "os-hybrid.ts"))

		const pkgWithout = JSON.parse(await readFile(join(withoutOS, "package.json"), "utf8")) as {
			dependencies: Record<string, string>
		}

		const pkgWith = JSON.parse(await readFile(join(withOS, "package.json"), "utf8")) as {
			dependencies: Record<string, string>
		}

		expect(pkgWithout.dependencies["@mailwoman/geocoder-service"]).toBeUndefined()
		expect(pkgWith.dependencies["@mailwoman/geocoder-service"]).toBe(`^${await readOwnVersion()}`)
	})

	test("refuses non-empty target directory unless --force is set", async () => {
		const targetDir = await makeTempTarget("create-mw-nonempty-")

		await scaffoldProject({ template: "api-docker", targetDir })

		await expect(scaffoldProject({ template: "api-docker", targetDir })).rejects.toThrow(/not empty/)

		const forced = await scaffoldProject({ template: "api-docker", targetDir, force: true })

		expect(forced.filesWritten).toContain("docker-compose.yml")
		expect((await stat(join(targetDir, ".env.example"))).isFile()).toBe(true)
	})

	test("DEFAULT_MODEL_VERSION and TEMPLATE_DEV_VERSIONS stay synchronized with the monorepo", async () => {
		const repoRoot = resolve(import.meta.dirname, "..", "..", "..")

		const modelCard = JSON.parse(
			await readFile(join(repoRoot, "packages", "neural-weights-en-us", "model-card.json"), "utf8")
		) as { version: string }

		const rootPkg = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as {
			devDependencies: Record<string, string>
		}

		expect(DEFAULT_MODEL_VERSION).toBe(modelCard.version)
		expect(TEMPLATE_DEV_VERSIONS.vite).toBe(rootPkg.devDependencies.vite)
		expect(TEMPLATE_DEV_VERSIONS.typesNode).toBe(rootPkg.devDependencies["@types/node"])
		expect(rootPkg.devDependencies.typescript).toContain(TEMPLATE_DEV_VERSIONS.typescript)
	})
})
