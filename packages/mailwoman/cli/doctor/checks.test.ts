// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ObligationClass } from "@mailwoman/license/mixed"
import { ByteFormatter } from "@mailwoman/platform-node/fs/formatters"
import { describe, expect, it } from "vitest"

import {
	assembleReport,
	checkPOI,
	CheckStatus,
	computeExitCode,
	dataRootCheck,
	gazetteerCheck,
	layerLicenseCheck,
	localeOverlayCheck,
	mixedLayerCheck,
	nativeRuntimeCheck,
	nodeVersionCheck,
	obligationPostureCheck,
	onnxRuntimeCheck,
	parseVersion,
	parseVersionFloor,
	versionMeetsFloor,
	weightsCheck,
	type DoctorCheck,
} from "#doctor"

/**
 * A prefix other than the bare program name, so a fix that ignores its argument fails the assertion.
 */
const PREFIX = "npx mailwoman"

describe("version parsing + floor comparison", () => {
	it("parses a floor out of an engines range", () => {
		expect(parseVersionFloor(">=24.18.0")).toEqual({ major: 24, minor: 18, patch: 0 })
		expect(parseVersionFloor(">= 24")).toEqual({ major: 24, minor: 0, patch: 0 })
		expect(parseVersionFloor("^20.5")).toEqual({ major: 20, minor: 5, patch: 0 })
	})

	it("parses a bare runtime version", () => {
		expect(parseVersion("24.18.2")).toEqual({ major: 24, minor: 18, patch: 2 })
		expect(parseVersion("v24")).toBeNull()
	})

	it("Compares major → minor → patch", () => {
		expect(versionMeetsFloor("24.18.0", ">=24.18.0")).toBe(true)
		expect(versionMeetsFloor("24.18.2", ">=24.18.0")).toBe(true)
		expect(versionMeetsFloor("25.0.0", ">=24.18.0")).toBe(true)
		expect(versionMeetsFloor("24.17.9", ">=24.18.0")).toBe(false)
		expect(versionMeetsFloor("23.99.99", ">=24.18.0")).toBe(false)
		expect(versionMeetsFloor("24.18.0", ">=24.18.5")).toBe(false)
	})
})

describe("weightsCheck (core)", () => {
	it("ok when both files resolve non-empty", () => {
		const c = weightsCheck({
			resolved: { source: "package:@mailwoman/neural-weights-en-us", modelPath: "/m", tokenizerPath: "/t" },
			modelSize: 35_800_000,
			tokenizerSize: 800_000,
			error: null,
		})

		expect(c.status).toBe(CheckStatus.OK)
		expect(c.core).toBe(true)
		expect(c.fix).toBeNull()
		expect(c.detail).toContain("35.8 MB")
	})

	it("missing when resolution threw", () => {
		const c = weightsCheck({
			resolved: null,
			modelSize: null,
			tokenizerSize: null,
			error: "Could not resolve @mailwoman/neural-weights-en-us\nInstall it via ...",
		})

		expect(c.status).toBe(CheckStatus.Missing)
		expect(c.fix).toContain("npm install @mailwoman/neural-weights-en-us")

		expect(c.detail).toBe("Could not resolve @mailwoman/neural-weights-en-us")
	})

	it("degraded when a resolved file is empty", () => {
		const c = weightsCheck({
			resolved: { source: "package:x", modelPath: "/m", tokenizerPath: "/t" },
			modelSize: 0,
			tokenizerSize: 800_000,
			error: null,
		})

		expect(c.status).toBe(CheckStatus.Degraded)
		expect(c.fix).toBeDefined()
	})
})

describe("localeOverlayCheck (informational, never core)", () => {
	it("ok + no fix when resolvable", () => {
		const c = localeOverlayCheck({
			locale: "fr-fr",
			packageName: "@mailwoman/neural-weights-fr-fr",
			resolved: true,
			source: "package:@mailwoman/neural-weights-fr-fr+base",
		})

		expect(c.status).toBe(CheckStatus.OK)
		expect(c.core).toBe(false)
		expect(c.fix).toBeNull()
	})

	it("missing + install fix when absent", () => {
		const c = localeOverlayCheck({
			locale: "fr-fr",
			packageName: "@mailwoman/neural-weights-fr-fr",
			resolved: false,
			source: null,
		})

		expect(c.status).toBe(CheckStatus.Missing)
		expect(c.core).toBe(false)
		expect(c.fix).toBe("npm install @mailwoman/neural-weights-fr-fr")
	})
})

describe("dataRootCheck (optional)", () => {
	it("ok when exists + writable", () => {
		const c = dataRootCheck({ path: "/data", exists: true, writable: true, fromEnv: true })
		expect(c.status).toBe(CheckStatus.OK)
		expect(c.detail).toContain("$MAILWOMAN_DATA_ROOT")
	})

	it("missing when the dir does not exist", () => {
		const c = dataRootCheck({ path: "/data", exists: false, writable: false, fromEnv: false })
		expect(c.status).toBe(CheckStatus.Missing)
		expect(c.fix).toContain("mkdir -p /data")
		expect(c.detail).toContain("default")
	})

	it("degraded when present but not writable", () => {
		const c = dataRootCheck({ path: "/data", exists: true, writable: false, fromEnv: false })
		expect(c.status).toBe(CheckStatus.Degraded)
		expect(c.fix).toContain("chmod")
	})
})

describe("gazetteerCheck (optional)", () => {
	it("ok on an env-resolved candidate.db", () => {
		const c = gazetteerCheck(
			{
				envCandidate: { path: "/wof/candidate.db", sizeBytes: 1_400_000_000 },
				conventionCandidate: null,
				wofDatabase: null,
				probed: ["/wof/candidate.db"],
			},
			PREFIX
		)

		expect(c.status).toBe(CheckStatus.OK)
		expect(c.detail).toContain("candidate.db")

		expect(c.detail).toContain(ByteFormatter.formatSI(1_400_000_000))
	})

	it("ok on a discovered WOF database", () => {
		const c = gazetteerCheck(
			{
				envCandidate: null,
				conventionCandidate: null,
				wofDatabase: { path: "/wof/admin.db", sizeBytes: null },
				probed: ["/wof/admin.db"],
			},
			PREFIX
		)

		expect(c.status).toBe(CheckStatus.OK)
		expect(c.detail).toContain("WOF admin database")
	})

	it("ok on a convention-path candidate.db with no env set", () => {
		const c = gazetteerCheck(
			{
				envCandidate: null,
				conventionCandidate: "/data/wof/candidate.db",
				wofDatabase: null,
				probed: ["/data/wof/admin.db", "/data/wof/candidate.db"],
			},
			PREFIX
		)

		expect(c.status).toBe(CheckStatus.OK)
		expect(c.detail).toContain("/data/wof/candidate.db")
		expect(c.fix).toBeNull()
	})

	it("prefers a convention-path candidate.db over a WOF database, matching resolution precedence", () => {
		const c = gazetteerCheck(
			{
				envCandidate: null,
				conventionCandidate: "/data/wof/candidate.db",
				wofDatabase: { path: "/data/wof/admin.db", sizeBytes: null },
				probed: ["/data/wof/admin.db", "/data/wof/candidate.db"],
			},
			PREFIX
		)

		expect(c.status).toBe(CheckStatus.OK)
		expect(c.detail).toContain("candidate.db")
		expect(c.detail).not.toContain("WOF admin database")
	})

	it("missing with the data-pull hint when nothing found", () => {
		const c = gazetteerCheck(
			{ envCandidate: null, conventionCandidate: null, wofDatabase: null, probed: ["/a", "/b"] },
			PREFIX
		)

		expect(c.status).toBe(CheckStatus.Missing)
		expect(c.fix).toBe("npx mailwoman data pull places")
		expect(c.detail).toContain("2 paths")
	})
})

describe("checkPOI (optional)", () => {
	it("ok with manifest identity when the layer opens", () => {
		const c = checkPOI(
			{
				path: "/poi/poi.db",
				exists: true,
				manifest: {
					name: "poi",
					version: "2026-07-20a",
					sourceVintage: "2026-07",
					license: "CDLA-Permissive-2.0",
					attribution: "Overture Maps Foundation",
				},
				error: null,
			},
			PREFIX
		)

		expect(c.status).toBe(CheckStatus.OK)
		expect(c.detail).toContain("poi v2026-07-20a")
		expect(c.detail).toContain("vintage 2026-07")
	})

	it("missing with a build/download fix when absent", () => {
		const c = checkPOI({ path: "/poi/poi.db", exists: false, manifest: null, error: null }, PREFIX)
		expect(c.status).toBe(CheckStatus.Missing)
		expect(c.fix).toBe("npx mailwoman gazetteer build poi   (or: npx mailwoman data pull poi)")
	})

	it("degraded when present but the manifest is unreadable", () => {
		const c = checkPOI(
			{
				path: "/poi/poi.db",
				exists: true,
				manifest: null,
				error: "layer manifest: expected exactly 1 row, found 0",
			},
			PREFIX
		)

		expect(c.status).toBe(CheckStatus.Degraded)
		expect(c.detail).toContain("unreadable")
	})
})

describe("runtime checks (core)", () => {
	it("nodeVersionCheck ok at/above the floor", () => {
		const c = nodeVersionCheck({ nodeVersion: "24.18.0", enginesFloor: ">=24.18.0" })
		expect(c.status).toBe(CheckStatus.OK)
		expect(c.core).toBe(true)
	})

	it("nodeVersionCheck degraded below the floor", () => {
		const c = nodeVersionCheck({ nodeVersion: "22.0.0", enginesFloor: ">=24.18.0" })
		expect(c.status).toBe(CheckStatus.Degraded)
		expect(c.core).toBe(true)
		expect(c.fix).toContain(">=24.18.0")
	})

	it("nativeRuntimeCheck ok when native addon or WASM fallback is available", () => {
		const native = nativeRuntimeCheck({ nativeLoadable: true, wasmAvailable: true })
		expect(native.status).toBe(CheckStatus.OK)
		expect(native.core).toBe(true)

		const wasm = nativeRuntimeCheck({ nativeLoadable: false, wasmAvailable: true })
		expect(wasm.status).toBe(CheckStatus.OK)
		expect(wasm.core).toBe(true)
		expect(wasm.detail).toContain("WebAssembly")

		const degraded = nativeRuntimeCheck({ nativeLoadable: false, wasmAvailable: false })
		expect(degraded.status).toBe(CheckStatus.Degraded)
		expect(degraded.core).toBe(true)
		expect(degraded.consequence).toBeTruthy()
	})

	it("onnxRuntimeCheck ok when loadable and optional missing when absent", () => {
		const ok = onnxRuntimeCheck({ loadable: true, error: null })
		expect(ok.status).toBe(CheckStatus.OK)
		expect(ok.core).toBe(false)

		const missing = onnxRuntimeCheck({ loadable: false, error: "Cannot find module 'onnxruntime-node'" })
		expect(missing.status).toBe(CheckStatus.Missing)
		expect(missing.core).toBe(false)
		expect(missing.fix).toContain("onnxruntime-node")
	})
})

describe("computeExitCode + assembleReport (meaning-of-zero)", () => {
	const ok = (id: string, core: boolean): DoctorCheck => ({
		id,
		label: id,
		status: CheckStatus.OK,
		detail: "",
		consequence: null,
		fix: null,
		core,
		license: null,
	})

	const bad = (id: string, core: boolean, status: CheckStatus): DoctorCheck => ({
		id,
		label: id,
		status,
		detail: "",
		consequence: null,
		fix: "x",
		core,
		license: null,
	})

	it("exits 0 when every core check is ok — optional gaps are ignored", () => {
		const checks = [
			ok("weights", true),
			ok("node-version", true),
			ok("neural-runtime", true),
			bad("onnxruntime", false, CheckStatus.Missing),
			bad("gazetteer", false, CheckStatus.Missing),
			bad("poi-layer", false, CheckStatus.Degraded),
		]

		expect(computeExitCode(checks)).toBe(0)
		expect(assembleReport(checks).exitCode).toBe(0)
	})

	it("exits 1 when a core check is missing", () => {
		const checks = [bad("weights", true, CheckStatus.Missing), ok("node-version", true), ok("neural-runtime", true)]
		expect(computeExitCode(checks)).toBe(1)
	})

	it("exits 1 when a core check is degraded", () => {
		const checks = [ok("weights", true), bad("neural-runtime", true, CheckStatus.Degraded)]
		expect(computeExitCode(checks)).toBe(1)
	})
})

describe("Every failing check states its consequence", () => {
	const failing: Array<[string, DoctorCheck]> = [
		[
			"weights absent",
			weightsCheck({
				resolved: null,
				modelSize: null,
				tokenizerSize: null,
				error: "Could not resolve @mailwoman/neural-weights-en-us",
			}),
		],
		[
			"weights empty",
			weightsCheck({
				resolved: { source: "package:x", modelPath: "/m", tokenizerPath: "/t" },
				modelSize: 0,
				tokenizerSize: 0,
				error: null,
			}),
		],
		["node below floor", nodeVersionCheck({ nodeVersion: "20.0.0", enginesFloor: ">=24.18.0" })],
		["onnx unloadable", onnxRuntimeCheck({ loadable: false, error: "boom" })],
		["data root absent", dataRootCheck({ path: "/nope", exists: false, writable: false, fromEnv: false })],
		["data root read-only", dataRootCheck({ path: "/ro", exists: true, writable: false, fromEnv: true })],
		[
			"gazetteer absent",
			gazetteerCheck(
				{ envCandidate: null, conventionCandidate: null, wofDatabase: null, probed: ["/a", "/b"] },
				PREFIX
			),
		],
		["poi absent", checkPOI({ path: "/poi.db", exists: false, manifest: null, error: null }, PREFIX)],
		["poi unreadable", checkPOI({ path: "/poi.db", exists: true, manifest: null, error: "not a database" }, PREFIX)],
		[
			"overlay absent",
			localeOverlayCheck({
				locale: "fr-fr",
				packageName: "@mailwoman/neural-weights-fr-fr",
				resolved: false,
				source: null,
			}),
		],
	]

	for (const [name, check] of failing) {
		it(`${name} reports its consequence and fix`, () => {
			expect(check.status).not.toBe(CheckStatus.OK)
			expect(check.consequence).toBeTruthy()
			expect(check.fix).toBeTruthy()
		})
	}

	it("a passing check carries no consequence — there is nothing to lose", () => {
		const c = nodeVersionCheck({ nodeVersion: "24.18.0", enginesFloor: ">=24.18.0" })
		expect(c.status).toBe(CheckStatus.OK)
		expect(c.consequence).toBeNull()
	})
})

describe("mixedLayerCheck", () => {
	const observation = {
		license: "LicenseRef-US-Mixed",
		country: "US",
		version: "2026-11-13",
		error: null,
		noticePath: "/data/db/addresses/us/2026-11-13/NOTICE.txt",
		noticePresent: false,
		bomURL: "https://mailwoman.post/sbom/mailwoman-data-11.2.0.cdx.json",
	}

	const tally = (unknown: number) => [
		{ obligationClass: ObligationClass.Unknown, sources: unknown, records: unknown * 10 },
		{ obligationClass: ObligationClass.ShareAlike, sources: 0, records: 0 },
		{ obligationClass: ObligationClass.Attribution, sources: 2, records: 20 },
		{ obligationClass: ObligationClass.None, sources: 3000, records: 30_000 },
	]

	it("prints one line of counts by obligation class, not a line per source, and points to the notice and BOM", () => {
		const check = mixedLayerCheck({ ...observation, tally: tally(0) })

		expect(check.status).toBe(CheckStatus.OK)
		expect(check.detail).toBe("LicenseRef-US-Mixed · 3,002 sources by obligation: attribution 2, none 3,000")
		expect(check.license?.attribution).toContain("situs attribution-manifest --layer-version 2026-11-13")
		expect(check.license?.attribution).toContain(observation.bomURL)
		expect(check.consequence).toBeNull()
	})

	it("degrades while any source's terms are unknown", () => {
		const check = mixedLayerCheck({ ...observation, tally: tally(5) })

		expect(check.status).toBe(CheckStatus.Degraded)
		expect(check.detail).toContain("unknown 5")
		expect(check.license?.recognized).toBe(false)
	})

	it("degrades, naming the error, when the layer's sources could not be read", () => {
		const check = mixedLayerCheck({ ...observation, tally: null, error: "ATTRIBUTION.json is absent\nstack" })

		expect(check.status).toBe(CheckStatus.Degraded)
		expect(check.detail).toContain("ATTRIBUTION.json is absent")
	})
})

describe("layerLicenseCheck", () => {
	it("reports an artifact built under another name as degraded, naming the file, and never as coverage absence", () => {
		const check = layerLicenseCheck({
			id: "soil",
			label: "Soil capability (NRCS SSURGO)",
			path: "/data/soil/soil.db",
			manifest: null,
			error: null,
			alternates: ["soil-ia.db"],
		})

		expect(check.status).toBe("degraded")
		expect(check.detail).toContain("soil-ia.db")
		expect(check.consequence).toContain("attaches nothing")
	})

	it("summarizes a recognized license and reports an unrecognized one as degraded", () => {
		const identity = {
			name: "soil",
			version: "2026-08",
			sourceVintage: "2026-08",
			license: "LicenseRef-USGov-Public-Domain",
			attribution: "USDA NRCS",
			path: "/data/soil/soil.db",
			exists: true,
		}

		const ok = layerLicenseCheck({
			id: "soil",
			label: "Soil",
			path: "/data/soil/soil.db",
			manifest: identity,
			error: null,
			alternates: null,
		})

		const odd = layerLicenseCheck({
			id: "soil",
			label: "Soil",
			path: "/data/soil/soil.db",
			manifest: { ...identity, license: "PDDL-1.0-USGov-NRCS" },
			error: null,
			alternates: null,
		})

		expect(ok.status).toBe("ok")
		expect(ok.license?.recognized).toBe(true)
		expect(odd.status).toBe("degraded")
		expect(odd.license?.recognized).toBe(false)
	})
})

describe("obligationPostureCheck (informational)", () => {
	it("ok when every layer on disk satisfies the refusal", () => {
		const check = obligationPostureCheck({
			refuse: ["share-alike"],
			layers: [
				{ subject: "poi", expression: "CDLA-Permissive-2.0" },
				{ subject: "flood", expression: "OGL-UK-3.0" },
			],
			unreadable: [],
		})

		expect(check.status).toBe(CheckStatus.OK)
		expect(check.core).toBe(false)
		expect(check.detail).toBe("refusing share-alike: 2 layer(s) on disk satisfy it")
	})

	it("degraded when a layer carries the refused class, naming the identifier", () => {
		// The lab host's candidate.db has an ODbL-1.0 expression.
		const check = obligationPostureCheck({
			refuse: ["share-alike"],
			layers: [{ subject: "candidate", expression: "ODbL-1.0 AND CDLA-Permissive-2.0 AND CC-BY-4.0" }],
			unreadable: [],
		})

		expect(check.status).toBe(CheckStatus.Degraded)
		expect(check.detail).toContain("candidate: ODbL-1.0 carries share-alike")
		expect(check.fix).toContain("MAILWOMAN_DATA_POLICY")
	})

	it("degraded when a layer carries a refused data-residency obligation", () => {
		const check = obligationPostureCheck({
			refuse: ["data-residency"],
			layers: [{ subject: "kr-coords", expression: "LicenseRef-KR-Juso-Coordinates-Domestic-Only" }],
			unreadable: [],
		})

		expect(check.status).toBe(CheckStatus.Degraded)
		expect(check.detail).toContain("kr-coords: LicenseRef-KR-Juso-Coordinates-Domestic-Only carries data-residency")
		expect(check.fix).toContain("MAILWOMAN_DATA_POLICY")
	})

	it("degraded when a layer states no readable terms, because it cannot be said to satisfy anything", () => {
		const check = obligationPostureCheck({
			refuse: ["unresolved"],
			layers: [{ subject: "poi", expression: "CDLA-Permissive-2.0" }],
			unreadable: ["/data/ban/address-points-fr.db"],
		})

		expect(check.status).toBe(CheckStatus.Degraded)
		expect(check.detail).toContain("1 state no readable terms (/data/ban/address-points-fr.db)")
	})
})
