// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared interface types implemented by national road-network street adapters.
 */

import type { LayerManifest } from "@mailwoman/core/layers"
import type { PathBuilderLike } from "path-ts"

import type { StreetNetworkEdge } from "#tools/pipeline/streets"

/**
 * Build provenance shared across all regions emitted in one street-source build invocation.
 */
export interface StreetBuildStamp {
	release: string
	buildCmd: string
	buildSHA: string
	createdAt: string
	attribution?: string
}

/**
 * One regional (or whole-country) database planned by a {@link StreetBuildAdapter}.
 */
export interface StreetBuildRegionPlan {
	region: string
	subdivision: string | null
	filename: string
	edges: () => AsyncIterable<StreetNetworkEdge>
}

/**
 * National road-network adapter consumed by `mailwoman gazetteer build streets --source <adapter>`.
 */
export interface StreetBuildAdapter {
	readonly id: string
	readonly country: string
	readonly source: string
	readonly defaultRelease: string
	readonly license: string
	readonly attribution: string
	readonly epistemicStatus: "designated" | "observed"
	defaultInput(): string
	planRegions(input: PathBuilderLike, subdivision?: string): Promise<readonly StreetBuildRegionPlan[]>
	layerManifest(region: StreetBuildRegionPlan, stamp: StreetBuildStamp): LayerManifest
}
