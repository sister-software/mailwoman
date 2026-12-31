// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   <ModelVisualizer trace={…}> — renders one `ParseTraceLike` (the serializable record of
 *   a trip through the neural decode path) as four piece-aligned bands + a locale gauge:
 *
 *   1. Token ribbon — the SentencePiece pieces with char offsets.
 *   2. Channel band — anchor/gazetteer confidence as fed ("not fed" when a channel is absent).
 *      An unfed channel is a diagnostic fact: it represents an OOD class rather than an empty one.
 *   3. Emissions heatmap — labels × pieces.
 *      It toggles raw logits and post-prior emissions (the delta is the priors' influence).
 *      conventions-masked cells hatched. viterbi path outlined.
 *      Label rows are trimmed to the model's emission width
 *      (the Stage-prefix rule — a narrower model never emits the tail labels).
 *   4. Decode band — final tokens, confidence bars, repair-pass diffs as before→after chips.
 *
 *   The component is pure and fixture-drivable.
 *   The live wrapper (LiveModelVisualizer) feeds it from the runtime handle's trace hook.
 */

import type { ParseTraceLike } from "@mailwoman/browser-runtime/types"
import { softmax } from "@mailwoman/neural/decode/viterbi"
import { tagOf } from "@mailwoman/neural/span"
import React, { useMemo, useState } from "react"

import {
	changedIndices,
	emissionColor,
	formatPieceDisplay,
	isMasked,
	matrixAbsMax,
	withPieceBoundary,
} from "./helpers.ts"

import styles from "./styles.module.css"

/**
 * A label as the ribbon shows it: the bare tag, `O` for outside and a placeholder unchanged.
 */
const labelText = (label: string): string => tagOf(label) || label

/**
 * Fallback locale-head axis for traces produced before `localeCountries` rode with the logits.
 *
 * Live traces are self-describing, so never extend this list.
 * The model's own axis wins.
 */
const LOCALE_ORDER_FALLBACK = ["US", "FR", "DE", "CA", "GB", "JP", "ES", "IT", "NL"] as const

export interface ModelVisualizerProps {
	trace: ParseTraceLike
	/**
	 * Show explicit boundary markers (`␣`, `↵`, `‿`) instead of plain spaces.
	 */
	showBoundaryMarkers?: boolean
	/**
	 * Called when the visitor clicks the boundary-markers toggle button.
	 */
	onToggleBoundaryMarkers?: () => void
	/**
	 * Append compact case-shape badges on pieces carrying `caseShape`.
	 * Defaults to `false`.
	 */
	showCaseShape?: boolean
}

/**
 * Memoized, since the live wrapper re-renders on every input keystroke
 * and `trace` is referentially stable between runs.
 */
export const ModelVisualizer = React.memo(function ModelVisualizer({
	trace,
	showBoundaryMarkers: controlledBoundaryMarkers,
	onToggleBoundaryMarkers,
	showCaseShape = false,
}: ModelVisualizerProps): React.JSX.Element {
	const [matrixMode, setMatrixMode] = useState<"logits" | "emissions">("emissions")
	const [localBoundaryMarkers, setLocalBoundaryMarkers] = useState(true)
	const showBoundaryMarkers = controlledBoundaryMarkers ?? localBoundaryMarkers
	const toggleBoundaryMarkers = onToggleBoundaryMarkers ?? (() => setLocalBoundaryMarkers((current) => !current))

	const pieceOptions = useMemo(() => ({ showBoundaryMarkers, showCaseShape }), [showBoundaryMarkers, showCaseShape])

	const matrix = matrixMode === "logits" ? trace.logits : trace.emissions
	const absMax = useMemo(() => matrixAbsMax(matrix), [matrix])

	const localeProbs = useMemo(
		() => (trace.localeLogits?.length ? softmax(trace.localeLogits) : null),
		[trace.localeLogits]
	)

	// Stage-prefix rule: the model may emit fewer logits than the card's label list.
	// Only the emittable prefix gets heatmap rows.
	const emissionWidth = matrix[0]?.length ?? 0
	const rowLabels = trace.labels.slice(0, emissionWidth)

	if (!trace.pieces.length) {
		return <div className={styles.empty}>Empty input — nothing to trace.</div>
	}

	return (
		<div className={styles.root}>
			<header className={styles.header}>
				<code className={styles.inputText}>{trace.text}</code>
				<span className={styles.chips}>
					{trace.caseNormalized ? <span className={styles.chip}>case-normalized</span> : null}
					<span className={styles.chip}>
						system: {trace.detectedSystem ?? "none"} ({trace.systemSource})
					</span>
					<span className={styles.chip}>decode: {trace.decode}</span>
				</span>
			</header>

			<section aria-label="Token ribbon">
				<h4 className={styles.bandTitle}>
					1 · Tokens
					<button
						type="button"
						className={styles.toggle}
						aria-pressed={showBoundaryMarkers}
						onClick={toggleBoundaryMarkers}
					>
						{showBoundaryMarkers ? "Boundary markers: on" : "Boundary markers: off"}
					</button>
				</h4>
				<div className={styles.ribbon}>
					{trace.pieces.map((p, i) => {
						const boundaryMeta = p.leftBoundary != null ? ` · ${p.leftBoundary}→${p.rightBoundary ?? "edge"}` : ""
						const caseMeta = p.caseShape != null ? ` · ${p.caseShape}` : ""

						return (
							<span
								key={i}
								className={styles.piece}
								title={`id ${p.id} · chars [${p.start}, ${p.end})${boundaryMeta}${caseMeta}`}
							>
								{formatPieceDisplay(p, pieceOptions)}
							</span>
						)
					})}
				</div>
			</section>

			<section aria-label="Retrieval channels">
				<h4 className={styles.bandTitle}>2 · Retrieval channels</h4>
				<ChannelRow name="anchor" channel={trace.anchor} count={trace.pieces.length} />
				<ChannelRow name="gazetteer" channel={trace.gazetteer} count={trace.pieces.length} />
			</section>

			<section aria-label="Emissions heatmap">
				<h4 className={styles.bandTitle}>
					3 · Emissions
					<button
						type="button"
						className={styles.toggle}
						onClick={() => setMatrixMode((m) => (m === "logits" ? "emissions" : "logits"))}
					>
						{matrixMode === "emissions" ? "post-prior (click for raw)" : "raw logits (click for post-prior)"}
					</button>
				</h4>
				<div className={styles.heatmapScroll}>
					<table className={styles.heatmap}>
						<tbody>
							{rowLabels.map((label, li) => (
								<tr key={label}>
									<th className={styles.labelCell}>{label}</th>
									{trace.pieces.map((_, ti) => {
										const value = matrix[ti]?.[li] ?? 0
										const onPath = trace.path[ti] === li

										return (
											<td
												key={ti}
												className={[
													styles.cell,
													onPath ? styles.pathCell : "",
													isMasked(value) ? styles.maskedCell : "",
												].join(" ")}
												style={isMasked(value) ? undefined : { backgroundColor: emissionColor(value, absMax) }}
												title={`${label} × ${formatPieceDisplay(trace.pieces[ti]!, pieceOptions)}: ${isMasked(value) ? "masked" : value.toFixed(3)}`}
											/>
										)
									})}
								</tr>
							))}
						</tbody>
					</table>
				</div>
				<p className={styles.priorLine}>
					Priors: {trace.priors.map((p) => `${p.kind}${p.applied ? " ✓" : " –"}`).join("  ")}
				</p>
			</section>

			<section aria-label="Decode">
				<h4 className={styles.bandTitle}>4 · Decode</h4>
				<div className={styles.ribbon}>
					{trace.tokens.map((t, i) => (
						<span key={i} className={styles.decoded} data-o={t.label === "O" || undefined} title={t.label}>
							<span className={styles.decodedPiece}>
								{formatPieceDisplay(withPieceBoundary(t, trace.pieces[i]), pieceOptions)}
							</span>
							<span className={styles.decodedLabel}>{labelText(t.label)}</span>
							<span className={styles.confidenceBar} style={{ width: `${(t.confidence * 100).toFixed(0)}%` }} />
						</span>
					))}
				</div>
				{trace.repairs.map((repair) => (
					<p key={repair.pass} className={styles.repairLine}>
						<strong>{repair.pass}</strong>
						{": "}
						{changedIndices(repair.before, repair.after)
							.map(
								(i) =>
									`${formatPieceDisplay(trace.pieces[i] ?? `#${i}`, pieceOptions)} ${labelText(repair.before[i] ?? "?")}→${labelText(repair.after[i] ?? "?")}`
							)
							.join(", ")}
					</p>
				))}
			</section>

			{localeProbs ? (
				<section aria-label="Locale head">
					<h4 className={styles.bandTitle}>Locale head</h4>
					<div className={styles.gauge}>
						{(trace.localeCountries ?? LOCALE_ORDER_FALLBACK).map((cc, i) => (
							<div key={cc} className={styles.gaugeCol} title={`${cc}: ${((localeProbs[i] ?? 0) * 100).toFixed(1)}%`}>
								<div className={styles.gaugeBar} style={{ height: `${((localeProbs[i] ?? 0) * 100).toFixed(1)}%` }} />
								<span className={styles.gaugeLabel}>{cc}</span>
							</div>
						))}
					</div>
				</section>
			) : null}
		</div>
	)
})

function ChannelRow({
	name,
	channel,
	count,
}: {
	name: string
	channel: ParseTraceLike["anchor"]
	count: number
}): React.JSX.Element {
	if (!channel) {
		return (
			<div className={styles.channelRow}>
				<span className={styles.channelName}>{name}</span>
				<span className={styles.notFed}>not fed</span>
			</div>
		)
	}

	return (
		<div className={styles.channelRow}>
			<span className={styles.channelName}>{name}</span>
			{Array.from({ length: count }, (_, i) => (
				<span
					key={i}
					className={styles.channelCell}
					style={{ opacity: Math.max(0.06, channel.confidence[i] ?? 0) }}
					title={`confidence ${(channel.confidence[i] ?? 0).toFixed(2)} · features [${(channel.features[i] ?? []).map((v) => v.toFixed(2)).join(", ")}]`}
				/>
			))}
		</div>
	)
}
