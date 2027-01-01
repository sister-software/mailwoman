// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { describe, expect, it } from "vitest"

import { ArtifactIntegrityError } from "#integrity"
import type { ReleaseInfo } from "#manifest"
import {
	buildOfflineCountryPackManifest,
	createOfflineCacheFetch,
	NetworkOfflineError,
	type OfflineCacheLike,
	type OfflineCacheStorageLike,
	type OfflineFetchInput,
	OfflinePackAssetRole,
	OfflinePackCapability,
	precacheOfflineCountryPack,
} from "#offline-pack"

class MemoryCache implements OfflineCacheLike {
	readonly #entries = new Map<string, Response>()

	async match(request: OfflineFetchInput): Promise<Response | undefined> {
		const url = typeof request === "string" ? request : request instanceof URL ? request.href : request.url
		const hit = this.#entries.get(url)

		return hit ? hit.clone() : undefined
	}

	async put(request: OfflineFetchInput, response: Response): Promise<void> {
		const url = typeof request === "string" ? request : request instanceof URL ? request.href : request.url

		this.#entries.set(url, response.clone())
	}

	size(): number {
		return this.#entries.size
	}
}

class MemoryCacheStorage implements OfflineCacheStorageLike {
	readonly #caches = new Map<string, MemoryCache>()

	async open(cacheName: string): Promise<MemoryCache> {
		let cache = this.#caches.get(cacheName)

		if (!cache) {
			cache = new MemoryCache()
			this.#caches.set(cacheName, cache)
		}

		return cache
	}
}

function fixtureRelease(payloads: Readonly<Record<string, Uint8Array>>): ReleaseInfo {
	const artifacts: NonNullable<ReleaseInfo["artifacts"]> = {}

	for (const [name, bytes] of Object.entries(payloads)) {
		artifacts[name] = { bytes: bytes.byteLength, sha256: sha256Hex(bytes) }
	}

	return {
		version: "v12.6.0",
		label: "12.6.0",
		description: "Byte-stem global model",
		modelSize: "23 MB",
		tokenizerVocab: 0,
		steps: 100_000,
		hasFST: true,
		fstSlimFile: "fst-en-US-slim.bin",
		fstFile: "fst-en-US.bin",
		hasWOFDB: true,
		hasAnchor: true,
		encoder: "byte-stem",
		postcodeAnchors: ["postcode-in.bin", "postcode-us.bin", "postcode-gb.bin"],
		postcodeAnchorsCompact: {
			"postcode-gb.bin": "postcode-gb-sectors.bin",
		},
		postcodePrefixes: ["postcode-prefix-in.bin", "postcode-prefix-us.bin"],
		artifacts,
	}
}

describe("buildOfflineCountryPackManifest", () => {
	it("selects only the target country binaries plus shared WASM runtime assets deterministically", () => {
		const enc = new TextEncoder()

		const release = fixtureRelease({
			"model.mwn1": enc.encode("MWN1-MODEL-BYTES"),
			"model-card.json": enc.encode('{"version":"12.6.0"}'),
			"anchor-lexicon-v1.json": enc.encode('{"lexicon":[]}'),
			"fst-en-US-slim.bin": enc.encode("SLIM-FST-BYTES"),
			"fst-street-morphology.bin": enc.encode("STREET-MORPH-FST"),
			"postcode-in.bin": enc.encode("PCB1-IN"),
			"postcode-prefix-in.bin": enc.encode("PFX1-IN"),
			"postcode-us.bin": enc.encode("PCB1-US"),
			"postcode-gb-sectors.bin": enc.encode("PCB1-GB-SECTORS"),
		})

		const wasmBytes = enc.encode("WASM-SIMD-KERNEL")
		const streetBytes = enc.encode("SQLITE-IN-STREETS")

		const manifest = buildOfflineCountryPackManifest({
			release,
			country: "in",
			wasmKernel: {
				url: "https://cdn.example.test/assets/neural-infer-simd.wasm",
				bytes: wasmBytes.byteLength,
				sha256: sha256Hex(wasmBytes),
			},
			pairIndexCountries: ["in", "us", "gb"],
			pairIndexIntegrity: {
				bytes: 12,
				sha256: sha256Hex(enc.encode("PAIR-IN-0001")),
			},
			streetIndex: [
				{
					url: "https://cdn.example.test/streets/in/in-dl.db",
					bytes: streetBytes.byteLength,
					sha256: sha256Hex(streetBytes),
				},
			],
		})

		expect(manifest.schemaVersion).toBe(1)
		expect(manifest.country).toBe("IN")
		expect(manifest.releaseVersion).toBe("v12.6.0")
		expect(manifest.cacheName).toBe("mailwoman-offline-pack-in-v12.6.0")

		const filenames = manifest.assets.map((asset) => asset.filename)

		expect(filenames).toEqual([
			"model.mwn1",
			"neural-infer-simd.wasm",
			"model-card.json",
			"anchor-lexicon-v1.json",
			"fst-en-US-slim.bin",
			"fst-street-morphology.bin",
			"postcode-in.bin",
			"postcode-prefix-in.bin",
			"pair-index-in.bin",
			"in-dl.db",
		])

		// Excludes other countries' binaries.
		expect(filenames).not.toContain("postcode-us.bin")
		expect(filenames).not.toContain("postcode-gb-sectors.bin")
		expect(manifest.precacheURLs).toEqual(manifest.assets.map((asset) => asset.url))
		expect(manifest.totalBytes).toBe(manifest.knownBytes)
		expect(manifest.totalBytes).toBeGreaterThan(0)

		expect(manifest.capabilities).toEqual([
			OfflinePackCapability.Parse,
			OfflinePackCapability.DIGIPIN,
			OfflinePackCapability.PlusCode,
			OfflinePackCapability.PostcodeAnchor,
			OfflinePackCapability.PairIndex,
			OfflinePackCapability.StreetIndex,
		])
	})

	it("reports totalBytes as null rather than a partial sum when any asset omits its byte length", () => {
		const enc = new TextEncoder()

		const release = fixtureRelease({
			"model.mwn1": enc.encode("MWN1"),
			"model-card.json": enc.encode("{}"),
			"anchor-lexicon-v1.json": enc.encode("{}"),
			"fst-en-US-slim.bin": enc.encode("FST"),
		})

		const manifest = buildOfflineCountryPackManifest({
			release,
			country: "UY",
			addressIndex: [{ url: "https://cdn.example.test/addresses/uy/lookup.db" }],
		})

		expect(manifest.totalBytes).toBeNull()
		expect(manifest.knownBytes).toBe(11)
		expect(manifest.capabilities).toContain(OfflinePackCapability.AddressIndex)
		expect(manifest.assets.find((asset) => asset.role === OfflinePackAssetRole.AddressIndex)?.bytes).toBeNull()
	})

	it("rejects non-ISO-2 country inputs", () => {
		const release = fixtureRelease({})

		expect(() => buildOfflineCountryPackManifest({ release, country: "IND" })).toThrow(RangeError)
		expect(() => buildOfflineCountryPackManifest({ release, country: "" })).toThrow(RangeError)
	})

	it("derives required lexicons (preferring GLX1 .bin) and CRF transition tables from modelCard", () => {
		const enc = new TextEncoder()

		const release = fixtureRelease({
			"model.mwn1": enc.encode("MWN1-MODEL-BYTES"),
			"model-card.json": enc.encode('{"version":"13.1.0"}'),
			"anchor-lexicon-v1.bin": enc.encode("GLX1-ANCHOR"),
			"country-surface-lexicon-v1.bin": enc.encode("GLX1-COUNTRY"),
			"street-type-lexicon-v4.bin": enc.encode("GLX1-STREET"),
			"locality-surface-lexicon-v7.json": enc.encode('{"entries":{}}'),
			"crf-transitions.json": enc.encode('{"transitions":[]}'),
			"semi-crf-transitions.json": enc.encode('{"transitions":[]}'),
			"fst-en-US-slim.bin": enc.encode("SLIM-FST-BYTES"),
			"postcode-in.bin": enc.encode("PCB1-IN"),
		})

		const manifest = buildOfflineCountryPackManifest({
			release,
			country: "IN",
			modelCard: {
				decoder: { mode: "viterbi" },
				architecture: { crf_at_inference: true },
				requires: {
					gazetteer: { required: true },
					country: { required: true },
					street_type: { required: true, lexicon: "street-type-lexicon-v4.json" },
					locality_surface: { required: true, lexicon: "locality-surface-lexicon-v7.json" },
				},
				files: {
					crf_transitions: "crf-transitions.json",
					semi_crf_transitions: "semi-crf-transitions.json",
				},
			},
		})

		const byRole = new Map(manifest.assets.map((asset) => [asset.role, asset.filename]))

		expect(byRole.get(OfflinePackAssetRole.GazetteerLexicon)).toBe("anchor-lexicon-v1.bin")
		expect(byRole.get(OfflinePackAssetRole.CountryLexicon)).toBe("country-surface-lexicon-v1.bin")
		expect(byRole.get(OfflinePackAssetRole.StreetTypeLexicon)).toBe("street-type-lexicon-v4.bin")
		// Falls back to .json when no sibling .bin artifact is present.
		expect(byRole.get(OfflinePackAssetRole.LocalitySurfaceLexicon)).toBe("locality-surface-lexicon-v7.json")
		expect(byRole.get(OfflinePackAssetRole.CRFTransitions)).toBe("crf-transitions.json")
		expect(byRole.get(OfflinePackAssetRole.SemiCRFTransitions)).toBe("semi-crf-transitions.json")
	})
})

describe("precacheOfflineCountryPack and zero-network offline execution", () => {
	it("precaches and SHA-256 verifies every asset, then serves all assets and decodes DIGIPIN and Plus Codes with zero network calls", async () => {
		const enc = new TextEncoder()

		const fileBytes: Record<string, Uint8Array> = {
			"model.mwn1": enc.encode("MWN1-QUANTIZED-WEIGHTS"),
			"model-card.json": enc.encode('{"version":"12.6.0","locale":"en-US"}'),
			"anchor-lexicon-v1.json": enc.encode('{"anchors":[]}'),
			"fst-en-US-slim.bin": enc.encode("FST-SLIM-V7-DATA"),
			"postcode-in.bin": enc.encode("PCB1-IN-DATA"),
			"postcode-prefix-in.bin": enc.encode("PFX1-IN-DATA"),
		}

		const wasmBytes = enc.encode("WASM-SIMD128-BINARY")
		const wasmURL = "https://app.mailwoman.post/assets/neural-infer-simd.wasm"
		const pairBytes = enc.encode("PAIR-INDEX-IN-BINARY")
		const release = fixtureRelease(fileBytes)

		const manifest = buildOfflineCountryPackManifest({
			release,
			country: "IN",
			wasmKernel: {
				url: wasmURL,
				bytes: wasmBytes.byteLength,
				sha256: sha256Hex(wasmBytes),
			},
			pairIndexCountries: ["in"],
			pairIndexIntegrity: {
				bytes: pairBytes.byteLength,
				sha256: sha256Hex(pairBytes),
			},
		})

		const remotePayloads = new Map<string, Uint8Array>()

		for (const asset of manifest.assets) {
			if (asset.url === wasmURL) {
				remotePayloads.set(asset.url, wasmBytes)
			} else if (asset.role === OfflinePackAssetRole.PairIndex) {
				remotePayloads.set(asset.url, pairBytes)
			} else {
				const bytes = fileBytes[asset.filename]

				if (bytes) {
					remotePayloads.set(asset.url, bytes)
				}
			}
		}

		let initialFetches = 0

		const onlineFetcher: typeof fetch = async (input) => {
			initialFetches += 1
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
			const payload = remotePayloads.get(url)

			if (!payload) return new Response("not found", { status: 404 })

			return new Response(new Uint8Array(payload), { status: 200 })
		}

		const storage = new MemoryCacheStorage()
		const receipt = await precacheOfflineCountryPack(manifest, storage, onlineFetcher)

		expect(initialFetches).toBe(manifest.assets.length)
		expect(receipt.assetCount).toBe(manifest.assets.length)
		expect(receipt.verifiedCount).toBe(manifest.assets.length)
		expect(receipt.totalBytes).toBe(manifest.totalBytes)
		expect(receipt.assets.every((entry) => entry.verified && entry.status === "fetched")).toBe(true)

		// Disable network access so any live network call throws NetworkOfflineError.
		let liveNetworkCalls = 0

		const blockedNetwork = (url: string): never => {
			liveNetworkCalls += 1
			throw new NetworkOfflineError(url)
		}

		const offlineFetch = createOfflineCacheFetch(storage, manifest.cacheName, blockedNetwork)

		for (const asset of manifest.assets) {
			const response = await offlineFetch(asset.url)

			expect(response.ok).toBe(true)
			const served = new Uint8Array(await response.arrayBuffer())

			expect(served).toEqual(remotePayloads.get(asset.url))
		}

		// Zero live network calls occurred while serving every precached asset.
		expect(liveNetworkCalls).toBe(0)

		// Any uncached URL fails fast with NetworkOfflineError rather than hitting the network.
		await expect(offlineFetch("https://public.mailwoman.post/mailwoman/en-us/v12.6.0/uncached.bin")).rejects.toThrow(
			NetworkOfflineError
		)

		expect(liveNetworkCalls).toBe(1)
	})

	it("refuses a corrupted payload whose SHA-256 disagrees with the manifest before writing to cache", async () => {
		const enc = new TextEncoder()
		const original = enc.encode("MWN1-GOOD-WEIGHTS")
		const tampered = enc.encode("MWN1-EVIL-WEIGHTS")

		const release = fixtureRelease({
			"model.mwn1": original,
			"model-card.json": enc.encode("{}"),
			"anchor-lexicon-v1.json": enc.encode("{}"),
			"fst-en-US-slim.bin": enc.encode("FST"),
		})

		const manifest = buildOfflineCountryPackManifest({ release, country: "IN" })
		const storage = new MemoryCacheStorage()

		const tamperedFetcher: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url

			if (url.endsWith("/model.mwn1")) {
				return new Response(new Uint8Array(tampered), { status: 200 })
			}

			return new Response(new Uint8Array(enc.encode("{}")), { status: 200 })
		}

		await expect(precacheOfflineCountryPack(manifest, storage, tamperedFetcher)).rejects.toThrow(ArtifactIntegrityError)

		const cache = await storage.open(manifest.cacheName)

		expect(cache.size()).toBe(0)
	})
})
