// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The bare-toponym street-miss fallback, split from `geocode-core.ts`
 *   (the max-lines cap. The geocode file holds the cascade. This one holds the retry).
 *   Interface in {@link applyStreetMissFallback}.
 */

import { loneValueNode } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import type { ResolveOpts } from "@mailwoman/core/resolver"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

/**
 * Retry a lone street-tagged token as a locality only after a null result and when no fork is declared.
 *
 * The retry omits inferred country constraints but preserves an explicit default country.
 */
export async function applyStreetMissFallback(
	result: GeocodeResult,
	ctx: {
		tree: AddressTree
		opts: ResolveOpts
		/**
		 * The subset of GeocodeDeps this retry reads — structural, so this module needs no
		 * geocode-core import (the no-cycle rule; `extract` is injected for the same reason).
		 */
		deps: {
			resolver?: { resolveTree(tree: AddressTree, opts: ResolveOpts): Promise<AddressTree> }
		}
		input: string
		forkDeclared: boolean
		extract: (input: string, tree: AddressTree) => GeocodeResult
	}
): Promise<GeocodeResult> {
	const { tree, opts, deps, input, forkDeclared, extract } = ctx

	if (result.lat !== null || !deps.resolver || forkDeclared) return result
	const bare = loneBareStreetSpan(tree)

	if (!bare || /\s/.test(bare.trim())) return result

	if (opts.budget && !opts.budget.allowFallbackPass()) return result

	const localityTree: AddressTree = {
		raw: tree.raw,
		roots: [{ tag: "locality", value: bare, start: 0, end: bare.length, confidence: 1, children: [] }],
	}

	// The retry drops the placer's country evidence and any locale-inferred scope.
	// A caller's scope stays.
	const retryOpts: ResolveOpts = { ...opts }
	delete retryOpts.hardCountry
	delete retryOpts.anchorPosterior

	if (retryOpts.defaultCountry?.source === "inferred") {
		delete retryOpts.defaultCountry
	}

	const reresolved = await deps.resolver.resolveTree(localityTree, retryOpts)
	const retried = extract(input, reresolved)

	if (retried.lat === null) return result
	retried.components = { ...result.components }

	return retried
}

/**
 * The lone bare street span the street-miss fallback retries as a locality, or `null` when the
 * tree is anything richer: the check is exactly one value-containing node, tagged `street`,
 * no prefix/suffix siblings — the single-token shape the model mis-tags on unfamiliar capitals.
 */
function loneBareStreetSpan(tree: AddressTree): string | null {
	const lone = loneValueNode(tree)

	return lone?.tag === "street" ? lone.value : null
}
