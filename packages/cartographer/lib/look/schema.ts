// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Isolated `zod` validator for version 1 `LookConfig` JSON files.
 *
 * Kept outside `packages/cartographer/lib/look.ts` so regular Earth page loads without
 * `?lookdev=1` never bundle `zod` into their initial entry chunk.
 */

import { parseJSONStrict } from "@mailwoman/core/values/json"
import { z } from "zod"

import { type LookConfig, LookTemporalMode } from "#look/types"

const HEX_COLOR = z.string().regex(/^#[0-9a-fA-F]{6}$/u, "Expected a six-digit #rrggbb hex color")

const highKeyToneSchema = z.object({
	minL: z.number().min(0).max(1),
	maxL: z.number().min(0).max(1),
	chromaScale: z.number().min(0).max(4),
	maxChroma: z.number().min(0).max(0.5),
	gamma: z.number().min(0.1).max(4).optional(),
	coolNeutralShift: z.number().min(-0.5).max(0.5).optional(),
	warmNeutralShift: z.number().min(-0.5).max(0.5).optional(),
})

const zoomRangeSchema = z
	.tuple([z.number().min(0).max(24), z.number().min(0).max(24)])
	.refine(([start, end]) => start <= end, "Zoom range start must be less than or equal to end")

const pitchRangeSchema = z
	.tuple([z.number().min(0).max(85), z.number().min(0).max(85)])
	.refine(([start, end]) => start <= end, "Pitch range start must be less than or equal to end")

const roadColorPairSchema = z.object({
	guide: HEX_COLOR,
	asphalt: HEX_COLOR,
})

const pitchAccordionSchema = z.object({
	flatEndDeg: z.number().min(0).max(85),
	stageOneEndDeg: z.number().min(0).max(85),
	stageOneWeight: z.number().min(0).max(1),
	fullDeg: z.number().min(0).max(85),
})

const buildingsLookSchema = z.object({
	lightRamp: z
		.object({
			midtoneColor: HEX_COLOR,
			wrapBias: z.number().min(-1).max(2),
			wrapScale: z.number().min(0.1).max(4),
			highlightRolloff: z.number().min(0).max(5),
		})
		.optional(),
	roofLighting: z
		.object({
			shadowColor: HEX_COLOR,
			litColor: HEX_COLOR,
			contrast: z.number().min(0).max(3),
		})
		.optional(),
	groundAO: z
		.object({
			strength: z.number().min(0).max(1),
			heightMeters: z.number().min(0.5).max(40),
			color: HEX_COLOR,
		})
		.optional(),
	edgeCrease: z
		.object({
			strength: z.number().min(0).max(2),
			color: HEX_COLOR,
			maxDistanceMeters: z.number().min(100).max(10_000),
		})
		.optional(),
	glass: z
		.object({
			skyReflectivity: z.number().min(0).max(1),
			skyTintColor: HEX_COLOR,
			sunSpecularStrength: z.number().min(0).max(3),
			sunSpecularPower: z.number().min(1).max(256),
			recessShadowStrength: z.number().min(0).max(1),
			emissiveColor: HEX_COLOR,
			emissiveStrength: z.number().min(0).max(3),
		})
		.optional(),
	materialTones: z
		.object({
			wall: highKeyToneSchema.optional(),
			roof: highKeyToneSchema.optional(),
			glass: highKeyToneSchema.optional(),
			trim: highKeyToneSchema.optional(),
		})
		.optional(),
})

const foliageLookSchema = z.object({
	palette: z.array(HEX_COLOR).length(12).optional(),
	densityScale: z.number().min(0).max(3).optional(),
	skyFillLow: HEX_COLOR.optional(),
	skyFillHigh: HEX_COLOR.optional(),
	sunKeyColor: HEX_COLOR.optional(),
})

const roadsLookSchema = z.object({
	expressway: roadColorPairSchema.optional(),
	national: roadColorPairSchema.optional(),
	prefectural: roadColorPairSchema.optional(),
	local: roadColorPairSchema.optional(),
	service: roadColorPairSchema.optional(),
	sidewalkApron: HEX_COLOR.optional(),
	laneMarking: HEX_COLOR.optional(),
	roadEdge: HEX_COLOR.optional(),
	bikeLane: HEX_COLOR.optional(),
	overviewWidthScale: z.number().min(0.25).max(3).optional(),
	streetWidthScale: z.number().min(0.25).max(3).optional(),
	casingOpacityScale: z.number().min(0).max(2).optional(),
})

const transitionsZoomSchema = z.object({
	oceanShelfCrossfade: zoomRangeSchema.optional(),
	isobathFadeIn: zoomRangeSchema.optional(),
	isobathFadeOut: zoomRangeSchema.optional(),
	buildingPop: zoomRangeSchema.optional(),
	buildingOpacity: zoomRangeSchema.optional(),
	buildingMaterialMix: zoomRangeSchema.optional(),
	buildingWindowMix: zoomRangeSchema.optional(),
	buildingGroundShadow: zoomRangeSchema.optional(),
	roadAsphaltCrossfade: zoomRangeSchema.optional(),
	railFadeIn: zoomRangeSchema.optional(),
	treeFadeIn: zoomRangeSchema.optional(),
	treeDensityMid: z.number().min(0).max(24).optional(),
	treeDensityFull: z.number().min(0).max(24).optional(),
})

const transitionsPitchSchema = z.object({
	buildingAccordion: pitchAccordionSchema.optional(),
	treeTrunkExpand: pitchRangeSchema.optional(),
	horizonHaze: pitchRangeSchema.optional(),
})

const transitionsLookSchema = z.object({
	zoom: transitionsZoomSchema.optional(),
	pitch: transitionsPitchSchema.optional(),
})

/**
 * Zod schema validating a version 1 {@link LookConfig} payload.
 */
export const lookConfigSchema: z.ZodType<LookConfig> = z.object({
	version: z.literal(1),
	name: z.string().min(1).max(120),
	temporal: z.object({
		mode: z.enum([LookTemporalMode.Clock, LookTemporalMode.Manual]),
		isoDateTime: z.string().optional(),
		manualAzimuthDeg: z.number().min(-360).max(720).optional(),
		manualElevationDeg: z.number().min(-90).max(90).optional(),
	}),
	lighting: z.object({
		keyColor: HEX_COLOR,
		keyIntensity: z.number().min(0).max(3),
		shadowColor: HEX_COLOR,
		shadowIntensity: z.number().min(0).max(3),
		groundShadowColor: HEX_COLOR,
		groundShadowAlpha: z.number().min(0).max(1),
	}),
	atmosphere: z.object({
		skyColor: HEX_COLOR,
		horizonColor: HEX_COLOR,
		fogColor: HEX_COLOR,
		skyHorizonBlend: z.number().min(0).max(1),
		horizonFogBlend: z.number().min(0).max(1),
		fogGroundBlend: z.number().min(0).max(1),
		atmosphereBlend: z.unknown().optional(),
		hazeColor: HEX_COLOR,
		hazeStrength: z.number().min(0).max(3),
		hazeStartRatio: z.number().min(0).max(1),
		verticalFOVDeg: z.number().min(10).max(75),
	}),
	buildings: buildingsLookSchema.optional(),
	foliage: foliageLookSchema.optional(),
	roads: roadsLookSchema.optional(),
	transitions: transitionsLookSchema.optional(),
})

/**
 * Validates an unknown value against {@link lookConfigSchema}.
 */
export function parseLookConfig(input: unknown): LookConfig {
	return lookConfigSchema.parse(input)
}

/**
 * Parses and validates a JSON string as a version 1 {@link LookConfig}.
 */
export function parseLookConfigJSON(raw: string): LookConfig {
	return parseLookConfig(parseJSONStrict(raw))
}
