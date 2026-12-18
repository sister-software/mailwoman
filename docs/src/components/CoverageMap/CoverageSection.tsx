// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import Translate, { translate } from "@docusaurus/Translate"
import clsx from "clsx"
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react"

import { useMediaQuery } from "../../hooks/media-query.ts"
import { COVERAGE_MODES, REGION_PRESETS, type CoverageMode } from "./modes.ts"

import styles from "./styles.module.css"

const COVERAGE_MAP_MEDIA_QUERY = "(min-width: 768px)"

const CoverageMap = lazy(() => import("#components/CoverageMap/CoverageMap"))

/**
 * Interactive homepage global coverage map with OpenStreetMap-first framing and region presets.
 */
export function CoverageSection(): ReactNode {
	const containerRef = useRef<HTMLDivElement | null>(null)
	const [mode, setMode] = useState<CoverageMode>("osm")
	const [presetID, setPresetID] = useState<string>(REGION_PRESETS[0]!.id)

	const [viewportTarget, setViewportTarget] = useState(() => ({
		longitude: REGION_PRESETS[0]!.longitude,
		latitude: REGION_PRESETS[0]!.latitude,
		zoom: REGION_PRESETS[0]!.zoom,
	}))

	const [inView, setInView] = useState(false)
	const [mobileMapRequested, setMobileMapRequested] = useState(false)
	const isWideViewport = useMediaQuery(COVERAGE_MAP_MEDIA_QUERY)
	const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")

	useEffect(() => {
		const target = containerRef.current

		if (!target || typeof IntersectionObserver === "undefined") {
			setInView(true)

			return
		}

		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					setInView(true)
					observer.disconnect()
				}
			},
			{ rootMargin: "300px 0px" }
		)

		observer.observe(target)

		return () => observer.disconnect()
	}, [])

	const handleSelectPreset = useCallback((id: string) => {
		const preset = REGION_PRESETS.find((entry) => entry.id === id)

		if (!preset) {
			return
		}

		setPresetID(preset.id)
		setViewportTarget({ longitude: preset.longitude, latitude: preset.latitude, zoom: preset.zoom })
	}, [])

	const handleResetPreset = useCallback(() => {
		setPresetID(REGION_PRESETS[0]!.id)
	}, [])

	const shouldMountMap = inView && (isWideViewport || mobileMapRequested)
	const activeMode = COVERAGE_MODES.find((entry) => entry.id === mode) ?? COVERAGE_MODES[0]

	const activeModeDescription = activeMode
		? translate({ id: `coverage.mode.${activeMode.id}.description`, message: activeMode.description })
		: ""

	return (
		<div ref={containerRef} className={styles.sectionWrap}>
			<div className={styles.toolbar}>
				<div
					className={styles.modeGroup}
					role="group"
					aria-label={translate({ id: "coverage.modeGroupLabel", message: "Coverage map layer" })}
				>
					{COVERAGE_MODES.map((entry) => {
						const active = entry.id === mode
						const modeLabel = translate({ id: `coverage.mode.${entry.id}.label`, message: entry.label })
						const modeDesc = translate({ id: `coverage.mode.${entry.id}.description`, message: entry.description })

						return (
							<button
								key={entry.id}
								type="button"
								className={clsx(styles.modeButton, active && styles.modeButtonActive)}
								aria-pressed={active}
								title={modeDesc}
								onClick={() => setMode(entry.id)}
							>
								{modeLabel}
							</button>
						)
					})}
				</div>

				<div
					className={styles.regionGroup}
					role="group"
					aria-label={translate({ id: "coverage.regionGroupLabel", message: "Jump to region" })}
				>
					{REGION_PRESETS.map((preset) => {
						const active = preset.id === presetID

						return (
							<button
								key={preset.id}
								type="button"
								className={clsx(styles.regionButton, active && styles.regionButtonActive)}
								aria-pressed={active}
								onClick={() => handleSelectPreset(preset.id)}
							>
								{translate({ id: `coverage.region.${preset.id}`, message: preset.label })}
							</button>
						)
					})}
				</div>
			</div>

			{isWideViewport || mobileMapRequested ? (
				<div
					className={styles.mapCard}
					aria-label={translate({ id: "coverage.mapAriaLabel", message: "Interactive global coverage map" })}
				>
					{shouldMountMap ? (
						<Suspense
							fallback={
								<div className={styles.placeholder}>
									<span>
										<Translate id="coverage.loading">Loading interactive coverage map…</Translate>
									</span>
								</div>
							}
						>
							<CoverageMap
								mode={mode}
								viewportTarget={viewportTarget}
								reducedMotion={reducedMotion}
								onResetPreset={handleResetPreset}
							/>
						</Suspense>
					) : (
						<div className={styles.placeholder}>
							<span>{activeModeDescription}</span>
						</div>
					)}
				</div>
			) : (
				<div className={styles.mobileOptIn}>
					<p>{activeModeDescription}</p>
					<button
						type="button"
						className="button button--secondary button--sm"
						onClick={() => setMobileMapRequested(true)}
					>
						<Translate id="coverage.loadMapButton">Load interactive map</Translate>
					</button>
				</div>
			)}

			<div className={styles.captionBar}>
				<p className={styles.captionText}>
					<Translate id="coverage.caption">
						Address parsing runs locally for any country with no map database. Lookup precision depends on the local
						OpenStreetMap and national register layers you load.
					</Translate>
				</p>
				<div className={styles.links}>
					<Link to="/reference/coverage">
						<Translate id="coverage.link.jurisdictions">All 259 jurisdictions</Translate>
					</Link>
					<Link to="/reference/support">
						<Translate id="coverage.link.support">Tested support targets</Translate>
					</Link>
					<a href="https://earth.mailwoman.post/" target="_blank" rel="noopener noreferrer">
						<Translate id="coverage.link.earth">Open full map in Earth ↗</Translate>
					</a>
				</div>
			</div>
		</div>
	)
}
