// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The route-designator channel: per-piece binary indicators for recognized highway and road
 * designators (`Highway 54`, `I-95`, `SP49a`, `RN 7`, `A40`, `B10`, `D940`).
 */

import { findPostalExclusionRanges } from "@mailwoman/postcode/postal-spans"
import { createRecognizer } from "@mailwoman/recognizer"
import {
	isRouteRecognition,
	route,
	type RouteForm,
	routeFormOf,
	type RouteSpan,
	routeSpans,
} from "@mailwoman/recognizer/route"

import type { InferChannel } from "#onnx/feeds"

/**
 * The two features computed for each route-designator piece: `[is_explicit, is_code]`.
 *
 * `packages/mtf/crates/mtf-channels/src/route.rs` computes the same two features for training,
 * and `test/fixtures/route-parity.json` locks the two sides together.
 */
export const ROUTE_FEATURE_DIM = 2

let cachedRouteRecognizer: ReturnType<typeof createRecognizer<[typeof route]>> | null = null

/**
 * The two binary features of one route span.
 *
 * Returns `[1, 0]` for an `explicit` designator and `[0, 1]` for a compact `code`.
 */
export function routeSpanFeatures(form: RouteForm): [number, number] {
	return form === "explicit" ? [1, 0] : [0, 1]
}

/**
 * Resolves non-overlapping route spans in `text` with postal anti-collision filtering.
 *
 * Mirrors `PostalFinders::route_spans` in `packages/mtf/crates/mtf-channels/src/finders.rs`.
 */
export function resolveRouteSpans(text: string): RouteSpan[] {
	if (!text) return []

	cachedRouteRecognizer ??= createRecognizer([route])

	const recognitions = cachedRouteRecognizer.recognize(text).recognitions

	if (!recognitions.length) return []

	const needsPostal = recognitions.some((rec) => isRouteRecognition(rec) && routeFormOf(rec) === "code")
	const postalSpans = needsPostal ? findPostalExclusionRanges(text) : undefined

	return routeSpans(text, recognitions, postalSpans ? { postalSpans } : {})
}

/**
 * Per-piece features and confidences for `pieceSpans`, `[start, end)` offsets into `text`.
 *
 * A piece overlapping a resolved route span receives `[is_explicit, is_code]` with confidence `1`.
 * Every other piece receives `[0, 0]` with confidence `0`.
 */
export function routeChannel(text: string, pieceSpans: ReadonlyArray<readonly [number, number]>): InferChannel {
	const spans = resolveRouteSpans(text)
	const features: number[][] = []
	const confidence: number[] = []

	for (const [start, end] of pieceSpans) {
		const span = spans.length ? spans.find((candidate) => start < candidate.end && candidate.start < end) : undefined

		features.push(span ? routeSpanFeatures(span.form) : [0, 0])
		confidence.push(span ? 1 : 0)
	}

	return { features, confidence }
}
