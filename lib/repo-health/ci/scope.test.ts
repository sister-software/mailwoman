// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { describe, expect, it } from "vitest"

import { readCIWorkspaces, selectCIScope, type CIWorkspace } from "#repo-health/ci/scope"

const workspaces: CIWorkspace[] = [
	{ name: "@mailwoman/core", directory: "packages/core", dependencies: [] },
	{ name: "@mailwoman/react", directory: "packages/react", dependencies: ["@mailwoman/core"] },
	{ name: "@mailwoman/earth", directory: "packages/earth", dependencies: ["@mailwoman/react"] },
	{ name: "@mailwoman/planetary", directory: "packages/planetary", dependencies: ["@mailwoman/react"] },
	{ name: "@mailwoman/opportunity-map", directory: "packages/opportunity-map", dependencies: [] },
	{
		name: "@mailwoman/opportunity-app",
		directory: "packages/opportunity-app",
		dependencies: ["@mailwoman/react", "@mailwoman/opportunity-map"],
	},
	{ name: "@mailwoman/license-worker", directory: "packages/license-worker", dependencies: [] },
	{ name: "@mailwoman/corpus", directory: "packages/corpus", dependencies: [] },
	{ name: "@mailwoman/docs", directory: "docs", dependencies: ["@mailwoman/react"] },
]

const files = [
	"vitest.test.ts",
	"packages/core/lib/path.test.ts",
	"packages/core/lib/path.integration.test.ts",
	"packages/core/lib/path.full.test.ts",
	"packages/react/lib/button.test.tsx",
	"packages/react/lib/button.integration.test.tsx",
	"packages/earth/test/e2e/map.spec.ts",
	"packages/opportunity-map/lib/selection.test.ts",
	"packages/opportunity-app/lib/controls.test.ts",
	"packages/opportunity-app/test/browser/keyboard.spec.ts",
	"packages/license-worker/lib/key.test.ts",
	"packages/corpus/lib/adapter.test.ts",
	"packages/corpus/lib/adapter.integration.test.ts",
	"packages/corpus/examples/sample.test.ts",
	"docs/src/page.test.tsx",
	"docs/test/browser/page.test.ts",
]

describe("selectCIScope", () => {
	it.each([
		"README.md",
		"packages/core/README.md",
		"AGENTS.md",
		"packages/core/AGENTS.md",
		".agents/skills/example/SKILL.md",
		".agents/settings.json",
		"typos.toml",
	])("leaves test jobs unselected for prose or lint-only input %s", (file) => {
		const scope = selectCIScope(workspaces, files, [file], [])

		expect(scope).toMatchObject({
			full: false,
			affected: [],
			fastFiles: [],
			slowFiles: [],
			fast: false,
			slow: false,
			earth: false,
			react: false,
			planetary: false,
			opportunity: false,
			worker: false,
			smoke: false,
			lexicon: false,
			docs: false,
			rust: false,
		})
	})

	it("selects transitive consumers and their browser suites", () => {
		const scope = selectCIScope(workspaces, files, ["packages/core/lib/path.ts"], ["packages/core"])

		expect(scope.full).toBe(false)

		expect(scope.affected).toEqual([
			"docs",
			"packages/core",
			"packages/earth",
			"packages/opportunity-app",
			"packages/planetary",
			"packages/react",
		])

		expect(scope.fastFiles).toEqual([
			"docs/src/page.test.tsx",
			"packages/core/lib/path.test.ts",
			"packages/opportunity-app/lib/controls.test.ts",
		])

		expect(scope.slowFiles).toEqual(["packages/core/lib/path.integration.test.ts"])

		expect(scope).toMatchObject({
			earth: true,
			react: true,
			planetary: true,
			opportunity: true,
			worker: false,
			docs: true,
			smoke: true,
			rust: false,
		})
	})

	it("selects the opportunity application's browser tests for a change in it or in the map model it draws", () => {
		for (const file of ["packages/opportunity-app/lib/App.tsx", "packages/opportunity-map/lib/selection.ts"]) {
			const scope = selectCIScope(workspaces, files, [file], [])

			expect(scope.full).toBe(false)
			expect(scope).toMatchObject({ opportunity: true, react: false, planetary: false, earth: false })
			expect(scope.fastFiles).toContain("packages/opportunity-app/lib/controls.test.ts")
			expect(scope.fastFiles).not.toContain("packages/opportunity-app/test/browser/keyboard.spec.ts")
		}
	})

	it("selects workspace tests for a fixture change without selecting unrelated browser suites", () => {
		const scope = selectCIScope(workspaces, files, ["packages/corpus/fixtures/quoted-newline.csv"], ["packages/corpus"])

		expect(scope.fastFiles).toEqual(["packages/corpus/lib/adapter.test.ts"])
		expect(scope.slowFiles).toEqual(["packages/corpus/lib/adapter.integration.test.ts"])
		expect(scope).toMatchObject({ earth: false, react: false, smoke: true })
	})

	it("visits dependency cycles once", () => {
		const cyclic = [
			{ name: "a", directory: "packages/a", dependencies: ["b"] },
			{ name: "b", directory: "packages/b", dependencies: ["a"] },
		]

		expect(selectCIScope(cyclic, [], ["packages/a/lib/value.ts"], []).affected).toEqual(["packages/a", "packages/b"])
	})

	it.each([
		"yarn.lock",
		"test/shared-fixture.json",
		"data/new-layer.bin",
		"packages/removed/lib/module.ts",
		"packages/core/package.json",
	])("selects every suite for %s", (file) => {
		expect(selectCIScope(workspaces, files, [file], [])).toMatchObject({
			full: true,
			fast: true,
			slow: true,
			earth: true,
			rust: true,
			lexicon: true,
		})
	})

	it("selects both workspaces when a diff supplies the old and new paths of a move", () => {
		const scope = selectCIScope(workspaces, files, ["packages/core/lib/old.ts", "packages/corpus/lib/new.ts"], [])

		expect(scope.affected).toContain("packages/core")
		expect(scope.affected).toContain("packages/corpus")
	})

	const withMTF = [...workspaces, { name: "@mailwoman/mtf", directory: "packages/mtf", dependencies: [] }]

	it.each(["packages/mtf/crates/mtf-channels/src/anchor.rs", "packages/mtf/crates/mtf-core/Cargo.toml"])(
		"selects the rust job for %s, an mtf crate input",
		(file) => {
			expect(selectCIScope(withMTF, files, [file], [])).toMatchObject({ full: false, rust: true })
		}
	)

	it("selects the rust job and core's suites for a change to core's Deflate64 crate", () => {
		const scope = selectCIScope(workspaces, files, ["packages/core/crates/deflate64-wasm/src/lib.rs"], [])

		expect(scope).toMatchObject({ full: false, rust: true })
		expect(scope.affected).toContain("packages/core")
	})

	it("selects the rust job and neural's suites for a change to a neural crate", () => {
		const withNeural = [...workspaces, { name: "@mailwoman/neural", directory: "packages/neural", dependencies: [] }]
		const scope = selectCIScope(withNeural, files, ["packages/neural/crates/mailwoman-parse/src/lib.rs"], [])

		expect(scope).toMatchObject({ full: false, rust: true })
		expect(scope.affected).toContain("packages/neural")
	})

	it.each([
		"packages/recognizer/crates/recognizer-core/src/engine.rs",
		"packages/recognizer/crates/recognizer-build/src/main.rs",
		"packages/recognizer/lib/primitives.generated.ts",
		"packages/recognizer/data/artifacts/primitives.rca1",
	])("selects the rust job for %s, a recognizer crate input or generated file", (file) => {
		const withRecognize = [
			...workspaces,
			{ name: "@mailwoman/recognizer", directory: "packages/recognizer", dependencies: [] },
		]

		const scope = selectCIScope(withRecognize, files, [file], [])

		expect(scope).toMatchObject({ full: false, rust: true })
		expect(scope.affected).toContain("packages/recognizer")
	})

	it.each([
		"packages/mtf/crates/mtf-channels/src/finders.rs",
		"packages/postcode/data/artifacts/postal.rca1",
		"packages/postcode/data/definitions/postal.definition.json",
		"test/fixtures/postcode-agreement.json",
		"test/fixtures/code-unit-parity.json",
	])("selects the rust job for %s, an input of the encoder's postal finders", (file) => {
		expect(selectCIScope(withMTF, files, [file], []).rust).toBe(true)
	})

	it.each(["Cargo.toml", "Cargo.lock", "rust-toolchain.toml"])(
		"selects the rust job and every suite for %s, a root cargo workspace file",
		(file) => {
			expect(selectCIScope(withMTF, files, [file], [])).toMatchObject({ full: true, rust: true })
		}
	)

	it.each(["packages/trainer/crates/trainer-export/src/quantize.rs", "packages/trainer/crates/trainer-cli/Cargo.toml"])(
		"selects only the job that tests the trainer crates for %s",
		(file) => {
			expect(selectCIScope(workspaces, files, [file], [])).toMatchObject({
				full: false,
				rust: true,
				fast: false,
				slow: false,
			})
		}
	)

	it("selects every suite for a trainer data table, which the JavaScript tests read too", () => {
		expect(selectCIScope(workspaces, files, ["packages/trainer/data/postcode-layouts.json"], [])).toMatchObject({
			full: true,
			rust: true,
		})
	})

	it("leaves the rust job unselected for an mtf change outside the crates", () => {
		expect(selectCIScope(withMTF, files, ["packages/mtf/lib/index.ts"], [])).toMatchObject({
			full: false,
			rust: false,
		})
	})

	it("selects every suite for main and dispatched runs, including empty test populations", () => {
		expect(selectCIScope(workspaces, [], [], [], true)).toMatchObject({
			full: true,
			fast: true,
			slow: true,
			earth: true,
			rust: true,
			formal: true,
		})
	})

	it.each(["formal/Formal/Decoder/Viterbi.lean", "formal/lakefile.toml"])(
		"selects only the formal job for %s without triggering full suites",
		(file) => {
			expect(selectCIScope(workspaces, files, [file], [])).toMatchObject({
				full: false,
				formal: true,
				fast: false,
				slow: false,
				rust: false,
			})
		}
	)

	it("selects the formal job alongside existing suites for verified TS and Rust modules", () => {
		expect(selectCIScope(workspaces, files, ["packages/core/lib/decoder/containment.ts"], [])).toMatchObject({
			full: false,
			formal: true,
		})

		expect(selectCIScope(workspaces, files, ["packages/trainer/crates/trainer-model/src/crf.rs"], [])).toMatchObject({
			full: false,
			rust: true,
			formal: true,
		})
	})

	it("leaves the formal job unselected for unrelated workspace edits", () => {
		expect(selectCIScope(workspaces, files, ["packages/core/lib/path.ts"], [])).toMatchObject({
			full: false,
			formal: false,
		})
	})

	it("scopes workspace-local manifest and lockfile diffs to the workspace and its consumers", () => {
		const scope = selectCIScope(
			workspaces,
			files,
			["packages/corpus/package.json", "yarn.lock"],
			["packages/corpus"],
			false,
			{
				"packages/corpus/package.json": { workspaces: ["@mailwoman/corpus"], fullReason: null },
				"yarn.lock": { workspaces: ["@mailwoman/corpus"], fullReason: null },
			}
		)

		expect(scope).toMatchObject({
			full: false,
			reasons: [],
			affected: ["packages/corpus"],
			manifestAffected: ["packages/corpus"],
			fastFiles: ["packages/corpus/lib/adapter.test.ts"],
			slowFiles: ["packages/corpus/lib/adapter.integration.test.ts"],
			earth: false,
			react: false,
			rust: false,
			formal: false,
			smoke: true,
		})
	})

	it("selects rust or formal when a scoped manifest change reaches a workspace they execute via Yarn", () => {
		const withTargets: CIWorkspace[] = [
			...workspaces,
			{ name: "@mailwoman/recognizer", directory: "packages/recognizer", dependencies: ["@mailwoman/core"] },
			{ name: "@mailwoman/universe/formal", directory: "lib/formal", dependencies: ["@mailwoman/core"] },
		]

		const coreManifest = selectCIScope(withTargets, files, ["packages/core/package.json"], [], false, {
			"packages/core/package.json": { workspaces: ["@mailwoman/core"], fullReason: null },
		})

		expect(coreManifest).toMatchObject({
			full: false,
			rust: true,
			formal: true,
		})

		expect(coreManifest.manifestAffected).toContain("packages/core")
		expect(coreManifest.manifestAffected).toContain("packages/recognizer")
		expect(coreManifest.manifestAffected).toContain("lib/formal")
	})

	it("keeps full scope and records the classifier reason when a manifest or lockfile diff is global", () => {
		const scope = selectCIScope(workspaces, files, ["yarn.lock"], [], false, {
			"yarn.lock": {
				workspaces: [],
				fullReason:
					"The change to yarn.lock requires every suite because non-workspace stanza vitest@npm:5.1.2 changed.",
			},
		})

		expect(scope.full).toBe(true)

		expect(scope.reasons).toEqual([
			"The change to yarn.lock requires every suite because non-workspace stanza vitest@npm:5.1.2 changed.",
		])
	})
})

describe("readCIWorkspaces", () => {
	it("records what each module reads at runtime, from its effect edges and the paths a test builds", async () => {
		await using directory = await temporaryDirectory("ci-runtime-inputs-")
		const root = directory.path
		await writeLocalJSONFile({ workspaces: ["packages/*"] }, root("package.json"))
		await writeLocalJSONFile({ name: "reader" }, root("packages/reader/package.json"))
		const testFile = "packages/reader/lib/fixture.test.ts"
		const sourceFile = "packages/reader/lib/fixture.ts"

		await writeLocalTextFile(
			[
				'import { readLocalJSONFile } from "@mailwoman/core/fs/readers"',
				'import { repoRootPath } from "@mailwoman/core/paths"',
				'import { resolvePath } from "path-ts"',
				'await readLocalJSONFile(resolvePath(import.meta.dirname, "fixtures", "row.json"))',
				'scan(repoRootPath("packages", "codex"))',
			].join("\n"),
			root(testFile)
		)

		await writeLocalTextFile(
			[
				'import { readLocalTextFile } from "@mailwoman/core/fs/readers"',
				'import { repoRootPath } from "@mailwoman/core/paths"',
				"export const load = (path = repoRootPath()) => readLocalTextFile(path)",
			].join("\n"),
			root(sourceFile)
		)

		const graph = await readCIWorkspaces(root.toString(), [sourceFile, testFile])

		expect(graph.find((workspace) => workspace.name === "reader")?.runtimeReads).toEqual({
			[testFile]: {
				unbounded: null,
				paths: ["packages/codex", "packages/reader/lib/fixtures/row.json"],
				exact: [],
				dataRoot: false,
			},
			// The library function reads what its caller passes, and its default is the repository root.
			[sourceFile]: { unbounded: null, paths: [""], exact: [], dataRoot: false },
		})
	})

	it("refuses an effect-loads comment that declares a path the checkout lacks", async () => {
		await using directory = await temporaryDirectory("ci-runtime-inputs-")
		const root = directory.path
		await writeLocalJSONFile({ workspaces: ["packages/*"] }, root("package.json"))
		await writeLocalJSONFile({ name: "reader" }, root("packages/reader/package.json"))
		const sourceFile = "packages/reader/lib/router.ts"

		await writeLocalTextFile(
			"export function load(name) {\n\t// effect-loads: packages/reader/lib/commands\n\treturn import(name)\n}",
			root(sourceFile)
		)

		await expect(readCIWorkspaces(root.toString(), [sourceFile])).rejects.toThrow(
			"declares effect-loads: packages/reader/lib/commands"
		)

		await writeLocalTextFile("export const fetch = 1", root("packages/reader/lib/commands/fetch.ts"))
		await expect(readCIWorkspaces(root.toString(), [sourceFile])).resolves.toBeDefined()
	})

	it("records no runtime reads for a module that imports an effect interface without calling it", async () => {
		await using directory = await temporaryDirectory("ci-runtime-inputs-")
		const root = directory.path
		await writeLocalJSONFile({ workspaces: ["packages/*"] }, root("package.json"))
		await writeLocalJSONFile({ name: "reader" }, root("packages/reader/package.json"))
		const sourceFile = "packages/reader/lib/fixture.ts"
		const testFile = "packages/reader/lib/fixture.test.ts"
		await writeLocalTextFile('import { readLocalJSONFile } from "@mailwoman/core/fs/readers"', root(sourceFile))
		await writeLocalTextFile("// readLocalJSONFile from @mailwoman/core/fs/readers", root(testFile))
		const graph = await readCIWorkspaces(root.toString(), [sourceFile, testFile])
		expect(graph.find((workspace) => workspace.name === "reader")?.runtimeReads).toBeUndefined()
	})

	it("gives each root tool tree its own test selection", async () => {
		await using directory = await temporaryDirectory("ci-tools-")
		const root = directory.path
		await writeLocalJSONFile({ workspaces: ["packages/*"] }, root("package.json"))
		await writeLocalJSONFile({ name: "a" }, root("packages/a/package.json"))
		await writeLocalTextFile("export const value = 1", root("lib/first/value.ts"))
		await writeLocalTextFile("export const value = 2", root("lib/second/value.ts"))
		const toolFiles = ["lib/first/value.ts", "lib/second/value.ts"]
		const graph = await readCIWorkspaces(root.toString(), toolFiles)

		const scope = selectCIScope(
			graph,
			[...toolFiles, "lib/first/value.test.ts", "lib/second/value.test.ts"],
			[toolFiles[0]!],
			[]
		)

		expect(scope.full).toBe(false)
		expect(scope.fastFiles).toEqual(["lib/first/value.test.ts"])
		expect(scope.rust).toBe(false)
	})

	it("adds literal test imports, dynamic imports, and relative imports to manifest dependencies", async () => {
		await using directory = await temporaryDirectory("ci-workspaces-")
		const root = directory.path

		await writeLocalJSONFile({ workspaces: ["packages/*"] }, root("package.json"))
		await writeLocalJSONFile({ name: "a", devDependencies: { b: "workspace:*" } }, root("packages/a/package.json"))
		await writeLocalJSONFile({ name: "b" }, root("packages/b/package.json"))
		await writeLocalJSONFile({ name: "c" }, root("packages/c/package.json"))

		await writeLocalTextFile('import "c/value";\nawait import("c/other");\n', root("packages/a/lib/value.test.ts"))

		await writeLocalTextFile('export { value } from "../../c/lib/value.ts";\n', root("packages/b/lib/value.ts"))

		const graph = await readCIWorkspaces(root.toString(), ["packages/a/lib/value.test.ts", "packages/b/lib/value.ts"])

		expect(graph.find((workspace) => workspace.name === "a")?.dependencies).toEqual(["b", "c"])

		expect(graph.find((workspace) => workspace.name === "b")?.dependencies).toEqual(["c"])
	})

	it("raises an error when a requested source file cannot be read", async () => {
		await using directory = await temporaryDirectory("ci-unreadable-")
		const root = directory.path

		await writeLocalJSONFile({ workspaces: ["packages/*"] }, root("package.json"))
		await writeLocalJSONFile({ name: "a" }, root("packages/a/package.json"))

		await expect(readCIWorkspaces(root.toString(), ["packages/a/lib/missing.ts"])).rejects.toThrow(/ENOENT/u)
	})
})
