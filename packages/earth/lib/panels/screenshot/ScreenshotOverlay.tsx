// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ReactNode } from "react"

import { AspectPreset, CompositionGuide, type CropRect, guideLineFractions } from "./presets.ts"

import styles from "./styles.module.css"

export interface ScreenshotOverlayProps {
	viewportWidth: number
	viewportHeight: number
	crop: CropRect
	preset: AspectPreset
	guide: CompositionGuide
}

const CROSSHAIR_ARM_PX = 16

/**
 * Renders the non-interactive letterbox scrim, crop frame border, and composition guides over the map.
 */
export function ScreenshotOverlay({
	viewportWidth,
	viewportHeight,
	crop,
	preset,
	guide,
}: ScreenshotOverlayProps): ReactNode {
	if (viewportWidth <= 0 || viewportHeight <= 0 || crop.width <= 0 || crop.height <= 0) return null

	const fractions = guideLineFractions(guide)
	const letterboxed = preset !== AspectPreset.Free
	const centerX = crop.x + crop.width / 2
	const centerY = crop.y + crop.height / 2

	const scrimPath =
		`M0 0 H${viewportWidth} V${viewportHeight} H0 Z ` +
		`M${crop.x} ${crop.y} H${crop.x + crop.width} V${crop.y + crop.height} H${crop.x} Z`

	return (
		<div className={styles.overlay} aria-hidden="true" data-testid="screenshot-overlay">
			<svg
				className={styles.overlaySVG}
				viewBox={`0 0 ${viewportWidth} ${viewportHeight}`}
				width={viewportWidth}
				height={viewportHeight}
				preserveAspectRatio="none"
			>
				{letterboxed ? <path className={styles.scrim} d={scrimPath} fillRule="evenodd" /> : null}

				{fractions.map((fraction) => {
					const x = crop.x + crop.width * fraction
					const y = crop.y + crop.height * fraction

					return (
						<g key={fraction}>
							<line className={styles.guideLine} x1={x} y1={crop.y} x2={x} y2={crop.y + crop.height} />
							<line className={styles.guideLine} x1={crop.x} y1={y} x2={crop.x + crop.width} y2={y} />
						</g>
					)
				})}

				{guide === CompositionGuide.Crosshair ? (
					<g>
						<line
							className={styles.guideCrosshair}
							x1={centerX - CROSSHAIR_ARM_PX}
							y1={centerY}
							x2={centerX + CROSSHAIR_ARM_PX}
							y2={centerY}
						/>
						<line
							className={styles.guideCrosshair}
							x1={centerX}
							y1={centerY - CROSSHAIR_ARM_PX}
							x2={centerX}
							y2={centerY + CROSSHAIR_ARM_PX}
						/>
						<circle className={styles.guideCrosshair} cx={centerX} cy={centerY} r={5} fill="none" />
					</g>
				) : null}

				{letterboxed ? (
					<rect
						className={styles.frameBorder}
						x={crop.x + 0.5}
						y={crop.y + 0.5}
						width={Math.max(0, crop.width - 1)}
						height={Math.max(0, crop.height - 1)}
						fill="none"
					/>
				) : null}
			</svg>
		</div>
	)
}
