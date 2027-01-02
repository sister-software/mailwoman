// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Minimal geocode dependencies for observation route tests that pin resolution to one coordinate and country.
 */

import type { QueryKind } from "@mailwoman/core/pipeline"
import type { Resolver } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"

import type { GeocodeClassifier, GeocodeDeps } from "#geocode"

function testNode(partial: Partial<AddressNode> & Pick<AddressNode, "tag" | "value">): AddressNode {
	return { start: 0, end: 0, confidence: 1, children: [], ...partial }
}

/**
 * Options for {@link fixedPointGeocodeDeps}.
 */
export interface FixedPointGeocodeDepsOptions {
	readonly latitude: number
	readonly longitude: number
	readonly country: string
	readonly verdictKind: QueryKind
	readonly name?: string
	readonly placeID?: string
}

/**
 * Builds geocode dependencies that always resolve to the caller-supplied coordinate and country.
 */
export function fixedPointGeocodeDeps(options: FixedPointGeocodeDepsOptions): GeocodeDeps {
	const name = options.name ?? "Testtown"
	const placeID = options.placeID ?? "wof:999"

	const classifier: GeocodeClassifier = {
		parse: async (text) => ({ raw: text, roots: [testNode({ tag: "locality", value: name })] }),
	}

	const resolver: Resolver = {
		resolveTree: async (tree) => ({
			raw: tree.raw,
			roots: [
				testNode({
					tag: "locality",
					value: name,
					lat: options.latitude,
					lon: options.longitude,
					placeID,
					metadata: { resolver_name: name, resolver_country: options.country },
				}),
			],
		}),
		artifactCoverage: null,
	}

	return {
		classifier,
		resolver,
		placeCountry: "none",
		classifyKind: async () => ({ kind: options.verdictKind, confidence: 1, alternatives: [], intentMarkers: null }),
	}
}
