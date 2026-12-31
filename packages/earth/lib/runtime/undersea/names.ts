// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Browser-side GeoJSON feature types and prefix/exact name index for optional
 *   undersea-feature overlay assets loaded by Earth.
 */

import { foldCaseWhitespace, stripCombiningMarks } from "@mailwoman/normalize/fold"

export type UnderseaGeometryKind = "point" | "line" | "polygon"

/**
 * `[west, south, east, north]` in degrees.
 */
export type UnderseaBBox = [west: number, south: number, east: number, north: number]

/**
 * Which depth stands for a feature: the deepest sample for a depression such as a deep
 * or trench, the shallowest for a rise such as a seamount or bank.
 */
export type UnderseaDepthKind = "deepest" | "shallowest"

/**
 * The properties of one feature in the browser asset.
 */
export interface UnderseaFeatureProperties {
	featureID: number
	name: string
	genericTerm: string
	displayName: string
	kind: UnderseaGeometryKind
	labelPoint: [lon: number, lat: number]
	bbox: UnderseaBBox
	depthM: number | null
	depthKind: UnderseaDepthKind | null
}

/**
 * One feature in the browser asset.
 */
export interface UnderseaAssetFeature {
	type: "Feature"
	id: number
	geometry:
		| { type: "Point"; coordinates: [number, number] }
		| { type: "LineString"; coordinates: Array<[number, number]> }
	properties: UnderseaFeatureProperties
}

/**
 * The browser asset.
 */
export interface UnderseaAsset {
	type: "FeatureCollection"
	attribution: string
	sourceVintage: string
	features: UnderseaAssetFeature[]
}

/**
 * Default attribution string for GEBCO undersea feature overlays.
 */
export const UNDERSEA_ATTRIBUTION = "GEBCO Gazetteer of Undersea Feature Names"

/**
 * A name's match key: diacritics removed, case and whitespace folded.
 */
export function underseaNameKey(name: string): string {
	return foldCaseWhitespace(stripCombiningMarks(name.normalize("NFD")))
}

const KIND_PREFERENCE: Record<UnderseaGeometryKind, number> = { line: 0, polygon: 1, point: 2 }

/**
 * Exact-name and prefix lookups over the browser asset.
 */
export class UnderseaIndex {
	readonly #byKey = new Map<string, UnderseaFeatureProperties[]>()
	readonly #keys: string[]

	constructor(asset: UnderseaAsset) {
		const seen = new Map<number, UnderseaFeatureProperties>()

		for (const feature of asset.features) {
			const held = seen.get(feature.properties.featureID)

			if (!held || KIND_PREFERENCE[feature.properties.kind] < KIND_PREFERENCE[held.kind]) {
				seen.set(feature.properties.featureID, feature.properties)
			}
		}

		for (const properties of seen.values()) {
			const key = underseaNameKey(properties.displayName)
			const entries = this.#byKey.get(key) ?? []

			entries.push(properties)
			this.#byKey.set(key, entries)
		}

		this.#keys = [...this.#byKey.keys()].toSorted()
	}

	get size(): number {
		return this.#keys.length
	}

	match(query: string): UnderseaFeatureProperties[] {
		const entries = this.#byKey.get(underseaNameKey(query)) ?? []

		return entries.toSorted((left, right) => left.featureID - right.featureID)
	}

	suggest(query: string, limit: number, minLength = 3): UnderseaFeatureProperties[] {
		const prefix = underseaNameKey(query)

		if (prefix.length < minLength) return []

		const results: UnderseaFeatureProperties[] = []

		for (let index = lowerBound(this.#keys, prefix); index < this.#keys.length; index++) {
			const key = this.#keys[index]!

			if (!key.startsWith(prefix)) break

			results.push(...this.#byKey.get(key)!)

			if (results.length >= limit) break
		}

		return results.slice(0, limit)
	}
}

function lowerBound(keys: readonly string[], target: string): number {
	let low = 0
	let high = keys.length

	while (low < high) {
		const middle = (low + high) >>> 1

		if (keys[middle]! < target) {
			low = middle + 1
		} else {
			high = middle
		}
	}

	return low
}
