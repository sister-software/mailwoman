// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import clsx from "clsx"
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react"

import { useMediaQuery } from "../../hooks/media-query.ts"
import { CoverageTable } from "../CoverageTable/CoverageTable.tsx"
import { COVERAGE_MODES, type CoverageMode } from "./modes.ts"

import styles from "./styles.module.css"

const COVERAGE_MAP_MEDIA_QUERY = "(min-width: 768px)"

const CoverageMap = lazy(() => import("#components/CoverageMap/CoverageMap"))

const regionNames = new Intl.DisplayNames(["en"], { type: "region" })

/**
 * Pairs the lazy-loaded interactive Earth coverage map with the complete SSR support-target table.
 */
export function CoverageSection(): ReactNode {
	const containerRef = useRef<HTMLDivElement | null>(null)
	const [mode, setMode] = useState<CoverageMode>("support")
	const [selectedCountry, setSelectedCountry] = useState<string | null>(null)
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

	const shouldMountMap = inView && (isWideViewport || mobileMapRequested)
	const activeMode = COVERAGE_MODES.find((entry) => entry.id === mode) ?? COVERAGE_MODES[0]

	const handleTableSelect = (iso2: string) => {
		setSelectedCountry(iso2)

		if (!isWideViewport && !mobileMapRequested) {
			setMobileMapRequested(true)
		}

		containerRef.current?.scrollIntoView({
			behavior: reducedMotion ? "instant" : "smooth",
			block: "nearest",
		})
	}

	const statusAnnouncement = selectedCountry
		? `Focused coverage map on ${regionNames.of(selectedCountry) ?? selectedCountry} (${selectedCountry}).`
		: ""

	return (
		<div ref={containerRef} className={styles.sectionWrap}>
			<div className={styles.toolbar}>
				<div className={styles.modeGroup} role="group" aria-label="Coverage map layer">
					{COVERAGE_MODES.map((entry) => {
						const active = entry.id === mode

						return (
							<button
								key={entry.id}
								type="button"
								className={clsx(styles.modeButton, active && styles.modeButtonActive)}
								aria-pressed={active}
								title={entry.description}
								onClick={() => setMode(entry.id)}
							>
								{entry.label}
							</button>
						)
					})}
				</div>
				<div className={styles.links}>
					<Link to="/docs/reference/coverage">All 259 jurisdictions</Link>
					<a href="https://earth.mailwoman.post/" target="_blank" rel="noopener noreferrer">
						Open full map in Earth ↗
					</a>
				</div>
			</div>

			{isWideViewport || mobileMapRequested ? (
				<div className={styles.mapCard} aria-label="Interactive global coverage map">
					{shouldMountMap ? (
						<Suspense
							fallback={
								<div className={styles.placeholder}>
									<span>Loading interactive coverage map…</span>
								</div>
							}
						>
							<CoverageMap
								mode={mode}
								selectedCountry={selectedCountry}
								reducedMotion={reducedMotion}
								onSelectCountry={setSelectedCountry}
							/>
						</Suspense>
					) : (
						<div className={styles.placeholder}>
							<span>{activeMode?.description}</span>
						</div>
					)}
				</div>
			) : (
				<div className={styles.mobileOptIn}>
					<p>{activeMode?.description}</p>
					<button
						type="button"
						className="button button--secondary button--sm"
						onClick={() => setMobileMapRequested(true)}
					>
						Load interactive map
					</button>
				</div>
			)}

			<p className={styles.srOnly} aria-live="polite">
				{statusAnnouncement}
			</p>

			<CoverageTable selectedCountry={selectedCountry} onSelectCountry={handleTableSelect} />
		</div>
	)
}
