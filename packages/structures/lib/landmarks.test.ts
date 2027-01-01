// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	isDownloadableModelSourceURL,
	isGLBLandmark,
	isPublicLandmark,
	isServiceRuntimeLandmark,
	landmarkBounds,
	landmarkCovering,
	resolveLandmarkElevationReference,
	selectConvertiblePublicLandmarks,
	type Landmark,
} from "#landmarks"
import { publishProblems, STRUCTURE_SOURCE_REGISTER } from "#register"
import { AssetDistribution } from "#types"

import landmarks from "../data/landmarks.json" with { type: "json" }

const LANDMARKS = landmarks as Landmark[]

describe("data/landmarks.json", () => {
	it("gives each landmark a unique lowercase hyphenated id", () => {
		const ids = LANDMARKS.map(({ id }) => id)

		expect(new Set(ids).size).toBe(ids.length)

		for (const id of ids) {
			expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
		}
	})

	it("states each landmark's Wikidata item and OSM element", () => {
		for (const { wikidata, osm } of LANDMARKS) {
			expect(wikidata).toMatch(/^Q\d+$/)
			expect(osm).toMatch(/^(?:node|way|relation)\/\d+$/)
		}
	})

	it("publishes each converted model under a register source whose decision permits publishing", () => {
		for (const landmark of LANDMARKS.filter(isGLBLandmark)) {
			const source = STRUCTURE_SOURCE_REGISTER.sources.find(({ sourceID }) => sourceID === landmark.model.source)

			expect(source, landmark.id).toBeDefined()
			expect(publishProblems(source!), landmark.id).toEqual([])

			if (landmark.model.version === 2) {
				const pattern = new RegExp(`^/?landmarks/${landmark.id}/[0-9a-f]{8,64}-lod\\d+\\.glb$`)
				expect(landmark.model.path).toMatch(pattern)

				for (const entry of landmark.model.lods ?? []) {
					expect(entry.path).toMatch(pattern)
				}
			} else {
				expect(landmark.model.path).toBe(`landmarks/${landmark.id}.glb`)
			}
		}
	})

	it("publishes bridge deckProfile control points for modeled bridges with bridge corridors", () => {
		const brooklyn = LANDMARKS.find(({ id }) => id === "brooklyn-bridge")

		expect(brooklyn?.deckProfile?.length).toBeGreaterThanOrEqual(3)
		expect(brooklyn?.deckProfile?.[0]?.elevationM).toBe(25.5)
		expect(brooklyn?.deckProfile?.at(-1)?.elevationM).toBe(25.5)
		expect(Math.max(...(brooklyn?.deckProfile?.map((point) => point.elevationM) ?? []))).toBe(41.1)
	})

	it("defaults Landmark.elevationReference to ground and preserves explicit sea elevationReference", () => {
		for (const landmark of LANDMARKS) {
			expect(resolveLandmarkElevationReference(landmark)).toBe("ground")
		}

		expect(resolveLandmarkElevationReference({ elevationReference: "sea" })).toBe("sea")
		expect(resolveLandmarkElevationReference({ elevationReference: "ground" })).toBe("ground")
	})
})

describe("landmarkCovering", () => {
	const eiffel = LANDMARKS.find(({ id }) => id === "eiffel-tower")!

	it("covers a point inside the suppression radius and leaves one outside it", () => {
		const degrees = eiffel.suppressRadius / 110_540

		expect(landmarkCovering(LANDMARKS, eiffel.anchor[0], eiffel.anchor[1] + degrees * 0.9)?.id).toBe("eiffel-tower")
		expect(landmarkCovering(LANDMARKS, eiffel.anchor[0], eiffel.anchor[1] + degrees * 1.1)).toBeNull()
	})

	it("encloses the suppression circle in landmarkBounds", () => {
		const [west, south, east, north] = landmarkBounds(eiffel)

		expect(landmarkCovering(LANDMARKS, west + 1e-7, eiffel.anchor[1])?.id).toBe("eiffel-tower")
		expect(landmarkCovering(LANDMARKS, west - 1e-6, eiffel.anchor[1])).toBeNull()
		expect(landmarkCovering(LANDMARKS, eiffel.anchor[0], north - 1e-7)?.id).toBe("eiffel-tower")
		expect(east - eiffel.anchor[0]).toBeCloseTo(eiffel.anchor[0] - west, 12)
		expect(north - eiffel.anchor[1]).toBeCloseTo(eiffel.anchor[1] - south, 12)
	})

	it("shortens a degree of longitude by the cosine of the latitude", () => {
		// A degree of longitude at 48.86 degrees north is about 0.66 of a degree of latitude,
		// so the same offset in degrees that reaches past the radius northward stays inside it eastward.
		const degrees = (eiffel.suppressRadius / 110_540) * 1.2

		expect(landmarkCovering(LANDMARKS, eiffel.anchor[0], eiffel.anchor[1] + degrees)).toBeNull()
		expect(landmarkCovering(LANDMARKS, eiffel.anchor[0] + degrees, eiffel.anchor[1])?.id).toBe("eiffel-tower")
	})
})

describe("public vs service-runtime landmark filtering", () => {
	const baseLandmark = LANDMARKS.find(({ id }) => id === "eiffel-tower")!

	const samplePublic: Landmark = {
		...baseLandmark,
		model: {
			format: "glb",
			source: "international-3dmr-4",
			sourceURL: "https://3dmr.eu/api/model/4/3",
			path: "landmarks/eiffel-tower.glb",
		},
	}

	const sampleRuntime: Landmark = {
		...samplePublic,
		id: "test-earth-tower",
		name: "Synthetic Earth Runtime Tower",
		distribution: AssetDistribution.ServiceRuntime,
	}

	const sampleWebpageRef: Landmark = {
		...samplePublic,
		id: "washington-square-arch",
		model: {
			format: "glb",
			version: 2,
			source: "us-loc-habs-haer",
			sourceURL: "https://www.openstreetmap.org/way/248166269",
			path: "landmarks/washington-square-arch/deadbeef-lod0.glb",
		},
	}

	it("separates public-redistribution from service-runtime and blocks webpage reference URLs in convert.run.ts", () => {
		expect(isPublicLandmark(samplePublic)).toBe(true)
		expect(isServiceRuntimeLandmark(samplePublic)).toBe(false)
		expect(isPublicLandmark(sampleRuntime)).toBe(false)
		expect(isServiceRuntimeLandmark(sampleRuntime)).toBe(true)

		expect(isDownloadableModelSourceURL("https://sketchfab.com/3d-models/eiffel-tower-abc")).toBe(true)
		expect(isDownloadableModelSourceURL("https://example.test/models/tower.glb")).toBe(true)
		expect(isDownloadableModelSourceURL("https://www.openstreetmap.org/way/248166269")).toBe(false)
		expect(isDownloadableModelSourceURL("https://www.loc.gov/item/ny1234/")).toBe(false)

		const all = [samplePublic, sampleRuntime, sampleWebpageRef]
		expect(selectConvertiblePublicLandmarks(all).map((entry) => entry.id)).toEqual(["eiffel-tower"])

		expect(() => selectConvertiblePublicLandmarks(all, ["test-earth-tower"])).toThrow(/non-public distribution/u)
		expect(() => selectConvertiblePublicLandmarks(all, ["washington-square-arch"])).toThrow(/reference webpage/u)
	})
})
