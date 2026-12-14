// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The `/addresses` directory route registered by `plugins/country-guides/plugin.ts`.
 */

import Link from "@docusaurus/Link"
import Layout from "@theme/Layout"
import React, { useMemo, useState } from "react"

import type { CountryGuideSummary } from "#country-guides-plugin"

import styles from "./styles.module.css"

type FilterKey = "all" | "editorial" | "supported" | "dual-script" | "no-postcode-format"

const FILTERS: readonly { key: FilterKey; label: string }[] = [
	{ key: "all", label: "All" },
	{ key: "editorial", label: "Detailed guides" },
	{ key: "supported", label: "Supported inputs" },
	{ key: "dual-script", label: "Different Latin layout" },
	{ key: "no-postcode-format", label: "No postcode format recorded" },
]

export interface CountryIndexPageProps {
	countries: readonly CountryGuideSummary[]
}

export default function CountryIndexPage({ countries }: CountryIndexPageProps): React.JSX.Element {
	const [query, setQuery] = useState("")
	const [filter, setFilter] = useState<FilterKey>("all")

	const stats = useMemo(() => {
		let editorial = 0
		let supported = 0
		let dualScript = 0

		for (const country of countries) {
			if (country.hasEditorial) {
				editorial += 1
			}

			if (country.hasSupport) {
				supported += 1
			}

			if (country.hasDistinctLatin) {
				dualScript += 1
			}
		}

		return { total: countries.length, editorial, supported, dualScript }
	}, [countries])

	const filtered = useMemo(() => {
		const normalized = query.trim().toLowerCase()

		return countries.filter((country) => {
			if (filter === "editorial" && !country.hasEditorial) return false

			if (filter === "supported" && !country.hasSupport) return false

			if (filter === "dual-script" && !country.hasDistinctLatin) return false

			if (filter === "no-postcode-format" && country.hasPostcodeFormat) return false

			if (!normalized) return true

			return (
				country.name.toLowerCase().includes(normalized) ||
				country.code.toLowerCase().includes(normalized) ||
				country.summary.toLowerCase().includes(normalized)
			)
		})
	}, [countries, filter, query])

	return (
		<Layout
			title="Address formats and geocoding guides by country"
			description="Find out how to write a local address, where the postcode goes, and what Mailwoman can look up."
		>
			<main className={`container ${styles.page}`}>
				<article>
					<header className={styles.hero}>
						<h1 className={styles.heroTitle}>Address formats by country</h1>
						<p className={styles.lead}>
							Practical formatting rules, postcode patterns, and interactive address builders grounded in national
							postal standards.
						</p>
						<dl className={styles.summaryStrip}>
							<div>
								<dt>Country guides</dt>
								<dd>{stats.total}</dd>
							</div>
							<div>
								<dt>Tested lookup targets</dt>
								<dd>{stats.supported}</dd>
							</div>
							<div>
								<dt>Detailed editorial guides</dt>
								<dd>{stats.editorial}</dd>
							</div>
							<div>
								<dt>Dual-script layouts</dt>
								<dd>{stats.dualScript}</dd>
							</div>
						</dl>
					</header>

					<section className={styles.toolbar} aria-label="Search and filter address guides">
						<input
							type="search"
							aria-label="Filter countries by name, code, or convention"
							className={styles.searchInput}
							placeholder="Search by country name, ISO code, or convention…"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
						<div className={styles.filterGroup} role="group" aria-label="Filter country guides">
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
					</section>

					<p className={styles.countLine} role="status">
						{filtered.length
							? `Showing ${filtered.length} of ${countries.length} ${countries.length === 1 ? "guide" : "guides"}`
							: "No guides match your filter. Try clearing the search or choosing another category."}
					</p>

					<div className={styles.grid}>
						{filtered.map((country) => (
							<Link key={country.code} className={styles.cardLink} to={`/addresses/${country.slug}`}>
								<div className={styles.cardHeader}>
									<span className={styles.cardTitle}>
										<span className={styles.flag} aria-hidden="true">
											{country.flag}
										</span>
										<span className={styles.cardName}>{country.name}</span>
									</span>
									<span className={styles.isoCode}>{country.code}</span>
								</div>
								<p className={styles.cardCopy}>{country.summary}</p>
								<div className={styles.cardMeta} aria-hidden="true">
									{country.hasSupport && <span className={styles.badgePrimary}>Tested lookup</span>}
									{country.hasEditorial && <span className={styles.badge}>Detailed guide</span>}
									{country.hasDistinctLatin && <span className={styles.badge}>Dual script</span>}
									{!country.hasPostcodeFormat && <span className={styles.badge}>No postcode</span>}
								</div>
							</Link>
						))}
					</div>
				</article>
			</main>
		</Layout>
	)
}
