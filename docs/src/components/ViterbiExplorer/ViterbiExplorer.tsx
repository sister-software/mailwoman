// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Balanced two-column homepage comparison contrasting word-by-word geocoders
 * against Mailwoman's whole-address lookup pipeline.
 */

import Link from "@docusaurus/Link"
import Translate from "@docusaurus/Translate"
import { projectTrellisTrace, solveTrellis, type ViterbiTrellisTrace } from "@mailwoman/react/pipeline/viterbi/engine"
import { buildReadingSegments, classifyHypotheticalReading } from "@mailwoman/react/pipeline/viterbi/readings"
import { VerticalDecodeFlow } from "@mailwoman/react/pipeline/viterbi/VerticalDecodeFlow"
import { ViterbiTrellis } from "@mailwoman/react/pipeline/ViterbiTrellis"
import clsx from "clsx"
import { useEffect, useMemo, useState, type ReactNode } from "react"

import { isEngineLoaded, onEngineLoaded, traceInBrowser } from "../ParserPlayground/runtime.ts"
import { VITERBI_PRESETS } from "./fixtures.ts"

import styles from "./styles.module.css"

const VERTICAL_MAX_TAGS = 4
const VERTICAL_MAX_TOKENS = 8

export function ViterbiExplorer(): ReactNode {
	const [presetID, setPresetID] = useState(VITERBI_PRESETS[0]!.id)
	const [liveTraces, setLiveTraces] = useState<Readonly<Record<string, ViterbiTrellisTrace>>>({})
	const [showTechnicalView, setShowTechnicalView] = useState(false)

	const activePreset = VITERBI_PRESETS.find((preset) => preset.id === presetID) ?? VITERBI_PRESETS[0]!

	// Silently upgrade the curated fixture to a live browser trace once the parser loads.
	useEffect(() => {
		let cancelled = false

		const upgrade = () => {
			if (liveTraces[activePreset.id]) return

			void traceInBrowser(activePreset.address).then((trace) => {
				if (!cancelled && trace) {
					setLiveTraces((prev) => ({ ...prev, [activePreset.id]: trace }))
				}
			})
		}

		if (isEngineLoaded()) {
			upgrade()

			return () => {
				cancelled = true
			}
		}

		const unsubscribe = onEngineLoaded(upgrade)

		return () => {
			cancelled = true
			unsubscribe()
		}
	}, [activePreset.id, activePreset.address, liveTraces])

	const displayedTrace = liveTraces[activePreset.id] ?? activePreset.trace

	const projected = useMemo(
		() => projectTrellisTrace(displayedTrace, { maxTags: VERTICAL_MAX_TAGS, maxTokens: VERTICAL_MAX_TOKENS }),
		[displayedTrace]
	)

	const solved = useMemo(() => solveTrellis(projected, { maskEnabled: true, usePriors: true }), [projected])

	const winningSegments = useMemo(
		() => buildReadingSegments(projected.tokens, solved.bestTags),
		[projected.tokens, solved.bestTags]
	)

	const winningClassification = useMemo(
		() => classifyHypotheticalReading(projected.tokens, solved.bestTags),
		[projected.tokens, solved.bestTags]
	)

	return (
		<div className={styles.root} data-testid="lookup-comparison">
			{/* Curated example selector */}
			<div className={styles.presets} role="group" aria-label="Curated address examples">
				{VITERBI_PRESETS.map((preset) => (
					<button
						key={preset.id}
						type="button"
						className={clsx(styles.presetButton, preset.id === activePreset.id && styles.presetActive)}
						aria-pressed={preset.id === activePreset.id}
						onClick={() => setPresetID(preset.id)}
					>
						{preset.label}
					</button>
				))}
			</div>

			{/* Balanced three-step two-column comparison */}
			<div className={styles.columns}>
				<article className={clsx(styles.column, styles.competitorColumn)} aria-label="Typical geocoder">
					<header className={styles.columnHead}>
						<span className={styles.columnKicker}>Typical geocoder</span>
						<h3 className={styles.columnTitle}>Word-by-word rules</h3>
						<p className={styles.columnLead}>
							Works on clean addresses, but misreads ambiguous words or missing punctuation.
						</p>
					</header>

					<ol className={styles.stages}>
						<li className={styles.stage}>
							<div className={styles.stageHead}>
								<span className={styles.stageNum}>1</span>
								<strong>Split by keyword rules</strong>
							</div>
							<p className={styles.stageBody}>{activePreset.competitor.splitNote}</p>
							<div className={styles.chipRow}>
								{activePreset.competitor.splitChips.map((chip) => (
									<span
										key={`${chip.text}-${chip.label}`}
										className={clsx(styles.chip, chip.suspect && styles.chipSuspect)}
									>
										<strong>{chip.text}</strong>
										<span>{chip.label}</span>
									</span>
								))}
							</div>
						</li>

						<li className={clsx(styles.stage, styles.stageGrow)}>
							<div className={styles.stageHead}>
								<span className={styles.stageNum}>2</span>
								<strong>Query a keyword search index</strong>
							</div>
							<p className={styles.stageBody}>{activePreset.competitor.searchNote}</p>
							<ol className={styles.hitList}>
								{activePreset.competitor.searchHits.map((hit, index) => (
									<li key={hit.label} className={clsx(styles.hitRow, hit.wrong && styles.hitRowWrong)}>
										<div className={styles.hitTop}>
											<span className={styles.hitRank}>{index + 1}.</span>
											<strong className={styles.hitLabel}>{hit.label}</strong>
											<span className={styles.hitNote}>{hit.note}</span>
										</div>
										<span className={styles.hitDetail}>{hit.detail}</span>
									</li>
								))}
							</ol>
						</li>

						<li className={clsx(styles.stage, styles.stageOutcomeBad)}>
							<div className={styles.stageHead}>
								<span className={styles.stageNum}>3</span>
								<strong>{activePreset.competitor.outcomeTitle}</strong>
							</div>
							<p className={styles.stageBody}>{activePreset.competitor.outcomeDetail}</p>
						</li>
					</ol>
				</article>

				<article className={clsx(styles.column, styles.mailwomanColumn)} aria-label="Mailwoman lookup">
					<header className={styles.columnHead}>
						<span className={clsx(styles.columnKicker, styles.columnKickerBrand)}>Mailwoman</span>
						<h3 className={styles.columnTitle}>Whole-address lookup</h3>
						<p className={styles.columnLead}>
							Reads address patterns together so names stay intact and coordinates match.
						</p>
					</header>

					<ol className={styles.stages}>
						<li className={styles.stage}>
							<div className={styles.stageHead}>
								<span className={clsx(styles.stageNum, styles.stageNumBrand)}>1</span>
								<strong>Identify address patterns</strong>
							</div>
							<p className={styles.stageBody}>{activePreset.patterns.summary}</p>
							<div className={styles.cueRow}>
								{activePreset.patterns.cues.map((cue) => (
									<span key={cue} className={styles.cue}>
										{cue}
									</span>
								))}
							</div>
						</li>

						<li className={clsx(styles.stage, styles.stageGrow)}>
							<div className={styles.stageHead}>
								<span className={clsx(styles.stageNum, styles.stageNumBrand)}>2</span>
								<strong>Choose the best full reading</strong>
							</div>

							<div className={styles.flowCard}>
								<VerticalDecodeFlow projected={projected} result={solved} />
							</div>

							<div className={clsx(styles.readingItem, styles.readingWinner)}>
								<div className={styles.readingMeta}>
									<span className={clsx(styles.readingTag, styles.readingTagWinner)}>Chosen</span>
									<span className={styles.readingKind}>{winningClassification.label}</span>
								</div>
								<div className={styles.readingSpans}>
									{winningSegments.map((segment, index) => (
										<span key={`win-${index}-${segment.text}`} className={styles.spanChip}>
											<strong>{segment.text}</strong>
											<span>{segment.role}</span>
										</span>
									))}
								</div>
							</div>
						</li>

						<li className={clsx(styles.stage, styles.stageOutcomeGood)}>
							<div className={styles.stageHead}>
								<span className={clsx(styles.stageNum, styles.stageNumBrand)}>3</span>
								<strong>Verified map coordinates</strong>
								<span className={styles.precisionBadge}>{activePreset.mapResult.matchBadge}</span>
							</div>
							<div className={styles.pointCard}>
								<div>
									<strong className={styles.pointName}>{activePreset.mapResult.placeName}</strong>
									<div className={styles.pointMeta}>
										<code>{activePreset.mapResult.coordinates}</code>
										<span>· {activePreset.mapResult.sourceLabel}</span>
									</div>
								</div>
								<a
									className={styles.earthLink}
									href={`https://earth.mailwoman.post/?q=${encodeURIComponent(activePreset.address)}`}
									target="_blank"
									rel="noopener noreferrer"
								>
									Open on Earth ↗
								</a>
							</div>
						</li>
					</ol>
				</article>
			</div>

			{/* Quiet opt-in technical view for engineers */}
			<div className={styles.footerRow}>
				<button
					type="button"
					className={clsx(styles.mathToggle, showTechnicalView && styles.mathToggleActive)}
					aria-expanded={showTechnicalView}
					onClick={() => setShowTechnicalView((open) => !open)}
				>
					{showTechnicalView ? "Hide technical view" : "Technical view"}
				</button>
				<span className={styles.footerNote}>
					<Translate
						id="home.viterbi.learnMore"
						values={{
							architectureLink: (
								<Link to="/explanation/data-and-model-quality">
									<Translate id="home.viterbi.architectureLink">how we test accuracy</Translate>
								</Link>
							),
						}}
					>
						{"Real output from the live parser — see {architectureLink}."}
					</Translate>
				</span>
			</div>

			{showTechnicalView ? (
				<div className={styles.mathDrawer}>
					<ViterbiTrellis trace={displayedTrace} defaultShowMath />
				</div>
			) : null}
		</div>
	)
}
