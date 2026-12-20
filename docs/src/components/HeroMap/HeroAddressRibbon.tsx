// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Annotated address ribbon for the homepage hero demo.
 *
 * Types the address into a framed input surface.
 * Each parsed span then gets a confidence underline, a vertical leader tick, and a monospace tag label.
 */

import { translate } from "@docusaurus/Translate"
import { confidenceTier } from "@mailwoman/react/common/confidence-tiers"
import clsx from "clsx"
import { useMemo, type CSSProperties, type ReactNode } from "react"

import { buildRibbonSegments, type HeroDemoPhase } from "./sequence.ts"
import type { TourStop } from "./tour.ts"

import styles from "./HeroAddressRibbon.module.css"

const STAGGER_STEP_MS = 45

export interface HeroAddressRibbonProps {
	stop: TourStop
	phase: HeroDemoPhase
	typedText: string
	reducedMotion: boolean
	classes: {
		figure: string
		landmark: string
		landmarkName: string
		coords: string
		address: string
	}
}

function stageLabel(phase: HeroDemoPhase): string {
	switch (phase) {
		case "country":
			return translate({ id: "home.hero.stage.ready", message: "Country view" })
		case "typing":
			return translate({ id: "home.hero.stage.typing", message: "Reading address…" })
		case "parsed":
			return translate({ id: "home.hero.stage.parsed", message: "Parsed components" })
		case "zooming":
			return translate({ id: "home.hero.stage.locating", message: "Resolving point…" })
		case "resolved":
			return ""
	}
}

export function HeroAddressRibbon({
	stop,
	phase,
	typedText,
	reducedMotion,
	classes,
}: HeroAddressRibbonProps): ReactNode {
	const segments = useMemo(() => buildRibbonSegments(stop.query, stop.spans), [stop.query, stop.spans])
	const showParsed = phase === "parsed" || phase === "zooming" || phase === "resolved"
	const showResolved = phase === "resolved"
	const [longitude, latitude] = stop.coordinates

	return (
		<figure className={clsx(classes.figure, styles.demo)} data-phase={phase}>
			<figcaption className={clsx(classes.landmark, styles.header)}>
				<span className={styles.place}>
					<span className={styles.country}>{stop.country}</span>
					<span className={styles.separator} aria-hidden="true">
						·
					</span>
					<span className={clsx(classes.landmarkName, styles.landmarkName, !showResolved && styles.landmarkPending)}>
						{stop.landmark}
					</span>
				</span>
				<span className={clsx(classes.coords, styles.statusSlot)}>
					{showResolved ? (
						<span className={styles.coordsResolved}>
							<span className={styles.pinDot} aria-hidden="true" />
							{latitude.toFixed(4)}, {longitude.toFixed(4)}
						</span>
					) : (
						<span className={styles.stageText}>{stageLabel(phase)}</span>
					)}
				</span>
			</figcaption>

			<div
				className={clsx(styles.frame, showParsed && styles.frameParsed)}
				aria-live="off"
				data-testid="hero-address-ribbon"
			>
				<div className={clsx(classes.address, styles.track)} lang={stop.lang} dir="auto" title={stop.query}>
					{showParsed ? (
						segments.map((segment, index) => {
							if (segment.kind === "gap") {
								return (
									<span key={`gap-${index}`} className={styles.gap}>
										{segment.text}
									</span>
								)
							}

							const tier = confidenceTier(segment.confidence)

							const style = reducedMotion
								? undefined
								: ({ "--hero-stagger": `${segment.index * STAGGER_STEP_MS}ms` } as CSSProperties)

							return (
								<span
									key={`span-${segment.index}`}
									className={clsx(styles.segment, styles[`tier_${tier}`])}
									style={style}
									title={`${segment.tag} · ${Math.round(segment.confidence * 100)}%`}
								>
									<span className={styles.segmentText}>{segment.text}</span>
									<span className={styles.tick} aria-hidden="true" />
									<span className={styles.tag}>{segment.tag}</span>
								</span>
							)
						})
					) : (
						<span className={styles.typingLine}>
							{typedText}
							<span className={styles.caret} aria-hidden="true" />
						</span>
					)}
				</div>
			</div>
		</figure>
	)
}
