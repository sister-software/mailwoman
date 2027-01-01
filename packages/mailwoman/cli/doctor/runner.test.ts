// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { describe, expect, it } from "vitest"

import {
	CheckStatus,
	defaultDoctorDeps,
	describeEnvironment,
	runDoctor,
	type DoctorDeps,
	type DoctorCheck,
} from "#doctor"

function healthyDeps(): DoctorDeps {
	return {
		commandPrefix: async () => "npx mailwoman",
		exists: async () => true,
		fileSize: async () => 40_000_000,
		isWritable: async () => true,
		resolveWeights: async (locale) => ({
			source: `package:@mailwoman/neural-weights-${locale}`,
			modelPath: `/w/${locale}/model.onnx`,
			tokenizerPath: `/w/${locale}/tokenizer.model`,
		}),
		weightsPackageName: (locale) => `@mailwoman/neural-weights-${locale}`,
		dataRoot: () => ({ path: "/data", fromEnv: true }),
		envCandidatePath: async () => "/data/wof/candidate.db",
		conventionCandidatePath: async () => "/data/wof/candidate.db",
		wofExtractPaths: async () => ["/data/wof/admin.db"],
		poiPath: async () => "/data/poi/poi.db",
		readLayerIdentity: async () => ({
			name: "poi",
			version: "2026-07-20a",
			sourceVintage: "2026-07",
			license: "CDLA-Permissive-2.0",
			attribution: "Overture Maps Foundation",
		}),
		layerDatabases: async () => [{ id: "poi", label: "POI layer", path: "/data/poi/poi.db" }],
		layerAlternates: async () => [],
		addressPointDatabases: async () => [],
		runtimeLicense: async () => "AGPL-3.0-only OR LicenseRef-Commercial",
		licenseKey: async () => null,
		installationID: async () => null,
		confirmLicenseKeyPublished: async () => "unreachable",
		checkLicenseStatus: async () => "unknown",
		refusedObligations: () => [],
		probeNativeRuntime: async () => ({ nativeLoadable: true, wasmAvailable: true }),
		loadONNX: async () => {},
		mixedLayers: async () => [],
		nodeVersion: "24.18.0",
		enginesFloor: ">=24.18.0",
		overlayLocales: ["fr-fr"],
	}
}

const byID = (checks: DoctorCheck[], id: string): DoctorCheck => {
	const c = checks.find((x) => x.id === id)

	if (!c) throw new Error(`no check ${id}`)

	return c
}

describe("runDoctor (injected boundaries)", () => {
	it("All-healthy → every check ok, exit 0, 10 checks in render order", async () => {
		const report = await runDoctor(healthyDeps())
		expect(report.exitCode).toBe(0)

		expect(report.checks.map((c) => c.id)).toEqual([
			"node-version",
			"neural-runtime",
			"onnxruntime",
			"weights",
			"data-root",
			"gazetteer",
			"poi-layer",
			"license-mailwoman",
			"license-poi",
			"locale-overlay-fr-fr",
		])

		expect(report.checks.every((c) => c.status === CheckStatus.OK)).toBe(true)
	})

	it("Missing weights → core failure, exit 1, but optional layers still reported", async () => {
		const report = await runDoctor({
			...healthyDeps(),
			resolveWeights: async (locale) => {
				if (locale === "en-us") throw new Error("Could not resolve @mailwoman/neural-weights-en-us")

				return {
					source: "package:x",
					modelPath: "/m",
					tokenizerPath: "/t",
				}
			},
		})

		expect(report.exitCode).toBe(1)
		expect(byID(report.checks, "weights").status).toBe(CheckStatus.Missing)

		expect(byID(report.checks, "gazetteer").status).toBe(CheckStatus.OK)
	})

	it("ONNX binding unavailable → optional missing, exit 0 when native runtime is available", async () => {
		const report = await runDoctor({
			...healthyDeps(),
			loadONNX: async () => {
				throw new Error("Cannot find module 'onnxruntime-node'")
			},
		})

		expect(report.exitCode).toBe(0)
		expect(byID(report.checks, "neural-runtime").status).toBe(CheckStatus.OK)
		expect(byID(report.checks, "onnxruntime").status).toBe(CheckStatus.Missing)
	})

	it("Native addon and WASM unavailable → core degraded, exit 1", async () => {
		const report = await runDoctor({
			...healthyDeps(),
			probeNativeRuntime: async () => ({ nativeLoadable: false, wasmAvailable: false }),
		})

		expect(report.exitCode).toBe(1)
		expect(byID(report.checks, "neural-runtime").status).toBe(CheckStatus.Degraded)
	})

	it("gazetteer discovery falls back to a WOF database only when NO candidate.db is reachable", async () => {
		const report = await runDoctor({
			...healthyDeps(),
			envCandidatePath: async () => null,
			conventionCandidatePath: async () => null,
			exists: async (p) => p === "/data/wof/admin.db",
		})

		const gaz = byID(report.checks, "gazetteer")
		expect(gaz.status).toBe(CheckStatus.OK)
		expect(gaz.detail).toContain("WOF admin database")
	})

	it("Candidate.db at the convention path with no env set → ok (the trap this used to report is closed)", async () => {
		const report = await runDoctor({
			...healthyDeps(),

			envCandidatePath: async () => null,
			exists: async () => false,
			conventionCandidatePath: async () => "/data/wof/candidate.db",
			readLayerIdentity: async () => {
				throw new Error("unreachable — poi path does not exist")
			},
		})

		const gaz = byID(report.checks, "gazetteer")
		expect(gaz.status).toBe(CheckStatus.OK)
		expect(gaz.detail).toContain("/data/wof/candidate.db")
		expect(gaz.fix).toBeNull()
		expect(report.exitCode).toBe(0)
	})

	it("No gazetteer at all → optional missing, exit still 0 (core intact)", async () => {
		const report = await runDoctor({
			...healthyDeps(),
			envCandidatePath: async () => null,
			conventionCandidatePath: async () => null,
			exists: async () => false,
			readLayerIdentity: async () => {
				throw new Error("unreachable — poi path does not exist")
			},
		})

		expect(report.exitCode).toBe(0)
		expect(byID(report.checks, "gazetteer").status).toBe(CheckStatus.Missing)
		expect(byID(report.checks, "poi-layer").status).toBe(CheckStatus.Missing)
	})

	it("license posture: the open-source branch applies without a commercial agreement, and a layer's recorded license is summarized", async () => {
		const report = await runDoctor(healthyDeps())
		const runtime = byID(report.checks, "license-mailwoman")
		const poi = byID(report.checks, "license-poi")

		expect(runtime.license).toEqual({
			subject: "mailwoman",
			expression: "AGPL-3.0-only OR LicenseRef-Commercial",
			applied: "AGPL-3.0-only",
			obligations: ["attribution", "share_alike", "source_offer"],
			recognized: true,
			attribution: null,
			licensee: null,
			keyID: null,
			keyStatus: null,
			lid: null,
			lidStatus: null,
			installationID: null,
		})

		expect(poi.license).toEqual({
			subject: "poi",
			expression: "CDLA-Permissive-2.0",
			applied: "CDLA-Permissive-2.0",
			obligations: ["attribution"],
			recognized: true,
			attribution: "Overture Maps Foundation",
			licensee: null,
			keyID: null,
			keyStatus: null,
			lid: null,
			lidStatus: null,
		})
	})

	it("license posture: a valid key applies the commercial branch, names the licensee, and records the freshness answer", async () => {
		const valid = {
			status: "valid" as const,
			kid: "v9-deadbeef",
			payload: {
				v: 1 as const,
				kid: "v9-deadbeef",
				licensee: "Example Ltd",
				issued: "2026-09-03",
				expires: "2027-09-03",
				scope: "all" as const,
				terms: "LicenseRef-Commercial" as const,
			},
		}

		const asked: string[] = []

		const report = await runDoctor({
			...healthyDeps(),
			licenseKey: async () => valid,
			confirmLicenseKeyPublished: async (kid) => {
				asked.push(kid)

				return "listed"
			},
		})

		const check = byID(report.checks, "license-mailwoman")

		expect(asked).toEqual(["v9-deadbeef"])
		expect(check.status).toBe(CheckStatus.OK)

		expect(check.license).toMatchObject({
			applied: "LicenseRef-Commercial",
			obligations: ["attribution"],
			licensee: "Example Ltd",
			keyID: "v9-deadbeef",
			keyStatus: "valid",
		})

		expect(check.detail).toContain("confirmed by mailwoman.post")
	})

	it("license posture: the installation id is reported when the config root holds one", async () => {
		const installationID = "6f1e2a4c-9b3d-4e8f-a1c2-0d5e6f7a8b9c"
		const report = await runDoctor({ ...healthyDeps(), installationID: async () => installationID })
		const check = byID(report.checks, "license-mailwoman")

		expect(check.license?.installationID).toBe(installationID)
		expect(check.detail).toContain(`installation id ${installationID}`)

		const unminted = await runDoctor(healthyDeps())

		expect(byID(unminted.checks, "license-mailwoman").detail).not.toContain("installation id")
	})

	it("license posture: a self-service key reports the license's status as its own word; revoked degrades the check, unreachable does not, and a hand-issued key never asks", async () => {
		const lid = `lic_${"a".repeat(22)}`

		const selfService = {
			status: "valid" as const,
			kid: "v9-deadbeef",
			payload: {
				v: 1 as const,
				kid: "v9-deadbeef",
				licensee: "Example Ltd",
				issued: "2026-10-01",
				expires: "2026-11-15",
				scope: "all" as const,
				terms: "LicenseRef-Commercial" as const,
				lid,
				agreement: "commercial-2026-10",
			},
		}

		const asked: string[] = []

		const active = await runDoctor({
			...healthyDeps(),
			licenseKey: async () => selfService,
			confirmLicenseKeyPublished: async () => "listed",
			checkLicenseStatus: async (id) => {
				asked.push(id)

				return "active"
			},
		})

		const activeCheck = byID(active.checks, "license-mailwoman")

		expect(asked).toEqual([lid])
		expect(activeCheck.status).toBe(CheckStatus.OK)
		expect(activeCheck.detail).toContain("license active")
		expect(activeCheck.license).toMatchObject({ applied: "LicenseRef-Commercial", lid, lidStatus: "active" })

		const revoked = await runDoctor({
			...healthyDeps(),
			licenseKey: async () => selfService,
			confirmLicenseKeyPublished: async () => "listed",
			checkLicenseStatus: async () => "revoked",
		})

		const revokedCheck = byID(revoked.checks, "license-mailwoman")

		expect(revokedCheck.status).toBe(CheckStatus.Degraded)
		expect(revokedCheck.detail).toContain("online this license is revoked")
		expect(revokedCheck.consequence).toContain("offline")
		expect(revokedCheck.fix).toBe("npx mailwoman license refresh")

		expect(revokedCheck.license).toMatchObject({ applied: "LicenseRef-Commercial", lidStatus: "revoked" })

		const unreachable = await runDoctor({
			...healthyDeps(),
			licenseKey: async () => selfService,
			confirmLicenseKeyPublished: async () => "unreachable",
			checkLicenseStatus: async () => "unreachable",
		})

		const unreachableCheck = byID(unreachable.checks, "license-mailwoman")

		expect(unreachableCheck.status).toBe(CheckStatus.OK)
		expect(unreachableCheck.detail).toContain("license status unreachable")

		const unpublished = await runDoctor({
			...healthyDeps(),
			licenseKey: async () => selfService,
			confirmLicenseKeyPublished: async () => "unpublished",
			checkLicenseStatus: async () => "active",
		})

		const unpublishedCheck = byID(unpublished.checks, "license-mailwoman")

		expect(unpublishedCheck.status).toBe(CheckStatus.OK)
		expect(unpublishedCheck.detail).toContain("answers without a key register")
		expect(unpublishedCheck.license).toMatchObject({ applied: "LicenseRef-Commercial", keyStatus: "valid" })

		const handIssued = await runDoctor({
			...healthyDeps(),
			licenseKey: async () => ({
				...selfService,
				payload: { ...selfService.payload, lid: null, agreement: null },
			}),
			confirmLicenseKeyPublished: async () => "listed",
			checkLicenseStatus: async () => {
				throw new Error("a hand-issued key names no license")
			},
		})

		expect(byID(handIssued.checks, "license-mailwoman").license).toHaveProperty("lidStatus", null)
	})

	it("license posture: an expired, unknown or retired key reports its reason and the open-source branch applies", async () => {
		const payload = {
			v: 1 as const,
			kid: "v9-deadbeef",
			licensee: "Example Ltd",
			issued: "2025-09-03",
			expires: "2026-09-01",
			scope: "all" as const,
			terms: "LicenseRef-Commercial" as const,
		}

		const expired = await runDoctor({
			...healthyDeps(),
			licenseKey: async () => ({ status: "expired", kid: "v9-deadbeef", payload }),
		})

		const expiredCheck = byID(expired.checks, "license-mailwoman")

		expect(expiredCheck.status).toBe(CheckStatus.Degraded)
		expect(expiredCheck.license?.applied).toBe("AGPL-3.0-only")
		expect(expiredCheck.detail).toContain("expired on 2026-09-01")
		expect(expired.exitCode).toBe(0)

		const unknown = await runDoctor({
			...healthyDeps(),
			licenseKey: async () => ({
				status: "unknown_key",
				kid: "v9-00000000",
				reason: "signed by key id v9-00000000, which this build does not trust",
			}),
		})

		expect(byID(unknown.checks, "license-mailwoman").license).toMatchObject({
			applied: "AGPL-3.0-only",
			keyStatus: "unknown_key",
		})

		const retired = await runDoctor({
			...healthyDeps(),
			licenseKey: async () => ({ status: "valid", kid: "v9-deadbeef", payload: { ...payload, expires: "2030-01-01" } }),
			confirmLicenseKeyPublished: async () => "retired",
		})

		expect(byID(retired.checks, "license-mailwoman").license).toMatchObject({
			applied: "AGPL-3.0-only",
			keyStatus: "retired",
		})
	})

	it("license posture: the well-known register is never asked when no key is configured", async () => {
		let asked = 0

		await runDoctor({
			...healthyDeps(),
			confirmLicenseKeyPublished: async () => {
				asked++

				return "listed"
			},
		})

		expect(asked).toBe(0)
	})

	it("license posture: an absent layer gets no license line; a layer recording NOASSERTION is degraded, not guessed", async () => {
		const absent = await runDoctor({
			...healthyDeps(),
			layerDatabases: async () => [
				{ id: "poi", label: "POI layer", path: "/data/poi/poi.db" },
				{ id: "zoning", label: "Zoning (Ireland)", path: "/data/zoning/zoning-ireland.db" },
			],
			exists: async (path) => path !== "/data/zoning/zoning-ireland.db",
		})

		expect(absent.checks.some((c) => c.id === "license-zoning")).toBe(false)

		const unasserted = await runDoctor({
			...healthyDeps(),
			readLayerIdentity: async () => ({
				name: "zoning-ie-gzt",
				version: "2026-08",
				sourceVintage: "2026-08",
				license: "NOASSERTION",
				attribution: null,
			}),
		})

		const check = byID(unasserted.checks, "license-poi")

		expect(check.status).toBe(CheckStatus.Degraded)
		expect(check.license?.recognized).toBe(false)
		expect(unasserted.exitCode).toBe(0)
	})

	it("reports an OpenStreetMap address-point database with its credit and the share-alike terms", async () => {
		const osmPath = "/data/db/osm/address-points-nz-nz.db"

		const report = await runDoctor({
			...healthyDeps(),
			addressPointDatabases: async () => [
				{ id: "address-points-nz-nz", label: "Address points (address-points-nz-nz)", path: osmPath },
			],
			readLayerIdentity: async (path) =>
				path === osmPath
					? {
							name: "osm-address-points-nz-nz",
							version: "260806",
							sourceVintage: "2026-08-06",
							license: "ODbL-1.0",
							attribution: "© OpenStreetMap contributors",
						}
					: {
							name: "poi",
							version: "2026-07-20a",
							sourceVintage: "2026-07",
							license: "CDLA-Permissive-2.0",
							attribution: "Overture Maps Foundation",
						},
			refusedObligations: () => ["no-share-alike"],
		})

		const license = byID(report.checks, "license-address-points-nz-nz")

		expect(license.status).toBe(CheckStatus.OK)
		expect(license.detail).toContain("ODbL-1.0 · obligations: attribution, share_alike")
		expect(license.consequence).toContain('Credit "© OpenStreetMap contributors"')
		expect(license.consequence).toContain("offered under the same terms")

		// The POI layer records a permissive license, so the notice is specific to share-alike layers.
		expect(byID(report.checks, "license-poi").consequence).toBeNull()

		const posture = byID(report.checks, "obligation-posture")

		expect(posture.status).toBe(CheckStatus.Degraded)
		expect(posture.detail).toContain("address-points-nz-nz: ODbL-1.0 carries share-alike")
	})

	it("Poi.db present but manifest unreadable → degraded (not a hard error)", async () => {
		const report = await runDoctor({
			...healthyDeps(),
			readLayerIdentity: async () => {
				throw new Error("layer manifest: expected exactly 1 row, found 0")
			},
		})

		expect(report.exitCode).toBe(0)
		expect(byID(report.checks, "poi-layer").status).toBe(CheckStatus.Degraded)
	})
})

describe("defaultDoctorDeps — engines floor via package self-reference", () => {
	it("reads the real engines.node, not the >=0 fallback", async () => {
		const manifest = await readPackageJSON(import.meta.url, "mailwoman")

		expect(manifest.engines?.node).toBeTruthy()
		expect((await defaultDoctorDeps()).enginesFloor).toBe(manifest.engines!.node)
	})
})

describe("describeEnvironment (--verbose)", () => {
	it("reports the resolved paths through the same boundaries the checks used", async () => {
		const entries = await describeEnvironment(healthyDeps())
		const byKey = new Map(entries.map((entry) => [entry.key, entry]))

		expect(byKey.get("data root (resolved)")?.value).toBe("/data")
		expect(byKey.get("POI layer")?.value).toBe("/data/poi/poi.db")
		expect(byKey.get("weights model.onnx")?.value).toBe("/w/en-us/model.onnx")
		expect(byKey.get("weights tokenizer.model")?.value).toBe("/w/en-us/tokenizer.model")
		expect(byKey.get("node")?.value).toBe("v24.18.0")

		expect(byKey.get("WOF database [0]")).toEqual({
			key: "WOF database [0]",
			value: "/data/wof/admin.db",
			source: "on disk",
		})
	})

	it("keys with no value are present and marked, never dropped", async () => {
		const entries = await describeEnvironment({ ...healthyDeps(), conventionCandidatePath: async () => null })
		const convention = entries.find((entry) => entry.key === "candidate.db (convention)")

		expect(convention).toBeDefined()
		expect(convention?.value).toBeNull()
	})

	it("an unresolvable weights package is reported, not thrown", async () => {
		const entries = await describeEnvironment({
			...healthyDeps(),
			resolveWeights: async () => {
				throw new Error("Could not resolve @mailwoman/neural-weights-en-us")
			},
		})

		const weights = entries.find((entry) => entry.key === "weights")
		expect(weights?.value).toBeNull()
		expect(weights?.source).toContain("unresolvable")
	})
})

describe("obligation posture (a standing refusal)", () => {
	it("is absent when the installation refuses no class", async () => {
		const report = await runDoctor(healthyDeps())

		expect(report.checks.find((check) => check.id === "obligation-posture")).toBeUndefined()
	})

	it("reads the gazetteer in use and names the identifier that breaks the refusal", async () => {
		const report = await runDoctor({
			...healthyDeps(),
			refusedObligations: () => ["no-share-alike"],
			readLayerIdentity: async (path) =>
				path.includes("candidate")
					? {
							name: "candidate",
							version: "2026-09-15",
							sourceVintage: "fixture",
							license: "ODbL-1.0 AND CDLA-Permissive-2.0 AND CC-BY-4.0",
							attribution: null,
						}
					: {
							name: "poi",
							version: "2026-07-20a",
							sourceVintage: "2026-07",
							license: "CDLA-Permissive-2.0",
							attribution: "Overture Maps Foundation",
						},
		})

		const posture = byID(report.checks, "obligation-posture")

		expect(posture.status).toBe(CheckStatus.Degraded)
		expect(posture.detail).toContain("candidate: ODbL-1.0 carries share-alike")
		// Informational, so the exit code stays clean.
		expect(report.exitCode).toBe(0)
	})

	it("reports a class the variable misspells rather than throwing", async () => {
		const report = await runDoctor({ ...healthyDeps(), refusedObligations: () => ["copyleft"] })
		const posture = byID(report.checks, "obligation-posture")

		expect(posture.status).toBe(CheckStatus.Degraded)
		expect(posture.detail).toContain('unknown data policy "copyleft"')
	})
})
