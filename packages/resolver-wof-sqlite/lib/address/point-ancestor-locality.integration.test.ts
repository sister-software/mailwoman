// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Verifies that queries naming a New York City borough or neighborhood resolve to their
 *   keyed address point inside the parsed place's WOF bounding box, both directly through
 *   `openAddressLayerLookup` and via WOF ancestor-locality retry when locality-only lookup misses
 *   on a neighborhood absent from `key_locality`. Runs against the host's candidate table and
 *   keyed New York register, and skips when either is absent.
 */

import type { BIOLabel } from "@mailwoman/codex/component"
import { buildAddressTree, collectNodes } from "@mailwoman/core/decoder"
import type { DecoderToken } from "@mailwoman/core/decoder/types"
import type { AddressPointLookup } from "@mailwoman/core/resolver"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { createWOFResolver } from "@mailwoman/resolver"
import { resolvePath } from "path-ts"
import { describe, expect, test } from "vitest"

import { readLatestAddressLayerManifest } from "#address/keys/layout"
import { openAddressLayerLookup } from "#address/keys/open"
import { WOFCandidateTableLookup } from "#candidate/lookup"
import { wofDatabasePath } from "#paths"

const candidatePath = wofDatabasePath("candidate.db")
const layerRoot = dataRootPath("db")
const usManifest = await readLatestAddressLayerManifest(layerRoot, "US")
const nyRegion = usManifest?.regions.find((region) => region.subdivision === "US-NY")
const registerPath = nyRegion ? resolvePath(layerRoot, nyRegion.lookup.path) : null
const hasStack = (await pathExists(candidatePath)) && registerPath != null && (await pathExists(registerPath))

/**
 * Builds the tree for `<number> <street> <suffix>, <locality>, NY` with each span labeled.
 */
function nycTree(number: string, street: string, suffix: string, locality: string) {
	const raw = `${number} ${street} ${suffix}, ${locality}, NY`

	const spans: Array<[string, BIOLabel]> = [
		[number, "B-house_number"],
		[street, "B-street"],
		[suffix, "B-street_suffix"],
		[locality, "B-locality"],
		["NY", "B-region"],
	]

	let cursor = 0

	const tokens = spans.map(([piece, label]): DecoderToken => {
		const start = raw.indexOf(piece, cursor)
		cursor = start + piece.length

		return { piece, start, end: cursor, label, confidence: 0.9 }
	})

	return buildAddressTree(raw, tokens)
}

/**
 * Restricts a keyed address-point lookup to explicit locality keys.
 *
 * The wrapper drops subregion and spatial-fallback hints so neighborhoods absent
 * from `key_locality` exercise WOF ancestor retry.
 */
function localityOnlyLookup(inner: AddressPointLookup): AddressPointLookup {
	return {
		find: (query) =>
			inner.find({
				street: query.street,
				number: query.number,
				...(query.unit != null ? { unit: query.unit } : {}),
				postcode: query.postcode ?? null,
				locality: query.locality ?? null,
				...(query.localities?.length ? { localities: query.localities } : {}),
				bbox: null,
			}),
	}
}

describe.skipIf(!hasStack)("an address keyed to an ancestor of the parsed locality", () => {
	test.each([
		["101", "Spring", "St", "SoHo", "New York"],
		["100", "7th", "Ave", "Park Slope", "Brooklyn"],
	])(
		"%s %s %s, %s reaches its address point via WOF ancestor %s inside the parsed place",
		async (number, street, suffix, locality, expectedAncestor) => {
			using backend = new WOFCandidateTableLookup({ databasePath: candidatePath })
			using register = openAddressLayerLookup(registerPath!, "US")

			const resolved = await createWOFResolver(backend).resolveTree(nycTree(number, street, suffix, locality), {
				addressPoints: localityOnlyLookup(register),
			})

			const [place] = collectNodes(resolved.roots, (n) => n.tag === "locality")
			const [streetNode] = collectNodes(resolved.roots, (n) => n.tag === "street")

			const box = place?.metadata?.["resolver_bbox"] as {
				minLat: number
				maxLat: number
				minLon: number
				maxLon: number
			}

			const point = streetNode?.metadata?.["address_point"] as { lat: number; lon: number } | undefined

			expect(streetNode?.metadata?.["resolution_tier"]).toBe("address_point")
			expect(streetNode?.metadata?.["address_point_ancestor_locality"]).toBe(expectedAncestor)
			expect(point!.lat).toBeGreaterThanOrEqual(box.minLat)
			expect(point!.lat).toBeLessThanOrEqual(box.maxLat)
			expect(point!.lon).toBeGreaterThanOrEqual(box.minLon)
			expect(point!.lon).toBeLessThanOrEqual(box.maxLon)
		}
	)

	test.each([
		["34-60", "48th", "St", "Long Island City"],
		["716", "Ocean", "Ave", "Brooklyn"],
		["101", "Spring", "St", "SoHo"],
		["100", "7th", "Ave", "Park Slope"],
	])("%s %s %s, %s resolves inside the parsed place through keyed lookup", async (number, street, suffix, locality) => {
		using backend = new WOFCandidateTableLookup({ databasePath: candidatePath })
		using register = openAddressLayerLookup(registerPath!, "US")

		const resolved = await createWOFResolver(backend).resolveTree(nycTree(number, street, suffix, locality), {
			addressPoints: register,
		})

		const [place] = collectNodes(resolved.roots, (n) => n.tag === "locality")
		const [streetNode] = collectNodes(resolved.roots, (n) => n.tag === "street")
		const box = place?.metadata?.["resolver_bbox"] as { minLat: number; maxLat: number; minLon: number; maxLon: number }
		const point = streetNode?.metadata?.["address_point"] as { lat: number; lon: number } | undefined

		expect(streetNode?.metadata?.["resolution_tier"]).toBe("address_point")
		expect(point!.lat).toBeGreaterThanOrEqual(box.minLat)
		expect(point!.lat).toBeLessThanOrEqual(box.maxLat)
		expect(point!.lon).toBeGreaterThanOrEqual(box.minLon)
		expect(point!.lon).toBeLessThanOrEqual(box.maxLon)
	})
})
