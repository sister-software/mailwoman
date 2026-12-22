// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { BUNDLE_ALIASES, BUNDLES, resolveBundle, resolveBundleName } from "#data/published/bundles"
import {
	buildPublishedCatalog,
	CATALOG_MANIFEST_PATH,
	catalogManifestURL,
	loadPublishedCatalog,
	parsePublishedCatalog,
} from "#data/published/catalog"
import { FixtureRegistry } from "#test-kit/fixture-registry"

describe("bundle aliases", () => {
	it("resolves retired `candidate` to canonical `places` while leaving canonical names unchanged", () => {
		expect(resolveBundleName("places")).toBe("places")
		expect(resolveBundleName("candidate")).toBe("places")
		expect(resolveBundleName("unknown")).toBe("unknown")

		const aliased = resolveBundle("candidate")

		expect(aliased.name).toBe("places")
		expect(aliased.bundle).toBe(BUNDLES["places"])
		expect(aliased.aliasUsed).toBe("candidate")

		const canonical = resolveBundle("places")

		expect(canonical.name).toBe("places")
		expect(canonical.aliasUsed).toBeNull()
	})
})

describe("published catalog manifest", () => {
	const registry = new FixtureRegistry()

	beforeAll(async () => {
		await registry.start()
	})

	afterAll(async () => {
		await registry[Symbol.asyncDispose]()
	})

	it("round-trips the bundled registry through buildPublishedCatalog and parsePublishedCatalog", () => {
		const built = buildPublishedCatalog(
			{
				...BUNDLES,
				licensedDemo: {
					...BUNDLES["places"]!,
					name: "licensedDemo",
					access: "licensed",
					tier: "tier:demo-streets",
				},
			},
			BUNDLE_ALIASES,
			"2026-12-17T00:00:00Z"
		)

		const parsed = parsePublishedCatalog(built)

		expect(parsed.schemaVersion).toBe(1)
		expect(Object.keys(parsed.bundles)).toEqual([...Object.keys(BUNDLES), "licensedDemo"])
		expect(parsed.aliases).toEqual({ candidate: "places" })
		expect(parsed.bundles["places"]?.rights.parts).toEqual(BUNDLES["places"]?.rights.parts)
		expect(parsed.bundles["poi"]?.sourceCensus).toEqual(BUNDLES["poi"]?.sourceCensus)
		expect(parsed.bundles["licensedDemo"]?.access).toBe("licensed")
		expect(parsed.bundles["licensedDemo"]?.tier).toBe("tier:demo-streets")
	})

	it("loads a live catalog from --host when catalog/v1.json is served", async () => {
		const custom = buildPublishedCatalog(
			{
				...BUNDLES,
				no: {
					...BUNDLES["us"]!,
					name: "no",
					countries: ["NO"],
					description: "Norwegian national address-point register.",
				},
			},
			BUNDLE_ALIASES,
			"2026-12-17T00:00:00Z"
		)

		registry.put(CATALOG_MANIFEST_PATH, Buffer.from(stringifyJSON(custom)))

		const loaded = await loadPublishedCatalog({ host: registry.baseURL })

		expect(loaded.source).toBe("remote")
		expect(loaded.url).toBe(catalogManifestURL(registry.baseURL))
		expect(Object.keys(loaded.manifest.bundles)).toContain("no")
	})

	it("falls back explicitly to the bundled snapshot when catalog/v1.json is absent (404)", async () => {
		const emptyRegistry = new FixtureRegistry()

		await emptyRegistry.start()

		try {
			const loaded = await loadPublishedCatalog({ host: emptyRegistry.baseURL })

			expect(loaded.source).toBe("bundled")
			expect(loaded.manifest.bundles["places"]).toBeDefined()
		} finally {
			await emptyRegistry[Symbol.asyncDispose]()
		}
	})

	it("refuses a 200 catalog response with an unsupported schema version instead of silently falling back", async () => {
		const corruptRegistry = new FixtureRegistry()

		corruptRegistry.put(CATALOG_MANIFEST_PATH, Buffer.from(stringifyJSON({ schemaVersion: 99, bundles: {} })))
		await corruptRegistry.start()

		try {
			await expect(loadPublishedCatalog({ host: corruptRegistry.baseURL })).rejects.toThrow(
				/unsupported published catalog schemaVersion/u
			)
		} finally {
			await corruptRegistry[Symbol.asyncDispose]()
		}
	})

	it("returns the bundled snapshot without network access when fetchLive is false", async () => {
		const loaded = await loadPublishedCatalog({ host: "http://127.0.0.1:1/", fetchLive: false })

		expect(loaded.source).toBe("bundled")
		expect(loaded.manifest.bundles["places"]).toBeDefined()
	})
})
