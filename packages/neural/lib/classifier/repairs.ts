// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Post-decode repair passes invoked by `NeuralAddressClassifier`.
 */

import type { DecoderToken } from "@mailwoman/core/decoder"
import type { ProposedSpan } from "@mailwoman/core/pipeline"

import type { AnchorSpanMode } from "#channels/anchor-inference"
import { DEFAULT_TOGGLE, type ParseOpts, type Toggle } from "#classifier/options"
import { containmentCountry } from "#classifier/parse-country"
import type { TraceRepair, TraceRepairPass } from "#decode/trace"
import type { TokenizedPiece } from "#input/byte-units"
import { confidentLocaleCountry } from "#labels/address-system"
import { repairPostcodeLabels } from "#labels/postcode/repair"
import { repairJPMunicipalityLabels, repairKRSubregionLabels } from "#repair/register-boundary"
import { repairUnitLabels } from "#repair/unit"
import { bridgePunctuationGaps } from "#span/bridge"

interface PostDecodeRepairContext {
	text: string
	pieces: readonly TokenizedPiece[]
	tokens: DecoderToken[]
	opts?: ParseOpts
	localeLogits: number[] | null
	hasPostcodePattern: boolean
	postcodeAnchorSpanMode?: AnchorSpanMode
	isCharPath: boolean
	useSemiCRF: boolean
	defaultBridgePunctuationGaps?: Toggle
	spanProposals: readonly ProposedSpan[]
	traceRepairs: TraceRepair[] | null
}

/**
 * Runs the configured post-decode repairs (postcode, unit, CJK register boundary,
 * and punctuation-gap bridging) and records before/after piece snapshots when tracing.
 */
export function applyPostDecodeRepairs(ctx: PostDecodeRepairContext): DecoderToken[] {
	const { pieces, opts, traceRepairs } = ctx
	let tokens = ctx.tokens

	const recordRepair = (pass: TraceRepairPass, before: string[], after: string[]): void => {
		if (!traceRepairs) return

		if (before.length === after.length && before.every((label, i) => label === after[i])) return
		traceRepairs.push({ pass, before, after })
	}

	const labelsPerPiece = (toks: readonly DecoderToken[]): string[] => {
		let t = 0

		return pieces.map((p) => {
			while (t + 1 < toks.length && toks[t + 1]!.start <= p.start) {
				t++
			}

			const tok = toks[t]

			return (tok && tok.start <= p.start && p.start < tok.end ? tok.label : "O") as string
		})
	}

	if (opts?.postcodeRepair || ctx.hasPostcodePattern) {
		const before = traceRepairs ? labelsPerPiece(tokens) : []
		const country = containmentCountry(confidentLocaleCountry(ctx.localeLogits), opts?.localeHint)
		tokens = repairPostcodeLabels(ctx.text, tokens, ctx.postcodeAnchorSpanMode, country).tokens

		if (traceRepairs) {
			recordRepair("postcodeRepair", before, labelsPerPiece(tokens))
		}
	}

	if (opts?.unitRepair) {
		const before = traceRepairs ? labelsPerPiece(tokens) : []
		tokens = repairUnitLabels(ctx.text, tokens).tokens

		if (traceRepairs) {
			recordRepair("unitRepair", before, labelsPerPiece(tokens))
		}
	}

	if (ctx.isCharPath) {
		for (const [pass, repair] of [
			["jpMunicipality", repairJPMunicipalityLabels],
			["krSubregion", repairKRSubregionLabels],
		] as const) {
			const before = traceRepairs ? labelsPerPiece(tokens) : []
			tokens = repair(ctx.text, tokens).tokens

			if (traceRepairs) {
				recordRepair(pass, before, labelsPerPiece(tokens))
			}
		}
	}

	const bridgeSelection = opts?.bridgePunctuationGaps ?? "inherit"

	const bridging = ctx.useSemiCRF
		? bridgeSelection === "on"
			? "on"
			: "off"
		: bridgeSelection === "inherit"
			? (ctx.defaultBridgePunctuationGaps ?? DEFAULT_TOGGLE)
			: bridgeSelection

	if (bridging === "on") {
		const blockedSpans = ctx.spanProposals.filter((p) => p.kind === "ANNOTATION_SPAN" || p.kind === "QUOTED_SPAN")
		const before = traceRepairs ? labelsPerPiece(tokens) : []
		tokens = bridgePunctuationGaps(ctx.text, tokens, blockedSpans.length ? { blockedSpans } : undefined)

		if (traceRepairs) {
			recordRepair("spanBridge", before, labelsPerPiece(tokens))
		}
	}

	return tokens
}

/**
 * Element-wise sum of two equal-sized square transition matrices.
 */
export function addTransitionMatrices(a: number[][], b: number[][]): number[][] {
	const n = a.length
	const out: number[][] = []

	for (let i = 0; i < n; i++) {
		const row = new Array<number>(n)

		for (let j = 0; j < n; j++) {
			row[j] = a[i]![j]! + b[i]![j]!
		}

		out.push(row)
	}

	return out
}
