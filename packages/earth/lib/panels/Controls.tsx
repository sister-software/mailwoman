// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Host-owned: the state these controls manage (geolocation permission, the calibrated view,
 *   the dev-mode drawer) belongs to the host rather than the package.
 */

import type React from "react"

import type { GeoBiasError } from "#runtime/use/geo-bias"

import styles from "./panels.module.css"

/**
 * Short enough to sit beside the chip.
 *
 * Each message tells the visitor what to do next rather than restating that something went wrong.
 */
const GEO_BIAS_MESSAGE: Record<GeoBiasError, string> = {
	denied: "Location is blocked for this site — allow it in your browser's site settings, then press again.",
	unavailable: "Your device could not get a location right now. The map view is still biasing results.",
	unsupported: "This browser does not offer a device location. The map view is still biasing results.",
}

export interface GeoBiasControlProps {
	/**
	 * Whether a device location is currently applied as a bias.
	 */
	active: boolean
	/**
	 * Toggle the device-location bias.
	 */
	onToggle: () => void
}

/**
 * Reticle icon button placed beside the search input to toggle device-location bias.
 */
export const GeoBiasButton: React.FC<GeoBiasControlProps> = ({ active, onToggle }) => (
	<button
		type="button"
		className="mw-map-search-action"
		aria-label={active ? "Using your location" : "Use my location"}
		aria-pressed={active}
		title={
			active
				? "Using your device location as a proximity hint. Press to turn off."
				: "Use my location as a soft proximity hint alongside the map view."
		}
		onClick={onToggle}
	>
		<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
			<circle cx="10" cy="10" r="5" fill="none" stroke="currentColor" strokeWidth="1.7" />
			<line x1="10" y1="2" x2="10" y2="5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
			<line x1="10" y1="15" x2="10" y2="18" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
			<line x1="2" y1="10" x2="5" y2="10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
			<line x1="15" y1="10" x2="18" y2="10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
			{active ? <circle cx="10" cy="10" r="2" fill="currentColor" /> : null}
		</svg>
	</button>
)

export interface GeoBiasNoticeProps {
	/**
	 * Why the last attempt failed, or `null`.
	 */
	error: GeoBiasError | null
}

/**
 * Renders the device-location error banner only when an attempt fails.
 * The panel body stays empty while no error is present.
 */
export const GeoBiasNotice: React.FC<GeoBiasNoticeProps> = ({ error }) =>
	error ? (
		<p className={styles.biasError} role="status">
			{GEO_BIAS_MESSAGE[error]}
		</p>
	) : null

export interface CalibrationToggleProps {
	checked: boolean
	onChange: (checked: boolean) => void
}

/**
 * The opt-in "Calibrated confidence" display toggle, as a sheet row.
 */
export const CalibrationToggle: React.FC<CalibrationToggleProps> = ({ checked, onChange }) => (
	<div className="mw-map-sheet__row">
		<label className="mw-map-sheet__check">
			<input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
			Calibrated confidence
		</label>

		<p className="mw-map-sheet__hint">
			{checked
				? "Each span's isotonic probability of being correct — held-out ECE 0.0055."
				: "Raw softmax scores. The model is under-confident, so most spans shift upward once calibrated."}
		</p>
	</div>
)

export interface DevModeToggleProps {
	checked: boolean
	onChange: (checked: boolean) => void
}

/**
 * The dev-mode toggle that opens the decode-path model-visualizer drawer, as a sheet row.
 */
export const DevModeToggle: React.FC<DevModeToggleProps> = ({ checked, onChange }) => (
	<div className="mw-map-sheet__row">
		<label className="mw-map-sheet__check">
			<input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
			Trace the decode path
		</label>

		<p className="mw-map-sheet__hint">
			Opens the model visualizer beside the map: tokens, retrieval channels, emissions, priors and repairs for the
			address in the field.
		</p>
	</div>
)
