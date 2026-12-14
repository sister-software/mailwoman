// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The `/addresses` directory route registered by `plugins/country-guides/plugin.ts`.
 */

import BrowserOnly from "@docusaurus/BrowserOnly"
import Link from "@docusaurus/Link"
import { useHistory } from "@docusaurus/router"
import Layout from "@theme/Layout"
import clsx from "clsx"
import React, { lazy, Suspense, useCallback, useMemo, useState } from "react"

import type { CountryGuideSummary } from "#country-guides-plugin"

import { useMediaQuery } from "../../hooks/media-query.ts"

import styles from "./styles.module.css"

const CountryGuidesMap = lazy(() => import("#components/CountryGuides/CountryGuidesMap"))

type FilterKey = "all" | "editorial" | "supported" | "dual-script" | "no-postcode-format"

const FILTERS: readonly { key: FilterKey; label: string }[] = [
	{ key: "all", label: "All" },
	{ key: "editorial", label: "Detailed guides" },
	{ key: "supported", label: "Supported inputs" },
	{ key: "dual-script", label: "Different Latin layout" },
	{ key: "no-postcode-format", label: "No postcode format recorded" },
]

function normalizeQuery(text: string): string {
	return text.trim().toLowerCase().replaceAll(".", "")
}

export interface CountryIndexPageProps {
	countries: readonly CountryGuideSummary[]
}

export default function CountryIndexPage({ countries }: CountryIndexPageProps): React.JSX.Element {
	const history = useHistory()
	const [query, setQuery] = useState("")
	const [filter, setFilter] = useState<FilterKey>("all")
	const [highlightedCode, setHighlightedCode] = useState<string | null>(null)
	const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")

	const filtered = useMemo(() => {
		const normalized = normalizeQuery(query)

		return countries.filter((country) => {
			if (filter === "editorial" && !country.hasEditorial) {
				return false
			}

			if (filter === "supported" && !country.hasSupport) {
				return false
			}

			if (filter === "dual-script" && !country.hasDistinctLatin) {
				return false
			}

			if (filter === "no-postcode-format" && country.hasPostcodeFormat) {
				return false
			}

			if (!normalized) {
				return true
			}

			if (
				normalizeQuery(country.name).includes(normalized) ||
				normalizeQuery(country.code).includes(normalized) ||
				normalizeQuery(country.summary).includes(normalized)
			) {
				return true
			}

			return country.searchTerms.some((term) => normalizeQuery(term).includes(normalized))
		})
	}, [countries, filter, query])

	const handleOpenCountry = useCallback(
		(slug: string) => {
			history.push(`/addresses/${slug}`)
		},
		[history]
	)

	return (
		<Layout
			title="Address formats and geocoding guides by country"
			description="Explore country address formatting rules, postcode patterns, and interactive address builders on a map."
			noFooter
		>
			<main className={styles.mapWorkspace}>
				<div className={styles.mapLayer} aria-label="Interactive world map of country address guides">
					<BrowserOnly fallback={<div className={styles.mapFallback}>Loading country map…</div>}>
						{() => (
							<Suspense fallback={<div className={styles.mapFallback}>Loading country map…</div>}>
								<CountryGuidesMap
									countries={filtered}
									highlightedCode={highlightedCode}
									reducedMotion={reducedMotion}
									onHoverCountry={setHighlightedCode}
									onOpenCountry={handleOpenCountry}
								/>
							</Suspense>
						)}
					</BrowserOnly>
				</div>

				<aside className={clsx(styles.mapPanel, "mw-glass-surface")} aria-label="Search and filter address guides">
					<header className={styles.panelHeader}>
						<h1 className={styles.panelTitle}>Address formats</h1>
						<p className={styles.panelLead}>
							Select a country on the map or filter the list to inspect its postal layout and postcode rules.
						</p>
						<input
							type="search"
							aria-label="Filter countries by name, ISO code, or alias"
							className={styles.panelSearch}
							placeholder="Search country, USA, UK, JP…"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
						<div className={styles.panelFilters} role="group" aria-label="Filter country guides">
							{FILTERS.map(({ key, label }) => (
								<button
									key={key}
									type="button"
									aria-pressed={filter === key}
									className={
										filter === key ? `${styles.filterButton} ${styles.filterButtonActive}` : styles.filterButton
									}
									onClick={() => setFilter(key)}
								>
									{label}
								</button>
							))}
						</div>
						<p className={styles.panelCount} role="status">
							{filtered.length
								? `Showing ${filtered.length} of ${countries.length} ${countries.length === 1 ? "guide" : "guides"}`
								: "No countries match that search. Try a country name, ISO code, or clear the filter."}
						</p>
					</header>

					<ul className={styles.panelList}>
						{filtered.map((country) => (
							<li key={country.code}>
								<Link
									className={clsx(styles.panelRow, highlightedCode === country.code && styles.panelRowActive)}
									to={`/addresses/${country.slug}`}
									onMouseEnter={() => setHighlightedCode(country.code)}
									onMouseLeave={() => setHighlightedCode(null)}
									onFocus={() => setHighlightedCode(country.code)}
									onBlur={() => setHighlightedCode(null)}
								>
									<span className={styles.panelRowMain}>
										<span className={styles.flag} aria-hidden="true">
											{country.flag}
										</span>
										<span className={styles.panelRowName}>{country.name}</span>
										<span className={styles.isoCode}>{country.code}</span>
									</span>
									<span className={styles.panelRowMeta} aria-hidden="true">
										{country.hasEditorial && <span className={styles.badgePrimary}>Guide</span>}
										{country.hasDistinctLatin && <span className={styles.badge}>Dual script</span>}
										{!country.hasPostcodeFormat && <span className={styles.badge}>No postcode</span>}
									</span>
								</Link>
							</li>
						))}
					</ul>
				</aside>
			</main>
		</Layout>
	)
}
