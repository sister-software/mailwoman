// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Runtime loader and geocoder-result attachment for training shape-exposure diagnostics.
 */

import { orderedShapeOfTree } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import {
	evaluateShapeExposure,
	type ModelArtifactIdentity,
	parseShapeExposureIndex,
	type ShapeExposureLookup,
} from "@mailwoman/core/geocode/shape-exposure"
import type { DefaultCountry } from "@mailwoman/core/resolver"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import type { PathBuilderLike } from "path-ts"

/**
 * Default filename probed beside a model's `model.onnx` when `shapeExposure` is
 * enabled without an explicit `shapeExposureIndex` path.
 */
export const SHAPE_EXPOSURE_INDEX_FILENAME = "shape-exposure-index.json"

/**
 * Reads and validates a serialized shape-exposure index JSON file into an O(1) lookup.
 *
 * @throws When the file can't be read or fails {@link parseShapeExposureIndex} validation.
 */
export async function readShapeExposureIndex(path: PathBuilderLike): Promise<ShapeExposureLookup> {
	return parseShapeExposureIndex(await readLocalJSONFile<unknown>(path))
}

function normalizeISO2(value: string | null | undefined): string | null {
	if (typeof value !== "string") return null
	const normalized = value.trim().toUpperCase()

	return /^[A-Z]{2}$/u.test(normalized) ? normalized : null
}

/**
 * Resolves the uppercase ISO 3166-1 alpha-2 country key for shape-exposure lookup.
 *
 * Precedence:
 * 1. `result.countryCode` from the resolved gazetteer/register answer.
 * 2. `tree.localeCountry.country` from the model's confident address-system head.
 * 3. `placedCountry` from an unambiguous postcode format or confident coarse placer.
 * 4. An explicit caller-supplied `defaultCountry` (`source === "caller"`).
 *
 * Locale-inferred default countries (`source === "inferred"`) are deliberately omitted
 * so an unresolvable foreign address isn't attributed to the default weights locale.
 *
 * @public
 */
export function resolveShapeExposureCountry(
	result: Pick<GeocodeResult, "countryCode">,
	tree: Pick<AddressTree, "localeCountry">,
	placedCountry?: string | null,
	defaultCountry?: DefaultCountry | null
): string | null {
	return (
		normalizeISO2(result.countryCode) ??
		normalizeISO2(tree.localeCountry?.country) ??
		normalizeISO2(placedCountry) ??
		(defaultCountry?.source === "caller" ? normalizeISO2(defaultCountry.country) : null)
	)
}

/**
 * Computes and attaches `result.diagnostics.shape_exposure` without altering any
 * coordinate, component span, or resolution tier.
 */
export function attachShapeExposureDiagnostic(
	result: GeocodeResult,
	tree: AddressTree,
	options: {
		index: ShapeExposureLookup | null | undefined
		servedModel: ModelArtifactIdentity | null | undefined
		placedCountry?: string | null
		defaultCountry?: DefaultCountry | null
	}
): void {
	const orderedShape = orderedShapeOfTree(tree)

	const inferredCountry = resolveShapeExposureCountry(
		result,
		tree,
		options.placedCountry ?? null,
		options.defaultCountry ?? null
	)

	const shapeExposure = evaluateShapeExposure(options.index ?? null, {
		orderedShape,
		inferredCountry,
		servedModel: options.servedModel,
	})

	result.diagnostics = { ...result.diagnostics, shape_exposure: shapeExposure }
}
