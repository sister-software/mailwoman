// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The soft-feature channels of one parse: each channel's feature rows and confidences,
 *   built from the sources a caller supplies and pinned on request.
 */

import type { ChannelPins, SoftChannelName } from "@mailwoman/core/pipeline"

import {
	type AnchorLookup,
	type AnchorSpanMode,
	buildAnchorFeatures,
	warnShapedKeyerObligationOnce,
} from "#channels/anchor-inference"
import { codeUnitChannel } from "#channels/code/unit-features"
import { buildCountryFeatures, type CountryLexicon } from "#channels/country-inference"
import {
	buildGazetteerFeatures,
	suppressGazetteerNearPostcode,
	type GazetteerLexicon,
} from "#channels/gazetteer-inference"
import { routeChannel } from "#channels/route-features"
import type { Toggle } from "#classifier/options"
import type { TokenizedPiece } from "#input/byte-units"
import type { InferEvidenceChannels } from "#onnx/feeds"

/**
 * One soft-feature channel: a feature row and a confidence value per piece.
 */
export interface SoftFeatureChannel {
	features: number[][]
	confidence: number[]
}

/**
 * The soft-feature channels fed to the runner.
 * Each channel is present only when its source is configured.
 */
export interface SoftFeatures {
	/**
	 * The postcode-anchor channel.
	 */
	anchor: SoftFeatureChannel | null

	/**
	 * The gazetteer channel, already zeroed next to postcode-anchor hits when suppression is enabled.
	 */
	gazetteer: SoftFeatureChannel | null

	/**
	 * The country channel.
	 *
	 * Near-postcode suppression never applies to it, so it still marks the country in `12345 USA`.
	 */
	country: SoftFeatureChannel | null

	/**
	 * The street-type evidence channel.
	 */
	streetType: SoftFeatureChannel | null

	/**
	 * The locality-surface evidence channel.
	 *
	 * It is built only when the street-type lexicon is absent or matched at least one piece.
	 */
	localitySurface: SoftFeatureChannel | null
}

/**
 * The lexicons, anchor lookup and settings that {@link buildSoftFeatures} uses.
 *
 * A missing source skips its channel.
 */
export interface SoftFeatureSources {
	postcodeAnchorLookup?: AnchorLookup | null

	/**
	 * The substrings the anchor channel looks up.
	 *
	 * It must match the model card's `requires.anchor.span_mode`.
	 *
	 * @defaultValue `alnum-run`
	 */
	postcodeAnchorSpanMode?: AnchorSpanMode

	/**
	 * Declared `anchor_features` width of the loaded model (`11` legacy or `36` Sphere2Vec).
	 */
	postcodeAnchorFeatureDim?: number

	gazetteerLexicon?: GazetteerLexicon | null

	countryLexicon?: CountryLexicon

	/**
	 * Whether to zero the gazetteer channel on pieces next to a postcode-anchor hit.
	 *
	 * It needs both the gazetteer lexicon and the anchor lookup.
	 * Turn it on only for a model trained with the same suppression.
	 */
	suppressGazetteerNearPostcode: Toggle

	/**
	 * The street-type evidence lexicon uses the gazetteer lexicon schema.
	 */
	streetTypeLexicon?: GazetteerLexicon

	localitySurfaceLexicon?: GazetteerLexicon

	/**
	 * Whether to paint `localitySurface` only when `streetTypeLexicon` is absent
	 * or matched at least one piece.
	 *
	 * @defaultValue `false` (matches `mtf-channels` for byte-stem models).
	 */
	gateLocalityOnStreetContext?: boolean
}

/**
 * Builds the soft-feature channels for `text` and its `pieces` from the configured sources.
 *
 * The function is pure, so the classifier's decode path and diagnostic tools produce identical channels.
 */
export function buildSoftFeatures(
	text: string,
	pieces: ReadonlyArray<TokenizedPiece>,
	sources: SoftFeatureSources
): SoftFeatures {
	warnShapedKeyerObligationOnce(sources.postcodeAnchorLookup ?? null, sources.postcodeAnchorSpanMode ?? null, null)

	const anchor = sources.postcodeAnchorLookup
		? buildAnchorFeatures(text, pieces, sources.postcodeAnchorLookup, {
				spanMode: sources.postcodeAnchorSpanMode ?? "alnum-run",
				...(sources.postcodeAnchorFeatureDim != null ? { featureDim: sources.postcodeAnchorFeatureDim } : {}),
			})
		: null

	const gazetteer = sources.gazetteerLexicon ? buildGazetteerFeatures(text, pieces, sources.gazetteerLexicon) : null

	const gazFed =
		gazetteer && anchor && sources.suppressGazetteerNearPostcode === "on"
			? suppressGazetteerNearPostcode(gazetteer, anchor.confidence)
			: gazetteer

	const country = sources.countryLexicon ? buildCountryFeatures(text, pieces, sources.countryLexicon) : null

	const streetType = sources.streetTypeLexicon ? buildGazetteerFeatures(text, pieces, sources.streetTypeLexicon) : null

	const gateLocality = sources.gateLocalityOnStreetContext ?? false
	const streetContext = streetType && streetType.confidence.some((c) => c > 0)

	const localitySurface =
		sources.localitySurfaceLexicon && (!gateLocality || streetContext || !sources.streetTypeLexicon)
			? buildGazetteerFeatures(text, pieces, sources.localitySurfaceLexicon)
			: null

	return {
		anchor: anchor ?? null,
		gazetteer: gazFed ?? null,
		country: country ?? null,
		streetType: streetType ?? null,
		localitySurface: localitySurface ?? null,
	}
}

/**
 * The {@link SoftFeatures} key for each channel name.
 */
const CHANNEL_KEYS: Record<SoftChannelName, keyof SoftFeatures> = {
	anchor: "anchor",
	gazetteer: "gazetteer",
	country: "country",
	street_type: "streetType",
	locality_surface: "localitySurface",
}

/**
 * Returns a channel of the same shape with every feature and confidence set to zero.
 */
function zeroedChannel(channel: SoftFeatureChannel): SoftFeatureChannel {
	return {
		features: channel.features.map((row) => row.map(() => 0)),
		confidence: channel.confidence.map(() => 0),
	}
}

/**
 * Applies per-channel feed pins to built soft features.
 *
 * A channel pinned `off` is replaced by zeros of the same shape.
 * The runner then feeds the trained absence state.
 *
 * A channel that was never built stays `null`.
 * A pin cannot invent a channel the classifier has no lexicon for.
 * With no `off` pin the input object is returned as is.
 */
export function applyChannelPins(soft: SoftFeatures, pins: ChannelPins | undefined): SoftFeatures {
	if (!pins) return soft

	const off = (Object.entries(pins) as Array<[SoftChannelName, ChannelPins[SoftChannelName]]>).filter(
		([, pin]) => pin === "off"
	)

	if (!off.length) return soft

	const pinned: SoftFeatures = { ...soft }

	for (const [name] of off) {
		const key = CHANNEL_KEYS[name]
		const channel = soft[key]

		if (channel) {
			pinned[key] = zeroedChannel(channel)
		}
	}

	return pinned
}

/**
 * Builds the runner's optional evidence-channel bag when at least one evidence channel or hint is active.
 */
export function buildEvidenceChannels(
	text: string,
	pieces: ReadonlyArray<TokenizedPiece>,
	soft: SoftFeatures,
	opts: {
		codeUnits?: boolean
		routeDesignators?: boolean
		localeHint?: number
		outcomeHint?: number
	}
): InferEvidenceChannels | undefined {
	if (
		!soft.streetType &&
		!soft.localitySurface &&
		!opts.codeUnits &&
		!opts.routeDesignators &&
		opts.localeHint == null &&
		opts.outcomeHint == null
	) {
		return undefined
	}

	const pieceSpans =
		opts.codeUnits || opts.routeDesignators ? pieces.map((piece) => [piece.start, piece.end] as const) : null

	return {
		streetType: soft.streetType,
		localitySurface: soft.localitySurface,
		// Raw-surface channels read the input text in every input mode.
		...(opts.codeUnits && pieceSpans ? { codeUnit: codeUnitChannel(text, pieceSpans) } : {}),
		...(opts.routeDesignators && pieceSpans ? { route: routeChannel(text, pieceSpans) } : {}),
		...(opts.localeHint != null ? { localeHint: opts.localeHint } : {}),
		...(opts.outcomeHint != null ? { outcomeHint: opts.outcomeHint } : {}),
	}
}
