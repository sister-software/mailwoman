// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { SheetClose } from "@mailwoman/react/map"
import type { ReactNode } from "react"

import {
	ASPECT_PRESETS,
	type AspectPreset,
	type CameraReadout,
	COMPOSITION_GUIDES,
	type CompositionGuide,
	formatCameraReadout,
	OUTPUT_SCALES,
	type OutputDimensions,
	type OutputScale,
} from "./presets.ts"

import styles from "./styles.module.css"

export interface ScreenshotCardProps {
	preset: AspectPreset
	onPresetChange: (preset: AspectPreset) => void
	guide: CompositionGuide
	onGuideChange: (guide: CompositionGuide) => void
	scale: OutputScale
	onScaleChange: (scale: OutputScale) => void
	cleanChrome: boolean
	onCleanChromeChange: (clean: boolean) => void
	verticalFOVDeg: number
	onVerticalFOVChange: (fovDeg: number) => void
	onResetVerticalFOV: () => void
	elevationM: number
	onElevationChange: (meters: number) => void
	onResetElevation: () => void
	camera: CameraReadout
	output: OutputDimensions
	canCapture: boolean
	capturing: boolean
	error: string | null
	onCapture: () => void
	onExportSceneSpec: () => void
	onClose: () => void
}

/**
 * Bottom map-card controls for framing and exporting a PNG screenshot of the map canvas.
 */
export function ScreenshotCard({
	preset,
	onPresetChange,
	guide,
	onGuideChange,
	scale,
	onScaleChange,
	cleanChrome,
	onCleanChromeChange,
	verticalFOVDeg,
	onVerticalFOVChange,
	onResetVerticalFOV,
	elevationM,
	onElevationChange,
	onResetElevation,
	camera,
	output,
	canCapture,
	capturing,
	error,
	onCapture,
	onExportSceneSpec,
	onClose,
}: ScreenshotCardProps): ReactNode {
	return (
		<aside className={`mw-map-card ${styles.card}`} aria-label="Screenshot mode" data-testid="screenshot-card">
			<div className={styles.header}>
				<div className={styles.titleBlock}>
					<h2 className="mw-map-card__title">Screenshot</h2>
					<p className={styles.readout}>
						<code>{formatCameraReadout(camera)}</code>
						<span className={styles.dimensions}>
							{" · "}
							{output.width}×{output.height} px
						</span>
					</p>
				</div>
				<SheetClose label="Close screenshot mode" onClose={onClose} />
			</div>

			<div className={styles.controls}>
				<div className={styles.row}>
					<span className={styles.label}>Aspect</span>
					<div className={styles.group} role="group" aria-label="Aspect ratio">
						{ASPECT_PRESETS.map((entry) => (
							<button
								key={entry.id}
								type="button"
								className="mw-map-chip"
								aria-pressed={preset === entry.id}
								onClick={() => onPresetChange(entry.id)}
							>
								{entry.label}
							</button>
						))}
					</div>
				</div>

				<div className={styles.row}>
					<span className={styles.label}>Guide</span>
					<div className={styles.group} role="group" aria-label="Composition guide">
						{COMPOSITION_GUIDES.map((entry) => (
							<button
								key={entry.id}
								type="button"
								className="mw-map-chip"
								aria-pressed={guide === entry.id}
								onClick={() => onGuideChange(entry.id)}
							>
								{entry.label}
							</button>
						))}
					</div>
				</div>

				<div className={styles.row}>
					<span className={styles.label}>FOV</span>
					<div className={styles.group} role="group" aria-label="Vertical field of view">
						<input
							type="range"
							min={15}
							max={60}
							step={0.5}
							value={verticalFOVDeg}
							aria-label="Vertical field of view degrees"
							onChange={(event) => onVerticalFOVChange(Number(event.target.value))}
						/>
						<code>{verticalFOVDeg.toFixed(1)}°</code>
						<button type="button" className="mw-map-chip" onClick={onResetVerticalFOV}>
							Default
						</button>
					</div>
				</div>

				<div className={styles.row}>
					<span className={styles.label}>Elev</span>
					<div className={styles.group} role="group" aria-label="Camera elevation">
						<input
							type="range"
							min={0}
							max={600}
							step={5}
							value={elevationM}
							aria-label="Camera elevation meters"
							aria-valuetext={`${Math.round(elevationM)} m`}
							onChange={(event) => onElevationChange(Number(event.target.value))}
						/>
						<code>{Math.round(elevationM)} m</code>
						<button type="button" className="mw-map-chip" onClick={onResetElevation}>
							Ground
						</button>
					</div>
				</div>

				<div className={styles.footerRow}>
					<div className={styles.group} role="group" aria-label="Output scale">
						<span className={styles.label}>Scale</span>
						{OUTPUT_SCALES.map((value) => (
							<button
								key={value}
								type="button"
								className="mw-map-chip"
								aria-pressed={scale === value}
								onClick={() => onScaleChange(value)}
							>
								{value}x
							</button>
						))}
					</div>

					<div className={styles.actions}>
						<button
							type="button"
							className="mw-map-chip"
							aria-pressed={cleanChrome}
							onClick={() => onCleanChromeChange(!cleanChrome)}
						>
							Clean chrome
						</button>

						<button type="button" className="mw-map-chip" disabled={!canCapture} onClick={onExportSceneSpec}>
							Download Scene Spec
						</button>

						<button
							type="button"
							className={`mw-map-chip ${styles.captureButton}`}
							disabled={!canCapture || capturing}
							onClick={onCapture}
						>
							{capturing ? "Capturing…" : "Capture PNG"}
						</button>
					</div>
				</div>

				{error ? (
					<p className={styles.error} role="alert">
						{error}
					</p>
				) : null}
			</div>
		</aside>
	)
}
