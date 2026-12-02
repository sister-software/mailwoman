// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The route-designator channel: per-piece binary indicators for recognized highway and road
 * designators (`Highway 54`, `I-95`, `SP49a`, `RN 7`, `A40`, `B10`, `D940`).
 */

import { findPostalExclusionRanges } from "@mailwoman/postcode/postal-spans"
import type { PostalExclusionRange, RouteForm } from "@mailwoman/recognizer/route"
import { findRouteSpans } from "@mailwoman/recognizer/route/find"

import type { InferChannel } from "#onnx/feeds"

/**
 * The two features computed for each route-designator piece: `[is_explicit, is_code]`.
 *
 * `packages/mtf/crates/mtf-channels/src/route.rs` computes the same two features for training,
 * and `test/fixtures/route-parity.json` locks the two sides together.
 */
export const ROUTE_FEATURE_DIM = 2

function routeSpanFeatures(form: RouteForm): [number, number] {
	return form === "explicit" ? [1, 0] : [0, 1]
}

/**
 * Per-piece features and confidences for `pieceSpans`, `[start, end)` offsets into `text`.
 *
 * A piece overlapping a resolved route span receives `[is_explicit, is_code]` with confidence `1`.
 * Every other piece receives `[0, 0]` with confidence `0`.
 */
export function routeChannel(text: string, pieceSpans: ReadonlyArray<readonly [number, number]>): InferChannel {
	const spans = findRouteSpans(text, {
		postalSpans: (): readonly PostalExclusionRange[] => findPostalExclusionRanges(text),
	})

	const features: number[][] = []
	const confidence: number[] = []

	for (const [start, end] of pieceSpans) {
		const span = spans.length ? spans.find((candidate) => start < candidate.end && candidate.start < end) : undefined

		features.push(span ? routeSpanFeatures(span.form) : [0, 0])
		confidence.push(span ? 1 : 0)
	}

	return { features, confidence }
}
