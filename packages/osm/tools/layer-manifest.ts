// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The `layer_manifest` row of an OpenStreetMap-derived layer database.
 *
 *   The row records the license, credit, extract provenance, and build transformations.
 *   Together those identify the inputs and the transformations that produced the layer.
 *
 *   Local Geofabrik builds and `hrt extract` consumers share this builder.
 */

import { LayerFreshnessPolicy, type LayerManifest, type SpineKeys } from "@mailwoman/core/layers"
import { assertTierMatchesLicense, LayerTier } from "@mailwoman/license/publication"
import { ADDRESS_POINT_H3_RESOLUTION } from "@mailwoman/resolver-wof-sqlite/address/keys/schema"

import { OSM_ATTRIBUTION, OSM_LICENSE } from "#license"
import { assertExtractProvenance, type ExtractProvenance } from "#sdk/extract/receipt"
import { OSM_SOURCE_NAME } from "#source"

/**
 * The build facts {@link osmDerivedLayerManifest} records for any OpenStreetMap-derived layer.
 *
 * @public
 */
export interface OSMDerivedLayerBuild {
	/**
	 * Layer manifest name, such as `osm-address-points-gb-gb` or `osm-streets-global`.
	 */
	name: string
	/**
	 * Source scope appended after `openstreetmap:`, such as a lowercase ISO alpha-2 code or `planet`.
	 */
	sourceScope: string
	/**
	 * The build's release tag, recorded as the layer version.
	 */
	release: string
	schemaVersion: number
	createdAt: string
	/**
	 * The full git commit of the repository that ran the build.
	 */
	buildSHA: string
	buildCmd: string
	spineKeys: SpineKeys
	provenance: ExtractProvenance
	/**
	 * Descriptions of every transformation the build applied to the extract.
	 */
	transformations: readonly string[]
	sourceRecords?: Readonly<Record<string, number>> | null
}

/**
 * The build facts {@link osmAddressPointLayerManifest} records.
 */
export interface OSMAddressPointBuild {
	/**
	 * ISO 3166-1 alpha-2 code, lowercase.
	 */
	country: string
	slug: string
	/**
	 * The build's release tag, recorded as the layer version.
	 */
	release: string
	createdAt: string
	/**
	 * The full git commit of the repository that ran the build.
	 */
	buildSHA: string
	buildCmd: string
	provenance: ExtractProvenance
	/**
	 * Descriptions of every transformation the build applied to the extract.
	 */
	transformations: readonly string[]
}

/**
 * Build-time transformation options for {@link rooftopTransformations}.
 */
export interface RooftopTransformationOptions {
	recover: boolean
	recoverRadiusKm?: number
	clipped?: boolean
}

/**
 * Describe the exact transformations `buildRooftopDatabase` applies for the given options.
 */
export function rooftopTransformations(options: RooftopTransformationOptions): string[] {
	const steps = [
		"centroid building polygons to representative points",
		"normalize street names by country locale",
		"expand bilingual street names to one row per form",
	]

	if (options.recover) {
		const radiusKm = options.recoverRadiusKm

		if (radiusKm == null || !Number.isFinite(radiusKm) || radiusKm <= 0) {
			throw new Error(
				"rooftop transformations: recoverRadiusKm must be a positive finite number when recover is enabled"
			)
		}

		const radiusMeters = Math.round(radiusKm * 1000)

		steps.push(
			`recover missing addr:street from nearest named highway within ${radiusMeters} m, then drop remaining points without a street`
		)
	} else {
		steps.push("drop points without addr:street")
	}

	if (options.clipped) {
		steps.push("clip points to country outline")
	}

	return steps
}

/**
 * Construct a validated `layer_manifest` row for an OpenStreetMap-derived layer database.
 *
 * Refuses missing or malformed extract provenance and empty transformation lists so every
 * OpenStreetMap derivative records the exact input bytes and transformations that produced it.
 *
 * @public
 */
export function osmDerivedLayerManifest(build: OSMDerivedLayerBuild): LayerManifest {
	const distribution = { tier: LayerTier.BuildLocal, license: OSM_LICENSE }

	assertTierMatchesLicense(distribution, "osm build")
	assertExtractProvenance(build.provenance, `${build.name} manifest`)

	if (!build.transformations.length) {
		throw new Error(`${build.name} manifest: transformations must list at least one build transformation`)
	}

	const transformations: string[] = []

	for (const step of build.transformations) {
		if (typeof step !== "string" || !step.trim().length) {
			throw new Error(`${build.name} manifest: each transformation description must be a non-empty string`)
		}

		transformations.push(step)
	}

	return {
		name: build.name,
		version: build.release,
		schemaVersion: build.schemaVersion,
		...distribution,
		attribution: OSM_ATTRIBUTION,
		source: `${OSM_SOURCE_NAME}:${build.sourceScope}`,
		sourceVintage: build.provenance.snapshotDate ?? build.release,
		buildCmd: build.buildCmd,
		buildSHA: build.buildSHA,
		freshnessPolicy: LayerFreshnessPolicy.Sealed,
		spineKeys: build.spineKeys,
		createdAt: build.createdAt,
		sourceRecords: build.sourceRecords ?? null,
		sourceURL: build.provenance.sourceURL,
		sourceSHA256: build.provenance.sourceSHA256,
		sourceFilename: build.provenance.filename,
		sourceSnapshotDate: build.provenance.snapshotDate,
		transformations,
	}
}

/**
 * The manifest row of an OpenStreetMap address-point database.
 *
 * The source vintage is the snapshot date the receipt recorded, and the release tag
 * when the extract had no receipt.
 */
export function osmAddressPointLayerManifest(build: OSMAddressPointBuild): LayerManifest {
	return osmDerivedLayerManifest({
		name: `osm-address-points-${build.country}-${build.slug}`,
		sourceScope: build.country,
		release: build.release,
		schemaVersion: 1,
		createdAt: build.createdAt,
		buildSHA: build.buildSHA,
		buildCmd: build.buildCmd,
		spineKeys: { h3: { column: "h3_cell", resolution: ADDRESS_POINT_H3_RESOLUTION } },
		provenance: build.provenance,
		transformations: build.transformations,
	})
}
